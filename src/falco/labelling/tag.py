"""Label states with a teacher LLM and write the training set for the student model.

Each output row is one (state, question) pair with a target probability
distribution over the question options, ready for train.py.

The teacher can be any model: Claude through the Anthropic API, Gemini through
Google's API (key in GEMINI_API_KEY), OpenRouter (key in OPENROUTER_API_KEY),
Groq (key in GROQ_API_KEY), or anything that speaks the OpenAI Chat Completions
protocol (OpenAI, DeepSeek, Ollama, vLLM, LM Studio...). Flags fall back to FALCO_PROVIDER,
FALCO_MODEL, FALCO_BASE_URL and FALCO_API_KEY_ENV.

Questions, states and labelled rows live in one project (--project, else FALCO_PROJECT,
else "default"; unset flags fall back to the project's settings) of the SQLite database
(--db, else FALCO_DB,
else falco.db); load files into it first with `falco db import`. Generated states are
kept in a state pool (--generated-pool) so they can be reused.

Examples:
    falco db import questions questions.json --name default
    falco tag --questions default --generate 200
    falco tag --questions default --states support --dataset default
    falco tag --questions default --generate 200 --provider openai --model gpt-5
    falco tag --questions default --generate 200 --provider openai \\
        --base-url http://localhost:11434/v1 --model llama3.1
    falco tag --questions default --generate 200 --provider gemini
    falco tag --questions default --generate 200 --provider openrouter \\
        --model deepseek/deepseek-chat
"""

import argparse
import json
import os
import random
import re
import sqlite3
from concurrent.futures import ThreadPoolExecutor, as_completed

from falco.labelling.teachers import PROVIDERS, Teacher, ask, build_teacher
from falco.questions.schema import normalize_state, options_of
from falco.storage import repository as repo
from falco.storage.db import connect, resolve_db_path
from falco.storage.project_args import add_project_flag, parse_with_project

DEFAULT_MODELS = {
    "anthropic": "claude-sonnet-5",
    "openai": "gpt-5",
    "gemini": "gemini-3.8-flash",
    "openrouter": "deepseek/deepseek-chat",
    "groq": "openai/gpt-oss-120b",
}

EPS = 1e-3
TRUE_ALIASES = ("true", "yes", "si", "sí", "1")
LABEL_MAX_TOKENS = 4000
GENERATE_MAX_TOKENS = 16000
DIVERSITY_AXES = (
    "very short messages, almost telegraphic",
    "long messages with several mixed problems",
    "informal tone, typos and missing accents",
    "formal and corporate tone",
    "angry or passive-aggressive tone",
    "confused users who cannot describe the problem",
    "messages that mention money, invoices or refunds only in passing",
    "messages that fit no category well",
    "messages written in a hurry from a phone",
)


# ---------- parsing helpers (LLM independent, easy to unit test) ----------

MESSAGE_KEYS = ("mensaje", "message", "texto", "text", "state", "estado")
_MESSAGE_PREFIX = re.compile(r"^\s*(?:mensaje|message|texto|text)\s*[:=]\s*", re.IGNORECASE)
_MESSAGE_FIELD = re.compile(
    r'"(?:mensaje|message|texto|text|state|estado)"\s*:\s*"((?:[^"\\]|\\.)*)"', re.IGNORECASE
)


def clean_state(text: str, questions: dict) -> str:
    """The message alone, without the labels a teacher sometimes writes next to it.

    Generators answer with ``{"mensaje": ..., "urgente": 0.9}`` objects or append
    ``| urgente:0.9 | categoria:{...}``. Training on those teaches the student to read
    the leaked answers instead of the message, so everything from the first
    ``<question name>:`` (or ``=``) on is dropped.
    """
    text = text.strip()
    if text.startswith("{"):
        try:
            data = json.loads(text)
        except ValueError:
            match = _MESSAGE_FIELD.search(text)
            data = {"mensaje": json.loads(f'"{match.group(1)}"')} if match else None
        if isinstance(data, dict):
            message = next((data[k] for k in MESSAGE_KEYS if isinstance(data.get(k), str)), None)
            if message is not None:
                text = message.strip()
    text = _MESSAGE_PREFIX.sub("", text)
    names = "|".join(re.escape(name) for name in sorted(questions, key=len, reverse=True))
    if names:
        leak = re.search(rf"[\s|,;(\[]*\b(?:{names})\b\s*[:=]", text, re.IGNORECASE)
        if leak:
            text = text[: leak.start()]
    return text.strip().strip('"').strip()


def extract_json(text: str):
    """Extract the first JSON object/array from a reply, ignoring ```json fences and prose."""
    text = re.sub(r"```(?:json)?", "", text)
    start = min((i for i in (text.find("{"), text.find("[")) if i != -1), default=-1)
    if start == -1:
        raise ValueError("no JSON found in the reply")
    closing = "}" if text[start] == "{" else "]"
    end = text.rfind(closing)
    if end < start:
        raise ValueError("unterminated JSON in the reply")
    return json.loads(text[start : end + 1])


def true_probability(options: list[str], answer) -> float:
    """Read the probability of the affirmation being true out of a noul answer."""
    if isinstance(answer, dict):
        lowered = {str(k).strip().lower(): v for k, v in answer.items()}
        for key in (options[0].strip().lower(), *TRUE_ALIASES):
            if key in lowered:
                answer = lowered[key]
                break
        else:
            raise ValueError(f"no true/false key in {sorted(lowered)}")
    return min(max(float(answer), EPS), 1 - EPS)


def to_distribution(question: dict, answer) -> list[float]:
    """Turn the teacher answer into a valid probability vector over the question options."""
    options = options_of(question)
    if question["type"] == "noul":
        p = true_probability(options, answer)
        return [p, 1 - p]
    if not isinstance(answer, dict):
        raise ValueError(f"expected an object {{option: probability}}, got {type(answer).__name__}")
    lowered = {str(k).strip().lower(): v for k, v in answer.items()}
    if not any(o.strip().lower() in lowered for o in options):
        raise ValueError(f"none of the options {options} appear in {sorted(lowered)}")
    raw = [max(float(lowered.get(o.strip().lower(), 0.0)), 0.0) + EPS for o in options]
    total = sum(raw)
    return [v / total for v in raw]


def describe_questions(questions: dict) -> str:
    lines = []
    for name, question in questions.items():
        if question["type"] == "noul":
            fmt = "a number between 0 and 1 = probability that the affirmation is true"
        else:
            fmt = (
                "an object {option: probability} summing to 1, with exactly these keys: "
                + json.dumps(options_of(question), ensure_ascii=False)
            )
            if question["type"] == "score":
                fmt += " (levels ordered from lowest to highest)"
        lines.append(
            f'- "{name}" ({question["type"]}): {question["instructions"]}\n  Format: {fmt}'
        )
    return "\n".join(lines)


def diversity_hint() -> str:
    """Sampling knobs are gone on current models, so we vary the prompt instead."""
    return "; ".join(random.sample(DIVERSITY_AXES, 3))


# ---------- LLM calls ----------


def generate_states(
    teacher: Teacher,
    questions: dict,
    domain: str,
    n: int,
    batch_size: int = 25,
    max_failures: int = 5,
) -> list[str]:
    """Generate synthetic states. Returns fewer than n if generation keeps failing."""
    states: list[str] = []
    seen: set[str] = set()
    failures = 0
    while len(states) < n:
        k = min(batch_size, n - len(states))
        prompt = (
            f"Generate {k} realistic and VERY varied examples of: {domain}.\n"
            f"Emphasise these axes in this batch: {diversity_hint()}.\n"
            "Vary length, tone (formal, informal, with typos) and clarity (obvious, ambiguous "
            "and misleading cases). Include some that fit no category well. Make sure you cover "
            f"every possible answer of these questions:\n{describe_questions(questions)}\n\n"
            "Each string is ONLY the customer's message: never include question names, "
            "answers, probabilities or JSON objects inside it.\n"
            "Reply ONLY with a JSON array of strings, nothing else."
        )
        try:
            batch = extract_json(ask(teacher, prompt, GENERATE_MAX_TOKENS))
            cleaned = (clean_state(s, questions) for s in batch if isinstance(s, str))
            fresh = [s for s in cleaned if s]
        except Exception as error:
            failures += 1
            print(f"  batch discarded ({failures}/{max_failures}): {error}")
            if failures >= max_failures:
                print(f"  giving up on generation with {len(states)}/{n} states")
                break
            continue
        for state in fresh:
            if state not in seen:
                seen.add(state)
                states.append(state)
        print(f"  generated {len(states)}/{n}")
    return states[:n]


def label_state(teacher: Teacher, questions: dict, state: str) -> list[dict]:
    """Ask the teacher for every question about one state and build its training rows."""
    prompt = (
        "You are an expert, WELL CALIBRATED annotator. Read the STATE and answer each question "
        "with probabilities. Use intermediate values when there is real ambiguity; use values "
        "close to 0 or 1 only when the answer is evident.\n\n"
        f"STATE:\n<<<\n{state}\n>>>\n\n"
        f"QUESTIONS:\n{describe_questions(questions)}\n\n"
        "Reply ONLY with a JSON object whose keys are the question names."
    )
    answer = extract_json(ask(teacher, prompt, LABEL_MAX_TOKENS))
    if not isinstance(answer, dict):
        raise ValueError(f"expected a JSON object, got {type(answer).__name__}")
    rows = []
    for name, question in questions.items():
        if name not in answer:
            print(f'  warning: the teacher skipped "{name}"')
            continue
        rows.append(
            {
                "state": state,
                "question": name,
                "type": question["type"],
                "instructions": question["instructions"],
                "options": options_of(question),
                "target": [round(x, 5) for x in to_distribution(question, answer[name])],
            }
        )
    if not rows:
        raise ValueError("the teacher answered none of the questions")
    return rows


# ---------- resume ----------


def pending_work(
    states: list[str], questions: dict, done: dict[str, set[str]]
) -> list[tuple[str, dict]]:
    """Pair each state with the questions it still misses, keeping input order."""
    work = []
    for state in dict.fromkeys(states):
        missing = {n: q for n, q in questions.items() if n not in done.get(state, ())}
        if missing:
            work.append((state, missing))
    return work


def label_into(
    conn: sqlite3.Connection,
    project: str,
    teacher: Teacher,
    questions: dict,
    states: list[str],
    dataset: str,
    threads: int = 4,
) -> tuple[int, int]:
    """Label the (state, question) pairs not yet in the dataset. Returns (ok, failed) states.

    Teacher calls run on a thread pool; rows are written by this thread only, one
    transaction per state, so a killed run loses at most the states in flight.
    """
    done = repo.done_pairs(conn, project, dataset)
    work = pending_work([normalize_state(s) for s in states], questions, done)
    print(f"Labelling {len(work)} states ({len(done)} already in dataset {dataset})...")

    ok = failed = 0
    with ThreadPoolExecutor(threads) as pool:
        futures = [pool.submit(label_state, teacher, missing, state) for state, missing in work]
        for future in as_completed(futures):
            try:
                repo.add_samples(conn, project, dataset, future.result())
                ok += 1
            except Exception as error:
                failed += 1
                print(f"  failed: {type(error).__name__}: {error}")
            if (ok + failed) % 50 == 0:
                print(f"  {ok + failed}/{len(work)}")
    print(f"Done: {ok} states labelled, {failed} failed -> dataset {dataset}")
    return ok, failed


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--db", help="SQLite database (default: FALCO_DB or falco.db)")
    add_project_flag(ap)
    ap.add_argument("--questions", default=repo.DEFAULT_NAME, help="question set to ask")
    ap.add_argument("--states", help="state pool to label (see `falco db import states`)")
    ap.add_argument(
        "--generate", type=int, default=0, help="number of synthetic states to generate"
    )
    ap.add_argument(
        "--generated-pool", default="generated", help="state pool that keeps generated states"
    )
    ap.add_argument("--domain", default="customer messages sent to a support team")
    ap.add_argument("--dataset", default=repo.DEFAULT_NAME, help="dataset that gets the rows")
    ap.add_argument(
        "--provider",
        choices=PROVIDERS,
        default=os.environ.get("FALCO_PROVIDER", "anthropic"),
        help=(
            "teacher API: anthropic, gemini, openrouter, groq, or openai for any OpenAI "
            "compatible endpoint"
        ),
    )
    ap.add_argument(
        "--model",
        default=os.environ.get("FALCO_MODEL"),
        help=f"teacher model (default per provider: {DEFAULT_MODELS})",
    )
    ap.add_argument(
        "--base-url",
        default=os.environ.get("FALCO_BASE_URL"),
        help="API endpoint, e.g. http://localhost:11434/v1 for Ollama",
    )
    ap.add_argument(
        "--api-key-env",
        default=os.environ.get("FALCO_API_KEY_ENV"),
        help="env variable holding the API key (default: the SDK's own)",
    )
    ap.add_argument(
        "--effort",
        choices=["none", "minimal", "low", "medium", "high", "xhigh", "max"],
        help="reasoning effort; anthropic defaults to low, other providers send none",
    )
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--max-retries", type=int, default=3, help="SDK level retries per request")
    args = parse_with_project(ap, argv)

    try:
        for name in (args.questions, args.dataset, args.generated_pool, args.states):
            if name is not None:
                repo.check_name(name)
    except ValueError as error:
        raise SystemExit(str(error)) from error

    api_key = None
    if args.api_key_env:
        api_key = os.environ.get(args.api_key_env)
        if not api_key:
            raise SystemExit(f"the environment variable {args.api_key_env} is empty or unset")
    effort = args.effort or ("low" if args.provider == "anthropic" else None)
    teacher = build_teacher(
        args.provider,
        args.model or DEFAULT_MODELS[args.provider],
        base_url=args.base_url,
        api_key=api_key,
        effort=effort,
        max_retries=args.max_retries,
    )

    with connect(resolve_db_path(args.db)) as conn:
        questions = repo.load_question_set(conn, args.project, args.questions)
        if not questions:
            raise SystemExit(
                f"unknown question set {args.questions!r}: "
                "import one with `falco db import questions <file> --name <set>`"
            )

        states = repo.load_states(conn, args.project, args.states) if args.states else []
        if args.generate:
            print(f"Generating {args.generate} synthetic states...")
            fresh = generate_states(teacher, questions, args.domain, args.generate)
            repo.add_states(conn, args.project, args.generated_pool, fresh, source="generated")
            states += fresh
        if not states:
            raise SystemExit("no states: use --states and/or --generate")

        label_into(conn, args.project, teacher, questions, states, args.dataset, args.threads)


if __name__ == "__main__":
    main()
