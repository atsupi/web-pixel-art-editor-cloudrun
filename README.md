# <アプリ名> (Cloud Run Migration PoC)

AWS ECS Fargate（ALB + VPC 構成）で構築した既存 Web アプリを、**Google Cloud Run** へ移行・再構成するための PoC リポジトリです。

* **移行元（ECS Fargate 版）:** [<owner>/<ecs-repo-name>](https://github.com/<owner>/<ecs-repo-name>)（固定リファレンスとして維持）
* **関連 Zenn 記事:** [記事タイトルをここに記入](https://zenn.dev/<user>/articles/<slug>)

## 検証の目的

1. **インフラ構成の簡素化:** VPC・ALB・NAT 対策を手放し、コンテナ単位の運用へどこまで削ぎ落とせるか確認する
2. **待機コストの削減:** Scale to Zero（最小インスタンス 0）による個人開発・検証環境での維持費削減を検証する
3. **CI/CD の再現性:** GitHub Actions から Workload Identity Federation（OIDC）によるキーレスデプロイを構築する

---

## アーキテクチャ

```mermaid
flowchart LR
    User["User (Browser)"] -->|HTTPS| CR["Cloud Run (Single Container: Frontend + API)"]
    CR --> SM["Secret Manager"]
    CR --> ST["External Storage (GCS / R2 等)"]

    GH["GitHub Actions"] -->|OIDC / WIF| AR["Artifact Registry"]
    GH -->|Deploy Revision| CR
    AR -.->|Pull Image| CR
```

### ECS Fargate 版からの主な変更点

| 項目 | ECS Fargate 版（Before） | Cloud Run 版（After） |
| :--- | :--- | :--- |
| **実行基盤** | AWS ECS on Fargate | Google Cloud Run (Services) |
| **ネットワーク** | VPC / サブネット / ALB / SG | フルマネージド HTTPS（VPC 不要） |
| **待機時挙動** | 常時稼働（または手動・スケジュール停止） | Scale to Zero（`min-instances=0`） |
| **アプリ待ち受け** | 固定ポート | 環境変数 `PORT`（既定 `8080`）+ `0.0.0.0` |
| **コンテナレジストリ** | Amazon ECR | Artifact Registry（自動クリーンアップ付き） |
| **CI/CD 認証** | AWS IAM OIDC Role | Workload Identity Federation (WIF) |
| **シークレット管理** | AWS Secrets Manager / SSM | Google Cloud Secret Manager |
| **ストレージ** | <S3 / DynamoDB 等> | <Cloud Storage / R2 等> |

---

## 技術スタック

* **Frontend:** React / TypeScript / Vite / pnpm / Vitest
* **Backend:** FastAPI / Python / uv / pytest
* **Infrastructure:** Google Cloud Run / Artifact Registry / Secret Manager / Workload Identity Federation
* **CI/CD:** GitHub Actions

---

## ローカル開発・動作確認

### 1. 環境変数の準備

```bash
cp .env.example .env
# 必要な API キーや接続設定を .env に記入（.env は Git 管理対象外）
```

### 2. コンテナでの事前検証（Cloud Run 契約の確認）

Cloud Run へデプロイする前に、ローカルで `PORT=8080` の待ち受けとヘルスチェックを確認します。

```bash
docker build --platform linux/amd64 -t <app-name>-cloudrun .
docker run --rm -p 8080:8080 -e PORT=8080 --env-file .env <app-name>-cloudrun
```

別ターミナルでヘルスチェックが `200 OK` を返すことを確認します。

```bash
curl -i http://localhost:8080/health
```

---

## GCP 初期構築と自動デプロイ

### 1. GCP 基盤のセットアップ

`infra/cloud-run/setup-gcp.sh` で以下を一括作成します。

* 必要な Google Cloud API の有効化
* Artifact Registry リポジトリ（古いイメージの削除ポリシー含む）
* Cloud Run 実行用・デプロイ用の最小権限 Service Account
* GitHub Actions 向け Workload Identity Pool / Provider（対象リポジトリを属性条件で制限）

```bash
export PROJECT_ID="<your-gcp-project-id>"
export REGION="asia-northeast1"
export GITHUB_REPO="<owner>/<repo-name>"

bash infra/cloud-run/setup-gcp.sh
```

### 2. GitHub Repository Secrets / Variables の設定

長期サービスアカウントキーは使用せず、OIDC 認証に必要な識別子のみ登録します。

| 種別 | 名前 | 内容 |
| :--- | :--- | :--- |
| Variable | `GCP_PROJECT_ID` | Google Cloud プロジェクト ID |
| Variable | `GCP_REGION` | デプロイ先リージョン（例: `asia-northeast1`） |
| Variable | `CLOUD_RUN_SERVICE` | Cloud Run サービス名 |
| Secret | `WIF_PROVIDER` | Workload Identity Provider の完全リソース名 |
| Secret | `WIF_SERVICE_ACCOUNT` | デプロイ用 Service Account のメールアドレス |

### 3. デプロイと安全設定

`main` ブランチへのプッシュ（または手動 `workflow_dispatch`）で自動デプロイされます。
課金スパイク防止のため、ワークフロー内で以下を明示指定しています。

* `--min-instances=0`
* `--max-instances=2`（検証用途の上限）
* `--concurrency=80`
* `--timeout=300`

---

## PoC 検証結果（ECS 版との比較）

実測ログの詳細は [`docs/comparison-ecs-vs-cloudrun.md`](./docs/comparison-ecs-vs-cloudrun.md) を参照してください。

| 計測指標 | ECS Fargate 版 | Cloud Run 版 | 備考 |
| :--- | :--- | :--- | :--- |
| **初回応答（コールド）** | 約 XX ms（常時起動） | 約 X.X 秒 | 0 台からの起動時間 |
| **通常応答（ウォーム）** | 約 XX ms | 約 XX ms | 2 回目以降のリクエスト |
| **CI/CD デプロイ時間** | 約 X 分 XX 秒 | 約 X 分 XX 秒 | ビルド〜トラフィック切替完了 |
| **インフラ定義コード量** | 約 XXX 行（CDK） | 約 XX 行（YAML + Script） | 設定・スクリプト合計 |
| **アイドル時コスト目安** | 月額約 $XX | $0（無料枠内） | 個人検証トラフィック想定 |

### 移行でハマったポイント・学び

* （例）`PORT` 環境変数の未参照による Startup Probe タイムアウト
* （例）HTTP レスポンス後の非同期処理における CPU スロットリング
* （例）WIF の `attribute_condition` によるリポジトリ制限の記法

---

## 後片付け（PoC リソース削除）

```bash
bash infra/cloud-run/teardown-gcp.sh
```

## License

MIT
