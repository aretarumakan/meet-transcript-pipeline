/**
 * DriveSearch.gs
 * Meet API の conferenceRecord 反映が遅れる場合のフォールバック。
 * Drive を直接検索して transcript Doc を見つける。
 *
 * 仕様：
 *  - mimeType=Google Docs かつ name に "Transcript" を含む
 *  - 会議終了時刻の 5 分前〜2 時間後の window でフィルタ
 *  - 候補が複数あれば名前でタイトル一致を優先 → 最新を採用
 */

const DRIVE_FILES_API_ = 'https://www.googleapis.com/drive/v3/files';

/**
 * Meet URL から会議コードを抽出する。
 *  https://meet.google.com/abc-defg-hij → "abc-defg-hij"
 */
function extractMeetCode_(meetLink) {
  if (!meetLink) return '';
  const m = String(meetLink).match(/meet\.google\.com\/([a-z0-9-]+)/i);
  return m ? m[1] : '';
}

/**
 * Drive 検索で transcript Doc を探す。
 *
 * Meet の transcript Doc 名パターン:
 *   "<会議コード> (YYYY-MM-DD HH:mm GMT+9) - Transcript"
 * 同時生成される SmartNotes/AI 要約 Doc は先頭にゼロ幅スペース（U+200B）が入り、
 * 末尾に "(対応するテーマは特定できませんでした)" 等の追記が付く。これを除外するため、
 *  - 会議コード一致（meetLink から抽出、最優先）
 *  - 名前が "Transcript" で完全終了（後ろに余計な文字がない）
 *  - 名前先頭に制御文字（ZWSP 等）がない
 * の 3 条件で絞り込む。
 *
 * @param {Date} endAt 会議終了時刻
 * @param {string} title 会議タイトル（meetLink が無い場合の補助）
 * @param {string} meetLink Meet URL（会議コード抽出に使う）
 * @returns {string} Doc ID、見つからなければ ''
 */
function findTranscriptDocByDrive_(endAt, title, meetLink) {
  if (!endAt || !(endAt instanceof Date) || isNaN(endAt.getTime())) return '';

  const start = new Date(endAt.getTime() - 5 * 60 * 1000);
  const stop  = new Date(endAt.getTime() + 2 * 60 * 60 * 1000);
  const meetCode = extractMeetCode_(meetLink);

  // 名前フィルタは「Transcript を含む」だけにして、結果側で厳密化する。
  const q = [
    "mimeType='application/vnd.google-apps.document'",
    "modifiedTime > '" + start.toISOString() + "'",
    "modifiedTime < '" + stop.toISOString() + "'",
    "name contains 'Transcript'",
    "trashed = false"
  ].join(' and ');

  const url = DRIVE_FILES_API_
    + '?orderBy=' + encodeURIComponent('modifiedTime desc')
    + '&pageSize=20'
    + '&fields=' + encodeURIComponent('files(id,name,modifiedTime)')
    + '&q=' + encodeURIComponent(q);

  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    Logger.log('[Drive] 検索失敗 %s: %s', code, text);
    return '';
  }
  const files = (JSON.parse(text).files) || [];
  if (files.length === 0) return '';

  // SmartNotes/AI 要約 Doc を弾く: 先頭の ZWSP/制御文字を除き、名前が "Transcript" で終わるもののみ
  const purified = files.filter(function (f) {
    const n = String(f.name || '');
    if (/^[​-‍﻿]/.test(n)) return false;
    return /Transcript$/.test(n);
  });

  // 1) 会議コード一致を最優先
  if (meetCode) {
    for (let i = 0; i < purified.length; i++) {
      if (String(purified[i].name).indexOf(meetCode) === 0) {
        Logger.log('[Drive] 会議コード一致で採用: %s (%s)', purified[i].name, purified[i].id);
        return purified[i].id;
      }
    }
  }
  // 2) タイトル部分一致
  if (title) {
    for (let i = 0; i < purified.length; i++) {
      if (String(purified[i].name).indexOf(title) >= 0) {
        Logger.log('[Drive] タイトル一致で採用: %s (%s)', purified[i].name, purified[i].id);
        return purified[i].id;
      }
    }
  }
  // 3) 純粋な Transcript の中で最新
  if (purified.length > 0) {
    Logger.log('[Drive] 最新を採用: %s (%s)', purified[0].name, purified[0].id);
    return purified[0].id;
  }
  Logger.log('[Drive] Transcript 候補が見つかりませんでした（候補総数=%s）', files.length);
  return '';
}

/**
 * 診断用：会議終了時刻周辺の Google Docs を「Transcript」フィルタなしで列挙する。
 * Meet が実際にどんなファイル名で transcript を保存するかを確認するため。
 *
 * @param {Date} endAt 起点の終了時刻
 */
function smokeTestDriveListDocs(endAt) {
  if (!endAt || !(endAt instanceof Date)) {
    Logger.log('[Diag] endAt(Date) を引数で渡してください');
    return;
  }
  const start = new Date(endAt.getTime() - 30 * 60 * 1000);
  const stop  = new Date(endAt.getTime() + 6 * 60 * 60 * 1000);

  const q = [
    "mimeType='application/vnd.google-apps.document'",
    "modifiedTime > '" + start.toISOString() + "'",
    "modifiedTime < '" + stop.toISOString() + "'",
    "trashed = false"
  ].join(' and ');

  const url = DRIVE_FILES_API_
    + '?orderBy=' + encodeURIComponent('modifiedTime desc')
    + '&pageSize=30'
    + '&fields=' + encodeURIComponent('files(id,name,modifiedTime,parents,owners)')
    + '&q=' + encodeURIComponent(q);

  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  Logger.log('[Diag] HTTP=%s', res.getResponseCode());
  Logger.log('[Diag] body=%s', res.getContentText());
}

/**
 * 診断用：指定 docId の Drive 上のファイル名を取得する。
 */
function smokeTestDriveFileName(docId) {
  if (!docId) {
    Logger.log('[Diag] docId を引数で渡してください');
    return;
  }
  const url = DRIVE_FILES_API_ + '/' + docId + '?fields=' + encodeURIComponent('id,name,modifiedTime,parents,owners');
  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  Logger.log('[Diag] HTTP=%s body=%s', res.getResponseCode(), res.getContentText());
}
