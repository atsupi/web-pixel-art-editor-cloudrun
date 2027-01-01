#!/usr/bin/env bash
set -euo pipefail

: "${PROJECT_ID:?PROJECT_ID is required (e.g. export PROJECT_ID=my-gcp-project)}"
: "${GITHUB_REPO:?GITHUB_REPO is required (e.g. export GITHUB_REPO=atsupi/web-pixel-art-editor-cloudrun)}"

REGION="${REGION:-asia-northeast1}"
SERVICE_NAME="${SERVICE_NAME:-web-pixel-art-editor}"
AR_REPO="${AR_REPO:-pixel-art-app}"
BUCKET_NAME="${BUCKET_NAME:-${PROJECT_ID}-pixel-art-data}"
WIF_POOL_ID="${WIF_POOL_ID:-github-actions-pool}"
WIF_PROVIDER_ID="${WIF_PROVIDER_ID:-github-oidc}"
RUNTIME_SA_NAME="${RUNTIME_SA_NAME:-pixel-art-runtime}"
DEPLOYER_SA_NAME="${DEPLOYER_SA_NAME:-pixel-art-deployer}"
SECRET_NAME="${SECRET_NAME:-openai-api-key}"

RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"
DEPLOYER_SA="${DEPLOYER_SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"

LIFECYCLE_FILE="$(mktemp)"
CLEANUP_POLICY_FILE="$(mktemp)"
trap 'rm -f "$LIFECYCLE_FILE" "$CLEANUP_POLICY_FILE"' EXIT

echo "=== 1. Enable required Google Cloud APIs ==="
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  secretmanager.googleapis.com \
  storage.googleapis.com \
  --project="$PROJECT_ID"

echo "=== 2. Create Artifact Registry repository & cleanup policy ==="
if ! gcloud artifacts repositories describe "$AR_REPO" \
  --project="$PROJECT_ID" --location="$REGION" >/dev/null 2>&1; then
  gcloud artifacts repositories create "$AR_REPO" \
    --project="$PROJECT_ID" \
    --location="$REGION" \
    --repository-format=docker \
    --description="Container images for ${SERVICE_NAME}"
fi

cat <<'EOF' > "$CLEANUP_POLICY_FILE"
[
  {
    "name": "delete-old-images",
    "action": { "type": "Delete" },
    "condition": { "tagState": "ANY", "olderThan": "1209600s" }
  },
  {
    "name": "keep-latest-5",
    "action": { "type": "Keep" },
    "mostRecentVersions": { "keepCount": 5 }
  }
]
EOF

gcloud artifacts repositories set-cleanup-policies "$AR_REPO" \
  --project="$PROJECT_ID" \
  --location="$REGION" \
  --policy="$CLEANUP_POLICY_FILE" \
  --no-dry-run

echo "=== 3. Create GCS bucket (versioned + 30-day noncurrent expiration) ==="
if ! gcloud storage buckets describe "gs://${BUCKET_NAME}" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud storage buckets create "gs://${BUCKET_NAME}" \
    --project="$PROJECT_ID" \
    --location="$REGION" \
    --uniform-bucket-level-access \
    --public-access-prevention
fi

cat <<'EOF' > "$LIFECYCLE_FILE"
{
  "rule": [
    {
      "action": { "type": "Delete" },
      "condition": { "daysSinceNoncurrentTime": 30 }
    }
  ]
}
EOF

gcloud storage buckets update "gs://${BUCKET_NAME}" \
  --project="$PROJECT_ID" \
  --versioning \
  --lifecycle-file="$LIFECYCLE_FILE"

echo "=== 4. Create Secret Manager container (value is added manually) ==="
if ! gcloud secrets describe "$SECRET_NAME" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud secrets create "$SECRET_NAME" \
    --project="$PROJECT_ID" \
    --replication-policy="automatic"
fi

echo "=== 5. Create runtime & deployer Service Accounts ==="
if ! gcloud iam service-accounts describe "$RUNTIME_SA" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$RUNTIME_SA_NAME" \
    --project="$PROJECT_ID" \
    --display-name="Cloud Run runtime SA for ${SERVICE_NAME}"
fi

if ! gcloud iam service-accounts describe "$DEPLOYER_SA" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$DEPLOYER_SA_NAME" \
    --project="$PROJECT_ID" \
    --display-name="GitHub Actions deployer SA for ${SERVICE_NAME}"
fi

# Runtime SA: 対象バケットと単一シークレットのみ許可
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET_NAME}" \
  --member="serviceAccount:${RUNTIME_SA}" \
  --role="roles/storage.objectUser" >/dev/null

gcloud secrets add-iam-policy-binding "$SECRET_NAME" \
  --project="$PROJECT_ID" \
  --member="serviceAccount:${RUNTIME_SA}" \
  --role="roles/secretmanager.secretAccessor" >/dev/null

# Deployer SA: 対象 AR への push・Cloud Run 管理・Runtime SA のみ attach 許可
gcloud artifacts repositories add-iam-policy-binding "$AR_REPO" \
  --project="$PROJECT_ID" \
  --location="$REGION" \
  --member="serviceAccount:${DEPLOYER_SA}" \
  --role="roles/artifactregistry.writer" >/dev/null

gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:${DEPLOYER_SA}" \
  --role="roles/run.admin" >/dev/null

gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --project="$PROJECT_ID" \
  --member="serviceAccount:${DEPLOYER_SA}" \
  --role="roles/iam.serviceAccountUser" >/dev/null

echo "=== 6. Create Workload Identity Pool & GitHub OIDC Provider ==="
if ! gcloud iam workload-identity-pools describe "$WIF_POOL_ID" \
  --project="$PROJECT_ID" --location="global" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$WIF_POOL_ID" \
    --project="$PROJECT_ID" \
    --location="global" \
    --display-name="GitHub Actions Pool"
fi

if ! gcloud iam workload-identity-pools providers describe "$WIF_PROVIDER_ID" \
  --project="$PROJECT_ID" --location="global" --workload-identity-pool="$WIF_POOL_ID" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc "$WIF_PROVIDER_ID" \
    --project="$PROJECT_ID" \
    --location="global" \
    --workload-identity-pool="$WIF_POOL_ID" \
    --display-name="GitHub Actions OIDC" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.actor=assertion.actor,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository=='${GITHUB_REPO}'"
fi

gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER_SA" \
  --project="$PROJECT_ID" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${WIF_POOL_ID}/attribute.repository/${GITHUB_REPO}" >/dev/null

WIF_PROVIDER_RESOURCE="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${WIF_POOL_ID}/providers/${WIF_PROVIDER_ID}"

cat <<EOF

=== Setup complete ===
Register the following values in GitHub -> Settings -> Secrets and variables -> Actions:

[Variables]
  GCP_PROJECT_ID          = ${PROJECT_ID}
  GCP_REGION              = ${REGION}
  AR_REPO                 = ${AR_REPO}
  CLOUD_RUN_SERVICE       = ${SERVICE_NAME}
  GCS_BUCKET_NAME         = ${BUCKET_NAME}
  OPENAI_SECRET_NAME      = ${SECRET_NAME}
  RUNTIME_SERVICE_ACCOUNT = ${RUNTIME_SA}

[Secrets]
  WIF_PROVIDER            = ${WIF_PROVIDER_RESOURCE}
  WIF_SERVICE_ACCOUNT     = ${DEPLOYER_SA}

(Optional) Add your OpenAI API key version before running deploy with use_openai_secret=true:
  printf '%s' "\$OPENAI_API_KEY" | gcloud secrets versions add ${SECRET_NAME} --data-file=- --project=${PROJECT_ID}
EOF
