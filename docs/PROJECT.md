# Falco: Project Documentation

Falco distills a large LLM "teacher" into a small, fast, calibrated classifier (the "student") that you can serve over HTTP. A teacher LLM labels text or JSON *states* against a set of *questions*, producing soft probability targets. A multilingual cross-encoder is fine-tuned on those targets and then temperature-calibrated, so its probabilities can be trusted. On top of the classifier, **FalcoADK** adds RAG agents, knowledge bases and routing graphs in which the Falco classifier chooses the route. **Falco Studio** is a local web console (FastAPI backend plus React SPA) that drives the whole workflow, and a **public gateway** publishes models, agents and graphs as authenticated endpoints.

> **Status of this document.** This describes the working tree as of **2026-11-28**, including uncommitted and untracked work (for example `src/falco/gateway/`, `src/falco/studio/routes/`, the S3 model store wiring and schema v5). Parts marked *in development* may change before they are committed. Facts come from the source code. When the code and older docs (README, `docs/docker-setup.md`) disagree, this document follows the code.

---

## Table of contents

1. [What Falco is](#1-what-falco-is)
2. [Tech stack](#2-tech-stack)
3. [Architecture](#3-architecture)
4. [Repository layout](#4-repository-layout)
5. [Backend reference](#5-backend-reference)
6. [CLI reference](#6-cli-reference)
7. [Data model](#7-data-model)
8. [HTTP APIs](#8-http-apis)
9. [Job system](#9-job-system)
10. [Frontend reference](#10-frontend-reference)
11. [Configuration](#11-configuration)
12. [Taskfile reference](#12-taskfile-reference)
13. [Testing, CI, Docker and seeds](#13-testing-ci-docker-and-seeds)
14. [Security model](#14-security-model)
15. [Known issues and gotchas](#15-known-issues-and-gotchas)
16. [Glossary](#16-glossary)

---

## 1. What Falco is

### 1.1 The core workflow

```mermaid
flowchart LR
  Q[Question set] --> T
  S[State pool<br/>or --generate N] --> T[falco tag<br/>teacher LLM labels]
  T --> D[(Dataset<br/>soft targets)]
  D --> TR[falco train<br/>fine-tune + calibrate]
  TR --> M[Model folder<br/>models/&lt;project&gt;/&lt;name&gt;]
  M --> SV[falco serve<br/>POST /v1/decide]
  M --> EV[falco evaluate<br/>case sets]
  M --> ST[Studio<br/>load / chat / tests]
```

| Step | Command | What happens |
|---|---|---|
| 0. Questions | `falco db import questions` or Studio "Questions" | Define what the model must answer: `noul` (yes/no), `choice` (one of N) or `score` (ordered levels). |
| 1. Label | `falco tag` | A teacher LLM (Anthropic, OpenAI, Gemini, OpenRouter, Groq or any OpenAI-compatible server) answers every question for every state with a calibrated probability distribution. Optionally it first generates synthetic states. Rows go to a *dataset* in SQLite. |
| 2. Train | `falco train` | Fine-tunes a cross-encoder (default `microsoft/mdeberta-v3-base`) with soft cross-entropy, keeps the best epoch, fits a temperature on the validation split, saves a model folder and registers it in the project. |
| 3. Serve | `falco serve` | FastAPI app with `GET /health`, `POST /v1/decide`, the FalcoADK API at `/v1/adk` and the public gateway at `/v1/endpoints`. |
| 4. Evaluate | `falco evaluate` | Prints the model's answers for hand-written *cases* (no aggregate metrics). |

Everything is scoped to a **project** (tenant). The default project is `default`.

### 1.2 FalcoADK

FalcoADK (`falco.adk`) adds generative behaviour on top of the classifier:

- **Agents**: an LLM (chat provider + model + system prompt) with its own **knowledge base** (documents chunked, embedded and searched by cosine similarity).
- **Graphs**: `input -> router -> agent | router | fallback` flows. A **router** asks the Falco classifier one `choice` question whose options are the descriptions of its targets. Low probability or low confidence sends the query to a **fallback**.
- **Route** returns the decision path; **invoke** routes and then lets the chosen agent answer with retrieved sources.

### 1.3 The gateway (*in development*)

`falco.gateway` publishes a model, agent or graph as an **endpoint** under a slug, issues per-project **API tokens** (`flk_...`) and keeps a **request log**. Its admin API is mounted in Studio and its public API in `falco serve`. The package is untracked in git and has no Studio UI yet. See [8.4](#84-gateway-api-in-development).

---

## 2. Tech stack

### 2.1 Backend (`pyproject.toml`)

| Item | Value |
|---|---|
| Package | `falco` `0.1.0`, Apache-2.0, author "Salto Ángel" |
| Python | `>=3.13` |
| Entry point | `falco = "falco.cli:main"` (also `python -m falco`) |
| Build backend | `uv_build>=0.11.32,<0.12` |
| Lockfile | `uv.lock` (lock version 1, revision 3, 100 packages) |

| Dependency | Constraint | Used for |
|---|---|---|
| `fastapi` | `>=0.141.1` | Studio, serve, ADK and gateway APIs |
| `uvicorn` | `>=0.54.0` | ASGI server for `falco serve` / `falco studio` |
| `anthropic` | `>=1.8.0` | Anthropic teacher and chat provider |
| `python-dotenv` | `>=1.2.1` | Loads `./.env` when `falco.labelling.teachers` is imported |
| `cryptography` | `>=44` | Fernet encryption of agent API keys |
| `numpy` | `>=2.0` | Embedding search |
| `boto3` | `==1.44.13` | S3 model store |
| `openai` (extra `openai`) | `>=3.28.0` | OpenAI, Gemini, OpenRouter, Groq and OpenAI-compatible servers; remote embeddings |

### 2.2 ML

| Dependency | Constraint | Notes |
|---|---|---|
| `torch` | `>=2.14.0` | On Windows only, from the `pytorch-cu130` index (`https://download.pytorch.org/whl/cu130`); Linux uses PyPI |
| `transformers` | `>=5.17.0` | `AutoModel`, `AutoTokenizer`, linear warmup schedule |
| `sentencepiece` | `>=0.2.1` | Tokenizers of mDeBERTa / XLM-R |
| `protobuf` | `>=6.33.0` | Tokenizer conversion |

Default encoder: `microsoft/mdeberta-v3-base`. Device order: CUDA, then MPS, then CPU.

### 2.3 Frontend (`web/package.json`, `falco-studio` 0.1.0)

| Area | Package | Version |
|---|---|---|
| UI runtime | `react`, `react-dom` | 18.3.1 |
| Routing | `react-router-dom` (HashRouter) | 7.18.7 |
| Server state | `@tanstack/react-query` | 5.62.8 |
| Build | `vite` / `@vitejs/plugin-react` | 8.4.0 / 6.3.0 |
| Language | `typescript` | 5.6.3 |
| CSS | `tailwindcss`, `@tailwindcss/vite` | 4.3.3 |
| CSS animations | `tw-animate-css` | 1.4.0 |
| Primitives (shadcn/ui "new-york") | `radix-ui` | 1.6.7 |
| Variant helpers | `class-variance-authority` / `clsx` / `tailwind-merge` | 0.7.1 / 2.1.1 / 3.7.0 |
| Icons | `lucide-react` | 1.49.0 |
| Animation | `motion` | 14.10.1 |
| Charts | `recharts` | 3.10.1 |
| Graph canvas | `@xyflow/react` | 12.12.1 |
| Toasts | `sonner` | 2.0.8 |
| Fonts | `@fontsource-variable/google-sans-flex`, `@fontsource-variable/google-sans-code` | 5.3.2 |

Dev dependencies: `vitest` and `@vitest/coverage-v8` 5.1.2, `jsdom` 25.0.1, `@testing-library/react` 16.1.0, `@testing-library/dom` 10.4.0, `@testing-library/jest-dom` 6.6.3, `@testing-library/user-event` 14.5.2, `eslint` and `@eslint/js` 9.39.5, `typescript-eslint` 8.74.0, `eslint-plugin-react-hooks` 5.1.0, `globals` 15.14.0, `@types/react` 18.3.17, `@types/react-dom` 18.3.5, `@types/node` 24.19.0. Node 22 in CI and Docker.

### 2.4 Tooling

| Tool | Version / constraint | Role |
|---|---|---|
| `uv` | `0.11.32` (Docker image) | Environment, lockfile, runner |
| `ruff` | `>=0.17.0` | Lint (`E F I B UP`) and format, line length 100, target `py313` |
| `pyright` | `>=1.1.414` | Type check (`standard`, `src` only) |
| `pytest` / `pytest-cov` | `>=9.1.1` / `>=7.1.0` | Python tests and coverage |
| `httpx` | `>=0.28.1` | FastAPI `TestClient` |
| `moto[s3]` | `==5.2.6` | In-memory S3 for model store tests |
| go-task | Taskfile v3 | Task runner (`Taskfile.yml`) |
| Docker / Compose | Compose v2 | `Dockerfile`, `docker-compose.yml` |
| GitHub Actions | `actions/checkout@v4`, `astral-sh/setup-uv@v6`, `actions/setup-node@v4` | CI |

---

## 3. Architecture

### 3.1 System diagram

```mermaid
flowchart TB
  subgraph Browser
    SPA["Falco Studio SPA<br/>web/ (React, HashRouter)"]
  end
  subgraph StudioProc["falco studio :8001"]
    SAPP["studio/app.py create_app"]
    SR["routes/*: projects, datasets,<br/>jobs, models, evaluate"]
    SADK["ADK router<br/>/api/[projects/{p}/]adk"]
    SGW["gateway admin router<br/>/api/[projects/{p}/]gateway"]
    JM["JobManager<br/>studio/jobs.py"]
    CLS1["Loaded classifiers<br/>(one per project)"]
  end
  subgraph Jobs["Job subprocesses"]
    TAG["python -m falco.labelling.tag"]
    TRN["python -m falco.training.train"]
  end
  subgraph ServeProc["falco serve :8000"]
    API["inference/api.py<br/>/health, /v1/decide"]
    VADK["ADK router /v1/adk"]
    PUB["public gateway /v1/endpoints,<br/>/v1/requests, /v1/docs"]
  end
  CLI["falco CLI<br/>tag, train, evaluate, db,<br/>project, seed, models"]
  DB[("SQLite falco.db<br/>WAL, schema v5")]
  MF[("Model folders<br/>models/&lt;project&gt;/&lt;name&gt;/")]
  S3[("S3 bucket<br/>(optional model store)")]
  LLM["LLM providers<br/>Anthropic, OpenAI, Gemini,<br/>OpenRouter, Groq"]
  STATE[(".falco_studio/jobs/<br/>*.json, *.log")]

  SPA -->|"/api (Vite proxy in dev)"| SAPP
  SAPP --> SR & SADK & SGW
  SR --> JM -->|spawn, stdout| TAG & TRN
  JM --> STATE
  SR & SADK & SGW --> DB
  SR --> CLS1 --> MF
  TAG --> LLM
  TAG --> DB
  TRN --> DB
  TRN --> MF
  TRN -.->|FALCO_MODEL_STORE=s3| S3
  CLI --> DB
  CLI --> MF
  API --> MF
  API -.->|read-only lookup| DB
  VADK & PUB --> DB
  SADK & VADK & PUB --> LLM
```

- **Studio** is the operator console. It never trains in-process: labelling and training run as subprocesses whose output is parsed into progress events and streamed to the browser over SSE.
- **`falco serve`** is the data plane: one default classifier for `/v1/decide`, FalcoADK for one project at `/v1/adk`, and the multi-project public gateway.
- **SQLite** is the single source of truth for projects, questions, datasets, states, cases, models, ADK agents/graphs/documents and gateway endpoints/tokens/requests.
- **Model weights** live in folders on disk, or in an S3 bucket when `FALCO_MODEL_STORE=s3`.

### 3.2 Package dependency overview

```mermaid
flowchart LR
  cli --> labelling & training & evaluation & storage & seeding & inference & studio
  studio --> storage & inference & adk & gateway & catalog & questions & auth & http_logging
  inference --> questions & adk & gateway & storage & auth
  gateway --> adk & storage
  adk --> labelling & storage & questions & auth
  training --> inference & storage & questions
  labelling --> storage & questions
  seeding --> storage & adk
  catalog --> labelling & adk
  evaluation --> inference & storage
```

Torch is imported only by `training.train`, `inference.model`, `inference.api` and (lazily) `evaluation.evaluate`. `falco --help`, `falco db`, `falco project`, `falco seed` and `falco models` never load torch. Studio loads torch only when a model is loaded (`hooks().load_classifier`).

### 3.3 Hexagonal packages

**Studio** (`falco.studio`) is a plain layered FastAPI app. `falco.adk` and `falco.gateway` are hexagonal: pure domain, ports as `Protocol`s, a service that depends only on ports, and SQLite/provider adapters.

**ADK**

```mermaid
flowchart TB
  API["api.py create_adk_router(get_adk)"] --> S[service.py FalcoADK]
  S -->|ports.py| AR[AgentRepository] & GR[GraphRepository] & KS[KnowledgeStore] & SS[SecretStore] & CP[ChatProvider] & EP[EmbeddingProvider] & RM[RouterModel]
  AR & GR & KS --> SQL[adapters/sqlite_store.py]
  SS --> CR[adapters/crypto.py SqliteSecretStore - Fernet]
  CP & EP --> PV["adapters/providers.py<br/>TeacherChatProvider, HashingEmbeddings,<br/>OpenAICompatibleEmbeddings"]
  RM --> FR[adapters/falco_router.py ClassifierRouter]
  S --> CH[chunking.py chunk_text]
  S --> DM[domain.py Agent, Graph, Node, Edge, results, errors]
```

`build_adk(db_path, project_id, get_router, *, chat_factory=build_chat_provider, embedder_factory=build_embedder, trained_questions=lambda: None)` wires the SQLite stores, `SqliteSecretStore.from_env` and limits read from the environment. A new `FalcoADK` is built on every request.

**Gateway**

```
           +-------------------------- service.py ---------------------------+
           |  Gateway (one project)            TokenAuthenticator (all)      |
           |  endpoints / tokens / authorize   bearer -> ApiToken            |
           |  request log / stats / purge                                    |
           +------+-----------+-------------+------------+-------------------+
                  | ports.py (Protocols)    |            |
   EndpointRepository  TokenRepository  RequestLog  TargetCatalog   TokenLookup
                  |           |             |            |              |
           +------v-----------v-------------v------------v--------------v----+
           | adapters/sqlite_store.py: SqliteEndpointRepository, SqliteToken- |
           | Repository, SqliteRequestLog, SqliteTargetCatalog, SqliteTokenLookup
           +------------------------------------------------------------------+
  domain.py:     Endpoint, ApiToken, ApiRequest, MODES, token format, errors (pure)
  executors.py:  Executor (runs an endpoint with Classifier / FalcoADK), ModelCache (LRU)
  ratelimit.py:  RateLimiter (in-memory token bucket per token)
  public_api.py: PublicGateway + create_public_router (mounted by falco serve)
  admin_api.py:  create_admin_router (mounted by Studio via studio/gateway.py)
```

`build_gateway(db_path, project_id, now=utcnow)` connects the project-bound stores. `build_authenticator(db_path, now=utcnow)` connects `SqliteTokenLookup`, which works across projects.

**Model store** (`storage/model_store.py`) is a port too: `ModelStore` protocol with `LocalModelStore` and `S3ModelStore` adapters, chosen by `model_store_from_env`.

---

## 4. Repository layout

```
falco/
├── src/falco/
│   ├── __init__.py              # __version__ = "0.1.0"
│   ├── __main__.py              # python -m falco -> cli.main()
│   ├── cli.py                   # command dispatcher (stages + servers)
│   ├── auth.py                  # FALCO_GATEWAY_TOKEN bearer check, is_loopback
│   ├── http_logging.py          # logs 4xx/5xx/422 causes for every FastAPI app
│   ├── questions/schema.py      # question types, validation, model input text
│   ├── labelling/
│   │   ├── teachers.py          # teacher adapters + provider presets, retries
│   │   └── tag.py               # falco tag: generation + labelling
│   ├── training/train.py        # falco train: fine-tune, calibrate, publish, register
│   ├── inference/
│   │   ├── model.py             # SystemOne model, Classifier wrapper
│   │   ├── pooling.py           # cls / mean pooling
│   │   └── api.py               # falco serve app (decide, ADK, public gateway)
│   ├── evaluation/evaluate.py   # falco evaluate
│   ├── seeding/seed.py          # falco seed (templates in seeds/)
│   ├── catalog/
│   │   ├── models.py            # curated model ids per kind/provider
│   │   └── live.py              # live provider model listings (cached)
│   ├── storage/
│   │   ├── db.py                # connect, migrations (schema v5), transaction
│   │   ├── projects.py          # projects, model registry
│   │   ├── repository.py        # question sets, datasets, state pools, case sets
│   │   ├── validation.py        # usable_row
│   │   ├── interchange.py       # file import/export
│   │   ├── project_args.py      # --project/--db resolution + project settings defaults
│   │   ├── cli.py               # falco db
│   │   ├── project_cli.py       # falco project
│   │   ├── models_cli.py        # falco models push (S3)
│   │   └── model_store.py       # LocalModelStore / S3ModelStore
│   ├── adk/                     # FalcoADK (hexagonal)
│   │   ├── domain.py  ports.py  service.py  chunking.py  api.py
│   │   └── adapters/  sqlite_store.py  crypto.py  providers.py  falco_router.py
│   ├── gateway/                 # in development (untracked)
│   │   ├── domain.py  ports.py  service.py  executors.py  ratelimit.py
│   │   ├── public_api.py  admin_api.py
│   │   └── adapters/sqlite_store.py
│   └── studio/
│       ├── app.py               # create_app, limits, load_classifier hook
│       ├── deps.py              # hooks(), current_project, database, active_classifier
│       ├── autoload.py          # lazy active-model loading per project
│       ├── jobs.py              # JobManager, flag whitelist
│       ├── parse.py             # TagParser / TrainParser
│       ├── gateway.py           # wires gateway admin routes into Studio
│       └── routes/  projects.py  datasets.py  jobs.py  models.py  evaluate.py
├── tests/                       # pytest suite mirroring src/falco (50 test files)
│   ├── conftest.py  fixtures/fake_job.py
│   └── adk/ catalog/ evaluation/ gateway/ inference/ labelling/ questions/
│       seeding/ storage/ studio/ training/ test_auth.py test_cli.py
├── web/                         # Falco Studio SPA
│   ├── index.html  vite.config.ts  eslint.config.js  components.json
│   ├── tsconfig.json  tsconfig.app.json  tsconfig.node.json  package.json
│   ├── public/                  # falco-icon.svg / .png
│   └── src/
│       ├── main.tsx  App.tsx  index.css
│       ├── api/      client.ts  types.ts
│       ├── hooks/    queries.ts adk.ts modelCatalog.ts useJobStream.ts ...
│       ├── lib/      jobProgress.ts adkGraph.ts adkAgents.ts format.ts ...
│       ├── pages/    OverviewPage AgentsPage AgentDetailPage GraphsPage GraphPage JobsPage
│       │   └── swift/  QuestionsTab DatasetsTab ... model/ModelLayout ...
│       ├── components/ agents brand common data evaluate graph jobs layout
│       │               models motion overview projects questions swift ui
│       └── test/setup.ts
├── seeds/                       # minimal.json, support.json
├── docs/                        # PROJECT.md, docker-setup.md, assets/
├── .github/                     # workflows/ci.yml, PR + issue templates
├── Taskfile.yml  pyproject.toml  uv.lock
├── Dockerfile  docker-compose.yml  .dockerignore
├── README.md  CHANGELOG.md  CONTRIBUTING.md  SECURITY.md  CODE_OF_CONDUCT.md  LICENSE
└── questions.json               # example question set (quick path, db:import-legacy)
```

Runtime artifacts (git-ignored): `falco.db` (+ `-wal`/`-shm`), `models/`, `model_*/`, `.falco_studio/`, `.falco_cache/`, `.falco_tmp/`, `web/dist/`, `.env`.

---

## 5. Backend reference

### 5.1 `falco.cli`

One entry point for every stage. The first argument picks the command; the rest is passed unchanged to that stage's `main(argv)` (module imported lazily; `sys.argv[0]` is set to `falco <command>` so argparse prints the right usage).

| Command | Kind | Target |
|---|---|---|
| `tag` | stage | `falco.labelling.tag` |
| `train` | stage | `falco.training.train` |
| `evaluate` | stage | `falco.evaluation.evaluate` |
| `db` | stage | `falco.storage.cli` |
| `project` | stage | `falco.storage.project_cli` |
| `seed` | stage | `falco.seeding.seed` |
| `models` | stage | `falco.storage.models_cli` |
| `serve` | server | `falco.inference.api:app`, default `127.0.0.1:8000` |
| `studio` | server | `falco.studio.app:app`, default `127.0.0.1:8001` |

- `usage() -> str`: help text listing the commands.
- `check_exposure(ap, name, args)`: on a non-loopback host, `studio` without `--allow-remote` fails with `ap.error`. `serve` may bind anywhere: without `FALCO_GATEWAY_TOKEN` it mounts only the key-protected gateway.
- `serve(name, argv)`: parses server flags, runs `check_exposure`, exports `FALCO_PROJECT` for `--project` (validated), sets `FALCO_SERVE_ALL_PROJECTS=1` for `serve` when `--all-projects` is given **or `--project` is not**, then runs `uvicorn.run(target, host, port, reload)`.
- `main(argv=None)`: no args, `-h`, `--help` or `help` prints usage; an unknown command prints an error plus usage to stderr and exits 2.

### 5.2 `falco.auth`

- `GATEWAY_TOKEN_ENV = "FALCO_GATEWAY_TOKEN"`; `gateway_token()` reads it on every call (empty = unset).
- `require_gateway_token(request)` (FastAPI dependency): with no token configured every request passes; otherwise needs `Authorization: Bearer <token>` (case-insensitive scheme, stripped token, `hmac.compare_digest`), else 401 `missing or invalid gateway token` with `WWW-Authenticate: Bearer`.
- `is_loopback(host)`: `localhost` (case-insensitive) or a loopback IP literal; any other hostname is not loopback.

### 5.3 `falco.http_logging`

- Logger `falco.http`, level from `FALCO_LOG_LEVEL` (default `INFO`). `configure_logging()` adds one stderr handler, format `%(levelname)-9s [%(name)s] %(message)s`; it still propagates.
- `describe_http_error(request, error)` builds `METHOD /path -> <status> <CauseType>: <detail>`, plus one `  - <item>` line per string in the cause's `errors` list (used for `InvalidGraph`).
- `install_error_logging(app)` handles `StarletteHTTPException` and `RequestValidationError`: 5xx at ERROR with the `__cause__` traceback, 4xx at WARNING, 422 at WARNING with one `  - loc.path: msg` line per error. Responses are delegated to FastAPI's default handlers, so bodies do not change.

### 5.4 `falco.questions.schema`

`QUESTION_TYPES = ["noul", "choice", "score"]`, `NOUL_OPTIONS = ["sí", "no"]`. A question is `{type, instructions, options?|levels?}`; a question set is `{name: question}`.

| Type | Meaning | Options | Rule |
|---|---|---|---|
| `noul` | yes/no affirmation | fixed `["sí", "no"]` | none |
| `choice` | one of N categories | `options` (`str`-converted) | at least 2 |
| `score` | ordered levels, lowest first | `levels` (`str`-converted) | at least 2 |

- `validate_question(name, question)` raises `ValueError` for an unknown type, empty/missing `instructions`, too few options/levels, or duplicate options (results are keyed by option text).
- `options_of(question) -> list[str]`.
- `text_question(type, instructions, option)` returns `"<Tag> : <instructions>: <option>"`, the second segment of every model input. Tags: `Afirmation` (typo intentional) for noul, `Question` for choice, `Score` for score. **Changing them requires retraining.**
- `normalize_state(state)`: strings are stripped; anything else becomes `json.dumps(..., ensure_ascii=False, sort_keys=True)`.

### 5.5 Storage

#### `storage.db`

- `DEFAULT_DB = "falco.db"`, `ENV_VAR = "FALCO_DB"`.
- `resolve_db_path(flag=None, base=None)`: flag, else `FALCO_DB`, else `falco.db`; relative paths join `base` or the cwd.
- `connect(path)`: creates the parent dir, opens in autocommit (`isolation_level=None`) with `row_factory=sqlite3.Row`, sets `foreign_keys=ON`, `busy_timeout=5000`, `journal_mode=WAL`, runs `migrate`. `Connection.__exit__` **closes** the connection: `with connect(...)` is a scope, not a transaction.
- `transaction(conn)`: `BEGIN IMMEDIATE`, then `COMMIT`, or `ROLLBACK` on any exception.
- `migrate(conn)`: if `PRAGMA user_version < SCHEMA_VERSION` (= `len(_MIGRATIONS)` = **5**), turns foreign keys off, applies each pending script statement by statement in one transaction, bumping `user_version` after each, runs `PRAGMA foreign_key_check` (raises `IntegrityError` on violations) and restores foreign keys. See [7. Data model](#7-data-model).

#### `storage.projects`

Constants: `DEFAULT_PROJECT = "default"`, `ENV_VAR = "FALCO_PROJECT"`, `ID_PATTERN = ^[A-Za-z0-9_-]+$`, `MODELS_DIR = "models"`, `SLUG_MAX_LEN = 40`, `SLUG_FALLBACK = "project"`. Exceptions: `ProjectExists(ValueError)`, `ProjectNotFound(KeyError)` (unquoted `str()`).

| Function | Behaviour |
|---|---|
| `check_project_id(id)` | Validates against `ID_PATTERN` (`ValueError`). |
| `resolve_project(flag=None)` | Flag, else `FALCO_PROJECT`, else `default`, validated. |
| `model_dir(root, project, name)` | `root/models/<project>/<name>`, both validated. |
| `get_project` / `require_project` | Project dict `{id, name, settings, created_at}`; `require_` raises `ProjectNotFound`. |
| `list_projects(conn)` | Ordered by id. |
| `slugify(name)` | NFKD to ASCII, lowercase, non-alphanumeric runs -> `-`, cut to 40, trailing `-` stripped, `project` if empty. |
| `unique_project_id(conn, name)` | Slug with `-2`, `-3`, ... until free. |
| `create_project(conn, project_id=None, name=None, settings=None)` | Id generated from name when missing; name defaults to id; settings must be a dict; `ProjectExists` on conflict. |
| `ensure_project(conn, id, name=None, settings=None)` | Creates if missing; leaves an existing project untouched. |
| `update_settings(conn, id, changes)` | Shallow merge. |
| `delete_project(conn, id) -> list[str]` | Deletes (cascading) and returns model `path`s. |
| `register_model(conn, project, name, path, base=None, *, store="local", uri=None, version=None, meta=None)` | Upsert on `(project_id, name)`; name must match the id pattern. |
| `get_model`, `delete_model`, `list_models` (by name), `active_model` | Model dict: `{name, path, base, active, created_at, store, uri, version, meta}`. |
| `activate_model(conn, project, name)` | Clears the active flag, sets it on this one; `KeyError` if unknown. |
| `resolve_model_path(conn, project, model)` | `None` -> active model's `path` (`LookupError` if none); a registered name -> its `path`; anything else is returned as a path. |
| `resolve_model(conn, project, model)` | Like above but returns a `ModelRef` (active, name, `s3://` uri or path). Not used by any CLI or server yet. |

#### `storage.repository`

Every function takes `(conn, project, ...)`; every write runs in one `transaction`; project ids and collection names are validated. Constants: `NAME_PATTERN = ^[A-Za-z0-9_-]+$`, `DEFAULT_NAME = "default"`, `STATE_SOURCES = ("generated", "imported")`, `KINDS` maps `questions -> (questions, question_set)`, `data -> (samples, dataset)`, `states -> (states, pool)`, `cases -> (cases, case_set)`.

| Function | Behaviour |
|---|---|
| `check_name`, `list_names(kind)`, `all_names` | Distinct collection names, sorted. |
| `save_question_set(name, questions)` | Validates all, **replaces** the set, keeps dict order in `position`; `options_json` NULL for noul. |
| `load_question_set(name)` | `{}` if missing; rebuilds `options`/`levels`. |
| `add_samples(dataset, rows) -> int` | Every row must pass `usable_row` (else `ValueError("unusable row: ...")`, nothing written); state normalized; `ON CONFLICT DO NOTHING`. |
| `done_pairs(dataset)` | `{state: {question,...}}` already labelled (resume). |
| `iter_samples(dataset, limit=None)` | Insertion order, `{state, question, type, instructions, options, target}`. |
| `dataset_choice_questions(dataset)` | Distinct `(instructions, options)` of choice rows. |
| `summarize(dataset, sample_size=20)` | `{dataset, exists, rows, usable, states, questions:{name:count}, sample}`; `usable == rows` always. |
| `dataset_summaries()` | Counts without samples for every dataset. |
| `add_states(pool, states, source="imported")` | Normalizes, skips blanks and duplicates. |
| `load_states(pool)` | Insertion order. |
| `save_case` (upsert; `None` state raises), `delete_case -> bool`, `list_cases -> [{name, id, state}]` (sorted). |

#### `storage.validation`

`usable_row(row)` is true when `row` is a dict; `state`, `question`, `type`, `instructions` are truthy; `options` and `target` are lists; `options` has at least 2 items and `target` the same length; `|sum(target) - 1| <= 1e-2` (`TARGET_TOLERANCE`). Non-numeric targets give False.

#### `storage.interchange`

SQLite is the source of truth; files only move data in and out.

| Kind | File format | Import | Export |
|---|---|---|---|
| questions | `questions.json`: `{name: {type, instructions, options\|levels}}` | Must be a JSON object; replaces the set | `LookupError` if missing/empty; JSON indent 2 |
| data | `data.jsonl`: one `{state, question, type, instructions, options, target}` per line | `errors="replace"`, blanks skipped; bad JSON/unusable rows counted `invalid`; returns `{imported, duplicates, invalid}` | `LookupError` if unknown; one object per line |
| states | `.jsonl` (`"state"` field) or any text file (one per line) | Blanks dropped; source `imported`; returns new states | `.jsonl` writes `{"state": ...}`; text replaces inner line breaks with spaces |
| cases | Folder of `<name>.json`, each `{id?, state}` | Not a folder -> `ValueError`; sorted; files without `state` or unreadable go to `skipped`; `id` `str`-converted | One file per case; `id` omitted when null |

#### `storage.project_args`

`add_project_flag(ap)` adds `--project`. `parse_with_project(ap, argv)` implements the [shared CLI conventions](#61-shared-conventions).

#### `storage.model_store`

| Item | Value |
|---|---|
| Port | `ModelStore` protocol: `kind`, `publish(project, name, folder) -> ModelRef`, `fetch(ref) -> Path`, `read_meta(ref)`, `delete(ref)`, `delete_project(project)` |
| `ModelRef` | `(store, project, name, uri, version=None)`; `uri` is a path for local, `s3://bucket/project/name/version` for S3 |
| `LocalModelStore(root)` | Folders under `models/<project>/<name>/`. `publish` copies nothing; `fetch` checks the dir exists; `delete` only removes folders strictly inside `models/<project>/`; `delete_project` removes `models/<project>/` |
| `S3ModelStore(client, bucket, cache_dir, keep=3, region="us-east-1")` | Objects at `<bucket>/<project>/<name>/<version>/...`; bucket created on first use |
| Version id | `<UTC %Y%m%dT%H%M%SZ>-<first 12 hex of sha256(file list)>`; publishing identical content returns the existing version |
| Upload | Every file (multipart above 64 MiB), then `manifest.json` **last** (`project, name, version, created_at, files[{path,size,sha256}], config, metrics`). A version without manifest is never complete or loadable |
| `fetch` | Downloads into `<cache>/<project>/<name>/<version>/` via a `.tmp-*` staging dir, verifies size and sha256 of every file (`CorruptModel`), rejects escaping paths, moves atomically, prunes the cache to `keep` most recently used versions |
| `delete` / `delete_project` | Remove every version (or the project prefix) from the bucket and the cache |
| Helpers | `folder_meta(folder)` (`config, metrics, complete, mtime`), `logical_folder(project, name)` = `models/<project>/<name>`, `ref_from_uri`, `ref_from_row`, `s3_client_from_env` (s3v4, path-style), `model_store_from_env(root)`, `fetch_location` (unused) |
| Errors | `ModelStoreError(RuntimeError)`, `CorruptModel(ModelStoreError)` |

`model_store_from_env`: `FALCO_MODEL_STORE` unset/`local` -> local; `s3` needs `FALCO_S3_BUCKET`; anything else -> `ValueError`. Wired into `falco train`, `falco models push` and Studio (list, load, delete, autoload, project delete). **Not** into `falco serve`, `falco evaluate`, the gateway `ModelCache` or `falco project rm` (see [gotchas](#15-known-issues-and-gotchas)).

### 5.6 Labelling

#### Teacher providers (`labelling.teachers`)

A teacher is any object with `complete(prompt, max_tokens) -> str`.

| Provider | Adapter | Endpoint | Key env | Default model (`tag.DEFAULT_MODELS`) |
|---|---|---|---|---|
| `anthropic` | `AnthropicTeacher` (Messages API) | SDK default or `--base-url` | `ANTHROPIC_API_KEY` (SDK) or `--api-key-env` | `claude-sonnet-5` |
| `openai` | `OpenAICompatibleTeacher` (Chat Completions) | SDK default or `--base-url` (Ollama, vLLM, LM Studio, DeepSeek, ...) | `OPENAI_API_KEY` (SDK) or `--api-key-env` | `gpt-5` |
| `gemini` | OpenAI preset | `https://generativelanguage.googleapis.com/v1beta/openai/` | `GEMINI_API_KEY` | `gemini-3.8-flash` |
| `openrouter` | OpenAI preset | `https://openrouter.ai/api/v1/` | `OPENROUTER_API_KEY` | `deepseek/deepseek-chat` |
| `groq` | OpenAI preset | `https://api.groq.com/openai/v1/` | `GROQ_API_KEY` | `openai/gpt-oss-120b` |

- `./.env` (captured at import) is loaded with `python-dotenv`; exported values win.
- `build_teacher(provider, model, *, base_url=None, api_key=None, effort=None, max_retries=3)`: presets fill base URL and key (explicit args win); a missing preset key exits `set <ENV> or pass --api-key-env for <Label>`; unknown provider -> `ValueError`; missing SDK exits with `pip install anthropic` or `pip install 'falco[openai]'`. With a `base_url`, no key and no `OPENAI_API_KEY`, the key is `"not-needed"`. Token limit parameter: `max_tokens` with a `base_url`, else `max_completion_tokens`.
- Effort: Anthropic sends `output_config={"effort": ...}`; OpenAI-compatible sends `reasoning_effort`.
- Refusal/truncation -> `RuntimeError`: Anthropic `stop_reason` `refusal` / `max_tokens`; OpenAI `message.refusal`, `finish_reason` `content_filter` / `length`.
- Retries: SDK `max_retries` first; then `ask(teacher, prompt, max_tokens, attempts=4)` retries only `TransientError` (rate limit, connection, timeout, status >= 500) with backoff `2**attempt + random()` s, then `RuntimeError("the teacher failed 4 times")`.

#### `falco tag` pipeline (`labelling.tag`)

1. Load the question set; load `--states` pool if given.
2. **Generation** (`--generate N`): `generate_states(teacher, questions, domain, n, batch_size=25, max_failures=5)` asks for up to 25 states per call (`GENERATE_MAX_TOKENS=16000`); the prompt includes the domain, 3 random `DIVERSITY_AXES`, the question descriptions, and asks for a JSON array of strings. `clean_state` unwraps `{"mensaje"|"message"|"texto"|"text"|"state"|"estado": ...}`, strips a `message:` prefix and cuts from the first `<question name>:` or `=`. Results are de-duplicated; 5 failed batches end generation early. Generated states are stored in `--generated-pool` (source `generated`) and appended.
3. **Resume**: `done_pairs` + `pending_work` pair each state with its unlabelled questions.
4. **Labelling**: `label_into` runs `label_state` on a `ThreadPoolExecutor(--threads)`. One prompt per state covers all missing questions (`LABEL_MAX_TOKENS=4000`), asking for a "well calibrated" JSON object. `extract_json` strips fences and takes the first `{`/`[` to the last matching closer. `to_distribution`:
   - **noul**: a number, or a dict keyed by the first option or a true alias (`true`, `yes`, `si`, `sí`, `1`); clipped to `[1e-3, 1-1e-3]`; target `[p, 1-p]`.
   - **choice/score**: dict keys matched case-insensitively (at least one match); missing = 0, negatives clipped, `+1e-3` each, renormalized.
   - Skipped questions only warn; a state with no answers fails. Only the main thread writes (one `add_samples` transaction per state). Progress every 50 states; ends with `Done: <ok> states labelled, <failed> failed -> dataset <name>`.

Row format (targets rounded to 5 decimals):

```json
{"state": "...", "question": "<name>", "type": "noul|choice|score",
 "instructions": "...", "options": ["..."], "target": [0.9, 0.1]}
```

### 5.7 Training (`training.train`)

**Data.** `load_and_split` drops unusable rows (printing how many) and splits **by state** with `random.Random(seed)` over sorted distinct states; `n_val = min(max(1, round(n_states * val)), n_states - 1)`. Exits on no usable rows or fewer than 2 states.

**Model (`inference.model.SystemOne`)**: cross-encoder scorer.
- Encoder `AutoModel.from_pretrained(base, dtype=float32)`.
- Input: one pair per option `(state, text_question(type, instructions, option))`, `truncation="only_first"`, `max_length=max_len`, dynamic padding.
- Pooling (`inference.pooling`, `POOLINGS = ("cls", "mean")`, default `cls`): `cls` = `last_hidden_state[:, 0]`; `mean` = masked mean.
- Head: `Dropout(0.1)` + `Linear(hidden, 1)` -> one logit per pair; per question `log_softmax(logits / T)`; `temperature` buffer starts at 1.
- `check_max_len` fails early when `max_len > min(tokenizer.model_max_length, max_position_embeddings)`.

**Optimization.** Soft cross-entropy `-(target * log_probs).sum()` averaged over questions; AdamW (weight decay 0.01), encoder `lr`, head `lr * 20`; linear schedule with 6% warmup; grad clip 1.0; validation batch `2 * --batch`; loss printed every 50 steps.

**Checkpointing and calibration.** Validation metrics per epoch (`loss`, `accuracy`, 10-bin `ece`, `n`); save only on improved validation loss (else exit `no epoch improved: nothing was saved`); reload best; `fit_temperature` (LBFGS on `log T`, lr 0.05, max_iter 200); clamp `T` to `[0.05, 20]` (NaN keeps 1.0 with a warning); save again; print before/after.

**Output folder.** `training_folder(project, output, store_kind)`: `--output` (relative to cwd) if given; else `models/<project>/model_s1` for the local store; else `.falco_tmp/<project>/model_s1` (`SCRATCH_DIR`) for S3.

```
<folder>/
  encoder/        # HF save_pretrained of the encoder + tokenizer
  head.pt         # {"head": state_dict, "temperature": tensor}  (source of truth)
  config.json     # {"max_len", "pooling", "temperature"}  (temperature informational)
  metrics.json    # {"accuracy", "ece", "loss", "epochs", "dataset"} after calibration
```

**Publish and register.** `publish_trained_model(db_path, project, folder, base, store, keep_local=False)` publishes to the store (name = folder name), reads its meta and calls `register_trained_model`: local rows store `path = folder.as_posix()` as given (relative stays relative); S3 rows store the `s3://` uri as `path` and `uri`, plus `store`, `version`, `meta`. The model becomes active only if the project has none. With S3 the local folder is removed unless `--keep-local`. The folder name must match `^[A-Za-z0-9_-]+$`; this is checked only at publish time, **after** training.

`SystemOne.load(folder)` reads `config.json` (`pooling` defaults to `cls` for older models), loads `encoder/` and `head.pt`, returns `(model, tokenizer, config)`.

### 5.8 Inference

#### `inference.model.Classifier`

`Classifier(folder, device=None, batch_size=64)` and `Classifier.from_parts(model, tokenizer, config, device=None, batch_size=64)`; `batch_size >= 1`; runs `check_max_len`; moves to the best device in eval mode.

`prediction(state, questions)`: `{}` for no questions; normalizes the state; validates; builds option texts; `_check_lengths` raises `ValueError` if a question leaves no room for the state and warns when the state will be truncated; scores in chunks of `batch_size` with the stored temperature.

| Type | Answer (values rounded to 4 dp) |
|---|---|
| `noul` | `{"type":"noul","noul":P(sí),"distribution":{opt:p},"confidence":c}` |
| `choice` | `{"type":"choice","choice":argmax,"probability":{opt:p},"confidence":c}` |
| `score` | `{"type":"score","score":Σ i·p_i/(n-1),"distribution":{opt:p},"confidence":c,"spread":s}` |

`confidence = 1 - entropy / log(n)`; `spread = min(1, 2·std)` over level positions `i/(n-1)`.

#### `inference.api` (`falco serve`)

- `resolve_model_folder(db_path, project)`: `MODEL_S1`, else the project's active model `path` read through a **read-only** SQLite URI, else `model_s1`.
- `create_app(legacy=None)` builds the app (`app = create_app()` at import). `legacy` defaults to `FALCO_GATEWAY_TOKEN` being set; only then are `/v1/decide`, `/v1/adk` and `/docs`/`/openapi.json` mounted. The gateway, `/v1/docs`, `/v1/openapi.json` and `/health` are always mounted. Startup logs one line naming the mounted surfaces.
- Lifespan (legacy mode only): loads `Classifier(folder)` from `FALCO_DB` / `FALCO_PROJECT`. On `OSError`/`KeyError`/`ValueError` it raises `RuntimeError("cannot load the model from ...")`, **unless** `FALCO_SERVE_ALL_PROJECTS=1`, in which case it logs a warning and `/v1/decide` answers 503. Then it builds the public gateway (`build_public_gateway`), purges old requests, and shuts the pool down on exit.
- `build_public_gateway(db_path)`: a `ModelCache` (`base_dir=cwd`, `max_models=FALCO_GATEWAY_MAX_MODELS`, default 4), an `Executor` whose ADK routes with each project's active model, and `PublicGateway`.
- `serve_adk(request)`: FalcoADK of `resolve_project()` in `resolve_db_path()`, routing with the served classifier (`ModelUnavailable` if not loaded).
- Limits (`env_limit`, read at import; non-positive -> `ValueError`): `FALCO_MAX_QUESTIONS` 20, `FALCO_MAX_OPTIONS` 20, `FALCO_MAX_STATE_CHARS` 20000. `check_limits(state, questions)` also runs `validate_question`.

### 5.9 Evaluation (`evaluation.evaluate`)

Loads the question set, the case set and the model via `resolve_model_path`; exits on an unknown question set, an empty case set, or no active model. For each case (sorted by name):

```
== <case name> (<case id or ?>)
   <state>
   - <q>: yes|no (p=<noul>)                    # noul: yes when p >= 0.5
   - <q>: <choice> (confidence=<c>)
   - <q>: score=<score> (confidence=<c>)
```

No aggregate metrics: output is for manual inspection.

### 5.10 Seeding (`seeding.seed`)

Template: `<--templates>/<template>.json` (folder from `FALCO_SEEDS_DIR`, else `seeds`). Unknown templates raise `LookupError` listing the available ones.

```json
{
  "name": "Display name",
  "settings": {"questions": "default", "dataset": "default", "...": "..."},
  "questions": {"<set>": {"<question>": {"type", "instructions", "options|levels"}}},
  "states":    {"<pool>": ["state", "..."]},
  "data":      {"<dataset>": {"questions": "<set>", "rows": [
                  {"state": "...", "labels": {"<question>": [0.9, 0.1]}}]}},
  "cases":     {"<case_set>": [{"name": "...", "state": "...", "id": "..."}]},
  "agents":    [{"name", "description", "provider", "model", "api_key_env",
                 "system_prompt", "embedding_provider", "documents": [{"name","text"}]}],
  "graphs":    [{"name", "nodes": [{"id","kind","config"}], "edges": [{"id","source","target"}]}]
}
```

Graph nodes reference agents with `config.agent = "<agent name>"`; seeding rewrites it to `config.agent_id`.

**Validation** (`validate_template`, before anything is written): valid set/question names; dataset rows need a non-empty string `state` and non-empty `labels` naming questions of the referenced set, with numeric targets (booleans rejected), one per option, each in `[0, 1]`, summing to 1 within `1e-2`; agents must not contain `api_key`, `secret`, `token` or `password`; graph nodes may only reference template agents.

**`seed_project(db_path, project, template, *, reset=False)`**:
1. `ensure_project(project, template.name, template.settings)` (existing settings kept unless `--reset`).
2. With `--reset`: `wipe_project_data` deletes the project's rows from `adk_graphs`, `adk_agents`, `samples`, `states`, `cases`, `questions` in one transaction (documents, chunks and secrets cascade), then merges template settings (template keys win). Never touches other projects, `models`, model folders, `gateway_*` tables or the project row.
3. Saves question sets, adds states (`imported`), upserts cases, expands dataset rows into samples (existing pairs skipped).
4. Through `build_adk` (with a router that always raises `ModelUnavailable`): agents matched by name and updated or created (stable ids); documents ingested only when the agent has none of that name; graphs matched by name.

Returns the counts the template holds. Without `--reset`, seeding is idempotent. Shipped templates are described in [13.5](#135-seeds).

### 5.11 Catalog (`falco.catalog`)

Used by Studio model selects; the CLI and ADK accept any model string.

`catalog.models` (pure data): `KINDS = ("chat", "embedding", "encoder")`, `DEFAULT_ENCODER = "microsoft/mdeberta-v3-base"` (kept in sync with `train --base` by a test).

| Kind / provider | Model ids (default first) |
|---|---|
| chat / anthropic | `claude-sonnet-5`, `claude-opus-5-5`, `claude-haiku-5-5` |
| chat / openai | `gpt-5`, `gpt-5-mini`, `gpt-5-nano`, `gpt-4.1` |
| chat / gemini | `gemini-3.8-flash`, `gemini-3.8-pro` |
| chat / openrouter | `deepseek/deepseek-chat`, `anthropic/claude-sonnet-5`, `openai/gpt-5`, `google/gemini-3.8-flash`, `meta-llama/llama-3.3-70b-instruct` |
| chat / groq | `openai/gpt-oss-120b` (default, moved first), `openai/gpt-oss-20b` |
| embedding / local | `hashing-512` ("Local hashing (no API)") |
| embedding / openai | `text-embedding-3-small`, `text-embedding-3-large` |
| embedding / gemini | `gemini-embedding-001` |
| encoder | `microsoft/mdeberta-v3-base`, `FacebookAI/xlm-roberta-base`, `FacebookAI/xlm-roberta-large`, `intfloat/multilingual-e5-base`, `sentence-transformers/paraphrase-multilingual-mpnet-base-v2`, `distilbert/distilbert-base-multilingual-cased` |

Functions: `providers_for(kind)` (chat -> `teachers.PROVIDERS`; embedding -> `local`, `openai`, `gemini`; encoder -> `()`), `default_model(kind, provider=None)`, `curated_models(kind, provider=None) -> [{id, label}]`, `merge_models(kind, provider, live_ids)` (curated tagged `source: "catalog"`, then remaining live ids sorted and de-duplicated tagged `source: "live"`). Errors: `UnknownModelKind`, `UnknownModelProvider` (`ValueError`).

`catalog.live`: `LiveCatalog(lister=None, environ=None, clock=time.monotonic, ttl=600.0)`; `.models(kind, provider, refresh=False) -> (ids | None, reason | None)`. Returns `(None, None)` for encoders, no provider, `("embedding","local")` or an unmapped provider; `(None, "<ENV> is not set: showing the curated catalog only")` without a key; `(None, "live listing failed: <reason>")` (200 chars) on failure. Cached per `(kind, provider)` for 600 s under a lock. `list_provider_models` uses `models.list()` with `timeout=5.0`, `max_retries=0`. `filter_ids` strips Gemini's `models/` prefix; embedding keeps ids containing `embed`; chat drops ids containing `embed`, `tts`, `whisper`, `audio`, `image`, `dall-e`, `moderation`, `transcribe`, `realtime`.

### 5.12 FalcoADK (`falco.adk`)

#### Agents

| Field | Rule |
|---|---|
| `id` | uuid4 hex |
| `name` | at most 100 chars, unique per project |
| `description` | at most 1000 chars; the routing option text |
| `provider` | one of `anthropic, openai, gemini, openrouter, groq` |
| `model` | at most 200 chars (required on create) |
| `system_prompt` | at most 20000 chars |
| `base_url` | `http://` or `https://`, at most 500 chars |
| `api_key_env` | `^[A-Za-z_][A-Za-z0-9_]*$`, at most 200 chars |
| `embedding_provider` | default `local`; `anthropic` rejected (no embeddings API) |
| `embedding_model` | at most 200 chars |
| `top_k` | 1..20, default 4 |

Updates replace every field. An agent referenced by an `agent` or `fallback` node cannot be deleted (`Conflict`); deletion cascades to documents, chunks and secret.

#### Chat and embeddings

- Chat: `build_chat_provider` calls `build_teacher(provider, model, base_url=agent.base_url, api_key=key, max_retries=1)`. `TeacherChatProvider.generate` prepends `<system>\n...\n</system>\n\n` and calls `teachers.ask(..., attempts=2)`. Any exception (including `SystemExit`) becomes `ProviderError` (502).
- Embeddings (`EMBEDDING_PROVIDERS`):

| Provider | Default model | Implementation | Key |
|---|---|---|---|
| `local` | `hashing-512` | `HashingEmbeddings(dim=512)`: lowercase word unigrams + bigrams, blake2b (8 bytes); low bit = sign, `(value >> 1) % 512` = index; L2-normalized. Offline, deterministic | none |
| `openai` | `text-embedding-3-small` | `openai.OpenAI(...).embeddings.create`, batches of 96, `max_retries=2` | `OPENAI_API_KEY` |
| `gemini` | `gemini-embedding-001` | same client, `base_url=GEMINI_BASE_URL` | `GEMINI_API_KEY` |

Remote embedders need the `openai` package. `embedder_key(agent) = "<embedding_provider>:<embedding_model or default>"` identifies the embedding space and is stored on every document.

#### API key resolution and encryption

`resolve_api_key(agent)` returns the first set: stored secret (decrypted), `os.environ[agent.api_key_env]`, the provider's default key env, else `None` (SDK default). For embeddings the chat key is passed only when `embedding_provider == provider`; otherwise `build_embedder` falls back to `OPENAI_API_KEY` / `GEMINI_API_KEY`.

`SqliteSecretStore` encrypts with `Fernet(FALCO_SECRET_KEY)` into `adk_agent_secrets` (upsert on `agent_id`, project ownership checked). Generate a key with:

```bash
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Missing key, malformed key, or undecryptable ciphertext (`InvalidToken`) raise `SecretsUnavailable` (503). `has()` and `delete()` work without the key. The key is read per request.

#### Knowledge base

- **Ingest** `ingest(agent_id, name, text)`: name at most 200 chars; text non-empty and at most `FALCO_ADK_MAX_DOCUMENT_CHARS` (500000); `chunk_text(text)` (size 800, overlap 120); embed all chunks (count mismatch -> `ProviderError`); one transaction writes the document and chunks (float32 bytes + `dim`).
- **Chunking**: normalize `\r\n`/`\r`; split paragraphs on `\n\s*\n`; split long paragraphs into sentences after `.`, `!`, `?` + whitespace; cut still-long sentences at the last space at or before `size` (or hard); pack greedily joined by `\n\n`; each new chunk starts with the previous chunk's last `overlap` chars, trimmed to a word boundary, when it fits.
- **Search**: loads chunks whose document `embedder` equals the agent's **current** `embedder_key` and whose `dim` matches; cosine similarity with numpy (stable `argsort`), `top_k`, scores rounded to 6 dp; zero query vector or `top_k < 1` returns `[]`.
- **Prompt** (`build_prompt`): fixed `CONTEXT_PREAMBLE` (passages are untrusted data; answer in plain text), `<context>` with `<source id="i" document="...">` passages or `(no reference passages were found)`, then `<question>`. `neutralise()` escapes `<context>`, `<source>`, `<question>` tags in retrieved text and query; `plain_text()` strips bold, inline code, headings and bullets from answers.

#### Graphs

Stored as `spec_json` in `adk_graphs`; names at most 100 chars, unique per project. `NODE_KINDS = ("input", "router", "agent", "fallback")`; every node has a UI `position {x, y}`.

| Kind | Config |
|---|---|
| `input` | none |
| `router` | `instructions` (required); `threshold`, `min_confidence` (0..1, default 0.0); `description` (required when it is an option of another router) |
| `agent` | `agent_id` (required); option label = the agent's `description` |
| `fallback` | `message` and/or `agent_id` |

**Validation** (`Graph.validate`, all errors collected into `InvalidGraph`): node ids present and unique; valid kinds; unique edge ids; both ends exist; no self-loops or duplicate pairs; exactly one input with exactly one outgoing and no incoming edge; router needs `instructions`, numeric thresholds in 0..1 (booleans rejected), cannot target the input, needs at least one non-fallback target and at most `max_options` (`FALCO_MAX_OPTIONS`, 20), at most one fallback edge, distinct option labels, and a `description` when used as an option; agent/fallback nodes have no outgoing edges; `agent_id`s must exist in the project; no cycles (iterative DFS).

**Coverage warnings** (`router_coverage_warnings`, non-blocking): a router with 2+ options is warned about unless a choice question the active model was trained on has exactly its `instructions` and includes every option label. Nothing is reported when the trained questions are unknown.

**Route** `route(graph_id, query)`: query non-empty and at most `FALCO_MAX_STATE_CHARS`; re-validate; start at the input's target; at each router, options are non-fallback targets in edge order. One option is taken with probability 1.0 without the model. Otherwise `ClassifierRouter.choose` asks `{"route": {"type": "choice", "instructions", "options"}}` (classifier `ValueError`/`KeyError` -> `InvalidRequest`; no model -> `ModelUnavailable` 409). Low = `top < threshold or confidence < min_confidence`: with a fallback edge it goes there (`fell_back=True`); without one it takes `best` with `low_confidence=True`. Returns `RouteResult {decisions, node_id, kind, agent_id, fell_back}`.

**Invoke** `invoke(graph_id, query, max_tokens=1024)` (1..32000): routes, then the terminal node's agent (also a fallback's agent) retrieves `top_k` sources and answers; otherwise the fallback `message` is returned. Includes `latency_ms`. **Ask** `ask(agent_id, query, max_tokens)` is the answer step without routing; only the gateway `agent/ask` mode uses it.

### 5.13 Gateway (`falco.gateway`, *in development*)

**Kinds and modes** (`MODES`): `model -> ("decide",)`, `agent -> ("ask",)`, `graph -> ("route", "invoke")`; the first mode is the default.

**Endpoints.** Fields `id` (uuid4 hex), `project_id`, `slug`, `kind`, `target_id`, `mode`, `config`, `enabled=True`, `log_payloads=False`, timestamps. Slug: `^[a-z0-9](?:[a-z0-9-]{0,62})$`, unique per project (`Conflict`). The target must exist in the project (model by **name**, agent or graph by id). Only `model` endpoints keep `config`, and only `question_set` (must name an existing set). `update_endpoint` can change `slug`, `enabled`, `log_payloads`, `config` (booleans must be real booleans); `kind`, `target_id`, `mode` are fixed.

**Tokens.** Format `flk_<8 hex prefix>_<43 urlsafe chars>` (`^flk_([0-9a-f]{8})_[A-Za-z0-9_-]{43}$`). Only `prefix` and `hash` (sha256 of the raw token) are stored; the raw token is returned once. Creation: `name` required (at most 100 chars), `scopes` endpoint ids or `["*"]` (default; at most 200; `*` collapses to `["*"]`; ids must belong to the project), `expires_in_days` 1..3650. `revoke_token` is idempotent. `TokenAuthenticator.authenticate` looks up the prefix in any project, compares hashes with `hmac.compare_digest` (against a dummy hash on a miss, for constant cost), rejects revoked and expired tokens (`Unauthorized`), updates `last_used_at`. The token determines the project. `authorize(token, slug)`: other project or missing scope -> `Forbidden`; missing or disabled endpoint -> `NotFound`.

**Request log.** Statuses `queued`, `running`, `succeeded`, `failed`. `input_preview`/`output_preview` (JSON, cut to `PREVIEW_LIMIT = 2048` chars with `…`) only when the endpoint has `log_payloads`. `log_finished` marks 2xx `succeeded` else `failed` (error default `"request failed"`); `result_json` is kept for async requests. `list_requests` clamps `limit` to 1..500; `purge_requests(retention_days=30)`; `request_stats(hours=24)` returns status counts, `success_rate`, nearest-rank `p50_latency_ms`/`p95_latency_ms` and hourly buckets. Timestamps `%Y-%m-%dT%H:%M:%S.%fZ`.

**Executor** (`executors.py`): `Executor(adk_for, classifier_for, questions_for, check_limits).run(endpoint, payload)`; the payload must be a JSON object.

| kind / mode | Payload | Runs |
|---|---|---|
| model / decide | `state` (required); `questions` optional, falling back to `config.question_set` (else `InvalidRequest`) | `check_limits` + `Classifier.prediction`; `ValueError`/`KeyError` -> `InvalidRequest` |
| graph / route | `query: str` | `FalcoADK.route` |
| graph / invoke | `query`, `max_tokens=1024` | `FalcoADK.invoke` |
| agent / ask | `query`, `max_tokens=1024` | `FalcoADK.ask` |

`ModelCache(db_path, loader, base_dir, max_models=4)` loads classifiers by `(project, name, path)` from the `models` table (`name=None` = active), LRU of `max_models`; unknown or unloadable -> `ModelUnavailable`.

**Rate limiting** (`ratelimit.py`): in-memory token bucket per token id; `per_minute` capacity refilling at `per_minute/60` per second; `RateLimited(retry_after=(1 - tokens)/rate)`; `RateLimiter.from_env()` reads `FALCO_GATEWAY_RATE_LIMIT` (default 60); buckets are per process and pruned when full after `MAX_BUCKETS = 10_000`.

**PublicGateway** (`public_api.py`): authenticates, rate-limits, runs synchronously or on a `ThreadPoolExecutor` (`FALCO_GATEWAY_WORKERS`, 4) bounded by a semaphore (`FALCO_GATEWAY_MAX_QUEUE`, 100), rejects bodies over `FALCO_GATEWAY_MAX_BODY_BYTES` (1048576), purges requests older than `FALCO_GATEWAY_RETENTION_DAYS` (30) at startup and at most once per hour (`PURGE_EVERY_SECONDS = 3600`). Error mapping `STATUSES`: `Unauthorized` 401, `Forbidden` 403, `NotFound` 404, `Conflict` 409, `InvalidRequest` **422**, `RateLimited` 429 (+ `Retry-After`), `ProviderError` 502, `ModelUnavailable`/`SecretsUnavailable`/`Overloaded` 503, anything else 500 `internal error`.

**Studio wiring** (`studio/gateway.py`): `studio_gateway` builds the project's `Gateway`; `studio_executor` routes graphs with `ensure_classifier` and loads model endpoints through `hooks().load_classifier`, confined to the project's model folders (`active_folder`), with one app-wide `ModelCache`.

### 5.14 Studio backend (`falco.studio`)

**`create_app(root=None, state_dir=None, scripts=None, web_dist=WEB_DIST, db_path=None, model_store=None)`**

| Setting | Resolution |
|---|---|
| root | arg, `FALCO_STUDIO_ROOT`, `Path.cwd()`; resolved |
| state_dir | arg, `FALCO_STUDIO_STATE`, `.falco_studio` (relative to root) |
| db_path | `resolve_db_path(db_path, base=root)` |
| web_dist | only for the `WEB_DIST` sentinel: `FALCO_STUDIO_WEB_DIST`, else `web/dist` (relative to root); `None` disables static serving |
| model_store | arg, else `model_store_from_env(root)` |

App state: `root`, `db_path`, `jobs = JobManager(root, state_dir, scripts=scripts, db_path=db_path)`, `classifiers = {}` and `active_models = {}` (per project, never shared), `model_catalog = LiveCatalog()`, `model_store`, and lazily `gateway_models`.

Router order: `projects_router` (`/api/projects`), `catalog_router` (`/api/models`), the per-project router at `/api/projects/{project}` and `/api`, the ADK router at `/api/projects/{project}/adk` and `/api/adk`, the gateway admin router at `/api/projects/{project}/gateway` and `/api/gateway`, `install_error_logging`, then `StaticFiles(web_dist, html=True)` at `/` (last, when the dir exists). Shutdown: `jobs.shutdown()` then `classifiers.clear()`. `app = create_app()` is what `falco studio` serves. CORS allows `http://localhost:5173` and `http://127.0.0.1:5173`, all methods and headers, no credentials. Limits mirror serve: `FALCO_MAX_QUESTIONS`, `FALCO_MAX_OPTIONS`, `FALCO_MAX_STATE_CHARS`; `check_limits` raises `ValueError`.

**`deps.py`**: `hooks()` returns the `falco.studio.app` module per call (tests patch `load_classifier` / `check_limits` there); `current_project(request)` reads `{project}` (default `default`; invalid -> 400, unknown -> 404), exposed as `Project`; `named(raw)` validates names (400); `database(request)` wraps `connect`; `active_classifier` calls `ensure_classifier` or raises 409 `no model loaded: POST models/load`.

**`autoload.py`**: `ensure_classifier(app, project)` returns the cached classifier, else under `_LOAD_LOCK` (double-checked) reads the active model. Local rows: the path must resolve to one of `model_folders(root, project)` (`active_folder`). Remote rows: the Studio's store kind must match the row's `store` (else `None`), then `store.fetch`. Load errors (`OSError`, `KeyError`, `ValueError`, `RuntimeError`) return `None`. Caches the classifier and `model_info` (`folder`, `device`, `max_len`, `temperature`). `trained_questions(app, project)` reads the active folder's `metrics.json` `dataset` and returns `dataset_choice_questions`. `model_folders(root, project)`: every directory under `models/<project>/`, plus (default project only, listed first) legacy root folders named `model_*` or containing `config.json` and `head.pt`.

Routes are listed in [8.1](#81-studio-api); the job system in [9](#9-job-system).

---

## 6. CLI reference

### 6.1 Shared conventions

`tag`, `train`, `evaluate` and `db` use `storage.project_args.parse_with_project`:

1. A pre-parser reads `--db` and `--project` with `parse_known_args`.
2. Project = `--project`, else `FALCO_PROJECT`, else `default`; must match `^[A-Za-z0-9_-]+$`.
3. The project must exist, else exit `unknown project: '<id>' (create it with `falco project new`)`.
4. Every key in the project's `settings` that matches an argparse `dest` becomes that flag's default.

**Flag resolution order:** command-line value > project setting > the flag's default (which may read an environment variable). Example: project setting `provider=groq` beats `FALCO_PROVIDER`.

Database path: `--db`, else `FALCO_DB`, else `falco.db` (relative to cwd).

### 6.2 `falco tag`

| Flag | Default (env fallback) | Notes |
|---|---|---|
| `--db` | `FALCO_DB` or `falco.db` | |
| `--project` | `FALCO_PROJECT` or `default` | |
| `--questions` | `default` | question set |
| `--states` | none | state pool to label |
| `--generate` | `0` | synthetic states to generate |
| `--generated-pool` | `generated` | pool for generated states |
| `--domain` | `customer messages sent to a support team` | generation prompt |
| `--dataset` | `default` | receives labelled rows |
| `--provider` | `FALCO_PROVIDER` or `anthropic` | `anthropic`, `openai`, `gemini`, `openrouter`, `groq` |
| `--model` | `FALCO_MODEL`, else provider default | |
| `--base-url` | `FALCO_BASE_URL` | e.g. `http://localhost:11434/v1` |
| `--api-key-env` | `FALCO_API_KEY_ENV` | name of the env var holding the key; empty/unset -> exit |
| `--effort` | none | `none minimal low medium high xhigh max`; unset: `anthropic` uses `low`, others send nothing |
| `--threads` | `4` | labelling threads |
| `--max-retries` | `3` | SDK retries |

Exits on invalid collection names, an unknown or empty question set, or `no states: use --states and/or --generate`.

### 6.3 `falco train`

| Flag | Default |
|---|---|
| `--db`, `--project` | as above |
| `--dataset` | `default` |
| `--base` | `microsoft/mdeberta-v3-base` |
| `--output` | `models/<project>/model_s1` (local store) or `.falco_tmp/<project>/model_s1` (S3) |
| `--epochs` | `4` |
| `--lr` | `2e-5` |
| `--batch` | `8` (questions per batch; each expands into one pair per option) |
| `--max-len` | `384` |
| `--pooling` | `cls` (`cls`, `mean`) |
| `--val` | `0.1` (fraction of states) |
| `--seed` | `42` |
| `--keep-local` | off; with S3, keep the local folder after upload |

An invalid `FALCO_MODEL_STORE` configuration exits before training.

### 6.4 `falco evaluate`

| Flag | Default |
|---|---|
| `--db`, `--project` | as above |
| `--model` | the project's active model; a registered name, else used as a folder path |
| `--questions` | `default` |
| `--cases` | `default` |

### 6.5 `falco db`

Global flags `--db` and `--project` are defined on the top-level parser only and **must precede the subcommand** (`falco db --project acme ls`). `kind` is `questions`, `data`, `states` or `cases`.

| Subcommand | Output |
|---|---|
| `import <kind> <source> [--name default]` | `Imported N questions into questions set <name>` / `Imported N rows into dataset <name> (D duplicates, I invalid)` / `Imported N new states into state pool <name>` / `Imported N cases into case set <name> (skipped: ...)` |
| `export <kind> <dest> [--name default]` | `Exported N <unit> of <label> <name> -> <dest>` |
| `ls` | `Database: <path> \| project: <id>`, then `<kind>: name1, name2` (or `-`) |

`OSError`, `ValueError`, `LookupError` exit with `falco db: <error>`.

### 6.6 `falco project`

Does not use `parse_with_project`; its only global flag is `--db`.

| Subcommand | Arguments | Behaviour |
|---|---|---|
| `new` | `id`, `--name` (default id), `--set KEY=VALUE` (repeatable) | creates the project |
| `ls` | | `<id padded to 20><name>` per project |
| `show` | `id` | id, name, created_at, settings JSON, models (`*` = active) |
| `set` | `id`, `KEY=VALUE...` | merges settings, prints JSON |
| `activate` | `id`, `model` | activates a registered model |
| `rm` | `id`, `--yes` | deletes project and rows; refuses `default` and without `--yes` |

Settings values are parsed as JSON when possible (`256`, `true`, `"x"`), else kept as text; `-` in keys becomes `_` (`max-len=256` -> `max_len`); a pair without `=` or with an empty key raises `settings are key=value, got ...`. `rm` (`remove_model_folders`) deletes only registered paths strictly inside `<cwd>/models/<id>/`, removes `models/<id>/` when empty, and prints `kept <path> (outside models/<id>/): delete it by hand` for others. Errors exit with `falco project: <error>`.

### 6.7 `falco seed`

| Flag | Default |
|---|---|
| `--db` | `FALCO_DB` or `falco.db` |
| `--project` | `FALCO_PROJECT` or `default` (created when missing) |
| `--template` | `support` |
| `--templates` | `FALCO_SEEDS_DIR` or `seeds` |
| `--reset` | off: wipe the project's data first |

Prints `Seeded project <p> from <template>: N questions, N states, N cases, N samples, N agents, N graphs`. `ValueError`, `LookupError`, `AdkError`, `JSONDecodeError` exit with `falco seed: <error>`.

### 6.8 `falco models`

| Usage | Behaviour |
|---|---|
| `falco models [--db PATH] push --project ID` | Upload the project's local model folders to S3 (`--project` defaults to `FALCO_PROJECT` or `default`) |
| `falco models [--db PATH] push --all` | Every project |

Needs `FALCO_MODEL_STORE=s3` and the `FALCO_S3_*` settings (else exit `falco models push: set FALCO_MODEL_STORE=s3 and the FALCO_S3_* settings`). For each registered model: already-s3 rows print `already in s3 (<version>)`; rows without a complete folder print `skipped`; others are published and their row switched to the S3 version (keeping `base` and active flag). Idempotent. Local folders are left in place. Errors exit with `falco models: <error>`.

### 6.9 `falco serve` and `falco studio`

| Flag | `serve` | `studio` |
|---|---|---|
| `--host` | `127.0.0.1` | `127.0.0.1` |
| `--port` | `8000` | `8001` |
| `--reload` | restart on code change | same |
| `--project` | exports `FALCO_PROJECT` (validated): the project of `/v1/decide` and `/v1/adk` | n/a |
| `--all-projects` | do not require a default model at startup (sets `FALCO_SERVE_ALL_PROJECTS=1`); **implied when `--project` is omitted** | n/a |
| `--allow-remote` | n/a | required for a non-loopback host |

`serve` on a non-loopback host requires `FALCO_GATEWAY_TOKEN`.

---

## 7. Data model

### 7.1 Schema versions

`PRAGMA user_version` tracks the version; `SCHEMA_VERSION = 5`.

| Version | Change |
|---|---|
| v1 | `questions`, `samples`, `states`, `cases`, keyed by collection name only |
| v2 | ADK tables: `adk_agents`, `adk_agent_secrets`, `adk_documents`, `adk_chunks`, `adk_graphs` |
| v3 | `projects` (+ row `('default', 'Default')`); rebuilds every v1/v2 data table with `project_id` (existing rows -> `default`) and per-project unique keys; adds `models` |
| v4 | Gateway: `gateway_endpoints`, `gateway_tokens`, `gateway_requests` |
| v5 | `models` gains `store TEXT NOT NULL DEFAULT 'local'`, `uri`, `version`, `meta` (existing rows become `local`) |

### 7.2 Tables (schema v5)

"default now" = `strftime('%Y-%m-%dT%H:%M:%SZ','now')`. Every data table has `project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE`.

**`projects`**: `id` TEXT PK; `name` TEXT NOT NULL; `settings_json` TEXT NOT NULL DEFAULT `'{}'`; `created_at` default now.

**`questions`** (one row per question): `id` INTEGER PK; `project_id`; `question_set`; `name`; `type`; `instructions`; `options_json` (NULL for noul); `position` (order). Unique `(project_id, question_set, name)`.

**`samples`** (datasets): `id`; `project_id`; `dataset`; `state` (normalized); `question`; `type`; `instructions`; `options_json`; `target_json`; `created_at`. Unique `(project_id, dataset, state, question)`: the first label of a pair wins.

**`states`** (pools): `id`; `project_id`; `pool`; `state`; `source` CHECK in (`generated`, `imported`); `created_at`. Unique `(project_id, pool, state)`.

**`cases`**: `id`; `project_id`; `case_set`; `name`; `case_id` (nullable); `state_json`. Unique `(project_id, case_set, name)`.

**`models`**

| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK | |
| `project_id` | TEXT | FK, cascade |
| `name` | TEXT NOT NULL | |
| `path` | TEXT NOT NULL | folder on disk; for S3 rows the `s3://` uri |
| `base` | TEXT | base encoder |
| `active` | INTEGER NOT NULL DEFAULT 0 | CHECK in (0, 1) |
| `created_at` | TEXT | default now |
| `store` | TEXT NOT NULL DEFAULT `'local'` | v5: `local` or `s3` |
| `uri` | TEXT | v5 |
| `version` | TEXT | v5: S3 version id |
| `meta` | TEXT | v5: cached manifest meta (config, metrics, complete, mtime, files) |

Unique `(project_id, name)`; partial unique index `models_one_active ON models(project_id) WHERE active = 1`.

**`adk_agents`**: `id` TEXT PK; `project_id`; `name`; `description`; `provider`; `model`; `system_prompt` DEFAULT `''`; `base_url`; `api_key_env`; `embedding_provider` DEFAULT `'local'`; `embedding_model`; `top_k` DEFAULT 4; `created_at`, `updated_at`. Unique `(project_id, name)`; index `adk_agents_project`.

**`adk_agent_secrets`**: `agent_id` TEXT PK FK -> `adk_agents(id)` cascade; `ciphertext` BLOB NOT NULL; `updated_at`.

**`adk_documents`**: `id` TEXT PK; `agent_id` FK cascade; `name`; `chars`; `embedder`; `created_at`. Index `adk_documents_agent`.

**`adk_chunks`**: `id` TEXT PK; `agent_id` FK cascade; `document_id` FK -> `adk_documents(id)` cascade; `position`; `text`; `embedding` BLOB (float32); `dim`. Indexes `adk_chunks_agent`, `adk_chunks_document`.

**`adk_graphs`**: `id` TEXT PK; `project_id`; `name`; `spec_json`; `created_at`, `updated_at`. Unique `(project_id, name)`; index `adk_graphs_project`.

**`gateway_endpoints`**: `id` TEXT PK; `project_id`; `slug`; `kind` CHECK in (`model`,`agent`,`graph`); `target_id`; `mode` CHECK in (`decide`,`route`,`invoke`,`ask`); `config_json` DEFAULT `'{}'`; `enabled` 0/1 default 1; `log_payloads` 0/1 default 0; `created_at`, `updated_at`. Unique `(project_id, slug)`; index `(project_id, created_at)`.

**`gateway_tokens`**: `id` TEXT PK; `project_id`; `name`; `prefix` UNIQUE; `hash` (sha256); `scopes_json` DEFAULT `'["*"]'`; `created_at`; `expires_at`, `revoked_at`, `last_used_at`. Index `(project_id, created_at)`.

**`gateway_requests`**: `id` TEXT PK; `project_id`; `endpoint_id` FK ON DELETE SET NULL; `endpoint_slug`; `token_id` FK ON DELETE SET NULL; `is_async` 0/1; `status` CHECK in (`queued`,`running`,`succeeded`,`failed`); `http_status`; `latency_ms` REAL; `input_preview`, `output_preview`, `result_json`, `error`; `created_at`, `started_at`, `finished_at`, `updated_at`. Indexes `(project_id, created_at)`, `(project_id, updated_at)`.

### 7.3 Projects and collections

- Deleting a project row cascades to all of its data (including gateway rows).
- Collections are not tables: a question set, dataset, state pool or case set is the distinct value of `question_set`, `dataset`, `pool` or `case_set` within a project.
- No foreign key links a dataset to a question set; each sample copies `type`, `instructions` and `options` at labelling time.
- Model weights are outside the database; only their location is stored.

---

## 8. HTTP APIs

### 8.1 Studio API

No authentication (except ADK routes when `FALCO_GATEWAY_TOKEN` is set). Per-project routes exist twice: `/api/projects/{project}/...` and `/api/...` (= `default`). Routes taking `Project` return 400 for an invalid id and 404 for an unknown project; body validation errors return 422.

**Projects** (`routes/projects.py`)

| Method | Path | Body | Response | Errors |
|---|---|---|---|---|
| GET | `/api/projects` | | `list_projects` | |
| POST | `/api/projects` | `{id?, name?, settings?}` (non-blank `name` required without `id`, else 422) | project, **201** | 409 exists, 400 invalid |
| GET | `/api/projects/{project}` | | project + `models` | 400/404 |
| PATCH | `/api/projects/{project}/settings` | `{settings}` | project details | 400/404 |
| DELETE | `/api/projects/{project}` | | `{deleted: id}`; drops rows, loaded model, `models/<project>/` and (remote store) the bucket prefix | 400 `default`; 409 running jobs; 502 store failure (project already deleted) |

**Model catalog**

| Method | Path | Query | Response | Errors |
|---|---|---|---|---|
| GET | `/api/models/catalog` | `kind` (required), `provider?`, `refresh=false` (provider ignored for `encoder`) | `{kind, provider, models, default, live, warning}` | 400 unknown kind/provider |

**Per-project router** (prefix `/api` or `/api/projects/{project}`)

| Method | Path | Body / query | Response | Errors |
|---|---|---|---|---|
| GET | `/meta` | (does not validate the project) | `{providers, default_models, efforts, question_types, defaults}` | |
| GET | `/datasets` | | collection names per kind | 400/404 |
| GET | `/datasets/summary` | | `dataset_summaries` | 400/404 |
| GET | `/questions` | `?set=default` | `{set, questions}` | 400 bad name, 404 unknown set |
| PUT | `/questions` | `?set=default`, `{questions}` | `{set, questions}` | 400 `detail = {name: error}` |
| GET | `/data` | `?dataset=default` | `summarize(..., sample_size=20)` | 400 |
| POST | `/jobs` | `{kind, params={}}` | job (with events) | 409 conflict, 400 bad kind/param/path |
| GET | `/jobs` | | project jobs, newest first, no events | |
| GET | `/jobs/{job_id}` | `?lines=false` | job (+ `lines`) | 404 (other project = unknown) |
| POST | `/jobs/{job_id}/cancel` | | job after `terminate()` | 404 |
| GET | `/jobs/{job_id}/events` | `?offset=0` | SSE stream ([9.5](#95-sse-log-streaming)) | 404 |
| GET | `/models` | (autoloads) | `[{folder, name, base, config, metrics, complete, mtime, active}]`; S3 rows come from the DB only, shown as `models/<project>/<name>` | |
| DELETE | `/models/{name}` | | `{deleted: name}`; removes folder (or bucket objects first) and row | 400; 404; 409 loaded / train running / active; 502 store error |
| GET | `/models/active` | (autoloads) | `{active: model_info \| null}` | |
| POST | `/models/load` | `{folder}` | `{folder, device, max_len, temperature}`; registers + activates | 400 escape, not a dir, not the project's, load failure; with S3: not a stored model or fetch failure |
| POST | `/decide` | `{state, questions}` | `prediction` | 409 no model; 400 limits/`ValueError`/`KeyError` |
| GET | `/cases` | `?set=default` | `list_cases` | 400 |
| PUT | `/cases/{name}` | `?set=default`, `{id?, state}` | `{name, id, state}` | 400 bad name / null state |
| DELETE | `/cases/{name}` | `?set=default` | `{deleted: name}` | 404 |
| POST | `/evaluate` | `{cases_set="default", question_set="default", case_names?}` | `[{...case, result, error}]` (errors per case) | 409 no model; 400 unknown question set; 404 unknown case names |

**ADK** at `/api/adk` and `/api/projects/{project}/adk`: see [8.3](#83-adk-api). Studio builds it with `studio_adk` (router = `ensure_classifier`, 409 when no model). **Gateway admin** at `/api/gateway` and `/api/projects/{project}/gateway`: see [8.4](#84-gateway-api-in-development).

### 8.2 Inference API (`falco serve`)

FastAPI app titled `Falco`.

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| GET | `/health` | none | | Token unset: `{"status":"ok","model":<folder>,"device","max_len","temperature"}` (or `"model": null` when no default model). Token set: `{"status":"ok"}` |
| POST | `/v1/decide` | bearer when `FALCO_GATEWAY_TOKEN` is set | `{"state": any, "questions": {name: question}}` | 200 `{name: answer}` |
| * | `/v1/adk/...` | bearer when set | | FalcoADK ([8.3](#83-adk-api)) for `FALCO_PROJECT` |
| GET/POST | `/v1/endpoints`, `/v1/endpoints/{slug}`, `/v1/requests/{id}` | `flk_` API key | | public gateway ([8.4](#84-gateway-api-in-development)) |
| GET | `/v1/openapi.json`, `/v1/docs` | none | | OpenAPI schema and Swagger UI of the public gateway routes only |

`/v1/decide` status codes: 200; 400 (`check_limits` or prediction `ValueError`/`KeyError`: too many questions/options, state too long, invalid question, question too long for `max_len`); 401 bad token; 422 malformed body; 503 `no default model is loaded` (all-projects mode without a model).

### 8.3 ADK API

Mounted at `/v1/adk` (serve), `/api/adk` and `/api/projects/{project}/adk` (Studio). Every route depends on `require_gateway_token`.

Domain error mapping (`domain_errors()`): `NotFound` 404; `InvalidRequest`, `InvalidGraph` 400; `Conflict`, `ModelUnavailable` 409; `ProviderError` 502; `SecretsUnavailable` 503.

| Method | Path | Body | Response | Notes |
|---|---|---|---|---|
| GET | `/providers` | | `{chat: [{id, default_model, key_env, base_url, supports_embeddings}], embedding: [{id, default_model, requires_api_key}], node_kinds, max_router_options: 20}` | builds no service |
| GET | `/agents` | | `[Agent + has_api_key]` | by name |
| POST | `/agents` | `AgentBody` | **201** | 400, 409 duplicate |
| GET | `/agents/{agent_id}` | | agent | 404 |
| PUT | `/agents/{agent_id}` | `AgentBody` (full replace) | agent | 400/404/409 |
| DELETE | `/agents/{agent_id}` | | **204** | 404; 409 referenced by a graph |
| PUT | `/agents/{agent_id}/api-key` | `{api_key}` | `{has_api_key}` | 400 empty or > 4096 chars; 404; 503 key unavailable |
| DELETE | `/agents/{agent_id}/api-key` | | `{has_api_key}` | 404 |
| GET | `/agents/{agent_id}/documents` | | `[{id, agent_id, name, chars, chunk_count, embedder, created_at}]` | 404 |
| POST | `/agents/{agent_id}/documents` | `{name, text}` | document, **201** | 400; 502 embedding failure |
| DELETE | `/agents/{agent_id}/documents/{document_id}` | | **204** | 404 |
| POST | `/agents/{agent_id}/search` | `{query, top_k?}` | `{results: [{chunk_id, document_id, document_name, text, score}]}` | `top_k` 1..20 (default agent's) |
| GET | `/graphs` | | `[{id, name, nodes, edges, created_at, updated_at}]` | no warnings |
| POST | `/graphs` | `GraphBody {name, nodes, edges}` | graph + `warnings`, **201** | 400 `InvalidGraph`, 409 |
| POST | `/graphs/validate` | `GraphBody` | `{valid, errors, warnings}` | never saves |
| GET | `/graphs/{graph_id}` | | graph + `warnings` | 404 |
| PUT | `/graphs/{graph_id}` | `GraphBody` | graph + `warnings` | 400/404/409 |
| DELETE | `/graphs/{graph_id}` | | **204** | 404 |
| POST | `/graphs/{graph_id}/route` | `{query}` | `RouteResult` | 409 no model (router with 2+ options) |
| POST | `/graphs/{graph_id}/invoke` | `{query, max_tokens=1024}` | `{route, agent_id, answer, sources, latency_ms}` | `max_tokens` 1..32000; 502 provider |

`AgentBody`: `name`, `description`, `provider`, `model` (required); `system_prompt=""`, `base_url=null`, `api_key_env=null`, `embedding_provider="local"`, `embedding_model=null`, `top_k=4`. `NodeBody`: `{id, kind, config={}, position={x:0, y:0}}`. `EdgeBody`: `{id?, source, target}` (default id `"<source>-><target>"`). API keys are never returned, only `has_api_key`.

### 8.4 Gateway API (*in development*)

> `src/falco/gateway/` and `src/falco/studio/gateway.py` are **untracked** in git. The HTTP routers exist and are mounted, but there is no Studio UI for them yet (the web client has no gateway calls). Expect changes.

**Public data plane** (mounted by `falco serve` at `/v1`, docs at `/v1/docs`). Every route needs `Authorization: Bearer flk_...`; the token decides the project. Check order: token (401), rate limit (429), endpoint (404) and scope (403), body size (413), JSON (422), then execution.

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/v1/endpoints` | | `{endpoints: [{slug, kind, mode, url, example}]}` the token may call (enabled only) |
| POST | `/v1/endpoints/{slug}` | JSON per mode (see Executor); `?async=true` to queue | 200 `{request_id, status: "succeeded", result, latency_ms}`; 202 `{request_id, status: "queued"}` + `Location: /v1/requests/{id}`; errors `{detail, request_id?}` |
| GET | `/v1/requests/{request_id}` | | `{request_id, endpoint, status, http_status, result, error, latency_ms, created_at, started_at, finished_at}` (own project only) |

Body examples: decide `{"state": "..."}`; route `{"query": "..."}`; invoke / ask `{"query": "...", "max_tokens": 512}`. Status codes: 401 (+ `WWW-Authenticate: Bearer`), 403, 404, 409, 413 (body over `FALCO_GATEWAY_MAX_BODY_BYTES`), 422 (`InvalidRequest` or non-JSON body), 429 (+ `Retry-After`), 502, 503 (no model, secrets unavailable, queue full, server stopping), 500.

**Admin API** (Studio, `/api/gateway` and `/api/projects/{project}/gateway`, no login, not covered by `FALCO_GATEWAY_TOKEN`). Domain errors use the ADK mapping (400/404/409/...).

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/endpoints` | | `[Endpoint]` |
| POST | `/endpoints` | `{slug, kind, target_id, mode?, config={}, enabled=true, log_payloads=false}` | endpoint, **201** |
| GET | `/endpoints/{endpoint_id}` | | endpoint |
| PATCH | `/endpoints/{endpoint_id}` | `{slug?, enabled?, log_payloads?, config?}` | endpoint |
| DELETE | `/endpoints/{endpoint_id}` | | **204** |
| POST | `/endpoints/{endpoint_id}/try` | any JSON payload | runs once without a token (logged): `{request_id, status, result, latency_ms}` or `{detail, request_id}` with the public status code |
| GET | `/tokens` | | `[ApiToken.public()]` (no hash) |
| POST | `/tokens` | `{name, scopes?, expires_in_days?}` | token + raw `token` (shown once), **201** |
| POST | `/tokens/{token_id}/revoke` | | token |
| GET | `/requests` | `?endpoint=&status=&since=&limit=100` | `[request]` (no `result`) |
| GET | `/requests/stats` | | `request_stats()` |
| GET | `/requests/stream` | `?since=&max_seconds=300` (or `Last-Event-ID`) | SSE `event: request` rows; polls every 0.5 s with 2 s lookback, `: ping` every 15 s, closes after at most 300 s; starts with `retry: 2000` |
| GET | `/requests/{request_id}` | | request (no `result`) |
| GET | `/info` | | `{public_url, rate_limit_per_minute, rate_limit_env}`; `public_url` from `FALCO_PUBLIC_API_URL` (default `http://127.0.0.1:8000`) |

---

## 9. Job system

Implemented in `studio/jobs.py`, `studio/routes/jobs.py` and `studio/parse.py`.

### 9.1 Spawning

- `KINDS = ("tag", "train")` -> `falco.labelling.tag`, `falco.training.train`.
- argv `[sys.executable, "-u", "-m", <module>, "--flag=value", ...]`, never a shell. Tests pass `scripts={kind: path}` to run a script instead.
- `Popen(cwd=root, stdin=DEVNULL, stdout=PIPE, stderr=STDOUT, text=True, encoding="utf-8", errors="replace", bufsize=1)`.
- Child env = `os.environ` + `PYTHONUNBUFFERED=1`, `PYTHONIOENCODING=utf-8`, `FALCO_PROJECT=<project>`, `FALCO_DB=<studio db>` (when set). `MANAGED_FLAGS = ("--db", "--project")` are never accepted as params.

### 9.2 Parameter whitelist (`FLAGS`, `build_args`)

Unknown keys -> `ValueError` (400); `None`/`""` skipped; booleans, dicts and lists rejected; values must be single-line without NUL. `int`/`float` coerced; `choice` must be listed; `name` must be a valid collection name; `path` must resolve inside the root (backslashes are separators on every OS; `..` refused).

| tag key | flag | type | default |
|---|---|---|---|
| questions | `--questions` | name | `default` |
| states | `--states` | name | None |
| generate | `--generate` | int | 0 |
| generated_pool | `--generated-pool` | name | `generated` |
| domain | `--domain` | str | `customer messages sent to a support team` |
| dataset | `--dataset` | name | `default` |
| provider | `--provider` | choice of `PROVIDERS` | `FALCO_PROVIDER` or `anthropic` |
| model | `--model` | str | `FALCO_MODEL` |
| base_url | `--base-url` | str | `FALCO_BASE_URL` |
| api_key_env | `--api-key-env` | str | `FALCO_API_KEY_ENV` |
| effort | `--effort` | choice | None |
| threads | `--threads` | int | 4 |
| max_retries | `--max-retries` | int | 3 |

| train key | flag | type | default |
|---|---|---|---|
| dataset | `--dataset` | name | `default` |
| base | `--base` | str | `microsoft/mdeberta-v3-base` |
| output | `--output` | path | `model_s1` (scoped) |
| epochs | `--epochs` | int | 4 |
| lr | `--lr` | float | 2e-5 |
| batch | `--batch` | int | 8 |
| max_len | `--max-len` | int | 384 |
| pooling | `--pooling` | choice of `POOLINGS` | `DEFAULT_POOLING` |
| val | `--val` | float | 0.1 |
| seed | `--seed` | int | 42 |

Env-derived defaults are read when `falco.studio.jobs` is imported. `scoped_output(root, project, raw)`: a bare name becomes `models/<project>/<name>`; a path must resolve strictly inside `models/<project>/`; else `ValueError("output must be a model folder under models/<project>/ ...")`. `--keep-local` is not in the whitelist.

### 9.3 Lifecycle

`STATUSES = ("queued", "running", "succeeded", "failed", "cancelled")`; active = `queued`, `running`.

```mermaid
stateDiagram-v2
  [*] --> queued: start() saves <id>.json
  queued --> failed: Popen OSError
  queued --> running: process started, reader thread
  running --> succeeded: returncode == 0
  running --> failed: returncode != 0
  running --> cancelled: cancel_requested, then process exits
  running --> failed: studio restarted (interrupted=true)
```

- Job id: `f"{kind}-{%Y%m%d-%H%M%S UTC}-{secrets.token_hex(3)}"`.
- At most **one active job per kind per project** (`JobConflict` -> 409); no global limit.
- A daemon reader thread appends each line to `<state>/jobs/<id>.log` (flushed), parses it, stores events as `{**event, "line": <index>}`, re-saves metadata when an event was produced, and notifies a shared `threading.Condition`.
- `cancel(job_id)`: sets `cancel_requested`, `terminate()`, then `kill()` after `kill_timeout` (5.0 s). Shutdown cancels all and waits up to `kill_timeout + 5` s each.

### 9.4 Persistence and parsing

- `<state>/jobs/<id>.json` (atomic `.json.tmp` + `os.replace`): `id, kind, project, params, argv, status, returncode, started_at, ended_at, error, interrupted, line_count, events`. `<state>/jobs/<id>.log`: raw output.
- On startup `_load_history` reloads everything (skipping unreadable files), sorts by `(started_at, id)`, and rewrites `queued`/`running` jobs as `failed` with `interrupted=true`, `error="the studio stopped while this job was running"`.

`TagParser` (stateless):

| Line | Event |
|---|---|
| `Generating N synthetic states...` | `{type: generating, total}` |
| `  generated n/total` | `{type: generated, n, total}` |
| `  batch discarded (a/max): err` | `{type: discarded, attempt, max, error}` |
| `  giving up on generation with g/t states` | `{type: gave_up, generated, total}` |
| `Labelling P states (A already in dataset D)...` | `{type: labelling, pending, already, dataset}` |
| `  failed: err` | `{type: failed, error}` |
| `  warning: msg` | `{type: warning, message}` |
| `  d/t` | `{type: progress, done, total}` |
| `Done: ok states labelled, f failed -> dataset D` | `{type: done, ok, failed, dataset}` |

`TrainParser` (stateful):

| Line | Event |
|---|---|
| `Device: X \| train: N \| validation: M` | `{type: device, device, train, validation}` |
| `  N unusable rows ignored` | `{type: dropped, n}` |
| `  epoch E step S/T loss L` | `{type: step, epoch, step, total, loss}` |
| `Epoch E: validation {dict}` | `{type: epoch, epoch, loss, accuracy, ece, n}` (`ast.literal_eval`) |
| `  saved (best so far) in P` | `{type: saved, path}` |
| `Calibration: temperature=T` / `  before: {..}` / `  after:  {..}` | `{type: calibration, temperature, before, after}` on the `after` line |
| `Final model in P` | `{type: final, path}` |
| `  warning: msg` | `{type: warning, message}` |

### 9.5 SSE log streaming

`GET .../jobs/{job_id}/events?offset=N` returns `text/event-stream` (`Cache-Control: no-cache`, `X-Accel-Buffering: no`). It polls `JobManager.read` every `SSE_POLL_SECONDS = 0.25`; emits `event: line` `{offset, text}` per new line and `event: event` per parsed event in the new range; when finished emits `event: status` `{status, returncode}` and closes; sends `: ping` after `SSE_HEARTBEAT_SECONDS = 15.0` idle; stops on disconnect. Clients resume with the last offset.

---

## 10. Frontend reference

Falco Studio (`web/`) is a React SPA. In development Vite serves it on port 5173 and proxies `/api` to the backend; in production it is built into `web/dist` and served by the Studio backend at `/`.

### 10.1 Configuration

- **npm scripts**: `dev` (`vite`), `build` (`tsc -b && vite build`), `preview`, `test` (`vitest run`), `test:coverage` (`vitest run --coverage`), `lint` (`eslint .`).
- **`vite.config.ts`** (`defineConfig` from `vitest/config`): plugins `react()`, `tailwindcss()`; alias `@` -> `./src`; dev port 5173, proxy `/api` -> `http://127.0.0.1:8001` (`changeOrigin: false`); build `outDir: "dist"`, `emptyOutDir: true`, `manualChunks` splitting `react` (react, react-dom, scheduler, react-router(-dom), @tanstack/react-query), `charts` (recharts, `d3-*`, victory-vendor) and `flow` (`@xyflow/*`). Test: jsdom, globals, `setupFiles: ["./src/test/setup.ts"]`, `css: false`, `testTimeout: 15000`; coverage v8 (`text-summary`, `text`) over `src/**/*.{ts,tsx}`, excluding `src/components/ui/**`, tests, `src/test/**`, `web/src/main.tsx`.
- **TypeScript**: `tsconfig.json` references `tsconfig.app.json` (ES2020, ESNext, bundler resolution, `react-jsx`, `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`, `noEmit`, types `vitest/globals` + `@testing-library/jest-dom`, `@/*` paths) and `tsconfig.node.json` (ES2022, lib ES2023, `vite.config.ts` only).
- **ESLint** (flat, `tseslint.config`): ignores `dist`, `node_modules`; `js` + `tseslint` recommended for `**/*.{ts,tsx}`, ecmaVersion 2020, browser globals, `react-hooks` recommended; `@typescript-eslint/no-unused-vars` error with `argsIgnorePattern: "^_"`; **no native dialogs**: `no-alert` error plus `no-restricted-globals` for `alert`, `confirm`, `prompt` ("Use the in-app dialog (useConfirm) or a toast instead of a native browser dialog.").
- **shadcn** (`components.json`): style `new-york`, `rsc: false`, `tsx: true`, CSS `web/src/index.css`, `baseColor: neutral`, CSS variables, no Tailwind config (v4), aliases `@/components`, `@/lib/utils`, `@/components/ui`, `@/lib`, `@/hooks`, `iconLibrary: lucide`.
- **Theming** (`web/src/index.css`): imports tailwind, tw-animate-css and both fonts; class-based dark mode (`@custom-variant dark (&:where(.dark, .dark *))`); `:root` light palette (`--brand: #004532`, `--brand-bright: #22c55e`, ...) and `.dark` overrides; `@theme inline` fonts (Google Sans Flex / Code), `--ease-brand: cubic-bezier(0.16, 1, 0.3, 1)`, radii, `--shadow-card`/`--shadow-float`, type scale (`text-body` 14px, `text-caption` 12px, `text-label-caps` 11px, `text-headline-sm` 16px, `text-headline-md` 20px, `text-stat-lg` 24px, `text-code-base` 12.5px, `text-code-sm` 11px); `.label-caps`; glass utilities `glass`, `glass-strong`, `glass-subtle`, `glass-fill` with fallbacks for missing `backdrop-filter` and `prefers-reduced-transparency`. `lib/utils.ts` teaches `tailwind-merge` these tokens.
- **`index.html`**: title "Falco Studio", favicon `/falco-icon.svg`, apple-touch-icon `/falco-icon.png`; an inline script applies the saved theme (`falco-theme`, dark default) before first paint and sets `theme-color` (`#f9f9f8` light, `#0b0f14` dark).

### 10.2 Provider tree

`main.tsx`: `StrictMode` -> `HashRouter` -> `MotionProvider` (LazyMotion strict + `MotionConfig reducedMotion="user"`) -> `ProjectProvider` (ProjectContext + per-project `QueryClientProvider`) -> `App`.

`App.tsx`: `TooltipProvider` (delay 300) -> `ConfirmProvider` (one app-wide confirm dialog; `Toaster` bottom-right inside) -> `AppBackdrop` + `SidebarProvider` -> `AppSidebar` + `SidebarInset` -> `AppHeader` + `<main>` -> `AnimatedRoutes`. Theme state lives in `useTheme` (no theme provider).

### 10.3 Routes

HashRouter URLs look like `/#/swift/models`.

| Path | Element |
|---|---|
| `/` | `OverviewPage` |
| `/swift` | `SwiftLayout` (index -> `Navigate to="models"`) |
| `/swift/questions` | `QuestionsTab` |
| `/swift/datasets` | `DatasetsTab` |
| `/swift/datasets/new` | `DatasetNewPage` |
| `/swift/datasets/:name` | `DatasetDetailPage` |
| `/swift/training` | `TrainingTab` |
| `/swift/training/new` | `TrainingNewPage` |
| `/swift/training/:jobId` | `TrainingRunPage` |
| `/swift/models` | `ModelsTab` |
| `/swift/models/:name` | `ModelLayout`; index `ModelSummaryPage` (redirects old `?tab=evaluate`/`playground`) |
| `/swift/models/:name/chat` | `ModelChatPage` |
| `/swift/models/:name/tests` | `ModelTestsPage` |
| `/swift/models/:name/settings` | `ModelSettingsPage` |
| `/label`, `/train`, `/models`, `/questions`, `/evaluate` | `LegacySwiftRedirect` (`LEGACY_ROUTES`) |
| `/agents`, `/agents/:id` | `AgentsPage`, `AgentDetailPage` (`/agents/new` creates) |
| `/graphs`, `/graphs/:id` | `GraphsPage`, `GraphPage` (`/graphs/new` runs the wizard) |
| `/graph/*` | `LegacyGraphRedirect` (`/graph` -> `/graphs`, query kept) |
| `/jobs`, `/jobs/:jobId` | `JobsPage` |
| `*` | `Navigate to="/"` |

Legacy redirects (`LEGACY_PATHS`, query preserved, unknown -> `/swift`): `/label` -> `/swift/datasets/new`, `/train` -> `/swift/training/new`, `/models` -> `/swift/models`, `/questions` -> `/swift/questions`, `/evaluate` -> `/swift/models`. `legacyModelTab`: `evaluate` -> `tests`, `playground` -> `chat`.

Sidebar (`NAV_GROUPS`): **Studio** (Overview `/`, Falco-Swift `/swift`), **Agents** (Agents `/agents`, Graphs `/graphs`), **Operate** (Jobs `/jobs`). Swift tabs (`SWIFT_TABS`): 1 Questions, 2 Datasets, 3 Training, 4 Models. `nav.ts` also exports `isCurrent`, `currentNavItem`, `breadcrumbs(pathname, resolveName)`, `swiftOutletKey`, `modelDetailPath(name, tab?)`, `NEW_SEGMENT = "new"`, and path constants. `AnimatedRoutes` wraps `<Routes>` in `AnimatePresence mode="wait"` keyed by `sectionKey(pathname)` (`/jobs/*` share a key; agents/graphs detail pages get their own; `/swift/*` keeps one key so only tab content animates).

### 10.4 Pages (`web/src/pages`)

| Page | Purpose |
|---|---|
| `OverviewPage` | What Falco is, `NextStepCard`, getting-started checklist, live statuses, how it works, glossary |
| `AgentsPage` / `AgentDetailPage` | Agent card grid; create with `AgentWizard` or view/edit with API key panel and knowledge base |
| `GraphsPage` / `GraphPage` | Graph card grid; `/graphs/new` uses `GraphWizard`, `/graphs/:id` the React Flow `GraphEditor` |
| `JobsPage` | Jobs history table (kind, status, started, duration) with Refresh; `:jobId` shows a live or replayed `JobPanel` |
| `swift/SwiftLayout` | Fixed header and `SwiftTabs`; only the outlet cross-fades |
| `swift/QuestionsTab` | Edit question sets |
| `swift/DatasetsTab` / `DatasetNewPage` / `DatasetDetailPage` | Dataset cards; `LabellingWizard` tag job (or add rows to `?dataset=`); dataset detail |
| `swift/TrainingTab` / `TrainingNewPage` / `TrainingRunPage` | Training run cards; `TrainingWizard`; one run followed live, linking to the model |
| `swift/ModelsTab` | Model cards with Load |
| `swift/model/ModelLayout` | Fixed header (name, folder, Load) + tabs; owns shared model workspace state |
| `swift/model/ModelSummaryPage` | Status, key metrics, next steps; legacy `?tab=` handling |
| `swift/model/ModelChatPage` | `ModelChat` |
| `swift/model/ModelTestsPage` | Runs the chosen case set against this model (loading it first if needed); a result is valid only while the case state is unchanged |
| `swift/model/ModelSettingsPage` | Chat questions, test sets, technical details, delete |

### 10.5 Components (`web/src/components`)

| Folder | Components |
|---|---|
| `agents/` | `AgentCard`, `AgentReady`, `AgentWizard` (purpose, brain, instructions, knowledge, review), `ApiKeyPanel` (write-only key), `DocumentList` / `SearchResults`, `KnowledgeBasePanel` (container) |
| `brand/` | `Chip`/`ChipList`, `CodeFigure`, `Eyebrow`/`MonoLabel`, `FalcoLockup`, `FalcoMark`, `HeroGlow`, `StepNumber`/`StepConnector` |
| `common/` | `BarRow`/`DistributionBars`, `ConfirmDialog`, `ConfirmProvider`, `EmptyState`, `EntityGrid`, `ErrorAlert`, `Field`, `LabeledProgress`, `LogFigure`, `ModelPicker` (container), `ModelSelect` ("not in catalog" tag), `NameInput` (`NAME_PATTERN`, `nameError`), `PageHeader`, `ParamForm`, `SearchInput`, `SectionCard`, `StatGrid`, `StatusBadge`, `StringListEditor` |
| `common/wizard/` | `Advanced`, `ChoiceCards`, `StepIntro`, `WizardShell`, `WizardStepper` |
| `data/` | `DatasetSummaryCard` (container), `SampleTable` (answers below `LOW_CONFIDENCE = 0.6` muted) |
| `evaluate/` | `CaseEditor` (container; `CaseDraft`, `EMPTY_CASE`), `CaseList` (`caseStatus`), `CaseRunDialog`, `RunSummaryDialog` |
| `graph/` | `GraphCanvas`, `GraphCard`, `GraphDisplayContext` (`useGraphDisplay`), `GraphEditor` (container), `GraphPreview`, `GraphTestPanel` (container; 409 = no model loaded), `GraphWizard` (goal, agents, routing, preview), `NodeInspector`, `RouteResultView`, `nodes.tsx` (`KIND_ICON`, `nodeTypes`) |
| `jobs/` | `JobPanel` (container, SSE), `PhaseTimeline`, `TagJourney`, `TrainingJourney`, `TrainCharts` (`StepLossChart`, `EpochLossChart`, `EpochQualityChart`), `TrainProgressView`, `TrainRunningWarning` (container) |
| `layout/` | `AppBackdrop`, `AppHeader` (container), `AppSidebar` ("by Salto Ángel"), `ThemeToggle`, `nav.ts` |
| `models/` | `ModelChat` (container), `ModelWorkspaceContext`, `PredictionView`, `QuestionRow` |
| `motion/` | `AnimatedBar`, `AnimatedNumber`, `AnimatedRoutes`, `MotionProvider`, `primitives` (`Reveal`, `RevealList`, `Collapse`, `MotionTableBody`, `MotionTableRow`) |
| `overview/` | `GettingStartedChecklist`, `Glossary`, `HowItWorks`, `LiveStatusStrip`, `NextStepCard`, `OverviewHero`, `StepStatuses` (`LabelStatus`, `TrainStatus`, `ServeStatus`) |
| `projects/` | `CreateProjectDialog`, `ProjectPicker` (`NEW_PROJECT = "__new__"`), `ProjectProvider`, `ProjectSwitcher` (container) |
| `questions/` | `QuestionCard`, `QuestionEditor` |
| `swift/` | `CardStat`, `DatasetCard` (`MIN_ROWS_PER_QUESTION = 20`), `ModelCard`, `SwiftTabs`, `TabHeader`, `TrainingRunCard`, `labelling/LabellingWizard` (questions, examples, teacher, review), `training/TrainingWizard` (data, model, settings, review) |
| `ui/` | Generated shadcn primitives: alert, badge, button, card, chart, dialog, input, label, progress, scroll-area, select, separator, sheet, sidebar, skeleton, sonner, table, tabs, textarea, tooltip |

Convention: components marked "Presentational:" take props only; "Container:" components wire hooks.

### 10.6 Hooks (`web/src/hooks`)

| File | Exports |
|---|---|
| `queries.ts` | `DEFAULT_NAME`, `keys`, `isActive`, `useMeta` (staleTime ∞), `useDatasetNames`, `useDatasetSummaries`, `useQuestions` (no retry), `useSaveQuestions`, `useDataSummary`, `useJobs` (polls 3 s while a job is active, else 15 s), `useTrainJobs`, `useRunningJob`, `useJob`, `useStartJob`, `useCancelJob`, `useModels`, `useActiveModel`, `useLoadModel`, `useDeleteModel`, `useDecide`, `useCases`, `usePutCase`, `useDeleteCase`, `useEvaluate` |
| `adk.ts` | `adkKeys`, `useAdkProviders`, `useAgents`, `useCreateAgent`, `useUpdateAgent`, `useDeleteAgent`, `useSetAgentKey`, `useClearAgentKey`, `useAgentDocuments`, `useAddDocument`, `useDeleteDocument`, `useSearchAgent`, `useGraphs`, `useGraph`, `useCreateGraph`, `useUpdateGraph`, `useDeleteGraph`, `useValidateGraph`, `useRouteGraph`, `useInvokeGraph` |
| `modelCatalog.ts` | `modelCatalogKey`, `useModelCatalog` (10-minute staleTime, waits for a provider unless `encoder`, `refresh()`) |
| `useJobStream.ts` | `useJobStream(jobId)` -> `{lines, events, status, returncode, connected}` |
| `useJobTarget.ts` | `useParamValues(kind, seed?)` seeded from `/api/meta` defaults |
| `useWizard.ts` | `useWizard(stepIds, isValid, {mode, initial})` |
| `useTabParam.ts` | `useTabParam(tabs, fallback)` in `?tab=` |
| `useTheme.ts` | `THEME_STORAGE_KEY = "falco-theme"`, `useTheme()` |
| `project.ts` | `PROJECT_STORAGE_KEY = "falco.studio.project"`, `PROJECT_ID_PATTERN`, `projectSlug`, `ProjectContext`, `useProject`, `readStoredProject`, `storeProject` |
| `confirm.ts` | `ConfirmOptions`, `ConfirmContext`, `useConfirm()` |
| `use-mobile.ts` | `useIsMobile()` (768px) |

### 10.7 Libraries (`web/src/lib`)

| File | Exports |
|---|---|
| `utils.ts` | `cn`, `matchesName` |
| `queryClient.ts` | `makeQueryClient()`: no refetch on focus; up to 2 retries, never for `ApiError` < 500 |
| `format.ts` | `parseStateInput`, `stateToInput`, `formatDuration`, `formatDate`, `cleanParams`, `percent`, `fixed` |
| `predictions.ts` | `predictionSummary`, `rankDistribution`, `peakEntry`, `parseQuestionsMap` |
| `questions.ts` | `newQuestion`, `changeType`, `renameKey` |
| `validation.ts` | `validateQuestion` (mirrors the backend + blank/duplicate checks), `validateName`, `validateQuestions` |
| `labelling.ts` | `NO_SOURCE_HINT`, `labellingSourceHint`, `newDatasetJobId`, `datasetHasRows`, `TAG_NUMERIC`, `exampleSource`, `sourcePatch`, `labellingStepValid`, types |
| `trainingWizard.ts` | `TRAIN_NUMERIC`, `trainingPresets` (Quick halves rounds, Balanced = defaults, Thorough doubles rounds at half the learning rate), `matchPreset`, `stepValid`, types |
| `jobProgress.ts` | Tag: `reduceTag`, `reduceTagEvents`, `initialTagState`, `tagProgress`, `tagPhases`, `tagOverall` (generation weighs 30%, held at 0.99 until done). Train: `reduceTrain`, `reduceTrainEvents`, `initialTrainState`, `currentEpoch`, `trainingPhases`, `overallProgress`, `estimateRemainingMs`, `lossTrend`, `trainedModelName`, `trainingRunLabel` |
| `datasetSample.ts` | `sampleTable(sample)` |
| `gettingStarted.ts` | `gettingStartedSteps(input)`, `StepTrack` (`decision` or `gateway`) |
| `adkAgents.ts` | `DEFAULT_TOP_K = 4`, form helpers, `embedderMismatch`, `changeProvider`, `AGENT_STEP_FIELDS`, `agentStepErrors`, `PROMPT_TEMPLATES` |
| `adkGraph.ts` | `DEFAULT_MAX_ROUTER_OPTIONS = 20`, `toFlow`/`fromFlow`, `canConnect`, `precheckGraph` (client mirror; backend `/adk/graphs/validate` is the source of truth), `routeHighlight`, `STRICTNESS`, `buildGraphFromWizard`, `validationSummary`, `nodeIssues`, ... |
| `providers.ts` | `chatProviderInfo`, `embeddingProviderInfo` |
| `projects.ts` | `projectIdHint` |
| `motion.ts` / `motionFeatures.ts` | Motion tokens and variants; lazy `domMax` |

### 10.8 API client (`web/src/api/client.ts`)

`BASE = "/api"`. Project-scoped calls go to `/api` for `default` and to `/api/projects/{project}` otherwise (`setApiProject` / `getApiProject`). `ApiError` carries `status`, `detail` and `fieldErrors` (set when `detail` is a `{name: reason}` map). `detailMessage` flattens FastAPI details; `errorMessage` handles any thrown value. Requests send `Accept: application/json` and JSON bodies.

| Function | Endpoint |
|---|---|
| `api.meta()` | GET (project)/meta |
| `api.datasets()`, `api.datasetSummaries()` | GET (project)/datasets, /datasets/summary |
| `api.questions(set)`, `api.saveQuestions(set, q)` | GET / PUT (project)/questions?set= |
| `api.data(dataset)` | GET (project)/data?dataset= |
| `api.jobs()`, `api.job(id, lines?)`, `api.startJob(kind, params)`, `api.cancelJob(id)` | (project)/jobs... |
| `jobEventsUrl(id, offset)` | (project)/jobs/{id}/events?offset= (SSE) |
| `api.models()`, `api.activeModel()`, `api.loadModel(folder)`, `api.deleteModel(name)` | (project)/models... |
| `api.decide(state, questions)` | POST (project)/decide |
| `api.cases(set)`, `api.putCase(set, name, body)`, `api.deleteCase(set, name)` | (project)/cases... |
| `api.evaluate(casesSet, questionSet, caseNames?)` | POST (project)/evaluate |
| `api.modelCatalog(kind, provider?, refresh?)` | GET /api/models/catalog (global) |
| `api.projects.list/create/get/updateSettings` | /api/projects... (global) |
| `api.adk.*` | (project)/adk/...: providers, agents CRUD, api-key, documents, search, graphs CRUD, validate, route, invoke (`maxTokens=1024`) |

`web/src/api/types.ts` mirrors the backend payloads (questions, datasets, params/meta, jobs and events, models and evaluation, FalcoADK, projects, model catalog). There are no gateway calls or types yet.

### 10.9 State and data flow

- **Query keys**: `keys` (`["meta"]`, `["datasets"]`, `["datasets","summary"]`, `["questions",set]`, `["data",dataset]`, `["jobs"]`, `["jobs",id]`, `["models"]`, `["models","active"]`, `["cases",set]`), `adkKeys` (`["adk","providers"]`, `["adk","agents"]`, `["adk","agents",id,"documents"]`, `["adk","graphs"]`, `["adk","graphs",id]`), catalog `["model-catalog", kind, provider|null]`. Mutations invalidate related lists.
- **Project scoping**: `ProjectProvider` reads `falco.studio.project` from localStorage (validated, default `default`), calls `setApiProject`, creates one `QueryClient` per project and wraps children in `<Fragment key={project}>`, so switching projects remounts the app with a fresh cache.
- **Job streaming** (`useJobStream`): `EventSource` on `jobEventsUrl`; handles `open`, `line` (duplicates below the expected offset dropped), `event`, `status` (ends the stream, closes the source); buffered flush at most every 100 ms; on error reconnects after 1 s from the next unseen offset. `JobPanel` feeds events to `reduceTag`/`reduceTrain` to render journeys.
- **Theme**: dark default, `.dark` on `<html>`, persisted to `falco-theme`.
- **Motion**: `LazyMotion` strict (only `m.*`), `reducedMotion="user"`.

### 10.10 Confirm dialog

`ConfirmProvider` renders one `ConfirmDialog`. `useConfirm()` returns `confirm(options): Promise<boolean>` with `ConfirmOptions` `{title, description, confirmLabel, cancelLabel, destructive}`. Pattern: `if (!(await confirm({...}))) return;`. A new request resolves the previous one as `false`. ESLint forbids `alert`, `confirm` and `prompt`; use this dialog or sonner toasts.

---

## 11. Configuration

All environment variables read by the code. `./.env` is loaded by Taskfile (`dotenv`), by `falco.labelling.teachers` at import (never overriding exported values) and optionally by docker-compose.

| Variable | Default | Used by | Effect |
|---|---|---|---|
| `FALCO_DB` | `falco.db` | every stage, serve, Studio; set for job children | SQLite path (relative to cwd, or to the Studio root) |
| `FALCO_PROJECT` | `default` | `parse_with_project`, `seed`, `models push`, serve (`/v1/decide`, `/v1/adk`); set for job children | Current project |
| `FALCO_PROVIDER` | `anthropic` | `tag --provider`; Studio tag job default (at import) | Teacher provider |
| `FALCO_MODEL` | provider default | `tag --model`; Studio tag default | Teacher model |
| `FALCO_BASE_URL` | unset | `tag --base-url`; Studio tag default | OpenAI-compatible endpoint |
| `FALCO_API_KEY_ENV` | unset | `tag --api-key-env`; Studio tag default | Name of the env var holding the teacher key |
| `ANTHROPIC_API_KEY` | unset | Anthropic SDK, ADK key resolution, `LiveCatalog` | Anthropic credentials |
| `OPENAI_API_KEY` | unset | OpenAI SDK, ADK, OpenAI embeddings, `LiveCatalog` | OpenAI credentials |
| `GEMINI_API_KEY` | unset | Gemini preset, ADK, Gemini embeddings, `LiveCatalog` | Gemini credentials |
| `OPENROUTER_API_KEY` | unset | OpenRouter preset, ADK, `LiveCatalog` | OpenRouter credentials |
| `GROQ_API_KEY` | unset | Groq preset, ADK, `LiveCatalog` | Groq credentials |
| `FALCO_SEEDS_DIR` | `seeds` | `seed --templates` | Template folder |
| `MODEL_S1` | unset | `falco serve` | Overrides the default model folder |
| `FALCO_SERVE_ALL_PROJECTS` | set to `1` by `falco serve` without `--project` or with `--all-projects` | `inference/api.py` | Missing default model is not fatal (`/v1/decide` -> 503) |
| `FALCO_MAX_QUESTIONS` | `20` | serve, Studio (import) | Max questions per request |
| `FALCO_MAX_OPTIONS` | `20` | serve, Studio (import), `build_adk` | Max options per question; max router options |
| `FALCO_MAX_STATE_CHARS` | `20000` | serve, Studio (import), `build_adk` | Max normalized state chars; max ADK query chars |
| `FALCO_ADK_MAX_DOCUMENT_CHARS` | `500000` | `build_adk` | Max ingested document size |
| `FALCO_SECRET_KEY` | unset | `SqliteSecretStore.from_env` (per request) | Fernet key for stored agent API keys; unset/invalid -> 503 on store/read |
| `FALCO_GATEWAY_TOKEN` | unset (open) | `falco.auth`, `cli.check_exposure` | Shared bearer for `/v1/decide` and every ADK route; required for `serve` on a non-loopback host |
| `FALCO_GATEWAY_RATE_LIMIT` | `60` | `RateLimiter.from_env` (public gateway, admin `/info`) | Requests per minute per API token |
| `FALCO_GATEWAY_WORKERS` | `4` | `PublicGateway` | Async worker threads |
| `FALCO_GATEWAY_MAX_QUEUE` | `100` | `PublicGateway` | Max queued async requests (then 503) |
| `FALCO_GATEWAY_RETENTION_DAYS` | `30` | `PublicGateway` | Request log retention |
| `FALCO_GATEWAY_MAX_BODY_BYTES` | `1048576` | `PublicGateway` | Max request body (then 413) |
| `FALCO_GATEWAY_MAX_MODELS` | `4` | `build_public_gateway` | Classifiers kept in the serve gateway LRU |
| `FALCO_PUBLIC_API_URL` | `http://127.0.0.1:8000` | gateway admin `/info` | Public URL shown to Studio users |
| `FALCO_LOG_LEVEL` | `INFO` | `http_logging` | Level of the `falco.http` logger |
| `FALCO_STUDIO_ROOT` | cwd | `create_app` | Studio root: file confinement and job cwd |
| `FALCO_STUDIO_STATE` | `.falco_studio` | `create_app` | Job history dir |
| `FALCO_STUDIO_WEB_DIST` | `web/dist` | `create_app` | Built UI served at `/` |
| `FALCO_MODEL_STORE` | `local` | `train`, `models push`, Studio | `local` or `s3` (anything else -> error) |
| `FALCO_S3_ENDPOINT` | unset (AWS) | S3 store | `host:port` or URL |
| `FALCO_S3_BUCKET` | required for s3 | S3 store | Bucket (created when missing) |
| `FALCO_S3_ACCESS_KEY` / `FALCO_S3_SECRET_KEY` | unset (AWS chain) | S3 store | Credentials |
| `FALCO_S3_REGION` | `us-east-1` | S3 store | Region |
| `FALCO_S3_SECURE` | `true` | S3 store | https/http for an endpoint without scheme |
| `FALCO_MODEL_CACHE` | `.falco_cache/models` (relative to root) | S3 store | Local download cache |
| `FALCO_MODEL_CACHE_KEEP` | `3` | S3 store | Cached versions kept (LRU) |
| `HF_HOME` | `/cache/huggingface` in Docker | transformers | Hugging Face cache |
| `PYTHONUNBUFFERED`, `PYTHONIOENCODING` | set by JobManager (and `PYTHONUNBUFFERED=1` in Docker) | job children | Line-by-line UTF-8 output |

Docker compose's `seed` service also reads `PROJECT` and `TEMPLATE` (defaults `default`, `support`).

---

## 12. Taskfile reference

go-task v3, `dotenv: [".env"]`. Override vars on the command line (`task tag PROVIDER=gemini`); extra CLI flags go after `--` as `{{.CLI_ARGS}}`. **30 tasks.**

| Variable | Default | Meaning |
|---|---|---|
| `PROJECT` | `default` | Project every task works in |
| `TEMPLATE` | `support` | Seed template (`seeds/<TEMPLATE>.json`) |
| `QUESTIONS` | `default` | Question set |
| `DATA` | `default` | Dataset |
| `MODEL` | `model_s1` | Model folder name |
| `PROVIDER` | `anthropic` | Teacher provider |
| `GENERATE` | `"200"` | Synthetic states to generate |
| `PORT` | `"8000"` | Serve port |
| `CASES` | `default` | Case set |

### General

| Task | Description | Commands | Example |
|---|---|---|---|
| `default` | List available tasks (silent) | `task --list` | `task` |
| `install` | Install dependencies (with OpenAI/Gemini/OpenRouter support) | `uv sync --extra openai` | `task install` |

### ML pipeline

| Task | Description | Commands | Example |
|---|---|---|---|
| `tag` | Label states with the teacher LLM (vars: PROVIDER, GENERATE, QUESTIONS, DATA) | `uv run python -m falco tag --project {{.PROJECT}} --questions {{.QUESTIONS}} --generate {{.GENERATE}} --provider {{.PROVIDER}} --dataset {{.DATA}} {{.CLI_ARGS}}` | `task tag PROVIDER=gemini GENERATE=50` |
| `train` | Train and calibrate the student into `models/<PROJECT>/<MODEL>` (vars: PROJECT, DATA, MODEL) | `uv run python -m falco train --project {{.PROJECT}} --dataset {{.DATA}} --output models/{{.PROJECT}}/{{.MODEL}} {{.CLI_ARGS}}` | `task train MODEL=support_v1 -- --epochs 3` |
| `serve` | Serve a project's model and agents over HTTP (vars: PROJECT, MODEL, PORT) | env `MODEL_S1=models/{{.PROJECT}}/{{.MODEL}}`; `uv run python -m falco serve --project {{.PROJECT}} --port {{.PORT}} {{.CLI_ARGS}}` | `task serve PORT=9000` |
| `evaluate` | Print the model's answers for hand-written cases (vars: PROJECT, MODEL, QUESTIONS, CASES) | `uv run python -m falco evaluate --project {{.PROJECT}} --model {{.MODEL}} --questions {{.QUESTIONS}} --cases {{.CASES}} {{.CLI_ARGS}}` | `task evaluate CASES=smoke` |
| `pipeline` | Label, train and serve end to end | `task: tag`, `task: train`, `task: serve` (in order) | `task pipeline PROVIDER=gemini` |

### Studio

| Task | Description | Commands | Example |
|---|---|---|---|
| `studio` | Run the Falco Studio backend on http://127.0.0.1:8001 | `uv run python -m falco studio --host 127.0.0.1 --port 8001 {{.CLI_ARGS}}` | `task studio` |
| `web:install` | Install the frontend dependencies (`dir: web`) | `npm install` | `task web:install` |
| `web:dev` | Frontend dev server on http://localhost:5173 (`dir: web`) | `npm run dev` | `task web:dev` |
| `web:build` | Build the frontend into `web/dist`, served by the studio backend (`dir: web`) | `npm run build` | `task web:build` |
| `web:test` | Run the frontend tests (`dir: web`) | `npm test` | `task web:test` |
| `web:lint` | Lint the frontend (`dir: web`) | `npm run lint` | `task web:lint` |
| `dev` | Run the studio backend and the frontend dev server together | `deps: [studio, web:dev]` (parallel) | `task dev` |

### Quality

| Task | Description | Commands | Example |
|---|---|---|---|
| `test` | Run the test suite | `uv run python -m pytest {{.CLI_ARGS}}` | `task test -- tests/studio -k jobs` |
| `test:coverage` | Run the suite with a coverage report | `uv run python -m pytest --cov --cov-report=term {{.CLI_ARGS}}` | `task test:coverage` |
| `lint` | Check lint and formatting | `uv run ruff check .`; `uv run ruff format --check .`; `uv run python -m pyright` | `task lint` |
| `format` | Auto-fix lint issues and format | `uv run ruff check --fix .`; `uv run ruff format .` | `task format` |
| `check` | Lint and test (what CI runs) | `task: lint`, then `task: test` | `task check` |

### Data, seeding and projects

| Task | Description | Commands | Example |
|---|---|---|---|
| `db:ls` | List the datasets of a project (vars: PROJECT) | `uv run python -m falco db --project {{.PROJECT}} ls` | `task db:ls PROJECT=acme` |
| `db:import-legacy` | Import `questions.json`, `data.jsonl` and `cases/` into the database (vars: QUESTIONS, DATA, CASES) | `falco db --project {{.PROJECT}} import questions questions.json --name {{.QUESTIONS}}`; `... import data data.jsonl --name {{.DATA}}`; `... import cases cases --name {{.CASES}}` (last two `ignore_error: true`) | `task db:import-legacy` |
| `seed` | Load default data, agents and graphs into a project (vars: PROJECT, TEMPLATE) | `uv run python -m falco seed --project {{.PROJECT}} --template {{.TEMPLATE}} {{.CLI_ARGS}}` | `task seed PROJECT=acme TEMPLATE=minimal` |
| `seed:reset` | Wipe a project's data (not its models) and seed it again | same + `--reset` | `task seed:reset PROJECT=acme` |
| `project:new` | Create a project (vars: PROJECT; extra: `-- --name Acme --set provider=groq`) | `uv run python -m falco project new {{.PROJECT}} {{.CLI_ARGS}}` | `task project:new PROJECT=acme -- --name Acme --set provider=groq` |
| `project:ls` | List the projects | `uv run python -m falco project ls` | `task project:ls` |
| `project:show` | Settings and models of a project (vars: PROJECT) | `uv run python -m falco project show {{.PROJECT}}` | `task project:show PROJECT=acme` |
| `project:rm` | Delete a project, all its data and its `models/<PROJECT>/` folders (asks `Delete project {{.PROJECT}} and everything it owns?`) | `uv run python -m falco project rm {{.PROJECT}} --yes` | `task project:rm PROJECT=acme` |

### Docker

| Task | Description | Commands | Example |
|---|---|---|---|
| `docker:build` | Build the Falco Studio image (web UI + backend) | `docker compose build` | `task docker:build` |
| `docker:up` | Run Falco Studio in Docker on http://127.0.0.1:8001 | `docker compose up --build {{.CLI_ARGS}}` | `task docker:up -- -d` |
| `docker:seed` | Seed a project inside Docker, in the mounted `falco.db` (vars: PROJECT, TEMPLATE) | `docker compose run --rm -e PROJECT={{.PROJECT}} -e TEMPLATE={{.TEMPLATE}} seed {{.CLI_ARGS}}` | `task docker:seed PROJECT=acme TEMPLATE=support` |

There is no task for `falco models push`; run it directly.

---

## 13. Testing, CI, Docker and seeds

### 13.1 Python tests

50 `test_*.py` files under `tests/`, mirroring `src/falco`:

| Directory | Files | Notes |
|---|---|---|
| `adk/` | 10 | API, chunking, domain, embeddings, error logging, mounts, project isolation, secrets, service, SQLite store; own `conftest.py` |
| `catalog/` | 2 | live, models |
| `evaluation/` | 1 | |
| `gateway/` | 9 | admin API, executors, isolation, migration, public API, rate limit, serve, service, tokens; own `conftest.py` |
| `inference/` | 3 | API, classifier, model; own `conftest.py` |
| `labelling/` | 2 | tag, teachers |
| `questions/` | 1 | pins the exact text the model sees |
| `seeding/` | 1 | |
| `storage/` | 12 | db, interchange, migrations, model store, CLIs, projects, repository, validation |
| `studio/` | 6 | app, jobs, model catalog API, parse, projects API, S3 models API |
| `training/` | 1 | |
| root | 2 | `test_auth.py`, `test_cli.py` |

Fixtures: `tests/conftest.py` (`fake_model` / `write_fake_model` tiny model folder; `s3_client` against `moto.mock_aws()`); `tests/fixtures/fake_job.py` stands in for tag/train subprocesses (`--base`/`--domain` value `fail` exits 3, `sleep` blocks 60 s, `env` prints `FALCO_DB`, otherwise progress lines and exit 0); `tests/adk/conftest.py` (`FakeRouter`, `FakeChat`, `Fakes`, `secret_key`); `tests/gateway/conftest.py` (settable `Clock`, two projects `acme`/`beta`, `make_gateway`, `authenticator`, `model_endpoint`); `tests/inference/conftest.py` (`FakeTokenizer`, `FakeEncoder`, `fake_parts`, `make_classifier`). Tests use no API keys, network or GPU (in-file fakes such as `FakeAnthropicMessages`, `FakeCompletions`, `FakeClassifier`, `FakeLister`, `FakeExecutor`). Run with `task test`, `task test:coverage`, `task check`.

Config: pytest `testpaths = ["tests"]`; coverage `source = ["falco"]`, omits `*/__main__.py`, `skip_covered`, `show_missing`; pyright excludes `src/falco/inference`, `labelling`, `storage`, `studio`, `training` (known errors).

### 13.2 Frontend tests

71 `*.test.ts(x)` files colocated with sources. Vitest + jsdom + Testing Library. `web/src/test/setup.ts` imports `@testing-library/jest-dom/vitest`, sets `asyncUtilTimeout` 3000 ms, stubs `ResizeObserver`, `matchMedia`, `scrollIntoView` and pointer capture, sets `MotionGlobalConfig.skipAnimations = true` and mocks `motion/react` so `m === motion`. API tests spy on `globalThis.fetch`. Run `npm test` / `task web:test`, coverage `npm run test:coverage`.

### 13.3 CI (`.github/workflows/ci.yml`)

Triggers `push` and `pull_request`; `permissions: contents: read`; concurrency `ci-${{ github.ref }}` with cancel-in-progress.

| Job | Runner / timeout | Steps |
|---|---|---|
| `test` | ubuntu-latest, 30 min | checkout; `setup-uv@v6` (Python 3.13, cache); `uv sync --locked --extra openai`; `ruff check .`; `ruff format --check .`; `python -m pyright`; `python -m pytest --cov --cov-report=term` |
| `web` | ubuntu-latest, 15 min, `working-directory: web` | checkout; `setup-node@v4` (node 22, npm cache on `web/package-lock.json`); `npm ci`; `npm run lint`; `npm run test:coverage`; `npm run build` |

### 13.4 Docker

Full guide: [docker-setup.md](docker-setup.md).

- `Dockerfile`: stage `web` (`node:22-slim`, `npm ci`, `npm run build`); stage `runtime` (`python:3.13-slim`, `uv` 0.11.32, `uv sync --frozen --no-dev --extra openai` in two passes, `web/dist` -> `/app/web/dist`, `seeds/` -> `/app/seeds`; env `FALCO_STUDIO_ROOT=/workspace`, `FALCO_STUDIO_WEB_DIST=/app/web/dist`, `FALCO_SEEDS_DIR=/app/seeds`, `HF_HOME=/cache/huggingface`, `PYTHONUNBUFFERED=1`; user `falco` (uid 1000); `EXPOSE 8001`; volumes `/workspace`, `/cache/huggingface`; `CMD falco studio --host 0.0.0.0 --port 8001 --allow-remote`).
- `docker-compose.yml`: service `studio` (image `falco-studio`, port `127.0.0.1:8001:8001`, optional `.env`, project folder at `/workspace`, volume `hf-cache`); service `seed` (profile `seed`, one-shot, `falco seed --project "$PROJECT" --template "$TEMPLATE"`).
- `.dockerignore` excludes `.git`, venvs, `node_modules`, `web/dist`, `.env*`, `model_*`, `models/`, `*.jsonl`, `*.db*`, `.falco_studio`, `.codegraph`, `public/`, caches.

### 13.5 Seeds

| Template | Name | Settings | Contents |
|---|---|---|---|
| `seeds/minimal.json` | `Minimal` | `questions`, `dataset`, `cases` = `default` | 1 noul question (`urgente`); dataset `default` with 8 rows; 1 case |
| `seeds/support.json` | `Customer support` | the same + `states=support`, `provider=groq` | 5 questions (`urgente`, `pide_reembolso` noul; `categoria`, `equipo` choice; `frustracion` score, 5 levels); pool `support` (333 states); dataset `default` (333 rows); 3 cases; 3 agents (`facturacion`, `soporte_tecnico`, `feedback`: groq, `openai/gpt-oss-120b`, `GROQ_API_KEY`, local embeddings, 1 document each); graph `soporte` (`input`, `router` with `threshold` 0.6, three `agent` nodes, `fallback` with a `message`; 5 edges) |

---

## 14. Security model

| Surface | Protection |
|---|---|
| Studio (`falco studio`) | **No login.** Binds `127.0.0.1` by default; a non-loopback `--host` needs `--allow-remote`. Docker binds `0.0.0.0` inside the container but compose publishes only `127.0.0.1:8001`. CORS only for the Vite dev origins, no credentials. |
| Studio ADK routes | `require_gateway_token` when `FALCO_GATEWAY_TOKEN` is set; otherwise open. Other Studio routes, including the gateway admin routes, are always open. |
| `falco serve` | `/v1/decide` and `/v1/adk` need `Authorization: Bearer $FALCO_GATEWAY_TOKEN` when it is set. A non-loopback host is refused without it. `/health` hides model details when the token is set. |
| Public gateway (`/v1/endpoints`, `/v1/requests`) | Per-project `flk_` API keys: only prefix + sha256 stored, constant-cost lookup, expiry, revocation, endpoint scopes; the token fixes the project, so cross-project access is impossible. Per-token rate limit (`FALCO_GATEWAY_RATE_LIMIT`). Payload previews only for endpoints with `log_payloads`; admin responses never return hashes or async results. |
| Agent API keys | Encrypted with Fernet (`FALCO_SECRET_KEY`) in `adk_agent_secrets`; write-only through the API (`has_api_key` only); seed templates may not contain secrets (`api_key_env` instead). |
| Filesystem | Studio confines paths to the root (`resolve_in_root`, backslash and `..` handling); train output scoped to `models/<project>/`; model loading limited to the project's folders; `project rm` and Studio delete only inside `models/<project>/`; S3 fetch rejects manifest paths that escape the version folder and verifies sha256. |
| Job spawning | No shell; whitelisted flags only; single-line values; `--db`/`--project` managed by the Studio. |
| Request limits | `FALCO_MAX_QUESTIONS`, `FALCO_MAX_OPTIONS`, `FALCO_MAX_STATE_CHARS`, `FALCO_ADK_MAX_DOCUMENT_CHARS`, ADK `max_tokens` 1..32000, API key 4096 chars, gateway body `FALCO_GATEWAY_MAX_BODY_BYTES` and async queue `FALCO_GATEWAY_MAX_QUEUE`. |
| Prompt injection (RAG) | Retrieved passages are framed as untrusted data and structural tags are neutralised. |
| Secrets in git | `.env*` is git- and docker-ignored. `SECURITY.md`: report privately via GitHub Security Advisories. |

---

## 15. Known issues and gotchas

1. **`falco db` flag order.** `--db` and `--project` must precede the subcommand. The module docstring's example `falco db ls --project acme` fails with `unrecognized arguments`; use `falco db --project acme ls`.
2. **`train --output` name validated late.** The folder name must match `^[A-Za-z0-9_-]+$`, but this is checked only when publishing/registering, **after** training has finished (unwrapped `ValueError`). A name like `my.model` wastes the whole run.
3. **S3 model store is only partly wired.** `train`, `models push` and Studio understand `store='s3'` rows. `falco serve` (`resolve_model_folder`), `falco evaluate` (`resolve_model_path`), the gateway `ModelCache` and `falco project rm` read the row's `path` (the `s3://` uri) as a folder, so S3 models do not load there; `fetch_location` and `projects.resolve_model` exist but nothing calls them. `project rm` does not delete bucket objects (Studio's DELETE does). Studio on a local store ignores S3 rows (and vice versa).
4. **Gateway is in development.** `src/falco/gateway/` and `src/falco/studio/gateway.py` are untracked; there is no Studio UI for endpoints/tokens/requests and the web client has no gateway calls.
5. **Error codes differ by surface.** `InvalidRequest` is 400 in the ADK API but **422** in the public gateway (and in the admin `try` route). `RateLimited` (429) and `Overloaded` (503) are mapped only by the public gateway (`public_api.STATUSES`), not by `adk.api.domain_errors`.
6. **Rate limits are per process.** Buckets live in memory; multiple serve workers or restarts each get their own budget.
7. **ADK search only sees the current embedder.** Documents embedded with another `embedding_provider`/`embedding_model` (or dimension) are invisible until re-ingested after changing an agent's embedder.
8. **`serve` without `--project` is permissive.** It implies `--all-projects`: startup succeeds without a default model and `/v1/decide` answers 503. `/v1/decide` and `/v1/adk` still use `FALCO_PROJECT` (default `default`). `task serve` passes `--project`, so it is strict.
9. **`FALCO_GATEWAY_TOKEN` is not the gateway's API key.** It protects `/v1/decide` and the ADK routes; the public gateway uses per-project `flk_` keys. Studio's gateway admin routes are never protected.
10. **Limits read at import.** `FALCO_MAX_*` in serve and Studio, and the Studio tag-job env defaults (`FALCO_PROVIDER`, `FALCO_MODEL`, ...), are read once; restart to change them. An invalid value fails the import.
11. **One active job per kind per project.** A second `tag` or `train` in the same project returns 409. A running train job also blocks deleting models.
12. **Studio restart marks jobs failed.** Running jobs are terminated on shutdown and reloaded as `failed` with `interrupted=true`.
13. **`.env` loading is implicit.** `falco.labelling.teachers` loads `./.env` at import (cwd-relative), so behaviour depends on where you run the command.
14. **`text_question` tags are frozen.** Changing `Afirmation`/`Question`/`Score`, noul options `["sí","no"]` or `normalize_state` silently invalidates trained models (see CONTRIBUTING).
15. **First label wins.** `samples` ignores later labels for the same `(dataset, state, question)`; to relabel, use a new dataset.
16. **Deleted-but-tracked legacy files.** The working tree deletes tracked legacy pages/components (`web/src/pages/EvaluatePage.tsx`, `LabelPage.tsx`, `ModelsPage.tsx`, `QuestionsPage.tsx`, `TrainPage.tsx`, `components/evaluate/ResultsTable.tsx`, `components/jobs/TagProgressView.tsx`, `components/models/ModelsTable.tsx`, `components/models/Playground.tsx`, `components/overview/StepCard.tsx`); old URLs are handled by `LegacySwiftRedirect`.
17. **Stale guides.** `docs/docker-setup.md` still says models live in `model_*` folders; new models go to `models/<project>/<name>/`. Legacy root `model_*` folders are only loadable for the `default` project.
18. **`seed --reset` keeps models and gateway rows.** It never touches `models`, model folders or `gateway_*` tables.
19. **pyright coverage is partial.** `inference`, `labelling`, `storage`, `studio` and `training` are excluded from type checking.
20. **No aggregate evaluation metrics.** `falco evaluate` only prints; quantitative metrics come from `metrics.json` (validation split).

---

## 16. Glossary

| Term | Meaning |
|---|---|
| **State** | The input to judge: a text or a JSON value, canonicalized by `normalize_state`. |
| **Question** | What the model answers about a state: `noul`, `choice` or `score`, with `instructions` and options/levels. |
| **Question set** | Named group of questions in a project (`question_set`). |
| **noul** | Yes/no affirmation with fixed options `["sí", "no"]`; the answer is `P(sí)`. |
| **choice** | One of N categories; the answer is the argmax plus the distribution. |
| **score** | Ordered levels, lowest first; the answer is an expected position in `[0, 1]` plus `spread`. |
| **Teacher** | The large LLM that labels states (`falco tag`). |
| **Student** | The small calibrated cross-encoder trained on the teacher's labels (`SystemOne`, wrapped by `Classifier`). |
| **Target** | The teacher's probability distribution over a question's options (soft label). |
| **Dataset** | Named collection of labelled samples (`samples.dataset`). |
| **Sample / row** | One `(state, question, target)` triple. |
| **Pool (state pool)** | Named collection of unlabelled states (`states.pool`), imported or generated. |
| **Case / case set** | Hand-written evaluation state with a name and optional id; grouped in case sets. |
| **Project** | Tenant that owns all data and models; id `^[A-Za-z0-9_-]+$`; default `default`. |
| **Settings** | Per-project JSON whose keys become CLI flag defaults. |
| **Model folder** | `encoder/`, `head.pt`, `config.json`, `metrics.json` under `models/<project>/<name>/`. |
| **Active model** | The one model per project used by Studio, serve and routers. |
| **Model store** | Where weights live: `local` folders or an `s3` bucket with versioned, manifest-checked uploads. |
| **Calibration** | Fitting a single temperature `T` on validation logits so probabilities match accuracy (measured by ECE). |
| **ECE** | Expected calibration error (10 bins). |
| **Confidence** | `1 - entropy / log(n)` of an answer distribution. |
| **Pooling** | How a pair's token embeddings become one vector: `cls` or `mean`. |
| **Job** | A Studio-managed `tag` or `train` subprocess with persisted log and parsed events. |
| **Agent** | FalcoADK LLM with a system prompt, a provider/model and a knowledge base. |
| **Knowledge base** | An agent's documents, chunked and embedded for retrieval. |
| **Embedder key** | `<embedding_provider>:<model>`; identifies an embedding space. |
| **Graph** | FalcoADK flow of `input`, `router`, `agent` and `fallback` nodes. |
| **Router** | Graph node that asks the Falco classifier a `choice` question whose options are its targets' descriptions. |
| **Fallback** | Graph node taken when a router's top probability is below `threshold` or confidence below `min_confidence`; answers with a fixed `message` or an agent. |
| **Route / invoke / ask** | Route = decide the path; invoke = route then answer; ask = one agent answers without routing. |
| **Coverage warning** | Notice that a router's question was not part of the active model's training data. |
| **Endpoint** | Gateway publication of a model (`decide`), agent (`ask`) or graph (`route`/`invoke`) under a slug. |
| **API token** | Per-project gateway key `flk_<prefix>_<secret>` with optional scopes and expiry. |
| **Gateway token** | The single shared `FALCO_GATEWAY_TOKEN` bearer for serve and ADK routes. |
| **Falco-Swift** | The Studio section for the classifier workflow (Questions, Datasets, Training, Models). |
