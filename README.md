# meet-transcript-pipeline

> Google Meet の文字起こしを Vertex AI で整形して GitHub に Markdown として蓄積する Apps Script パイプライン

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

会議や授業の Meet 録画から自動生成される Transcript Doc を、Vertex AI Gemini で整形・要約して、GitHub リポジトリに `lessons/YYYY/MM/YYYY-MM-DD_HHMM_<会議名>.md` として自動 push します。

利用者は **「リスト」シートに登録した Meet URL を開くだけ**。あとは全自動で Markdown が蓄積されていきます。

## 主な特徴

- **手放し運用**：「リスト」シートに会議を登録 → URL を開く → あとは何もしない。10 分ごとの GAS トリガが Drive を巡回して新しい Transcript Doc を拾います。
- **Vertex AI 整形**：`asia-northeast1` の `gemini-2.5-flash` で整形・要約。フィラー除去、JSON スキーマ厳格出力、長尺は自動チャンク分割。
- **Markdown 出力**：YAML front-matter ＋「要約／決定事項／アクション／用語／発言ログ」のセクション構造。Obsidian 等のノートアプリで即読み取り可能。
- **GitHub 同期**：Contents API で直接 push。Pull Request やローカル Git pull でどのデバイスからでも参照できる蓄積場所に。
- **個人情報保護**：Google AI Studio（個人 API キー経路）を `assertNotAiStudio_()` で禁止。Vertex AI（学校／組織テナント配下の GCP）のみを使う設計。
- **低コスト**：gemini-2.5-flash で月数百円規模（132 セッション/月想定で約 100〜200 円）。

## 動作要件

- **Google Workspace**：Meet 自動録画＋自動文字起こしが可能な edition（Education Plus / Enterprise Standard 以上、または個別 SKU）
- **Vertex AI**：GCP プロジェクトで `aiplatform.googleapis.com` を有効化、リージョンは `asia-northeast1` 推奨
- **Apps Script**：V8 ランタイム（GAS の標準）。`clasp` でローカル開発推奨
- **GitHub**：Contents API で push する fine-grained PAT（対象 repo に Contents: Read and Write）

## クイックスタート

1. **clone**
   ```bash
   git clone https://github.com/<YOUR_GITHUB_USER>/meet-transcript-pipeline.git
   cd meet-transcript-pipeline
   ```

2. **GCP プロジェクト準備**
   ```bash
   ./scripts/gcp-setup.sh my-meet-pipeline
   ```
   課金アカウントを紐付けたあと、GAS と GCP プロジェクトをリンクします。

3. **GAS プロジェクトを作成し clasp push**
   ```bash
   cd apps-script
   cp .clasp.json.example .clasp.json   # scriptId を埋める
   clasp push
   ```

4. **`bootstrapNewSheet` 実行**
   GAS エディタで関数セレクタから `bootstrapNewSheet` を実行。
   - 新しいスプレッドシートが自動生成され、「リスト」「処理済」タブができる
   - Script Properties に `SHEET_ID` が自動セットされる

5. **Script Properties を埋めてトリガを設置**
   - 必須: `GITHUB_PAT` `GCP_PROJECT_ID` `GITHUB_OWNER` `GITHUB_REPO`（`SHEET_ID` は手順 4 で自動）
   - GAS エディタで `installTriggers` を実行 → 10 分間隔で `runListWatcher` が回る

詳細は [docs/SETUP.md](docs/SETUP.md) を参照してください。

## アーキテクチャ概要

```
[Sheets「リスト」タブ]   ←参加→   [Meet 会議 / 録画＋文字起こし ON]
                                              │
                                              ▼
                              [Drive: Transcript Doc 生成]
                                              │
                                10 分トリガ (runListWatcher)
                                              │
                                              ▼
                          [Docs API] → [Vertex AI 整形] → [Markdown]
                                              │
                                              ▼
                       [GitHub: lessons/YYYY/MM/YYYY-MM-DD_HHMM_*.md]
```

詳細は [docs/architecture.md](docs/architecture.md) と [docs/SPEC.md](docs/SPEC.md) を参照してください。

## ライセンス

[MIT License](LICENSE)

## コントリビューション

Issue や Pull Request を歓迎します。教育現場・社内会議など、現場の使い方に応じたカスタマイズや改善案があればぜひ共有してください。
