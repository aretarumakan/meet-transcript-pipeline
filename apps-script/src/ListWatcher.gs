/**
 * ListWatcher.gs
 * 「リスト」タブに登録された Meet を対象に、新しい Transcript Doc を検出して
 * 自動的に整形→GitHub push するエントリポイント。
 *
 * 利用者は「リストの Meet リンクを開く」だけ。あとは全自動。
 *
 * フロー：
 *   1) 「リスト」タブの全行を読み（MeetURL / MeetCode / Meeting Name）
 *   2) 各 MeetCode について Drive で新しい Transcript Doc を検索
 *   3) 「処理済」タブに無いものを Vertex 整形 → Markdown → GitHub push
 *   4) 「処理済」タブに記録（doc_id, meet_code, meeting_name, processed_at, doc_name）
 */

const LIST_TAB_ = 'リスト';
const PROCESSED_TAB_ = '処理済';

function runListWatcher() {
  const cfg = ensureConfig_();
  const list = readListRows_();
  Logger.log('[ListWatcher] リスト件数=%s', list.length);

  // 過去 N 時間以内に出た Transcript Doc だけを対象（既定 48h）
  const sinceHours = parseInt(getProp_('LIST_LOOKBACK_HOURS') || '48', 10);
  const since = new Date(Date.now() - sinceHours * 60 * 60 * 1000);

  const processed = readProcessedSet_();
  let count = 0;

  list.forEach(function (item) {
    try {
      const docs = findNewTranscriptDocsForCode_(item.meetCode, since);
      docs.forEach(function (doc) {
        if (processed.has(doc.id)) return;
        const path = processListItem_(item, doc, cfg);
        markProcessed_(doc, item, path);
        processed.add(doc.id);
        count++;
      });
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      Logger.log('[ListWatcher] %s 失敗: %s', item.meetingName, msg);
      if (cfg.notifyEmail) {
        try {
          MailApp.sendEmail({
            to: cfg.notifyEmail,
            subject: '[meet-pipeline] ' + item.meetingName + ' 失敗',
            body: msg
          });
        } catch (_) {}
      }
    }
  });

  Logger.log('[ListWatcher] 新規処理 %s 件', count);
}

/**
 * 「リスト」タブを読む。列：MeetURL | MeetCode | Meeting Name
 * MeetCode が空なら MeetURL から自動抽出する。
 */
function readListRows_() {
  const cfg = getConfig_();
  const ss = SpreadsheetApp.openById(cfg.sheetId);
  const sh = ss.getSheetByName(LIST_TAB_);
  if (!sh) throw new Error('[ListWatcher] 「リスト」タブが見つかりません: ' + cfg.sheetId);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, 3).getValues();
  return values
    .map(function (row) {
      const meetUrl = String(row[0] || '').trim();
      const meetCodeCell = String(row[1] || '').trim();
      return {
        meetUrl: meetUrl,
        meetCode: meetCodeCell || extractMeetCode_(meetUrl),
        meetingName: String(row[2] || '').trim() || '(無題)'
      };
    })
    .filter(function (r) { return r.meetCode; });
}

/**
 * 指定 MeetCode の新しい Transcript Doc を Drive から探す。
 * SmartNotes（ZWSP プレフィックス）と派生 Doc は除外。
 */
function findNewTranscriptDocsForCode_(meetCode, since) {
  const q = [
    "mimeType='application/vnd.google-apps.document'",
    "name contains '" + meetCode + "'",
    "name contains 'Transcript'",
    "modifiedTime > '" + since.toISOString() + "'",
    "trashed = false"
  ].join(' and ');

  const url = DRIVE_FILES_API_
    + '?orderBy=' + encodeURIComponent('modifiedTime desc')
    + '&pageSize=50'
    + '&fields=' + encodeURIComponent('files(id,name,modifiedTime)')
    + '&q=' + encodeURIComponent(q);

  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) {
    Logger.log('[Drive] %s 検索失敗 %s: %s', meetCode, res.getResponseCode(), res.getContentText());
    return [];
  }
  const files = (JSON.parse(res.getContentText()).files) || [];
  return files.filter(function (f) {
    const n = String(f.name || '');
    if (/^[​-‍﻿]/.test(n)) return false;        // SmartNotes 除外（ZWSP 等）
    if (!/Transcript$/.test(n)) return false;                  // 末尾完全一致
    return n.indexOf(meetCode) === 0;                          // 会議コード先頭一致
  });
}

/**
 * 1 件分を整形 → GitHub push し、出力パスを返す。
 */
function processListItem_(item, doc, cfg) {
  const modAt = new Date(doc.modifiedTime);
  const rawUtterances = fetchTranscriptText_(doc.id);
  const utterances = mergeConsecutiveSpeakers_(applySpeakerRules_(rawUtterances, cfg));

  const meta = {
    title: item.meetingName,
    date: Utilities.formatDate(modAt, 'Asia/Tokyo', 'yyyy-MM-dd'),
    course: item.meetingName,
    attendees: [],
    meet_url: item.meetUrl,
    transcript_doc: doc.id,
    glossary: []
  };

  const vertex = cleanAndSummarize_(utterances, meta);
  const md = renderMarkdown_(meta, vertex);
  const path = buildListOutputPath_(cfg, modAt, item.meetingName);

  putFile_({
    path: path,
    content: md,
    message: 'lessons: add ' + meta.date + ' ' + item.meetingName
  });
  Logger.log('[ListWatcher] published %s -> %s', item.meetingName, path);
  return path;
}

/**
 * 命名規則: lessons/YYYY/MM/YYYY-MM-DD_HHMM_<meeting>.md
 * 同日同会議が複数回あっても HHMM で衝突回避。
 */
function buildListOutputPath_(cfg, date, meetingName) {
  const yyyy = Utilities.formatDate(date, 'Asia/Tokyo', 'yyyy');
  const mm = Utilities.formatDate(date, 'Asia/Tokyo', 'MM');
  const ymd = Utilities.formatDate(date, 'Asia/Tokyo', 'yyyy-MM-dd');
  const hhmm = Utilities.formatDate(date, 'Asia/Tokyo', 'HHmm');
  const slug = slugify_(meetingName);
  return [cfg.lessonsPathPrefix, yyyy, mm, ymd + '_' + hhmm + '_' + slug + '.md'].join('/');
}

/**
 * 「処理済」タブを Set<doc_id> として読む。タブが無ければ空 Set。
 */
function readProcessedSet_() {
  const cfg = getConfig_();
  const ss = SpreadsheetApp.openById(cfg.sheetId);
  const sh = ss.getSheetByName(PROCESSED_TAB_);
  const set = new Set();
  if (!sh) return set;
  const last = sh.getLastRow();
  if (last < 2) return set;
  const ids = sh.getRange(2, 1, last - 1, 1).getValues();
  ids.forEach(function (row) { if (row[0]) set.add(String(row[0])); });
  return set;
}

/**
 * 「処理済」タブに 1 行追記。タブが無ければ作る。
 */
function markProcessed_(doc, item, path) {
  const cfg = getConfig_();
  const ss = SpreadsheetApp.openById(cfg.sheetId);
  let sh = ss.getSheetByName(PROCESSED_TAB_);
  if (!sh) {
    sh = ss.insertSheet(PROCESSED_TAB_);
    sh.getRange(1, 1, 1, 6).setValues([[
      'doc_id', 'meet_code', 'meeting_name', 'processed_at', 'output_path', 'doc_name'
    ]]);
    sh.setFrozenRows(1);
  }
  sh.appendRow([doc.id, item.meetCode, item.meetingName, new Date(), path, doc.name]);
}

/**
 * GAS UI から手動実行する単体確認。
 */
function smokeTestListWatcher() {
  runListWatcher();
}

/* ========================================================================
 *  Backfill：過去の Transcript Doc を遡って Markdown 化する
 * ========================================================================
 *
 * 通常の runListWatcher は過去 LIST_LOOKBACK_HOURS（既定 48h）しか見ない。
 * 本機能はその制限を外し、リスト全行 × Drive 上の全 Transcript Doc を対象に
 * 「処理済」タブに登録されていないものを順次処理する。
 *
 * 安全装置：
 *   - GAS の 6 分実行制限を踏まえ、5 分で打ち切って次回続行
 *   - 1 回の実行で処理する最大件数（maxDocs）も指定可能
 *   - dryRun=true なら処理せず候補件数だけ Logger に出す（コスト見積用）
 *   - 二重処理は「処理済」タブで防止（同じ doc_id は 2 度処理されない）
 *
 * 使い方（GAS UI から実行）：
 *   - 件数だけ確認:        runBackfillDryRun
 *   - 5 件だけ試し処理:    runBackfillSmall
 *   - 一気に処理:          runBackfillFull（時間切れまで処理、再実行で続行）
 */

/**
 * Backfill 本体。
 * @param {Object} opts
 *   - maxDocs: 1 回の実行で処理する最大件数（既定 50）
 *   - lookbackDays: 何日前まで遡るか（既定 730 日 = 2 年）
 *   - dryRun: true なら処理せず候補だけログに出す
 *   - meetCodeOnly: 特定の MeetCode だけ処理（既定 全件）
 */
function runBackfill(opts) {
  opts = opts || {};
  const maxDocs = opts.maxDocs || 50;
  const lookbackDays = opts.lookbackDays || 730;
  const dryRun = !!opts.dryRun;
  const filterCode = opts.meetCodeOnly || null;

  const cfg = ensureConfig_();
  const list = readListRows_().filter(function (r) {
    return !filterCode || r.meetCode === filterCode;
  });
  const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);
  const processed = readProcessedSet_();

  Logger.log('[Backfill] mode=%s 対象=%s件 lookback=%s日 maxDocs=%s 既処理=%s件',
    dryRun ? 'DRY_RUN' : 'EXECUTE', list.length, lookbackDays, maxDocs, processed.size);

  const startMs = Date.now();
  const TIME_LIMIT_MS = 5 * 60 * 1000;
  let totalCandidates = 0;
  let totalUnprocessed = 0;
  let processedCount = 0;

  for (let i = 0; i < list.length; i++) {
    if (Date.now() - startMs > TIME_LIMIT_MS) {
      Logger.log('[Backfill] 時間制限到達。再実行で続行してください。');
      break;
    }
    if (!dryRun && processedCount >= maxDocs) {
      Logger.log('[Backfill] 件数上限到達（maxDocs=%s）。再実行で続行してください。', maxDocs);
      break;
    }

    const item = list[i];
    const docs = findAllTranscriptDocsForCode_(item.meetCode, since);
    totalCandidates += docs.length;

    const targets = docs.filter(function (d) { return !processed.has(d.id); });
    totalUnprocessed += targets.length;
    Logger.log('[Backfill] %s (%s): 全%s件 / 未処理%s件',
      item.meetingName, item.meetCode, docs.length, targets.length);

    if (dryRun) continue;

    for (let j = 0; j < targets.length; j++) {
      if (Date.now() - startMs > TIME_LIMIT_MS) break;
      if (processedCount >= maxDocs) break;

      const doc = targets[j];
      try {
        const path = processListItem_(item, doc, cfg);
        markProcessed_(doc, item, path);
        processed.add(doc.id);
        processedCount++;
        Logger.log('[Backfill]   OK %s/%s: %s -> %s', processedCount, maxDocs, doc.name, path);
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        Logger.log('[Backfill]   NG %s 失敗: %s', doc.name, msg);
      }
    }
  }

  Logger.log('[Backfill] 終了 候補総数=%s件 未処理=%s件 今回処理=%s件',
    totalCandidates, totalUnprocessed, processedCount);

  if (dryRun) {
    const estJpyMin = Math.round(totalUnprocessed * 0.5);
    const estJpyMax = Math.round(totalUnprocessed * 1.5);
    Logger.log('[Backfill] 概算コスト見積（gemini-2.5-flash）: %s〜%s 円', estJpyMin, estJpyMax);
  }
}

/**
 * 指定 MeetCode に紐づく Transcript Doc を Drive から **全件** 取得（pageToken 対応）。
 */
function findAllTranscriptDocsForCode_(meetCode, since) {
  const all = [];
  let pageToken = null;
  let safety = 20;
  while (safety-- > 0) {
    const q = [
      "mimeType='application/vnd.google-apps.document'",
      "name contains '" + meetCode + "'",
      "name contains 'Transcript'",
      "modifiedTime > '" + since.toISOString() + "'",
      "trashed = false"
    ].join(' and ');

    let url = DRIVE_FILES_API_
      + '?orderBy=' + encodeURIComponent('modifiedTime desc')
      + '&pageSize=100'
      + '&fields=' + encodeURIComponent('files(id,name,modifiedTime),nextPageToken')
      + '&q=' + encodeURIComponent(q);
    if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);

    const res = UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) {
      Logger.log('[Drive] %s 検索失敗 %s: %s', meetCode, res.getResponseCode(), res.getContentText());
      break;
    }
    const json = JSON.parse(res.getContentText());
    const files = (json.files || []).filter(function (f) {
      const n = String(f.name || '');
      if (/^[​-‍﻿]/.test(n)) return false;          // SmartNotes 除外
      if (!/Transcript$/.test(n)) return false;                    // 末尾完全一致
      return n.indexOf(meetCode) === 0;                            // 先頭一致
    });
    files.forEach(function (f) { all.push(f); });
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return all;
}

/* ===== 公開ラッパー（GAS UI 関数セレクタから直接実行）===== */

/**
 * 候補件数とコスト見積だけを表示。何も処理しない。最初に必ずこれを実行して規模感を確認。
 */
function runBackfillDryRun() {
  runBackfill({ dryRun: true, lookbackDays: 730 });
}

/**
 * 5 件だけ処理する小さなテスト。生成された Markdown を確認してから本番実行へ。
 */
function runBackfillSmall() {
  runBackfill({ maxDocs: 5, lookbackDays: 730 });
}

/**
 * 本番。1 回の実行で最大 50 件処理。時間切れまたは件数上限で打ち切り。
 * 全件終わるまで何度か実行する想定。
 */
function runBackfillFull() {
  runBackfill({ maxDocs: 50, lookbackDays: 730 });
}
