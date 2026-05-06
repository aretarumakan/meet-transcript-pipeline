/**
 * Transcript.gs
 * Google Docs API で文字起こし Doc 本文を取得し、
 * 話者・時刻・発話の配列に正規化する。
 */

const DOCS_BASE_ = 'https://docs.googleapis.com/v1/documents';

/**
 * Doc 本文を取得して {speaker, time, text}[] に正規化。
 */
function fetchTranscriptText_(docId) {
  if (!docId) throw new Error('[Transcript] docId 未指定');
  const url = DOCS_BASE_ + '/' + encodeURIComponent(docId);
  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('[Transcript] documents.get 失敗 ' + code + ': ' + text);
  }
  const doc = JSON.parse(text);
  const lines = flattenDocToLines_(doc);
  return parseUtterances_(lines);
}

/**
 * Docs の body.content を「行」の配列に潰す。
 */
function flattenDocToLines_(doc) {
  const out = [];
  const content = (doc.body && doc.body.content) ? doc.body.content : [];
  content.forEach(function (el) {
    if (!el.paragraph) return;
    const elems = el.paragraph.elements || [];
    let buf = '';
    elems.forEach(function (e) {
      if (e.textRun && e.textRun.content) buf += e.textRun.content;
    });
    buf = buf.replace(/\n+$/, '');
    if (buf) out.push(buf);
  });
  return out;
}

/**
 * 行配列 → 発話オブジェクト配列。
 * Meet 文字起こしの典型：
 *   "話者名  hh:mm:ss"  ← ヘッダ行
 *   "発話本文..."        ← 続きの行（複数可）
 *   空行で区切られるケース、1 行内に時刻が含まれるケース両対応。
 */
function parseUtterances_(lines) {
  const utts = [];
  let cur = null;

  // 行頭が "話者名" + 空白 + 時刻、もしくは "話者名:" の形式を許容
  const headerRe1 = /^(.+?)\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*$/;
  const headerRe2 = /^([^:：]{1,40})[:：]\s*(.*)$/;

  function flush() {
    if (cur && cur.text.trim()) utts.push({
      speaker: cur.speaker || '',
      time: cur.time || '',
      text: cur.text.trim()
    });
    cur = null;
  }

  lines.forEach(function (line) {
    const m1 = line.match(headerRe1);
    if (m1) {
      flush();
      cur = { speaker: m1[1].trim(), time: m1[2], text: '' };
      return;
    }
    const m2 = line.match(headerRe2);
    if (m2 && !/^https?:/i.test(line)) {
      flush();
      cur = { speaker: m2[1].trim(), time: '', text: m2[2] || '' };
      return;
    }
    if (cur) {
      cur.text += (cur.text ? ' ' : '') + line;
    } else {
      // 話者不明の行は便宜上 "" として積む
      cur = { speaker: '', time: '', text: line };
    }
  });
  flush();
  return utts;
}
