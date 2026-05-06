/**
 * Pipeline.gs
 * ListWatcher から共通利用される、整形ロジックの共有ヘルパ群。
 * 話者ルールの適用、連続話者のマージ、ファイル名 slug 化、日付パース、出席者パースなど。
 */

/**
 * 話者名のリネーム＋除外を適用する。
 * - speakerDropList に入っている話者の発話は完全に除外（Vertex にも渡らない）
 * - speakerRenameMap でマッチした話者名を置換
 */
function applySpeakerRules_(utterances, cfg) {
  const drop = cfg.speakerDropList || [];
  const rename = cfg.speakerRenameMap || {};
  return utterances
    .filter(function (u) { return drop.indexOf(String(u.speaker || '')) < 0; })
    .map(function (u) {
      const sp = String(u.speaker || '');
      const renamed = Object.prototype.hasOwnProperty.call(rename, sp) ? rename[sp] : sp;
      return Object.assign({}, u, { speaker: renamed });
    });
}

/**
 * 連続する同一話者の発話を 1 件にマージする。
 * モノローグが多い録画で、cleaned_dialogue の項目数を大幅削減 →
 * Vertex の出力トークンを圧迫しなくなる（出力切れ防止）。
 */
function mergeConsecutiveSpeakers_(utterances) {
  if (!utterances || utterances.length === 0) return utterances;
  const out = [];
  let cur = null;
  utterances.forEach(function (u) {
    const sp = String(u.speaker || '');
    const t = String(u.text || '').trim();
    if (!t) return;
    if (cur && cur.speaker === sp) {
      cur.text = (cur.text + ' ' + t).trim();
    } else {
      cur = { speaker: sp, time: u.time, text: t };
      out.push(cur);
    }
  });
  return out;
}

/**
 * 日本語タイトルもファイル名安全に。
 */
function slugify_(s) {
  const v = String(s || '無題')
    .replace(/\s+/g, '-')
    .replace(/[\\/:*?"<>|#%&{}\$!'@+`=]/g, '')
    .replace(/^-+|-+$/g, '');
  return v || 'untitled';
}

/**
 * 日付セルの値を Date に。すでに Date ならそのまま、文字列ならパース。
 */
function parseDate_(v) {
  if (!v) return null;
  if (v instanceof Date) return v;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * "a@x.com, b@y.com" → ["a@x.com", "b@y.com"]
 */
function parseAttendees_(v) {
  if (!v) return [];
  return String(v).split(/[,\s;]+/).filter(function (s) { return s; });
}
