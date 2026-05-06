# セットアップ手順

このドキュメントは、`meet-transcript-pipeline` を一から動かすまでの手順をまとめたものです。

---

## 0. 動作要件の確認

| 項目 | 必要要件 |
|------|----------|
| Google Workspace | Meet 自動録画＋自動文字起こしが可能な edition（Education Plus / Enterprise Standard 以上、または個別 SKU） |
| GCP | 課金アカウントが紐付け可能なプロジェクト（または新規作成） |
| GitHub | Markdown を蓄積する任意のリポジトリ（Public / Private 問わず） |
| ローカル | `gcloud` CLI、`clasp`（Node.js）、`git` |

---

## 1. GCP プロジェクトと API 有効化

```bash
# scripts/gcp-setup.sh が一連を一括実行する
./scripts/gcp-setup.sh my-meet-pipeline
```

中で実行している内容：

```bash
gcloud projects create my-meet-pipeline --name="Meet Transcript Pipeline"
# 課金アカウントの紐付けは GCP Console で手動
gcloud services enable \
  aiplatform.googleapis.com \
  meet.googleapis.com \
  docs.googleapis.com \
  drive.googleapis.com \
  sheets.googleapis.com \
  calendar-json.googleapis.com \
  script.googleapis.com \
  --project=my-meet-pipeline
```

最後にスクリプトが出力する `Project number` を控えておきます（GAS リンクで使用）。

---

## 2. GAS プロジェクト作成と clasp push

```bash
# clasp の準備
npm install -g @google/clasp
clasp login

# プロジェクト作成
cd apps-script
clasp create --type standalone --title "meet-transcript-pipeline" --rootDir .
# .clasp.json が生成される（このファイルは .gitignore 済み）

clasp push
```

すでにスクリプトを使っている場合は `clasp clone <scriptId>` で既存プロジェクトに接続できます。

---

## 3. GAS と GCP プロジェクトのリンク

GAS エディタを開き、以下を実行：

1. 左ペイン「プロジェクトの設定」を開く
2. 「Google Cloud Platform プロジェクト」セクションで「プロジェクトを変更」
3. 手順 1 で控えた **Project number** を入力 → 設定

これで `ScriptApp.getOAuthToken()` が GCP API（Vertex AI / Meet / Docs / Drive）を呼べるようになります。

---

## 4. GitHub fine-grained PAT 発行

GitHub の [Personal access tokens (Fine-grained)](https://github.com/settings/tokens?type=beta) で発行：

| 項目 | 値 |
|------|-----|
| Token name | 任意（例：`meet-transcript-pipeline`） |
| Expiration | 90 日〜1 年（運用ポリシーに合わせて） |
| Resource owner | あなた（または組織） |
| Repository access | **Only select repositories** → 出力先リポジトリのみ |
| Repository permissions | **Contents: Read and write** のみ（他は付与しない） |

生成されたトークンは画面表示中に控えておきます（再表示不可）。

---

## 5. bootstrapNewSheet で初期化

GAS エディタで関数セレクタから `bootstrapNewSheet` を選んで「実行」。

- Drive 直下に「Meet Transcript Pipeline - リスト」というスプレッドシートが作成される
- 「リスト」タブに `MeetURL / MeetCode / Meeting Name` のヘッダ＋サンプル 1 行
- 「処理済」タブに 6 列のヘッダ
- Script Properties の `SHEET_ID` に作成した SS の ID が自動セット

ログにスプレッドシートの URL が出るので開いて中身を確認してください。

---

## 6. リストに会議を追加

「リスト」タブに、文字起こし対象にしたい Meet の URL を 1 行ずつ追加します。

| MeetURL | MeetCode | Meeting Name |
|---|---|---|
| `https://meet.google.com/abc-defg-hij` | `abc-defg-hij`（空でも自動抽出） | 例：週次定例 |

サンプルは [examples/list-sample.csv](../examples/list-sample.csv) を参照。

---

## 7. Script Properties を設定

GAS エディタ → 「プロジェクトの設定 > スクリプト プロパティ」から登録：

| キー | 必須 | 既定値 | 説明 |
|------|:---:|--------|------|
| `GITHUB_PAT` | 必須 | — | 手順 4 で発行した PAT |
| `GCP_PROJECT_ID` | 必須 | — | 手順 1 で作成した GCP プロジェクト ID |
| `GITHUB_OWNER` | 必須 | — | リポジトリ所有者（個人 or 組織） |
| `GITHUB_REPO` | 必須 | — | 出力先リポジトリ名 |
| `SHEET_ID` | 必須 | — | 手順 5 で自動セット済 |
| `GCP_PROJECT_NUMBER` | 任意 | — | GAS リンク用 |
| `VERTEX_LOCATION` | 任意 | `asia-northeast1` | Vertex AI のリージョン |
| `VERTEX_MODEL` | 任意 | `gemini-2.5-flash` | 既定モデル |
| `GITHUB_BRANCH` | 任意 | `main` | push 先ブランチ |
| `LESSONS_PATH_PREFIX` | 任意 | `lessons` | リポジトリ内の出力ルート |
| `NOTIFY_EMAIL` | 任意 | （空） | 失敗通知先（空なら通知なし） |
| `SPEAKER_RENAME_MAP` | 任意 | `{}` | 話者名置換 JSON。例 `{"Yamada Taro":"教員"}` |
| `SPEAKER_DROP_LIST` | 任意 | （空） | 行ごと除外する話者名のカンマ区切り |
| `LIST_LOOKBACK_HOURS` | 任意 | `48` | 何時間前までの Doc を対象にするか |

---

## 8. installTriggers でトリガ設置

GAS エディタで関数セレクタから `installTriggers` を実行。
これで 10 分ごとに `runListWatcher` が動き、リストの全 MeetCode について新しい Transcript Doc を拾って処理します。

撤去するときは `uninstallTriggers` を実行。

---

## 9. 疎通テスト（推奨順）

GAS エディタで関数セレクタから順に実行してログを確認します。

| 関数 | 確認内容 |
|------|----------|
| `smokeTestConfig` | Script Properties が正しく読めているか（PAT は伏字表示） |
| `smokeTestMeetSpace` | Meet API で space を作れるか |
| `smokeTestVertex` | Vertex AI で整形が走るか（ダミー入力） |
| `smokeTestGithubPut` | GitHub に書き込めるか |
| `smokeTestListWatcher` | パイプライン全体を 1 度手動キック |

---

## 10. トラブルシュート

| 症状 | 確認 | 対処 |
|------|------|------|
| Markdown が出ない | 「処理済」タブに該当 doc_id が無いか | `runListWatcher` を手動実行、ログ確認 |
| Vertex で 404 | モデル名／リージョンの組み合わせ | `VERTEX_MODEL` を見直す（例: `gemini-2.5-flash`） |
| Vertex で 429 | クォータ超過 | 自動再試行（指数バックオフ最大 4 回）でも回復しない場合は GCP 側のクォータを引き上げる |
| GitHub 401/403 | PAT の期限切れ／権限不足 | PAT を再発行し `GITHUB_PAT` を更新 |
| Doc が見つからない | Drive 検索の対象期間外 | `LIST_LOOKBACK_HOURS` を伸ばす、`smokeTestDriveListDocs` で実態確認 |
| SmartNotes 誤検出 | 名前先頭にゼロ幅スペースが入る AI 要約 Doc | コード側で除外済（`/^[​-‍﻿]/.test(n)`）。残る場合は名前パターンを再確認 |
| 整形品質が悪い | プロンプト or モデル | `VERTEX_MODEL` を `gemini-2.5-pro` に切替（コスト増） |
| 実行 6 分制限に引っかかる | 過去分の一括処理 | `runBackfillSmall` / `runBackfillFull` で分割実行 |

詳細な検出ロジックや AI 整形仕様は [SPEC.md](SPEC.md) を参照してください。
