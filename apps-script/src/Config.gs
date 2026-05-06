/**
 * Config.gs
 * Script Properties からの設定読み込みと検証。
 * 必須キーが欠けていたら起動時に例外で落とす。
 */

// 既定値（Script Properties で上書き可）
const DEFAULTS_ = {
  GCP_PROJECT_ID: '',
  GCP_PROJECT_NUMBER: '',
  VERTEX_LOCATION: 'asia-northeast1',
  VERTEX_MODEL: 'gemini-2.5-flash',
  GITHUB_OWNER: '',
  GITHUB_REPO: '',
  GITHUB_BRANCH: 'main',
  SHEET_ID: '',
  LESSONS_PATH_PREFIX: 'lessons',
  NOTIFY_EMAIL: '',
  // 発言ログの話者名を置換するマップ（JSON 文字列）。Meet ホストの実名を一般名に置換するなどに使う。
  // 例: {"Yamada Taro":"教員"} で「Yamada Taro：…」を「教員：…」に変換
  SPEAKER_RENAME_MAP: '{}',
  // 発言行ごと除外する話者名（カンマ区切り）。空なら除外なし。
  SPEAKER_DROP_LIST: '',
  // ListWatcher が Drive で何時間以内の Transcript を対象にするか（既定 48h）
  LIST_LOOKBACK_HOURS: '48'
};

// 必須キー（GAS UI で必ず登録してもらうもの）
const REQUIRED_KEYS_ = [
  'GITHUB_PAT',
  'GCP_PROJECT_ID',
  'GITHUB_OWNER',
  'GITHUB_REPO',
  'SHEET_ID'
];

/**
 * Script Properties から値を取得。未設定なら既定値→null。
 */
function getProp_(key) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  if (v !== null && v !== '') return v;
  if (Object.prototype.hasOwnProperty.call(DEFAULTS_, key)) return DEFAULTS_[key];
  return null;
}

/**
 * 設定オブジェクトをまとめて返す。
 */
function getConfig_() {
  return {
    gcpProjectId: getProp_('GCP_PROJECT_ID'),
    gcpProjectNumber: getProp_('GCP_PROJECT_NUMBER'),
    vertexLocation: getProp_('VERTEX_LOCATION'),
    vertexModel: getProp_('VERTEX_MODEL'),
    githubOwner: getProp_('GITHUB_OWNER'),
    githubRepo: getProp_('GITHUB_REPO'),
    githubBranch: getProp_('GITHUB_BRANCH'),
    githubPat: getProp_('GITHUB_PAT'),
    sheetId: getProp_('SHEET_ID'),
    lessonsPathPrefix: getProp_('LESSONS_PATH_PREFIX'),
    notifyEmail: getProp_('NOTIFY_EMAIL'),
    speakerRenameMap: parseSpeakerRenameMap_(getProp_('SPEAKER_RENAME_MAP')),
    speakerDropList: parseCsvList_(getProp_('SPEAKER_DROP_LIST'))
  };
}

function parseSpeakerRenameMap_(s) {
  if (!s) return {};
  try {
    const m = JSON.parse(s);
    return (m && typeof m === 'object') ? m : {};
  } catch (e) {
    Logger.log('[Config] SPEAKER_RENAME_MAP の JSON が不正: ' + s);
    return {};
  }
}

function parseCsvList_(s) {
  if (!s) return [];
  return String(s).split(',').map(function (x) { return x.trim(); }).filter(function (x) { return x; });
}

/**
 * 必須キーが揃っているか確認。欠けていれば分かりやすいエラーで停止。
 */
function ensureConfig_() {
  const missing = [];
  REQUIRED_KEYS_.forEach(function (k) {
    const v = PropertiesService.getScriptProperties().getProperty(k);
    if (!v) missing.push(k);
  });
  if (missing.length > 0) {
    throw new Error(
      '[Config] 必須 Script Properties が未設定です: ' + missing.join(', ') +
      '\nGAS エディタの「プロジェクトの設定 > スクリプト プロパティ」から登録してください。'
    );
  }
  return getConfig_();
}
