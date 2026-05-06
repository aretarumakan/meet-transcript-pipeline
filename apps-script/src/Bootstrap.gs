/**
 * Bootstrap.gs
 * 初回セットアップ用：新規スプレッドシートを自動作成し、
 * 「リスト」「処理済」タブを生成、Script Properties の SHEET_ID を自動セットする。
 *
 * GAS UI の関数セレクタから `bootstrapNewSheet` を 1 回実行すればよい。
 */

const BOOTSTRAP_LIST_TAB_ = 'リスト';
const BOOTSTRAP_PROCESSED_TAB_ = '処理済';

/**
 * 新規スプレッドシートを作成し、リスト/処理済タブを準備する。
 *
 * 実行後の確認：
 *  - 自分の Google Drive 直下に「Meet Transcript Pipeline - リスト」が作成されている
 *  - GAS の「プロジェクトの設定 > スクリプト プロパティ」に SHEET_ID が入っている
 */
function bootstrapNewSheet() {
  const ss = SpreadsheetApp.create('Meet Transcript Pipeline - リスト');

  // 「リスト」タブ：Meet URL / コード / 会議名
  const list = ss.getActiveSheet();
  list.setName(BOOTSTRAP_LIST_TAB_);
  list.getRange(1, 1, 1, 3).setValues([['MeetURL', 'MeetCode', 'Meeting Name']]);
  list.setFrozenRows(1);
  list.getRange(2, 1, 1, 3).setValues([[
    'https://meet.google.com/xxx-yyyy-zzz',
    'xxx-yyyy-zzz',
    'サンプル会議'
  ]]);

  // 「処理済」タブ：処理済 Doc を記録
  const log = ss.insertSheet(BOOTSTRAP_PROCESSED_TAB_);
  log.getRange(1, 1, 1, 6).setValues([[
    'doc_id', 'meet_code', 'meeting_name', 'processed_at', 'output_path', 'doc_name'
  ]]);
  log.setFrozenRows(1);

  // Script Properties に SHEET_ID 自動登録
  PropertiesService.getScriptProperties().setProperty('SHEET_ID', ss.getId());

  Logger.log('[Bootstrap] 作成完了: ' + ss.getUrl());
  Logger.log('[Bootstrap] SHEET_ID を Script Properties に登録しました: ' + ss.getId());
  Logger.log('[Bootstrap] このあと GITHUB_PAT / GCP_PROJECT_ID / GITHUB_OWNER / GITHUB_REPO を Script Properties に追加してください。');
  return ss.getUrl();
}
