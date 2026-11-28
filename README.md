# ![Falco — distill an LLM into a small, fast, calibrated classifier](docs/assets/falco-lockup-dark.png)

[![CI](https://github.com/Salto-Angel-Tech/Falco-Swift/actions/workflows/ci.yml/badge.svg)](https://github.com/Salto-Angel-Tech/Falco-Swift/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Falco distills a large language model into a small, fast and **calibrated** classifier.
A teacher LLM labels text with probabilities, a multilingual encoder (the "System One"
student) learns to reproduce them, and a FastAPI service answers your questions about
new text in milliseconds, without calling any LLM at inference time.

Every dataset (question sets, labelled data, state pools and evaluation cases) lives in one
SQLite database, `falco.db`. Files only move data in and out through `falco db`.

```mermaid
flowchart LR
    questions["question set"] --> tag["falco tag<br/>(teacher LLM)"] --> data["dataset"] --> train["falco train<br/>(student encoder)"] --> model["model_s1/"] --> main["falco serve (HTTP)<br/>/v1/decide"]
```

## Quick start (Docker)

One command gives you a working Falco: a seeded project, a trained model and the Studio UI.

**Prerequisites:** Docker with Compose v2, about 10 GB of free disk (the image includes
PyTorch with CUDA, plus the 1.1 GB model) and internet access on the first start.

1. **Clone the repository.**

   ```bash
   git clone https://github.com/Salto-Angel-Tech/Falco-Swift.git
   cd Falco-Swift
   ```

2. **(Optional) Create `.env`** with the API key of a teacher LLM, only needed to label new
   data or to use the ADK agents (e.g. `GROQ_API_KEY=...` or `GEMINI_API_KEY=...`). The
   trained model answers without any key.

3. **Start everything.**

   ```bash
   docker compose up --build   # or: task docker:up
   ```

4. **Wait for the first start** (a few minutes). Compose runs, in order:
   1. `minio`: S3-compatible object storage for the models (console on http://127.0.0.1:9001,
      user `falco`, password `falco-dev-secret`).
   2. `minio-init`: creates the `falco-models` bucket.
   3. `bootstrap`: seeds the `default` project from the `support` template (5 questions,
      333 states, 1665 labelled samples, 3 cases, 3 agents and 1 graph), downloads the
      trained model `support_v3` from
      [huggingface.co/saltoangel/falco-swift](https://huggingface.co/saltoangel/falco-swift)
      (pinned revision, every file checked against its sha256), stores it in MinIO and
      activates it.
   4. `studio`: starts only after `bootstrap` succeeds.

5. **Open http://127.0.0.1:8001.** Go to Models → `support_v3` → Chat and send a message:
   the model answers in milliseconds.

Later starts reuse the downloaded model and the bucket, so they take seconds. See
[Docker setup explained](#docker-setup-explained) for what each piece does, how to work
offline and how to reset.

## Quick path

```bash
uv sync --extra openai                     # dependencies (+ OpenAI/Gemini/OpenRouter support)
# Create .env with GEMINI_API_KEY=...       # or export ANTHROPIC_API_KEY / OPENAI_API_KEY / OPENROUTER_API_KEY / GROQ_API_KEY

# 0. Load the example questions into the database (falco.db) as question set "default"
uv run falco db import questions questions.json --name default

# 1. Label: generate 200 synthetic states and label them with the teacher
uv run falco tag --questions default --generate 200 --provider gemini

# 2. Train and calibrate the student on dataset "default"
uv run falco train --dataset default --output model_s1

# 3. Serve it
uv run falco serve --port 8000
```

Then ask it something:

```bash
curl -s localhost:8000/v1/decide -H 'Content-Type: application/json' -d @- <<'EOF'
{
  "state": "I was charged twice this month and nobody answers, fix it TODAY",
  "questions": {
    "urgent":   {"type": "noul",   "instructions": "The message conveys urgency"},
    "category": {"type": "choice", "instructions": "Main area of the problem",
                 "options": ["billing", "technical", "account", "other"]},
    "frustration": {"type": "score", "instructions": "Customer frustration level",
                    "levels": ["none", "low", "medium", "high", "extreme"]}
  }
}
EOF
```

---

## Core concepts

| Term | Meaning |
|------|---------|
| **State** | The input to judge: a string, or any JSON value (serialized with sorted keys). |
| **Question** | What you want to know about the state. Has a `type` and `instructions`. |
| **Teacher** | The LLM that labels states with probabilities during `falco tag`. Any provider. |
| **Student / System One** | The fine-tuned encoder that answers at inference time. |
| **Calibration** | A single temperature fitted after training so that "0.9" is right ~90% of the time. |

### Question types

A question set is a JSON object keyed by question name (see `questions.json`). Load it
into the database with `falco db import questions questions.json --name <set>`, or edit it
in Falco Studio.

| Type | Required fields | Options the model scores | Output |
|------|-----------------|--------------------------|--------|
| `noul` | `instructions` (an affirmation) | `["sí", "no"]` | probability the affirmation is true + distribution + confidence |
| `choice` | `instructions`, `options` (≥ 2) | each option | most likely option + distribution + confidence |
| `score` | `instructions`, `levels` (≥ 2, lowest → highest) | each level | expected level in `[0, 1]` + distribution + confidence + spread |

```json
{
  "urgente":    {"type": "noul",   "instructions": "El mensaje transmite urgencia o sensibilidad al tiempo"},
  "categoria":  {"type": "choice", "instructions": "¿De qué área es el problema principal?",
                 "options": ["facturación", "problema técnico", "cuenta y acceso", "pregunta general", "otro"]},
  "frustracion":{"type": "score",  "instructions": "Nivel de frustración del cliente",
                 "levels": ["ninguna", "baja", "media", "alta", "extrema"]}
}
```

> Questions are part of the model input, so the API accepts any question at request time.
> Accuracy and calibration are only measured for the questions it was trained on; treat
> unseen questions as zero-shot.

---

## Data storage (`falco db`)

SQLite is the single source of truth. The database is `--db`, else the `FALCO_DB`
environment variable, else `falco.db` in the current directory. Every stage takes the same
`--db` flag. Datasets are **named collections** (names use `A-Z a-z 0-9 _ -`), not paths:

| Kind | What it holds | Key | Legacy file format |
|------|---------------|-----|--------------------|
| `questions` | A question set | `(set, question name)` | `questions.json` |
| `data` | Labelled rows from `falco tag` | `(dataset, state, question)` | `data.jsonl` |
| `states` | Unlabelled states (imported or generated) | `(pool, state)` | `.txt` (one per line) or `.jsonl` with a `state` field |
| `cases` | Hand-written cases for `falco evaluate` | `(case set, case name)` | a folder of `<name>.json` files with `state` and an optional `id` |

States are normalized before they are stored (strings are stripped, JSON values are
serialized with sorted keys), so the same state never appears twice in a pool or a dataset.

```bash
falco db import questions questions.json --name default   # replaces the whole set
falco db import data data.jsonl --name default            # reports duplicates and invalid lines
falco db import states states.txt --name support
falco db import cases cases/ --name default
falco db export data --name default data.jsonl            # same JSONL format as before
falco db ls                                               # every name per kind
```

`task db:import-legacy` imports an existing `questions.json`, `data.jsonl` and `cases/`
folder in one go.

---

## Step 1 — Label with a teacher (`falco tag`)

`falco tag` builds the training set: one row per `(state, question)` pair with the
teacher's probability distribution over the options.

### Choosing a teacher

The teacher is provider-agnostic. These providers cover practically every model:

| `--provider` | Talks to | API key (default) | Default `--model` |
|--------------|----------|-------------------|-------------------|
| `anthropic` (default) | Anthropic Messages API | `ANTHROPIC_API_KEY` | `claude-sonnet-5` |
| `gemini` | Google's OpenAI-compatible endpoint | `GEMINI_API_KEY` | `gemini-3.8-flash` |
| `openrouter` | OpenRouter's OpenAI-compatible endpoint | `OPENROUTER_API_KEY` | `deepseek/deepseek-chat` |
| `groq` | Groq's OpenAI-compatible endpoint | `GROQ_API_KEY` | `openai/gpt-oss-120b` |
| `openai` | Any OpenAI-compatible Chat Completions API | `OPENAI_API_KEY` | `gpt-5` |

```bash
# OpenRouter (model ids are "<org>/<model>", e.g. anthropic/claude-sonnet-5, openai/gpt-5)
uv run falco tag --questions default --generate 200 --provider openrouter \
    --model deepseek/deepseek-chat
```

`--provider openai` plus `--base-url` reaches any other compatible server:

| Server | `--base-url` |
|--------|--------------|
| OpenAI | *(omit)* |
| Ollama | `http://localhost:11434/v1` |
| LM Studio | `http://localhost:1234/v1` |
| vLLM | `http://localhost:8000/v1` |
| DeepSeek | `https://api.deepseek.com/v1` |

```bash
# Local model with Ollama (no key needed)
uv run falco tag --questions default --generate 200 --provider openai \
    --base-url http://localhost:11434/v1 --model llama3.1
```

### Options

| Flag | Env fallback | Default | Purpose |
|------|--------------|---------|---------|
| `--db` | `FALCO_DB` | `falco.db` | SQLite database |
| `--questions` | — | `default` | Question set to ask |
| `--states` | — | — | State pool to label (`falco db import states`) |
| `--generate N` | — | `0` | Generate `N` synthetic states with the teacher |
| `--generated-pool` | — | `generated` | State pool that keeps the generated states |
| `--domain` | — | customer support messages | What the synthetic states should look like |
| `--dataset` | — | `default` | Dataset that receives the labelled rows (resumable) |
| `--provider` | `FALCO_PROVIDER` | `anthropic` | `anthropic`, `gemini`, `openrouter` or `openai` |
| `--model` | `FALCO_MODEL` | per provider | Teacher model id |
| `--base-url` | `FALCO_BASE_URL` | provider default | API endpoint |
| `--api-key-env` | `FALCO_API_KEY_ENV` | SDK default | Name of the env variable holding the key |
| `--effort` | — | `low` (anthropic), unset (others) | Reasoning effort: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` |
| `--threads` | — | `4` | Parallel labelling requests |
| `--max-retries` | — | `3` | SDK-level retries per request |

Use only effort values your provider accepts (Gemini: `none`, `low`, `medium`, `high`).

### How it behaves

- **Resumable.** Pairs already in `--dataset` are skipped per `(state, question)`, and the
  database refuses duplicates (the first label wins). Each state is committed in one
  transaction, so a killed run continues where it stopped.
- **Synthetic states** are kept in the `--generated-pool` state pool for reuse. Each batch asks
  for 25 states and emphasizes three random diversity axes (tone, length, typos...).
- **Retries.** Rate limits, timeouts, connection errors and 5xx retry with exponential
  backoff (4 attempts). Auth errors, bad requests, refusals and truncated replies fail fast.
- **Robust parsing.** JSON is extracted from fenced or chatty replies; probabilities are
  clipped to `[0.001, 0.999]` and renormalized.

### Labelled row

Each row of a dataset (and each line of `falco db export data`):

```json
{"state": "my server is down", "question": "urgente", "type": "noul",
 "instructions": "El mensaje transmite urgencia...", "options": ["sí", "no"],
 "target": [0.9, 0.1]}
```

---

## Step 2 — Train the student (`falco train`)

```bash
uv run falco train --dataset default --output model_s1
```

| Flag | Default | Purpose |
|------|---------|---------|
| `--db` | `FALCO_DB`, else `falco.db` | SQLite database |
| `--dataset` | `default` | Dataset produced by `falco tag` |
| `--base` | `microsoft/mdeberta-v3-base` | Base encoder (lighter: `distilbert-base-multilingual-cased`) |
| `--output` | `model_s1` | Model folder |
| `--epochs` | `4` | Training epochs |
| `--lr` | `2e-5` | Encoder learning rate (the head uses 20×) |
| `--batch` | `8` | Questions per batch (each expands into its options) |
| `--max-len` | `384` | Max tokens per (state, option) pair; the state is truncated first. Must fit the encoder |
| `--pooling` | `cls` | How a pair becomes one vector: first token (`cls`) or mean of tokens (`mean`) |
| `--val` | `0.1` | Validation fraction |
| `--seed` | `42` | Reproducibility |

### What happens

1. **Load and split.** Only valid rows are stored (targets must sum to 1 ± 0.01). The split
   is **by state**, so validation never sees a training state. At least 2 distinct
   states are required.
2. **Train.** Soft cross-entropy against the teacher's full distribution, so the student
   learns the uncertainty, not just the winning option. AdamW, linear warmup (6%),
   gradient clipping at 1.0.
3. **Checkpoint.** After each epoch the validation loss, accuracy and ECE are printed; the
   best epoch is saved.
4. **Calibrate.** One temperature is fitted with L-BFGS on the validation logits and saved
   with the model. Before/after metrics are printed.

| Metric | Meaning |
|--------|---------|
| `loss` | Soft cross-entropy vs the teacher (lower is better) |
| `accuracy` | Student's top option matches the teacher's top option |
| `ece` | Expected calibration error: gap between confidence and accuracy (lower is better) |

---

## Step 3 — Serve (`falco serve`)

```bash
MODEL_S1=model_s1 uv run falco serve --port 8000
```

The model loads once at startup on CUDA, Apple MPS or CPU (in that order). If the folder
is missing the app refuses to start and tells you to run `falco train`.

By default it listens on `127.0.0.1`. Without `FALCO_GATEWAY_TOKEN` it serves only the
public gateway (`/v1/endpoints`, called with per-project API keys) and `/health`, so it is
safe on any `--host`. Set `FALCO_GATEWAY_TOKEN` to also mount the legacy `/v1/decide` and
the ADK API (`/v1/adk`); they then need `Authorization: Bearer <token>`.

```bash
export FALCO_GATEWAY_TOKEN=$(python -c "import secrets; print(secrets.token_urlsafe(32))")
MODEL_S1=model_s1 uv run falco serve --host 0.0.0.0 --port 8000
```

### `GET /health`

```json
{"status": "ok", "model": "model_s1", "device": "cuda", "max_len": 384, "temperature": 1.2345}
```

It is open to everyone, but only answers `{"status": "ok"}` unless you send
`FALCO_GATEWAY_TOKEN` as a bearer token.

### `POST /v1/decide`

Request:

| Field | Type | Description |
|-------|------|-------------|
| `state` | string or any JSON | The text or object to judge |
| `questions` | object | Question name → question definition (same format as `questions.json`) |

Response for the Quick path request — one entry per question (values are illustrative):

```json
{
  "urgent":   {"type": "noul", "noul": 0.93,
               "distribution": {"sí": 0.93, "no": 0.07}, "confidence": 0.63},
  "category": {"type": "choice", "choice": "billing",
               "probability": {"billing": 0.88, "technical": 0.04, "account": 0.05, "other": 0.03},
               "confidence": 0.61},
  "frustration": {"type": "score", "score": 0.81,
                  "distribution": {"none": 0.01, "low": 0.03, "medium": 0.12, "high": 0.45, "extreme": 0.39},
                  "confidence": 0.42, "spread": 0.38}
}
```

| Field | Meaning |
|-------|---------|
| `noul` | Probability the affirmation is true |
| `choice` | Option with the highest probability |
| `probability` / `distribution` | Calibrated probability per option / level |
| `score` | Expected level scaled to `[0, 1]` (0 = first level, 1 = last) |
| `confidence` | `1 − normalized entropy`: 1 = certain, 0 = uniform |
| `spread` | `score` only: dispersion over the ordered levels. 0 = one level, 1 = torn between the ends. Unlike `confidence` it knows the order, so "low or extreme" scores higher than "around medium" |

An invalid question (unknown type, missing `instructions`, fewer than 2 options/levels,
duplicate options/levels, or instructions too long to leave room for the state within
`max_len`) returns **400** with the reason. A state cut to fit `max_len` is still answered,
but the server logs a warning.

### Request limits

Every option of every question is one encoder pass, so a single oversized request could
exhaust memory. Requests over these limits are rejected with **400** before touching the
model:

| Env variable | Default | Limit |
|--------------|---------|-------|
| `FALCO_MAX_QUESTIONS` | `20` | Questions per request |
| `FALCO_MAX_OPTIONS` | `20` | Options (or levels) per question |
| `FALCO_MAX_STATE_CHARS` | `20000` | Characters in the state (JSON states are measured after serialization) |

Values must be positive integers; the app refuses to start otherwise.

---

## Step 4 — Inspect predictions (`falco evaluate`)

Keep a few hand-written cases in a case set (each one has a `state` and an optional `id`),
and print what the trained model answers for them. Add cases in Falco Studio, or import a
folder of JSON files:

```bash
uv run falco db import cases cases/ --name default   # cases/refund-1.json, ...
uv run falco evaluate --model model_s1 --questions default --cases default
```

```json
{"id": "refund-1", "state": "I want my money back, the service never worked"}
```

This is a quick eyeball check, not a metric: use the validation numbers from `falco train`
to judge quality.

---

## FalcoADK gateway (`/v1/adk`)

FalcoADK turns Falco into a gateway: a request enters a **graph**, Falco's classifier acts
as the **router** (a `choice` question whose options are the descriptions of the next
nodes) and the request ends at an **agent** (a small RAG: its own documents, embeddings,
provider, model, system prompt and API key) or a **fallback** (a fixed message, optionally
handed to an agent). `falco serve` mounts it at `/v1/adk`; Falco Studio at `/api/adk`
(routing there needs a model loaded with `POST /api/models/load`; everything else works
without one). Data lives in the same SQLite database (`FALCO_DB`).

| Env variable | Default | Purpose |
|--------------|---------|---------|
| `FALCO_SECRET_KEY` | unset | Fernet key that encrypts agent API keys at rest. Without it `PUT .../api-key` returns **503**; use `api_key_env` instead. Generate one with `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` |
| `FALCO_GATEWAY_TOKEN` | unset | When set, every ADK endpoint needs `Authorization: Bearer <token>` (**401** otherwise). When unset, `falco serve` does not mount the ADK API or `/v1/decide` at all (Studio keeps its `/api/adk`) |
| `FALCO_ADK_MAX_DOCUMENT_CHARS` | `500000` | Largest document accepted for ingestion |
| `FALCO_MAX_STATE_CHARS` / `FALCO_MAX_OPTIONS` | `20000` / `20` | Longest query / most options per router (shared with `/v1/decide`) |

An agent's API key is resolved as: the stored (encrypted) key, then the environment variable
named by its `api_key_env`, then the provider's default variable (`OPENAI_API_KEY`...). Keys
are write-only: responses only expose `has_api_key`. Embeddings default to `local` (offline
feature hashing); `openai` and `gemini` are also supported (Anthropic has no embeddings API).
Retrieved passages are sent to the model inside a `<context>` block marked as untrusted data.

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/providers` | Chat and embedding providers with default models |
| `GET` `POST` | `/agents` | List / create agents |
| `GET` `PUT` `DELETE` | `/agents/{id}` | Read / replace / delete an agent (409 while a graph uses it) |
| `PUT` `DELETE` | `/agents/{id}/api-key` | Store (`{"api_key"}`) or remove the encrypted key |
| `GET` `POST` | `/agents/{id}/documents` | List / ingest (`{"name", "text"}`) documents |
| `DELETE` | `/agents/{id}/documents/{doc}` | Delete a document and its chunks |
| `POST` | `/agents/{id}/search` | Preview retrieval (`{"query", "top_k"}`) |
| `GET` `POST` | `/graphs` | List / create graphs (`{"name", "nodes", "edges"}`) |
| `POST` | `/graphs/validate` | Check a draft graph: `{"valid", "errors"}` |
| `GET` `PUT` `DELETE` | `/graphs/{id}` | Read / replace / delete a graph |
| `POST` | `/graphs/{id}/route` | Dry run: which node would answer (`{"query"}`) |
| `POST` | `/graphs/{id}/invoke` | Route, retrieve and answer (`{"query", "max_tokens"}`) |

```bash
export FALCO_SECRET_KEY=...  FALCO_GATEWAY_TOKEN=change-me
H='Authorization: Bearer change-me'; ADK=http://localhost:8000/v1/adk
AGENT=$(curl -s -H "$H" -H 'Content-Type: application/json' $ADK/agents -d '{
  "name": "billing", "description": "billing, invoices and refunds",
  "provider": "gemini", "model": "gemini-3.8-flash",
  "system_prompt": "You answer billing questions for ACME."}' | jq -r .id)
curl -s -H "$H" -X PUT -H 'Content-Type: application/json' \
  $ADK/agents/$AGENT/api-key -d '{"api_key": "..."}'
curl -s -H "$H" -H 'Content-Type: application/json' $ADK/agents/$AGENT/documents \
  -d '{"name": "refunds.md", "text": "Refunds are processed within 5 business days."}'
GRAPH=$(curl -s -H "$H" -H 'Content-Type: application/json' $ADK/graphs -d '{
  "name": "support",
  "nodes": [
    {"id": "in", "kind": "input"},
    {"id": "router", "kind": "router",
     "config": {"instructions": "which team should handle the request", "threshold": 0.6}},
    {"id": "billing", "kind": "agent", "config": {"agent_id": "'$AGENT'"}},
    {"id": "sorry", "kind": "fallback", "config": {"message": "Please contact support."}}],
  "edges": [{"source": "in", "target": "router"},
            {"source": "router", "target": "billing"},
            {"source": "router", "target": "sorry"}]}' | jq -r .id)
curl -s -H "$H" -H 'Content-Type: application/json' $ADK/graphs/$GRAPH/invoke \
  -d '{"query": "When will I get my refund?"}'
```

A router's `threshold` is the minimum top probability (and the optional `min_confidence`
the minimum normalised-entropy confidence) below which its fallback edge is taken; without
a fallback the best guess is kept and marked `low_confidence`.

---

## How the model works

Falco is a **cross-encoder that scores options**, not a fixed-label classifier:

1. Every option of every question becomes a text pair:
   `(state, "<Tag> : <instructions>: <option>")`, with `Tag` = `Afirmation`, `Question`
   or `Score`.
2. The encoder reads the pair; the `[CLS]` vector goes through dropout + a linear layer and
   becomes one logit.
3. The logits of one question are grouped and passed through `softmax(logits / T)`, where
   `T` is the calibrated temperature.

That is why new questions and options need no new head: they are just more text.

### Model folder

```
model_s1/
├── encoder/      # fine-tuned encoder weights + tokenizer (Hugging Face format)
├── head.pt       # linear head + temperature
└── config.json   # {"max_len": 384, "temperature": 1.23}
```

### Model storage

Where trained models live is chosen with `FALCO_MODEL_STORE`:

| Backend | When | Where the weights are |
|---|---|---|
| `local` (default) | unset, development, tests | `models/<project>/<name>/` folders, as above |
| `s3` | production, several replicas | an S3-compatible bucket: MinIO, AWS S3 or R2 |

Settings for `s3` (copy `.env.example` to `.env`):

| Variable | Meaning | Default |
|---|---|---|
| `FALCO_S3_ENDPOINT` | `host:port` or URL of the S3 API | AWS |
| `FALCO_S3_SECURE` | `https` (`true`) or `http` for an endpoint without scheme | `true` |
| `FALCO_S3_BUCKET` | bucket name, created when missing | required |
| `FALCO_S3_ACCESS_KEY` / `FALCO_S3_SECRET_KEY` | credentials | AWS credential chain |
| `FALCO_S3_REGION` | region | `us-east-1` |
| `FALCO_MODEL_CACHE` | local cache of fetched models | `.falco_cache/models` |
| `FALCO_MODEL_CACHE_KEEP` | cached versions kept (least recently used go first) | `3` |

**Bucket layout.** Every upload is an immutable version:
`<bucket>/<project>/<name>/<version>/...`, where `version` is a UTC timestamp plus a short
content hash. `manifest.json` is uploaded last and lists every file with its size and
sha256, plus the model's config and metrics. A version without a manifest is never shown as
complete nor loaded, so a half-uploaded model is invisible. Uploading the same content again
reuses the existing version.

**Loading.** Hugging Face and torch need a local folder, so the studio, `falco serve` and
`falco evaluate` download the version into `FALCO_MODEL_CACHE/<project>/<name>/<version>/`,
check every sha256 and move it into place atomically. Later loads reuse the cached copy.
`MODEL_S1` also accepts an `s3://<bucket>/<project>/<name>/<version>` uri.

**Training and the studio.** With `s3`, `falco train` trains in `.falco_tmp/<project>/`
(or `--output`), uploads the finished folder, registers its version in the database and
removes the local folder (`--keep-local` keeps it). The studio lists models from the
database (no disk or bucket reads), keeps showing each one as `models/<project>/<name>`, and
deletes a model or a whole project by its prefix in the bucket.

**Migrating existing models.** `falco models push --project acme` (or `--all`, or
`task models:push`) uploads the local folders of registered models and switches their rows to
`s3`. It is idempotent; the local folders are kept until you delete them.

**Models on the Hugging Face Hub.** `falco models hub-push --project demo --name support_v3
--repo <org>/<repo>` uploads a registered model (fetched from the bucket first when it lives
in s3) together with `falco-manifest.json` (every file with its size and sha256, the same
list as `manifest.json`) and a model card, and prints the commit sha. `falco models pull
--project acme --repo <org>/<repo> --revision <sha> --name support_v3 [--activate]`
downloads exactly that revision into the Hugging Face cache (`HF_HOME`), checks every file
against the manifest, stores it in the configured model store and registers it with
`meta.source = hf://<org>/<repo>@<sha>`. Pulling a revision already pulled does nothing;
`--activate` activates the model only when the project has no active model yet; a model of
that name you trained yourself is never overwritten.

**Local MinIO.** `task minio` (or `docker compose up -d minio minio-init`) starts MinIO on
`localhost:9000` with its console on http://127.0.0.1:9001 and creates the bucket. The
credentials in `.env.example` and `docker-compose.yml` are for development only.

---

## Project layout

The code lives in the `falco` package under `src/`, one subpackage per pipeline stage. The
database (`falco.db`) and the model folders (`model_s1/`) stay in the directory you run
`falco` from.

```
src/falco/
├── cli.py                 # `falco <tag|train|serve|evaluate|db|studio>` entry point
├── questions/schema.py    # question validation, option lists, question-to-text, state normalization
├── storage/               # SQLite datasets: db.py (schema), repository.py, interchange.py, cli.py (`falco db`)
├── labelling/
│   ├── teachers.py        # teacher port and adapters (Anthropic, OpenAI-compatible, Gemini, OpenRouter)
│   └── tag.py             # step 1: synthetic generation and labelling
├── training/train.py      # step 2: training, metrics and temperature calibration
├── inference/
│   ├── model.py           # `SystemOne` network, save/load, `Classifier` for inference
│   └── api.py             # step 3: FastAPI service
├── adk/                   # FalcoADK gateway: domain, service, api.py, adapters/ (SQLite, providers, secrets)
├── evaluation/evaluate.py # step 4: print the model's answers for hand-written cases
└── studio/                # Falco Studio backend: app.py (API), jobs.py (tag/train jobs), parse.py
```

| Path | Role |
|------|------|
| `src/falco/` | The package above |
| `tests/` | Unit tests mirroring the package layout (no network, no GPU) |
| `web/` | Falco Studio frontend (Vite + React) |
| `questions.json` | Example questions (Spanish customer-support domain); import with `falco db import questions` |

## Limitations

- **Unseen questions are zero-shot.** The API accepts any question, but accuracy and
  calibration are only measured for the questions the model was trained on.
- **The student inherits the teacher.** Labels come from an LLM; its biases and mistakes
  are distilled along with its knowledge. Check the validation metrics and inspect
  predictions (`falco evaluate`) before relying on the model.
- **No authentication.** The HTTP service is meant for a trusted network or to sit behind
  your own gateway; do not expose it directly to the internet.
- **Bounded requests.** `/v1/decide` rejects requests over the
  [request limits](#request-limits); states longer than `max_len` tokens are truncated.

## Responsible use

Falco trains a model on answers produced by a third-party LLM. Many providers restrict
using their outputs to train other models. Before labelling with `falco tag`, review the terms
of service of the provider and model you use as teacher, and make sure you have the right to
use the states you send to it (personal or confidential data included).

## Development

```bash
uv sync --extra openai
uv run pytest
uv run ruff check . && uv run ruff format --check .
```

Tests use fake clients and a fake classifier, so they need neither API keys nor a GPU.

## Studio

Falco Studio is a local web UI to edit questions, run labelling and training jobs, follow
their progress live, and try or evaluate trained models. The frontend is built with React,
TypeScript, Tailwind CSS and shadcn/ui.

FalcoADK has two pages: **Agents** creates agents (provider, model, routing description,
write-only API key) and manages their knowledge bases (upload `.txt`/`.md` or pasted text,
search preview); **Graph** wires input, router, agent and fallback nodes on a canvas,
validates the graph as you edit, and tests it with *Route only* or *Invoke* (needs a loaded model).

```bash
task web:install   # once: install the frontend dependencies (Node 22+)
task dev           # backend on 127.0.0.1:8001 + frontend dev server
```

Open http://localhost:5173. To skip the dev server, run `task web:build` once, then
`task studio` and open http://127.0.0.1:8001 (the backend serves `web/dist`).

The studio reads and writes the database `falco.db` in the directory it runs in (or
`FALCO_STUDIO_ROOT`; `FALCO_DB` overrides the database path, relative to that root) and
hands the same database to the `falco tag`/`falco train` processes it starts. Datasets are
picked by name: select an existing one or type a new name. It binds to localhost only. Do not expose it on a network: it has no login, so
`falco studio` refuses any other `--host` unless you also pass `--allow-remote`.

### Docker

One image builds the web UI and serves it from the studio backend:

```bash
docker compose up --build   # or: task docker:up
```

Open http://127.0.0.1:8001. The project folder is mounted at `/workspace` (the studio root),
so `falco.db` (every dataset) is read and written there. Compose also starts MinIO and runs
the studio with `FALCO_MODEL_STORE=s3`, so trained models go to its bucket and are cached in
the `model-cache` volume (see [Model storage](#model-storage)). Inside Docker the store,
endpoint and scheme are fixed (`s3`, `minio:9000`, http), so a `.env` written for running
Falco on the host (`FALCO_MODEL_STORE=local`, `FALCO_S3_ENDPOINT=localhost:9000`) does not
affect the containers; the S3 credentials and bucket can still be set in `.env`.
API keys come from `.env`, and Hugging Face downloads are cached in the `hf-cache` volume.
The port is published on localhost only, for the same reason as above. The image is large
(several GB) because the locked torch wheel includes CUDA.

`FALCO_STUDIO_WEB_DIST` points the backend at a built UI outside the root (absolute, or
relative to the root); the image sets it to `/app/web/dist`.

#### Docker setup explained

```mermaid
flowchart LR
    hub["Hugging Face Hub<br/>saltoangel/falco-swift"] -->|"pinned revision<br/>sha256 checked"| boot["bootstrap<br/>(one-shot)"]
    seed["seeds/support.json"] --> boot
    boot -->|"questions, data,<br/>cases, agents"| db[("falco.db<br/>(project folder)")]
    boot -->|"model objects"| minio[("MinIO bucket<br/>falco-models")]
    minio -->|"fetched into<br/>model-cache"| studio["studio<br/>:8001"]
    db --> studio
```

| Piece | Where it lives | Survives `down`? | Removed by `down -v`? |
|---|---|---|---|
| Datasets (questions, samples, states, cases, agents, graphs) | `falco.db` in the project folder (mounted at `/workspace`) | yes | no |
| Trained models | MinIO bucket `falco-models` (volume `minio-data`) | yes | yes |
| Downloaded seed model | Hugging Face cache (volume `hf-cache`) | yes | yes |
| Models ready to load | `model-cache` volume | yes | yes |

- **The seed model** is published at
  [huggingface.co/saltoangel/falco-swift](https://huggingface.co/saltoangel/falco-swift)
  (public, no token needed). `seeds/support.json` pins it by commit:
  `"model": {"name": "support_v3", "hub": "saltoangel/falco-swift", "revision": "d99ff8e11020334191788e56e5340a416a991e58"}`,
  so every install gets exactly the same weights. The repo also holds `falco-manifest.json`
  (size and sha256 of every file) and a model card with the questions it answers and its
  metrics.
- **Storage settings are fixed inside Docker** (`FALCO_MODEL_STORE=s3`,
  `FALCO_S3_ENDPOINT=minio:9000`, http), so a `.env` written for running Falco on the host
  cannot point the containers at the wrong place. Credentials (`FALCO_S3_ACCESS_KEY`,
  `FALCO_S3_SECRET_KEY`) and the bucket (`FALCO_S3_BUCKET`) can still be set in `.env`;
  change the default credentials for anything beyond local use.
- **Another project or template:** `PROJECT=acme TEMPLATE=support docker compose up`.
- **Start over:** `docker compose down -v` removes the bucket and both caches (the next start
  downloads the model again). `falco.db` is a file in the project folder, so remove or move
  it yourself to also reset the data.

#### Seeded on first start

`docker compose up` runs the one-shot `bootstrap` service before the studio starts (the
studio waits for it to finish successfully). It runs `falco bootstrap --project
${PROJECT:-default} --template ${TEMPLATE:-support}`: `falco seed`, then, when the template
pins a model (`"model": {"name", "hub", "revision"}`), `falco models pull --activate` into
the MinIO bucket. Both steps are idempotent, so a restart only takes seconds and never
replaces data or a model you changed. If the download fails, `bootstrap` exits with
`could not download the seed model <repo>@<revision>: <reason>; retry or set
FALCO_SEED_MODEL=off`, and the studio does not start. Outside Docker the same step is
`falco bootstrap` (or `task bootstrap`). The `seed` service (profile `seed`) stays for
`--reset` and manual use.

#### Offline

`FALCO_SEED_MODEL=off docker compose up` (or `FALCO_SEED_MODEL=off` in `.env`) only seeds:
nothing is downloaded and the project starts without a trained model. Use it without
internet or in CI.

#### Publishing the seed model

The seed model lives in the public Hugging Face repo
[saltoangel/falco-swift](https://huggingface.co/saltoangel/falco-swift), pinned by commit in
`seeds/support.json`. If a template has an empty `hub` or `revision`, `bootstrap` only seeds,
with the warning `seed model not published yet`. To publish a new version (a maintainer,
after retraining):

1. Create a write token at https://huggingface.co/settings/tokens and export it as
   `HF_TOKEN` (or run `hf auth login`). Never commit it; `hub-push` has no token flag. Downloading needs no token.
2. Upload the trained model of the project that matches the template (`support_v3` in
   `demo` was trained on the same five questions and rows as `support`):

   ```bash
   uv run falco models hub-push --project demo --name support_v3 --repo saltoangel/falco-swift
   # or: task models:hub-push PROJECT=demo MODEL=support_v3 HUB_REPO=saltoangel/falco-swift
   ```

   It creates the repo when missing (`--private` for a private one; `--commit-message` sets
   the commit message) and prints the commit sha and the exact snippet to paste.
3. Paste that snippet into `seeds/support.json`, replacing the `model` entry:
   `"model": {"name": "support_v3", "hub": "saltoangel/falco-swift", "revision": "<sha>"}`.
4. Check it from scratch: `docker compose down -v`, move `falco.db` aside, then
   `docker compose up`.

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first — especially the
part about not changing the text the model sees — and follow the
[Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately as described in
[SECURITY.md](SECURITY.md).

## License

Copyright 2026 Salto Ángel ([saltoangel.co](https://saltoangel.co)).
Licensed under the [Apache License 2.0](LICENSE).
