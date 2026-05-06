/**
 * GithubClient.gs
 * GitHub Contents API でファイルを create/update する。
 * リポジトリ・ブランチは Config から（GITHUB_OWNER / GITHUB_REPO / GITHUB_BRANCH）。
 */

const GITHUB_API_ = 'https://api.github.com';

/**
 * params: { path, content (string), message }
 * 既存があれば PUT で更新（sha 必須）、無ければ新規作成。
 */
function putFile_(params) {
  const cfg = ensureConfig_();
  const url = GITHUB_API_ + '/repos/' + cfg.githubOwner + '/' + cfg.githubRepo +
    '/contents/' + encodePath_(params.path);

  const headers = {
    Authorization: 'Bearer ' + cfg.githubPat,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'meet-transcript-pipeline'
  };

  // 既存 sha 取得（404 なら新規）
  let sha = null;
  const getRes = UrlFetchApp.fetch(url + '?ref=' + encodeURIComponent(cfg.githubBranch), {
    method: 'get',
    headers: headers,
    muteHttpExceptions: true
  });
  const getCode = getRes.getResponseCode();
  if (getCode === 200) {
    sha = JSON.parse(getRes.getContentText()).sha;
  } else if (getCode !== 404) {
    throw new Error('[GitHub] GET 失敗 ' + getCode + ': ' + getRes.getContentText());
  }

  const body = {
    message: params.message || ('chore: update ' + params.path),
    content: Utilities.base64Encode(params.content, Utilities.Charset.UTF_8),
    branch: cfg.githubBranch
  };
  if (sha) body.sha = sha;

  const putRes = UrlFetchApp.fetch(url, {
    method: 'put',
    contentType: 'application/json',
    headers: headers,
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  const putCode = putRes.getResponseCode();
  const putText = putRes.getContentText();
  if (putCode < 200 || putCode >= 300) {
    throw new Error('[GitHub] PUT 失敗 ' + putCode + ': ' + putText);
  }
  return JSON.parse(putText);
}

/**
 * パスのスラッシュを保ったまま各セグメントだけエンコード。
 */
function encodePath_(p) {
  return String(p).split('/').map(encodeURIComponent).join('/');
}
