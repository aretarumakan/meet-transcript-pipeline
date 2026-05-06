/**
 * SmokeTest.gs
 * GAS エディタから手動実行する疎通テスト用の公開関数群。
 * 末尾 _ なしで定義しているのは、関数セレクタに表示させるため。
 */

/**
 * Meet space を 1 つ作って meetingUri を Logger に出す。
 * 作成された space は accessType: TRUSTED で残るため、不要なら手動削除可。
 */
function smokeTestMeetSpace() {
  const space = createSpaceWithRecording_();
  Logger.log('[SmokeTest] space.name       = ' + space.name);
  Logger.log('[SmokeTest] space.meetingUri = ' + space.meetingUri);
  Logger.log('[SmokeTest] space.meetingCode= ' + space.meetingCode);
  Logger.log('[SmokeTest] applied          = ' + JSON.stringify(space.applied));
  if (space.dropped && space.dropped.length) {
    Logger.log('[SmokeTest] DROPPED         = ' + space.dropped.join(', ') + ' （API で許可されないため自動的に外しました。Admin Console での許可が必要です）');
  }
  Logger.log('[SmokeTest] URL に参加 → 数分会話 → 退出 → Drive の Meet Recordings を確認');
  return space;
}

/**
 * 録画ありの単純 space 作成（文字起こし無効）。文字起こしが API 制限の場合の代替確認用。
 */
function smokeTestMeetSpaceRecordingOnly() {
  const space = createSpaceWithRecording_({ recording: true, transcription: false });
  Logger.log('[SmokeTest] space (rec only) = ' + JSON.stringify(space, null, 2));
  return space;
}

/**
 * Config の中身を Logger に出す（PAT は伏字）。
 */
function smokeTestConfig() {
  const cfg = ensureConfig_();
  const masked = Object.assign({}, cfg, {
    githubPat: cfg.githubPat ? '***(' + cfg.githubPat.length + 'chars)***' : '(未設定)'
  });
  Logger.log('[SmokeTest] config = ' + JSON.stringify(masked, null, 2));
  return masked;
}

/**
 * Vertex AI に最小ダミー文字起こしを投げて疎通だけ確認する。
 * 個人情報は送らない（固定の中立サンプルのみ）。
 */
function smokeTestVertex() {
  const utterances = [
    { speaker: '話者A', time: '00:00:01', text: 'えー、本日のテストです。よろしくお願いします。' },
    { speaker: '話者B', time: '00:00:05', text: 'よろしくお願いします。' }
  ];
  const meta = { title: 'Vertex 疎通テスト', date: '2026-01-01', course: 'smoke', attendees: ['話者A', '話者B'], glossary: [] };
  const result = cleanAndSummarize_(utterances, meta);
  Logger.log('[SmokeTest] vertex result = ' + JSON.stringify(result, null, 2));
  return result;
}

/**
 * 指定 spaceName から conferenceRecord と transcripts を生で出す診断用。
 * 文字起こし Doc が生成されたかを直接 Meet API で確認できる。
 *
 * 使い方：spaceName を引数に渡して GAS UI から実行
 *   例：smokeTestLookupTranscript('spaces/xxxxxxx')
 */
function smokeTestLookupTranscript(spaceName) {
  if (!spaceName) {
    Logger.log('[Diag] spaceName を引数で渡してください（例: "spaces/xxxx"）');
    return;
  }
  const records = listConferenceRecords_(spaceName);
  Logger.log('[Diag] conferenceRecords=%s', JSON.stringify(records, null, 2));
  records.forEach(function (rec, i) {
    const trs = listTranscripts_(rec);
    Logger.log('[Diag] record[%s] transcripts=%s', i, JSON.stringify(trs, null, 2));
    trs.forEach(function (t, j) {
      Logger.log('[Diag] record[%s].transcript[%s].docId=%s', i, j, getTranscriptDocId_(t));
    });
  });
}

/**
 * GitHub Contents API で疎通用の小さなファイルを書く（書き込みテスト）。
 * 成功すると lessons/_smoke/ping.md が repo に作成される。
 */
function smokeTestGithubPut() {
  const path = 'lessons/_smoke/ping.md';
  const content = '# smoke ping\n\n生成日時: ' + new Date().toISOString() + '\n';
  const result = putFile_({
    path: path,
    content: content,
    message: 'smoke: meet-transcript-pipeline 疎通確認'
  });
  Logger.log('[SmokeTest] github put = ' + JSON.stringify(result));
  return result;
}
