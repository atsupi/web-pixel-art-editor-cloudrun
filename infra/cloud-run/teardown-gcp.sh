#!/usr/bin/env bash
set -euo pipefail

: "${PROJECT_ID:?PROJECT_ID is required}"

REGION="${REGION:-asia-northeast1}"
SERVICE_NAME="${SERVICE_NAME:-web-pixel-art-editor}"
AR_REPO="${AR_REPO:-pixel-art-app}"
BUCKET_NAME="${BUCKET_NAME:-${PROJECT_ID}-pixel-art-data}"
WIF_POOL_ID="${WIF_POOL_ID:-github-actions-pool}"
RUNTIME_SA_NAME="${RUNTIME_SA_NAME:-pixel-art-runtime}"
DEPLOYER_SA_NAME="${DEPLOYER_SA_NAME:-pixel-art-deployer}"
SECRET_NAME="${SECRET_NAME:-openai-api-key}"

DELETE_INFRA="${DELETE_INFRA:-0}"
DELETE_DATA="${DELETE_DATA:-0}"

RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
DEPLOYER_SA="${DEPLOYER_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

echo "=== 1. Delete Cloud Run service (if present) ==="
gcloud run services delete "$SERVICE_NAME" \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --quiet || true

if [[ "$DELETE_INFRA" == "1" ]]; then
  echo "=== 2. Delete Artifact Registry, WIF pool, Service Accounts & Secret ==="
  gcloud artifacts repositories delete "$AR_REPO" \
    --project="$PROJECT_ID" \
    --location="$REGION" \
    --quiet || true

  gcloud iam workload-identity-pools delete "$WIF_POOL_ID" \
    --project="$PROJECT_ID" \
    --location="global" \
    --quiet || true

  gcloud secrets delete "$SECRET_NAME" \
    --project="$PROJECT_ID" \
    --quiet || true

  gcloud iam service-accounts delete "$DEPLOYER_SA" \
    --project="$PROJECT_ID" \
    --quiet || true

  gcloud iam service-accounts delete "$RUNTIME_SA" \
    --project="$PROJECT_ID" \
    --quiet || true
else
  echo "Skipped infra deletion (set DELETE_INFRA=1 to remove AR/WIF/SA/Secret)."
fi

if [[ "$DELETE_DATA" == "1" ]]; then
  echo "=== 3. Delete GCS bucket & all object versions ==="
  gcloud storage rm --recursive --all-versions "gs://${BUCKET_NAME}/**" || true
  gcloud storage buckets delete "gs://${BUCKET_NAME}" \
    --project="$PROJECT_ID" \
    --quiet || true
else
  echo "Preserved GCS bucket gs://${BUCKET_NAME} (set DELETE_DATA=1 to delete data)."
fi
