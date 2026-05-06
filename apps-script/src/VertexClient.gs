/**
 * VertexClient.gs
 * Vertex AI（Gemini on Vertex）で文字起こしを整形＋要約する。
 *
 * 重要：個人情報を扱うため Google AI Studio
 *      （generativelanguage.googleapis.com）を絶対に呼ばない。
 *      ガード関数 assertNotAiStudio_() で URL を検証してから fetch する。
 */

const VERTEX_FORBIDDEN_HOST_ = 'generativelanguage.googleapis.com';
const CHUNK_SIZE_ = 50000;       // 文字数しきい値（粗い分割）
const LONG_MODEL_ = 'gemini-2.5-flash'; // 長尺フォールバック（flash は 1M context、コスト最適化）

/**
 * AI Studio エンドポイントを叩いていないか URL を検査する。
 */
function assertNotAiStudio_(url) {
  if (String(url).indexOf(VERTEX_FORBIDDEN_HOST_) >= 0) {
    throw new Error('[Vertex] AI Studio エンドポイントは禁止: ' + url);
  }
}

/**
 * Vertex の生成エンドポイント URL を組む。
 */
function buildVertexUrl_(cfg, model) {
  const m = model || cfg.vertexModel;
  return 'https://' + cfg.vertexLocation + '-aiplatform.googleapis.com/v1' +
    '/projects/' + cfg.gcpProjectId +
    '/locations/' + cfg.vertexLocation +
    '/publishers/google/models/' + m + ':generateContent';
}

/**
 * 整形 + 要約のメイン入口。
 * utterances: [{speaker, time, text}]
 * meta:       { title, date, course, attendees, glossary? }
 * 戻り値:     { cleaned_dialogue:[{speaker,text}], summary, decisions[], actions[], glossary[] }
 */
function cleanAndSummarize_(utterances, meta) {
  const cfg = ensureConfig_();
  const glossary = (meta && Array.isArray(meta.glossary)) ? meta.glossary : [];

  // テキスト総量で分岐
  const joined = utterances.map(function (u) {
    return (u.speaker ? u.speaker + ': ' : '') + u.text;
  }).join('\n');

  if (joined.length <= CHUNK_SIZE_) {
    return callVertexJson_(cfg, cfg.vertexModel, buildSinglePrompt_(utterances, meta, glossary));
  }

  // map: 各チャンクを cleaned_dialogue + 部分要約
  const chunks = chunkUtterances_(utterances, CHUNK_SIZE_);
  const partials = chunks.map(function (c, i) {
    return callVertexJson_(cfg, LONG_MODEL_, buildChunkPrompt_(c, meta, glossary, i + 1, chunks.length));
  });

  // reduce: 部分結果を統合し最終要約
  return callVertexJson_(cfg, LONG_MODEL_, buildReducePrompt_(partials, meta, glossary));
}

/**
 * 発話配列を文字数ベースで雑に分割。
 */
function chunkUtterances_(utts, maxChars) {
  const out = [];
  let cur = [];
  let n = 0;
  utts.forEach(function (u) {
    const len = (u.text || '').length + 16;
    if (n + len > maxChars && cur.length > 0) {
      out.push(cur);
      cur = [];
      n = 0;
    }
    cur.push(u);
    n += len;
  });
  if (cur.length > 0) out.push(cur);
  return out;
}

/**
 * Vertex を JSON 出力モードで呼ぶ。失敗時は例外。
 * 429（quota）/ 503（一時的） には指数バックオフで最大 4 回再試行。
 */
function callVertexJson_(cfg, model, promptText, attempt) {
  attempt = attempt || 0;
  const url = buildVertexUrl_(cfg, model);
  assertNotAiStudio_(url);

  const payload = {
    contents: [{ role: 'user', parts: [{ text: promptText }] }],
    generationConfig: {
      temperature: 0.2,
      // gemini-2.5-flash の最大出力は 65,536 トークン。長尺会議も切らせないために大きめに。
      maxOutputTokens: 32768,
      response_mime_type: 'application/json',
      // 2.5 Flash は既定で thinking が ON。整形タスクには不要かつトークン予算を圧迫するため OFF。
      thinkingConfig: { thinkingBudget: 0 }
    }
  };

  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  const text = res.getContentText();

  if ((code === 429 || code === 503) && attempt < 4) {
    const backoff = Math.pow(2, attempt) * 2000 + Math.floor(Math.random() * 1000);
    Logger.log('[Vertex] %s 受信。%sms 待機して再試行（attempt %s/4）', code, backoff, attempt + 1);
    Utilities.sleep(backoff);
    return callVertexJson_(cfg, model, promptText, attempt + 1);
  }

  if (code < 200 || code >= 300) {
    throw new Error('[Vertex] generateContent 失敗 ' + code + ': ' + text);
  }
  const json = JSON.parse(text);
  const cand = (json.candidates || [])[0] || {};
  const out = (cand.content || {}).parts || [];
  const raw = out.map(function (p) { return p.text || ''; }).join('');
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error('[Vertex] JSON パース失敗 (finishReason=' + cand.finishReason + ', len=' + raw.length + '): ' + raw.substring(0, 1500));
  }
}

/* ---------- プロンプト組み立て ---------- */

function systemRole_() {
  return [
    'あなたは日本語の会議・授業議事録の整形者です。',
    'Google Meet の自動文字起こしを、読みやすい議事録として整えます。',
    '事実を歪めない、発言者を捏造しない、不明な箇所は空欄にする、を厳守します。'
  ].join('\n');
}

function jsonSchemaInstruction_() {
  return [
    '出力は次の JSON スキーマに厳密に従うこと（前後に説明文や ``` を付けない）：',
    '{',
    '  "cleaned_dialogue": [{"speaker": string, "text": string}],',
    '  "summary": string,',
    '  "decisions": string[],',
    '  "actions": string[],',
    '  "glossary": string[]',
    '}'
  ].join('\n');
}

function metaBlock_(meta, glossary) {
  return [
    '# メタ情報',
    'タイトル: ' + (meta && meta.title || ''),
    '日付: ' + (meta && meta.date || ''),
    'コース/区分: ' + (meta && meta.course || ''),
    '出席者: ' + ((meta && meta.attendees) || []).join(', '),
    '固有名詞辞書: ' + (glossary.length ? glossary.join(', ') : '(なし)')
  ].join('\n');
}

function utterancesBlock_(utts) {
  return utts.map(function (u) {
    const sp = u.speaker || '不明';
    const t = u.time ? ' [' + u.time + ']' : '';
    return sp + t + ': ' + (u.text || '');
  }).join('\n');
}

function buildSinglePrompt_(utts, meta, glossary) {
  return [
    systemRole_(),
    '',
    metaBlock_(meta, glossary),
    '',
    '# 元の文字起こし',
    utterancesBlock_(utts),
    '',
    '# 指示',
    '- フィラー（えー、あの、など）と明らかな誤認識を整える。',
    '- 話者ラベルは元の表記を尊重し、空欄はそのまま空欄に。',
    '- summary は 200〜400 字で、会議の流れと要点をまとめる。',
    '- decisions は会議で決まったこと、actions は次回までの宿題・ToDo。',
    '- glossary は本日の専門用語・固有名詞を列挙。',
    '',
    jsonSchemaInstruction_()
  ].join('\n');
}

function buildChunkPrompt_(utts, meta, glossary, idx, total) {
  return [
    systemRole_(),
    '',
    metaBlock_(meta, glossary),
    '',
    '# 元の文字起こし（チャンク ' + idx + '/' + total + '）',
    utterancesBlock_(utts),
    '',
    '# 指示',
    '- このチャンクの範囲だけで cleaned_dialogue と部分要約を作る。',
    '- summary は 100〜200 字で、このチャンクの内容のみ。',
    '- decisions/actions/glossary はこのチャンクで現れたもののみ。',
    '',
    jsonSchemaInstruction_()
  ].join('\n');
}

function buildReducePrompt_(partials, meta, glossary) {
  return [
    systemRole_(),
    '',
    metaBlock_(meta, glossary),
    '',
    '# 部分結果（JSON 配列）',
    JSON.stringify(partials),
    '',
    '# 指示',
    '- 部分結果を統合して 1 本の議事録にまとめる。',
    '- cleaned_dialogue は順序を保ったまま結合し、重複は除く。',
    '- summary は 300〜500 字で会議全体を俯瞰。',
    '- decisions/actions/glossary は重複排除して統合。',
    '',
    jsonSchemaInstruction_()
  ].join('\n');
}
