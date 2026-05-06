#!/usr/bin/env bash
# GCP プロジェクトを作成し、本パイプラインに必要な API を一括有効化する。
#
# Usage:
#   ./scripts/gcp-setup.sh [PROJECT_ID]
#
# PROJECT_ID 省略時は "meet-transcript-pipeline" を使う。
# 課金アカウントのリンクは GCP Console の手動操作が必要（スクリプト後に実行）。

set -euo pipefail

PROJECT_ID="${1:-meet-transcript-pipeline}"

gcloud projects create "$PROJECT_ID" --name="Meet Transcript Pipeline" || true

echo ""
echo "次の手順："
echo "1. GCP Console で課金アカウントをこのプロジェクトに紐付けてください："
echo "   https://console.cloud.google.com/billing/linkedaccount?project=$PROJECT_ID"
echo ""
echo "API を有効化します..."

gcloud services enable \
  aiplatform.googleapis.com \
  meet.googleapis.com \
  docs.googleapis.com \
  drive.googleapis.com \
  sheets.googleapis.com \
  calendar-json.googleapis.com \
  script.googleapis.com \
  --project="$PROJECT_ID"

echo ""
echo "Project number: $(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
echo "（GAS の「プロジェクトの設定 > Google Cloud Platform プロジェクト」に上記番号を入力してリンクします）"
