# アーキテクチャとデータフロー

`meet-transcript-pipeline` は、Google Workspace の Meet 自動文字起こしを起点に、Apps Script だけで動く軽量パイプラインです。新規インフラを建てず、既存の Workspace + GCP + GitHub の組み合わせで完結します。

---

## 1. 全体構成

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

---

## 2. 各コンポーネントの役割

| コンポーネント | 役割 |
|----------------|------|
| Google Sheets「リスト」タブ | 監視対象の Meet を一覧化（人間が編集する唯一の場所） |
| Google Meet | 録画＋文字起こしを Workspace ドメイン側ポリシーで自動 ON |
| Google Drive | Meet 退出後、ホストの Drive に Transcript Doc が自動生成される |
| Apps Script `runListWatcher` | 10 分ごとに Drive を巡回して新しい Transcript Doc を発見 |
| Google Docs API | Transcript Doc の本文を構造化 JSON で取得 |
| Vertex AI Gemini | 文字起こしを整形＋要約。出力は JSON スキーマ厳格 |
| GitHub Contents API | 整形済み Markdown をリポジトリに直接 push |

---

## 3. 検出ロジック（Drive 検索）

### 3.1 検索クエリ

```
mimeType='application/vnd.google-apps.document'
AND name contains '<MeetCode>'
AND name contains 'Transcript'
AND modifiedTime > <since>
AND trashed = false
```

`<since>` は `Date.now() - LIST_LOOKBACK_HOURS * 3600 * 1000`（既定 48 時間）。

### 3.2 候補絞り込み（API 結果のフィルタ）

Drive API はファイル名の中間一致を返してくるため、結果側でさらに絞り込みます。

1. ファイル名先頭にゼロ幅スペース（U+200B 等）が無い → SmartNotes 派生 Doc を除外
2. ファイル名末尾が `Transcript` で完全終了 → SmartNotes（末尾に余計な文字が付く）を除外
3. ファイル名先頭が `<MeetCode>` で始まる → 別の会議の Doc を除外

### 3.3 採用ルール

- 上記を満たす Doc のうち、`「処理済」タブ` に未登録のものを **すべて** 処理対象に。
- 同一 MeetCode で同日に複数会議が行われた場合も別 Doc として個別処理（HHMM で衝突回避）。

---

## 4. データの流れ

| ステップ | 入力 | 処理 | 出力 |
|---------|------|------|------|
| 1 | リストタブ | `readListRows_` | `[{meetUrl, meetCode, meetingName}]` |
| 2 | meetCode + since | `findNewTranscriptDocsForCode_` | Drive 上の候補 Doc 配列 |
| 3 | docId | `fetchTranscriptText_`（Docs API） | `[{speaker, time, text}]` |
| 4 | utterances | `applySpeakerRules_` + `mergeConsecutiveSpeakers_` | 整理済み発話配列 |
| 5 | 整理済み発話 + meta | `cleanAndSummarize_`（Vertex AI） | `{cleaned_dialogue, summary, decisions, actions, glossary}` |
| 6 | meta + vertex 結果 | `renderMarkdown_` | Markdown 文字列 |
| 7 | Markdown + path | `putFile_`（GitHub Contents API） | コミット成功 |
| 8 | doc + item + path | `markProcessed_` | 「処理済」タブに追記 |

---

## 5. なぜこの設計か（Why）

- **既存 Workspace の自動文字起こしに乗る**：Speech-to-Text を別途使うより安く確実。
- **Vertex AI（aiplatform.googleapis.com）に限定**：Google AI Studio（個人 API キー経路）への流出を `assertNotAiStudio_()` で物理的に禁止。組織の GCP テナント配下に閉じる。
- **GitHub 蓄積**：Drive にしか Markdown が無いと、別端末や他のツール（Obsidian、VS Code など）で扱いにくい。Git で版管理できると、後から検索・差分・教材化のすべてが楽になる。
- **シート 1 枚で運用**：認証・設定・状態管理を Apps Script Properties + Spreadsheet に閉じることで、追加インフラ（Cloud Run / Functions / DB）が一切不要。

---

## 6. 関連ドキュメント

- [README.md](../README.md) — 概要とクイックスタート
- [SETUP.md](SETUP.md) — セットアップ手順
- [SPEC.md](SPEC.md) — 仕様書（詳細）
