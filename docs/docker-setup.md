# Running Falco Studio with Docker

This guide covers how to run Falco Studio in Docker: building the image, starting the
studio, loading starter data and the first configuration steps. To run it without Docker,
see the [Studio](../README.md#studio) section of the README.

## What you get

- **One image** (`falco-studio`). It builds the React UI and serves it from the Python
  backend at <http://127.0.0.1:8001>.
- **Two compose services**:
  - `studio`: the web console. It runs all the time.
  - `seed`: a one-off command that loads a starter template into the database. It runs
    only when you call it.
- **Your project folder is mounted at `/workspace`**, which is the studio root. Every
  dataset is stored in `falco.db` and every trained model in a `model_*` folder, all inside
  this repository folder on your machine. They survive container restarts and rebuilds.
- **A `hf-cache` volume** keeps Hugging Face downloads (encoder weights), so they are
  downloaded only once.

## Prerequisites

| Requirement | Notes |
|-------------|-------|
| Docker Engine 24+ with Compose v2 | On Windows and macOS use Docker Desktop. The Dockerfile uses BuildKit cache mounts. |
| ~10 GB of free disk | The image is several GB because the locked `torch` wheel includes CUDA. |
| An LLM provider API key | Needed to label data with a teacher and to run agents. Pick one provider from step 2. |
| [Task](https://taskfile.dev) (optional) | Shortcuts: `task docker:up`, `task docker:seed`. Plain `docker compose` works too. |

## 1. Get the code

```bash
git clone <repository-url> falco
cd falco
```

Run every command below from the repository root, where `docker-compose.yml` lives.

## 2. Create the `.env` file

Compose reads `.env` from the repository root if the file exists. The file is not copied
into the image (`.dockerignore` excludes `.env*`), so your keys stay on your machine.

```dotenv
# --- LLM provider: set at least the one you use ---
GROQ_API_KEY=...            # the "support" seed template uses Groq for its agents
# ANTHROPIC_API_KEY=...     # default teacher for `falco tag`
# GEMINI_API_KEY=...
# OPENAI_API_KEY=...
# OPENROUTER_API_KEY=...

# --- FalcoADK: encrypts the agent API keys you save in the UI ---
FALCO_SECRET_KEY=...
```

Generate `FALCO_SECRET_KEY` once and keep it. If you lose or change it, the agent keys
you already saved can no longer be decrypted.

```bash
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

If you don't have Python with `cryptography` installed on your machine, generate the key
with the image after step 3:

```bash
docker compose run --rm --no-deps studio python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Without `FALCO_SECRET_KEY` the studio still works. The only difference is that saving an
agent API key in the UI answers **503**, so those agents must read their key from an
environment variable instead (their `api_key_env` field).

### Optional variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `FALCO_DB` | `falco.db` | Database path, relative to `/workspace`. |
| `FALCO_PROJECT` | `default` | Project that `falco tag`, `falco train` and `falco seed` use when none is passed. |
| `FALCO_LOG_LEVEL` | — | Log verbosity. |
| `FALCO_GATEWAY_TOKEN` | unset | Only matters for `falco serve`: set it to mount the legacy `/v1/decide` and `/v1/adk` (which then need it). Not needed for the studio. |

## 3. Build and start the studio

```bash
docker compose up --build        # or: task docker:up
```

The first build takes a while because it installs `torch`. Later builds reuse the cached
dependency layers, unless `pyproject.toml` or `uv.lock` changes.

Open <http://127.0.0.1:8001>.

To run it in the background:

```bash
docker compose up --build -d     # or: task docker:up -- -d
docker compose logs -f studio
docker compose down              # stop (your data stays in the project folder)
```

> **Security:** the studio has no login. It starts processes and writes files under
> `/workspace`. Compose publishes the port on `127.0.0.1` only, so don't change that
> mapping to `0.0.0.0` or put the studio on a shared network.

## 4. Load starter data (seed)

On a fresh install the database is empty. The `seed` service loads a template from
`seeds/` into a project:

| Template | Contents |
|----------|----------|
| `support` (default) | Settings, questions, states, labelled data, evaluation cases, **agents and graphs** (Groq agents, local embeddings). |
| `minimal` | Settings, questions, labelled data and cases. No agents or graphs. |

```bash
# With Task
task docker:seed PROJECT=default TEMPLATE=support

# With plain Compose
PROJECT=default TEMPLATE=support docker compose run --rm seed

# Wipe the project's data first, then seed
PROJECT=default docker compose run --rm seed --reset
```

On PowerShell, set the variables with `-e` instead:

```powershell
docker compose run --rm -e PROJECT=default -e TEMPLATE=support seed
```

The command prints a summary such as `Seeded project default from support: ...`. Reload
the studio to see the data.

## 5. First configuration steps in the studio

The studio follows the **Falco-Swift** flow, tabs 1 to 4. Background work shows up under
**Jobs**.

1. **Pick the project.** Each project is its own space inside `falco.db`. If you seeded,
   select the project you seeded.
2. **Questions.** These are the decisions the classifier will learn. Review and edit them
   before you label anything.
3. **Datasets → new dataset.** Label states with a teacher. Choose the provider and model
   here. The matching API key must be in `.env`, for example `GROQ_API_KEY` for `groq`.
   If you edit `.env`, run `docker compose up -d` so the container picks up the new value.
   You can follow the job's progress live.
4. **Training.** Train the student on a labelled dataset. The model is written to a
   `model_*` folder in the repository.
5. **Models.** Try the model in the playground and run it on the evaluation cases.
6. **(Optional) Agents and Graphs.** Under **Agents**, check each agent's provider and
   model, and either save its API key (needs `FALCO_SECRET_KEY`) or set `api_key_env`.
   Under **Graphs**, test the routing with *Route only*. *Invoke* needs a loaded model.

## Everyday commands

| Task | Command |
|------|---------|
| Start | `docker compose up -d` |
| Rebuild after code changes | `docker compose up --build -d` |
| Logs | `docker compose logs -f studio` |
| Shell inside the container | `docker compose exec studio bash` |
| Run a CLI command | `docker compose exec studio falco db ls` |
| Stop | `docker compose down` |
| Also remove the Hugging Face cache | `docker compose down -v` |

## Troubleshooting

- **Port 8001 already in use.** Another studio, maybe a local `task studio`, is running.
  Stop it, or change the host side of the mapping in `docker-compose.yml`, for example
  `127.0.0.1:8002:8001`.
- **`Permission denied` writing `falco.db` (Linux).** The container runs as uid `1000`.
  Make sure that user can write to the repository folder:
  `sudo chown -R 1000:1000 .`, or run the studio with your own uid.
- **Labelling fails with an authentication error.** The provider key is missing from
  `.env`, or the container started before you added it. Fix `.env`, then run
  `docker compose up -d`.
- **Saving an agent key returns 503.** `FALCO_SECRET_KEY` is missing or invalid.
- **Training is slow.** Compose does not request a GPU, so training runs on the CPU. That
  is fine for small datasets. For larger ones, train outside Docker on a machine with a GPU.
- **`unknown template` when seeding.** Only `support` and `minimal` ship in `seeds/`.
