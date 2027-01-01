# syntax=docker/dockerfile:1

# ==========================================
# Stage 1: Frontend build (Node.js + pnpm)
# ==========================================
FROM node:22-slim AS frontend-builder

# ローカルビルド時のみ --build-arg NPM_STRICT_SSL=false を渡す（Cloud Run / CI ではデフォルト true で安全）
ARG NPM_STRICT_SSL=true
ENV npm_config_strict_ssl=${NPM_STRICT_SSL}

# npm install -g での ECONNRESET を避けるため、同梱の corepack で pnpm を有効化
# また、プロキシ環境での接続切れを防ぐため同時接続数を抑えリトライを増やす
RUN if [ "$NPM_STRICT_SSL" = "false" ]; then \
      export NODE_TLS_REJECT_UNAUTHORIZED=0; \
    fi && \
    corepack enable && \
    corepack prepare pnpm@10.34.10 --activate && \
    pnpm config set strict-ssl ${NPM_STRICT_SSL} --global && \
    pnpm config set network-concurrency 4 --global && \
    pnpm config set fetch-retries 5 --global && \
    pnpm config set fetch-retry-mintimeout 20000 --global

WORKDIR /app/frontend

COPY frontend/package.json frontend/pnpm-lock.yaml ./

# pnpm install 実行（NODE_TLS_REJECT_UNAUTHORIZED はビルドキャッシュやレイヤー汚染を防ぐため RUN 内で制御）
RUN if [ "$NPM_STRICT_SSL" = "false" ]; then \
      export NODE_TLS_REJECT_UNAUTHORIZED=0; \
    fi && \
    pnpm install --frozen-lockfile

COPY frontend/ ./
RUN pnpm run build

# ==========================================
# Stage 2: Backend dependencies (uv + GCS extra)
# ==========================================
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim AS backend-builder

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_HTTP_TIMEOUT=300 \
    UV_PYTHON=3.12 \
    UV_PYTHON_DOWNLOADS=never

WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock ./
# 本番イメージでは STORAGE_BACKEND=gcs 用に --extra gcs を含める
RUN uv sync --locked --no-dev --extra gcs --no-install-project

# ==========================================
# Stage 3: Runtime
# ==========================================
FROM python:3.12-slim-bookworm AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/app/backend/.venv/bin:$PATH" \
    PYTHONPATH="/app/backend" \
    PORT="8080" \
    STATIC_DIR="/app/frontend/dist"

RUN groupadd --system app && useradd --system --gid app --create-home app

WORKDIR /app/backend

COPY --from=backend-builder --chown=app:app /app/backend/.venv /app/backend/.venv
COPY --chown=app:app backend/app ./app
COPY --from=frontend-builder --chown=app:app /app/frontend/dist /app/frontend/dist

RUN mkdir -p /app/backend/data && chown -R app:app /app/backend/data

USER app

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import os, urllib.request; port = os.getenv('PORT', '8080'); urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=3)" || exit 1

# exec で uvicorn を PID 1 にし、Cloud Run の SIGTERM を確実に FastAPI lifespan へ届ける
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
