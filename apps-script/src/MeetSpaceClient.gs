/**
 * MeetSpaceClient.gs
 * Meet REST API v2 のクライアント（UrlFetchApp で直叩き）。
 * 録画と文字起こしを ON にした space を作成する。
 *
 * 注意：Workspace ドメイン側で「録画自動 ON」「文字起こし自動 ON」が
 *       既定運用されている場合は、API 側で artifactConfig を指定する必要はない。
 *       明示指定して PERMISSION_DENIED が返る場合はその機能を外して再試行する。
 */

const MEET_BASE_ = 'https://meet.googleapis.com/v2';

/**
 * Meet space を作る。
 * 既定（opts 未指定）では artifactConfig を一切付けず、ドメイン側ポリシーに委ねる。
 *
 * opts で recording/transcription を true 指定した場合のみ API で明示。
 * その場合は PERMISSION_DENIED に対し段階的にフォールバックする。
 *
 * 返り値：{ name, meetingUri, meetingCode, applied: {recording, transcription} }
 */
function createSpaceWithRecording_(opts) {
  const want = Object.assign({ recording: false, transcription: false }, opts || {});
  const result = trySpacesCreate_(want);
  if (result.ok) return result.space;

  // PERMISSION_DENIED でフィーチャ単位の不可。失敗した機能を順に外して再試行。
  const dropped = [];
  let cur = Object.assign({}, want);
  for (let i = 0; i < 3; i++) {
    const feat = result.deniedFeature;
    if (feat === 'updateAutoTranscriptionGeneration' && cur.transcription) {
      cur.transcription = false; dropped.push('transcription');
    } else if (feat === 'updateAutoRecordingGeneration' && cur.recording) {
      cur.recording = false; dropped.push('recording');
    } else {
      break;
    }
    const r2 = trySpacesCreate_(cur);
    if (r2.ok) {
      Logger.log('[Meet] フォールバック適用: 無効化した機能 = ' + dropped.join(', '));
      r2.space.applied = cur;
      r2.space.dropped = dropped;
      return r2.space;
    }
    result.deniedFeature = r2.deniedFeature;
    result.errorText = r2.errorText;
    if (!r2.deniedFeature) break;
  }
  throw new Error('[Meet] spaces.create 失敗（フォールバック不能）: ' + result.errorText);
}

/**
 * 1 回分の spaces.create 試行。失敗時は denied feature を抽出して返す。
 */
function trySpacesCreate_(want) {
  const url = MEET_BASE_ + '/spaces';
  const artifact = {};
  if (want.recording) artifact.recordingConfig = { autoRecordingGeneration: 'ON' };
  if (want.transcription) artifact.transcriptionConfig = { autoTranscriptionGeneration: 'ON' };
  const body = {
    config: {
      accessType: 'TRUSTED',
      entryPointAccess: 'ALL'
    }
  };
  if (Object.keys(artifact).length > 0) body.config.artifactConfig = artifact;

  const res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code >= 200 && code < 300) {
    const json = JSON.parse(text);
    return {
      ok: true,
      space: {
        name: json.name,
        meetingUri: json.meetingUri,
        meetingCode: json.meetingCode,
        applied: want
      }
    };
  }
  let denied = null;
  try {
    const j = JSON.parse(text);
    const det = ((j.error || {}).details) || [];
    for (let i = 0; i < det.length; i++) {
      const md = det[i].metadata || {};
      if (md.feature_name) { denied = md.feature_name; break; }
    }
  } catch (e) { /* ignore parse error */ }
  return { ok: false, deniedFeature: denied, errorText: code + ': ' + text };
}

/**
 * 終了済み space に紐づく conferenceRecord 一覧。
 * spaceName は "spaces/xxxx" 形式。
 */
function listConferenceRecords_(spaceName) {
  const filter = encodeURIComponent('space.name="' + spaceName + '"');
  const url = MEET_BASE_ + '/conferenceRecords?filter=' + filter;
  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('[Meet] conferenceRecords.list 失敗 ' + code + ': ' + text);
  }
  const json = JSON.parse(text);
  return json.conferenceRecords || [];
}

/**
 * conferenceRecord に紐づく transcript 一覧。
 * conferenceRecord.name は "conferenceRecords/xxxx" 形式。
 */
function listTranscripts_(conferenceRecord) {
  const url = MEET_BASE_ + '/' + conferenceRecord.name + '/transcripts';
  const res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('[Meet] transcripts.list 失敗 ' + code + ': ' + text);
  }
  const json = JSON.parse(text);
  return json.transcripts || [];
}

/**
 * transcript の docs export から Doc ID を抽出。
 * Meet 文字起こしは Google Docs として出力される。
 */
function getTranscriptDocId_(transcript) {
  const doc = transcript && transcript.docsDestination;
  if (!doc) return null;
  return doc.document || doc.documentId || null;
}
