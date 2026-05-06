---
title: meet-transcript-pipeline 仕様書
version: 1.0
tags: [meet, gas, vertex-ai, github, spec]
status: production
---

# meet-transcript-pipeline 仕様書

## 1. 概要

Google Meet の会議・授業録画から自動生成される Transcript Doc を、人手を介さずに **整形 → Markdown 化 → GitHub 同期** まで一気通貫で行うシステム。

### 1.1 目的

- 会議・授業の記録を体系的に蓄積し、振り返り・引き継ぎ・教材化に活用する
- 個人情報を含む音声・文字起こしを **テナント配下の GCP（Vertex AI）** で処理し、Google AI Studio などの個人 API キー経路を排除する

### 1.2 利用者のアクション

**「リスト」シートに登録された Meet URL を開いて参加するだけ**。
それ以外の操作は不要（システムが自動検出・自動処理）。

## 2. アーキテクチャ

```
[Google Sheets: リストタブ]            [Meet 会議]
   ┌───────────────────┐              ┌──────────────┐
   │ MeetURL           │   ←参加→      │ ホスト       │
   │ MeetCode          │              │ 録画 ON       │
   │ Meeting Name      │              │ 文字起こし ON │
   └───────────────────┘              └──────┬───────┘
                                             │ 退出
                                             ▼
                              [Google Drive: ホストの Drive]
                              ・録画 MP4
                              ・Transcript Doc
                                  ＜会議コード＞ (YYYY-MM-DD HH:mm GMT+9) - Transcript
                                             │
                          ┌──────────────────┘
                          │ 10 分間隔 trigger
                          ▼
                  [GAS: runListWatcher]
                  ┌───────────────────────┐
                  │ 1. リスト全行を取得    │
                  │ 2. 各 MeetCode で      │
                  │    Drive 検索          │
                  │ 3. 「処理済」と差分    │
                  │ 4. 新規 Doc を処理     │
                  └────┬────────┬─────────┘
                       │        │
                       ▼        ▼
              [Docs API]   [Vertex AI]
              transcript   gemini-2.5-flash
              本文取得     asia-northeast1
                          整形＋要約
                                │
                                ▼
                  [GitHub: <YOUR_GITHUB_USER>/<YOUR_REPO>]
                  lessons/YYYY/MM/
                  YYYY-MM-DD_HHMM_<会議名>.md
                                │
                                ▼
                  [ローカル: 任意のクローン先]
                  git pull で同期
                                │
                                ▼
                  [Obsidian / VS Code 等で閲覧・編集]
```

## 3. 入出力仕様

### 3.1 入力：「リスト」タブ

| 列 | 名称 | 例 | 必須 |
|----|------|-----|------|
| A | MeetURL | `https://meet.google.com/abc-defg-hij` | ◯ |
| B | MeetCode | `abc-defg-hij` | ◯ |
| C | Meeting Name | `週次定例` | ◯ |

* MeetCode が空でも MeetURL から自動抽出する。

### 3.2 出力：GitHub `<YOUR_GITHUB_USER>/<YOUR_REPO>` の指定ブランチ

```
<LESSONS_PATH_PREFIX>/
└── YYYY/
    └── MM/
        └── YYYY-MM-DD_HHMM_<MeetingName>.md
```

#### Markdown フォーマット

```markdown
---
title: 週次定例
date: 2026-01-15
course: 週次定例
attendees: []
meet_url: https://meet.google.com/abc-defg-hij
transcript_doc: 1AbC...
tags: [lesson, meet]
---

## 要約
（300〜500 字）

## 決定事項
- ...

## アクション
- ...

## 用語
- ...

## 発言ログ
**話者A**：...
**話者B**：...
```

### 3.3 状態保持：「処理済」タブ（自動生成）

| 列 | 名称 | 説明 |
|----|------|------|
| A | doc_id | 処理した Transcript Doc の ID |
| B | meet_code | 対応する会議コード |
| C | meeting_name | 会議名 |
| D | processed_at | 処理時刻 |
| E | output_path | GitHub の出力パス |
| F | doc_name | Drive 上の Doc 名 |

* 同じ doc_id は二度処理されない（idempotency）。

## 4. モジュール構成

`apps-script/` 配下：

| ファイル | 責務 |
|----------|------|
| `appsscript.json` | OAuth スコープ宣言、ランタイム |
| `src/Bootstrap.gs` | 初回セットアップ：スプレッドシート自動生成 |
| `src/Config.gs` | Script Properties 読み込み、既定値、必須キー検証 |
| `src/ListWatcher.gs` | **メインエントリ**：リスト駆動の監視・処理／Backfill |
| `src/Pipeline.gs` | 整形ロジックの共有ヘルパ（話者ルール、マージ、slug、日付） |
| `src/Transcript.gs` | Docs API で transcript Doc を発話配列化 |
| `src/MeetSpaceClient.gs` | Meet REST API v2（spaces.create 等） |
| `src/DriveSearch.gs` | Drive 検索フォールバック |
| `src/VertexClient.gs` | Vertex AI 呼び出し、AI Studio 禁止ガード |
| `src/MarkdownRenderer.gs` | front-matter + 各セクション組み立て |
| `src/GithubClient.gs` | Contents API 経由で push |
| `src/Triggers.gs` | 時間トリガの設置／撤去 |
| `src/SmokeTest.gs` | GAS UI から実行する単体・診断ヘルパー群 |

## 5. 設定項目（Script Properties）

| キー | 既定値 | 説明 | 必須 |
|------|--------|------|:---:|
| `GITHUB_PAT` | （なし） | fine-grained PAT、Contents: Read and Write | ◯ |
| `GCP_PROJECT_ID` | （なし） | Vertex AI を呼ぶ GCP プロジェクト | ◯ |
| `GITHUB_OWNER` | （なし） | リポジトリ所有者 | ◯ |
| `GITHUB_REPO` | （なし） | リポジトリ名 | ◯ |
| `SHEET_ID` | （なし、bootstrapNewSheet で自動セット） | リスト・処理済タブのある SS | ◯ |
| `GCP_PROJECT_NUMBER` | （空） | GAS リンク用 | |
| `VERTEX_LOCATION` | `asia-northeast1` | Vertex のリージョン | |
| `VERTEX_MODEL` | `gemini-2.5-flash` | 既定モデル | |
| `GITHUB_BRANCH` | `main` | ブランチ | |
| `LESSONS_PATH_PREFIX` | `lessons` | 出力ルート | |
| `NOTIFY_EMAIL` | （空） | 失敗通知先メール（空なら未通知） | |
| `SPEAKER_RENAME_MAP` | `{}` | 話者名置換 JSON | |
| `SPEAKER_DROP_LIST` | （空） | 行ごと除外する話者名のカンマ区切り | |
| `LIST_LOOKBACK_HOURS` | `48` | 何時間前までの Doc を対象にするか | |

## 6. 自動トリガ

`installTriggers()` 実行時に設置されるもの：

| 関数 | 間隔 | 役割 |
|------|------|------|
| `runListWatcher` | 10 分 | リスト全件をスキャン → 新 Doc を処理 |

## 7. 検出ロジック

### 7.1 Drive 検索クエリ

```
mimeType='application/vnd.google-apps.document'
AND name contains '<MeetCode>'
AND name contains 'Transcript'
AND modifiedTime > <since>
AND trashed = false
```

### 7.2 候補絞り込み（API 結果のフィルタ）

1. ファイル名先頭にゼロ幅スペース（U+200B 等）が無い → SmartNotes 派生 Doc を除外
2. ファイル名末尾が `Transcript` で完全終了
3. ファイル名先頭が `<MeetCode>` で始まる

### 7.3 採用ルール

- 上記を満たす Doc のうち、`「処理済」タブ` に未登録のものを **すべて** 処理対象に。
- 同一 MeetCode で同日に複数会議が行われた場合も別 Doc として個別処理（HHMM で衝突回避）。

## 8. AI 整形仕様

### 8.1 モデル

- 既定：`gemini-2.5-flash`（asia-northeast1 / Tokyo）
- 長尺フォールバック：同じく `gemini-2.5-flash`（コスト最適化）
- thinking はオフ（`thinkingBudget: 0`）

### 8.2 入力

```js
utterances: [{ speaker: string, time: string, text: string }]
meta: { title, date, course, attendees, meet_url, transcript_doc, glossary }
```

### 8.3 出力（JSON 厳格スキーマ）

```json
{
  "cleaned_dialogue": [{"speaker": "話者A", "text": "..."}],
  "summary": "...",
  "decisions": ["..."],
  "actions": ["..."],
  "glossary": ["..."]
}
```

### 8.4 プロンプト方針

- 役割：日本語の会議・授業議事録の整形者
- 厳守：事実を歪めない／発言者を捏造しない／不明は空欄
- フィラー（「えー」「あの」）と明らかな誤認識を整える
- 話者ラベルは元の表記を尊重（ただし `SPEAKER_RENAME_MAP` 適用後）

### 8.5 セキュリティガード

- `assertNotAiStudio_()` で `generativelanguage.googleapis.com` を呼ぼうとすると例外
- すべての Vertex 呼び出しはこのガードを通過

## 9. 認証・認可

### 9.1 OAuth スコープ（appsscript.json）

| スコープ | 用途 |
|----------|------|
| `spreadsheets` | リスト読取／処理済タブ書込 |
| `drive` `drive.readonly` | Transcript Doc 探索・取得 |
| `documents.readonly` | Doc 本文の構造取得 |
| `script.external_request` | UrlFetchApp |
| `script.scriptapp` | トリガ操作 |
| `script.send_mail` | 失敗通知 |
| `cloud-platform` | Vertex AI |
| `meetings.space.created` `meetings.space.settings` `meetings.space.readonly` | Meet REST API |

### 9.2 GitHub PAT

- fine-grained
- Resource owner: あなた（または組織）
- Repository: 出力先リポジトリのみ
- Permission: Contents: Read and write

## 10. 運用

### 10.1 セットアップ済の前提

- GCP プロジェクトに Vertex AI / Drive / Docs / Sheets / Calendar / Meet API 有効化済
- GAS プロジェクトと GCP プロジェクトをリンク済
- Script Properties に必須キーを登録済
- `installTriggers()` 実行済（runListWatcher 10 分間隔）
- 「リスト」タブに対象会議が登録済

### 10.2 平常運用

1. 利用者が「リスト」タブの URL を開いて Meet に参加
2. ドメインポリシーで自動的に録画＋文字起こしが開始
3. 退出後、Drive のホスト Drive に Transcript Doc が生成される（5〜15 分）
4. 次の 10 分トリガで `runListWatcher` が拾う
5. Vertex 整形 → Markdown 化 → GitHub push
6. 「処理済」タブに 1 行追記
7. ローカルや別の閲覧環境は git pull で取得して参照

### 10.3 ドメインポリシー前提

Workspace で「会話開始で **録画自動 ON**、同時に **文字起こし自動 ON**」が運用されている場合、退出後にホストの Drive に Transcript Doc が生成されます。

`spaces.create` で API から ON にしようとすると `updateAutoTranscriptionGeneration is not available to the user` エラーになるケースがありますが、ドメイン既定で ON になる運用なら API 設定は不要です（コードはこのケースに自動フォールバック）。

### 10.4 障害時の対応

| 症状 | 確認 | 対処 |
|------|------|------|
| Markdown が出ない | 「処理済」タブに該当 doc_id がない | `runListWatcher` を手動実行、ログ確認 |
| Vertex で 404 | モデル名／リージョン | Script Properties の `VERTEX_MODEL` 見直し |
| GitHub 401/403 | PAT 期限切れ／権限不足 | PAT 再発行＋Script Properties 更新 |
| Doc が見つからない | Drive 検索条件外 | `LIST_LOOKBACK_HOURS` を伸ばす、`smokeTestDriveListDocs` で実態確認 |
| SmartNotes 誤検出 | ファイル名先頭の制御文字を除外しているか | 該当 Doc のバイト先頭をチェック、コード側のフィルタ更新 |
| 整形品質が悪い | プロンプト or モデル | `VERTEX_MODEL` を `gemini-2.5-pro` に切替（コスト増） |

### 10.5 診断ヘルパー（GAS UI から実行）

| 関数 | 用途 |
|------|------|
| `smokeTestConfig` | Config の値確認（PAT は伏字） |
| `smokeTestMeetSpace` | Meet space 作成疎通 |
| `smokeTestVertex` | Vertex 整形疎通（ダミー入力） |
| `smokeTestGithubPut` | GitHub 書込疎通 |
| `smokeTestLookupTranscript` | Meet API での transcript 探索（spaceName 引数） |
| `smokeTestDriveListDocs` | 時刻周辺の Doc 一覧（フィルタなし、endAt 引数） |
| `smokeTestDriveFileName` | 指定 doc_id のファイル名取得（docId 引数） |
| `smokeTestListWatcher` | 本番ロジックの手動キック |

## 11. コスト

### 11.1 単価

- gemini-2.5-flash（asia-northeast1）：入力 $0.075 / 1M tok、出力 $0.30 / 1M tok
- 他の API（GAS / Drive / Sheets / Meet / GitHub）：すべて無料枠内

### 11.2 試算

| シナリオ | 単価 |
|----------|------|
| 50 分授業 | 約 0.7 円 |
| 90 分会議 | 約 1.5 円 |

* 例：50 分授業 4 コマ ＋ 30 分会議 2 本 ＝ 6 セッション/日 × 22 日 ＝ 132 件/月 → **約 100〜200 円/月**

## 12. 既知の制約

- **Meet API の transcript 即時反映なし**：会議終了後 5〜30 分は Meet API の `conferenceRecords` に反映されない場合がある → Drive 検索フォールバックで吸収
- **GAS 1 回の実行 6 分制限**：超大量の Doc を一度に処理する場合は分割実行が必要（Backfill 機能で対応）
- **iCloud と `.git` の干渉**：iCloud 同期フォルダ配下に `.git` を置くと壊れる事例あり → 発生時はリポジトリを iCloud 外に置き、シンボリックリンクで見せる構成に切替
- **ファイル名の slug**：日本語タイトルの一部記号は除去される（`slugify_`）

## 13. 今後の拡張余地

| 案 | 概要 |
|----|------|
| **SmartNotes 取り込み** | Meet が自動生成する AI 要約 Doc を別ファイルとして保存 |
| **Pub/Sub 連携** | Workspace Events API で「Transcript 生成」イベントを Pub/Sub 受信 → 即時処理 |
| **辞書拡張** | 「リスト」タブに固有名詞列を追加し Vertex プロンプトに注入 |
| **複数視点要約** | 同じ transcript から複数種類の Markdown（議事用／公開用など）を生成 |
| **失敗の自動再試行** | 一定回数までバックオフ再実行 |
| **ダッシュボード** | 「処理済」タブから集計シートを自動生成 |

## 14. 関連ドキュメント

- [README.md](../README.md) — 概要とクイックスタート
- [SETUP.md](SETUP.md) — 詳細セットアップ手順
- [architecture.md](architecture.md) — アーキテクチャ図とデータフロー
