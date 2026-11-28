# syntax=docker/dockerfile:1

# ---------- 1. build the Falco Studio web UI ----------
FROM node:22-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# ---------- 2. Python runtime with the studio backend ----------
FROM python:3.13-slim AS runtime
COPY --from=ghcr.io/astral-sh/uv:0.11.32 /uv /uvx /bin/

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never
WORKDIR /app

# Dependencies first, so source edits do not reinstall torch.
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --extra openai --no-install-project

# Then the project itself.
COPY README.md LICENSE ./
COPY src/ ./src/
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --extra openai --no-editable

COPY --from=web /web/dist /app/web/dist
# Seed templates for `falco seed` (see the compose "seed" service).
COPY seeds/ /app/seeds/

ENV PATH="/app/.venv/bin:$PATH" \
    FALCO_STUDIO_ROOT=/workspace \
    FALCO_STUDIO_WEB_DIST=/app/web/dist \
    FALCO_SEEDS_DIR=/app/seeds \
    HF_HOME=/cache/huggingface \
    FALCO_MODEL_CACHE=/cache/models \
    PYTHONUNBUFFERED=1

RUN useradd --create-home --uid 1000 falco \
    && mkdir -p /workspace /cache/huggingface /cache/models \
    && chown falco:falco /workspace /cache/huggingface /cache/models
USER falco
WORKDIR /workspace

EXPOSE 8001
# /cache/models: models fetched from the S3 model store (FALCO_MODEL_STORE=s3).
VOLUME ["/workspace", "/cache/huggingface", "/cache/models"]

# 0.0.0.0 is needed inside the container; compose publishes the port on localhost only.
CMD ["falco", "studio", "--host", "0.0.0.0", "--port", "8001", "--allow-remote"]
