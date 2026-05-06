/**
 * Triggers.gs
 * 時間ベーストリガの設置／撤去。
 *  - runListWatcher: 10 分ごと
 */

const TRIGGER_FUNCS_ = ['runListWatcher'];

/**
 * 平常運用：runListWatcher を 10 分間隔で動かす。
 */
function installTriggers() {
  uninstallTriggers();
  ScriptApp.newTrigger('runListWatcher').timeBased().everyMinutes(10).create();
  Logger.log('[Triggers] 設置完了 (runListWatcher 10min)');
}

function uninstallTriggers() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    if (TRIGGER_FUNCS_.indexOf(t.getHandlerFunction()) >= 0) {
      ScriptApp.deleteTrigger(t);
    }
  });
  Logger.log('[Triggers] 既存トリガを撤去');
}
