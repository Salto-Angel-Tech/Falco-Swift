"""Step 2: train the student model and calibrate its probabilities.

    falco train --project acme --dataset default

The rows come from a dataset of one project (--project, else FALCO_PROJECT, else
"default"; unset flags fall back to the project's settings) in the SQLite database (--db,
else FALCO_DB, else falco.db), filled by `falco tag` or `falco db import data`. The model is
saved under models/<project>/<name>/ (or --output) and registered in the project; the
first model of a project becomes its active one. With FALCO_MODEL_STORE=s3 it is trained
in .falco_tmp/<project>/<name>/, uploaded to the bucket and that local folder is removed
(--keep-local keeps it); see falco.storage.model_store.

Loss: cross entropy against the teacher's soft probabilities (not just the winning
option), so the student learns the uncertainty too. Afterwards a single temperature
is fitted on the validation split so the probabilities are calibrated: a 0.9 should
be right about 90% of the time.
"""

import argparse
import json
import random
import shutil
import sqlite3
from pathlib import Path

import torch
from torch.utils.data import DataLoader
from transformers import AutoTokenizer, get_linear_schedule_with_warmup

from falco.inference.model import (
    SystemOne,
    check_max_len,
    choice_device,
    log_probs_by_group,
    tokenizer_method,
)
from falco.inference.pooling import DEFAULT_POOLING, POOLINGS
from falco.questions.schema import text_question
from falco.storage import repository as repo
from falco.storage.db import connect, resolve_db_path
from falco.storage.model_store import ModelRef, ModelStore, model_store_from_env
from falco.storage.project_args import add_project_flag, parse_with_project
from falco.storage.projects import activate_model, active_model, model_dir, register_model
from falco.storage.validation import usable_row

# ---------- data ----------


DEFAULT_MODEL_NAME = "model_s1"
SCRATCH_DIR = ".falco_tmp"  # where s3 models are trained before they are uploaded


def default_output(project: str, name: str = DEFAULT_MODEL_NAME, root: Path | str = ".") -> Path:
    return model_dir(root, project, name)


def training_folder(
    project: str, output: str | None, store_kind: str, root: Path | str = "."
) -> Path:
    """Where training writes the model: --output, else models/<project>/<name> for local,
    else a scratch folder that is uploaded (and removed) once training is done."""
    if output:
        return Path(root) / output
    if store_kind == "local":
        return default_output(project, root=root)
    return Path(root) / SCRATCH_DIR / project / DEFAULT_MODEL_NAME


def register_trained_model(
    db_path: Path | str,
    project: str,
    folder: Path,
    base: str,
    ref: ModelRef | None = None,
    meta: dict | None = None,
) -> None:
    """Record the model in its project; it becomes active only when none is yet.

    Without a ref it is a local folder; an s3 ref records its uri (also as the path, so
    older readers see where it lives), version and meta.
    """
    folder = Path(folder)
    name = ref.name if ref is not None else folder.name
    with connect(db_path) as conn:
        if ref is None or ref.store == "local":
            register_model(conn, project, name, folder.as_posix(), base=base, meta=meta)
        else:
            register_model(
                conn,
                project,
                name,
                ref.uri,
                base=base,
                store=ref.store,
                uri=ref.uri,
                version=ref.version,
                meta=meta,
            )
        if active_model(conn, project) is None:
            activate_model(conn, project, name)


def publish_trained_model(
    db_path: Path | str,
    project: str,
    folder: Path,
    base: str,
    store: ModelStore,
    keep_local: bool = False,
) -> ModelRef:
    """Publish a finished model folder to the store, then register it in the project.

    A remote store gets its own copy, so the local folder is removed unless keep_local.
    """
    folder = Path(folder)
    ref = store.publish(project, folder.name, folder)
    meta = store.read_meta(ref)
    register_trained_model(db_path, project, folder, base, ref=ref, meta=meta)
    if ref.store != "local" and not keep_local:
        shutil.rmtree(folder, ignore_errors=True)
    return ref


METRICS_FILE = "metrics.json"


def write_metrics(folder: Path | str, val: dict, epochs: int, dataset: str) -> None:
    """Save the final validation metrics next to the weights, for the Studio model cards.

    The dataset is recorded too: the Studio checks graph routers against the questions the
    active model was trained on.
    """
    summary = {
        "accuracy": val["accuracy"],
        "ece": val["ece"],
        "loss": val["loss"],
        "epochs": epochs,
        "dataset": dataset,
    }
    (Path(folder) / METRICS_FILE).write_text(json.dumps(summary), encoding="utf-8")


def load_and_split(
    conn: sqlite3.Connection, project: str, dataset: str, val_frac: float, seed: int
) -> tuple[list[dict], list[dict]]:
    """Split by STATE (not by row) so validation never sees a training state."""
    rows, dropped = [], 0
    for row in repo.iter_samples(conn, project, dataset):
        if usable_row(row):
            rows.append(row)
        else:
            dropped += 1
    if dropped:
        print(f"  {dropped} unusable rows ignored")
    if not rows:
        raise SystemExit(f"no usable rows in dataset {dataset}: run `falco tag` first")

    states = sorted({row["state"] for row in rows})
    if len(states) < 2:
        raise SystemExit(f"{len(states)} distinct state(s): cannot split, label more states")
    random.Random(seed).shuffle(states)
    n_val = min(max(1, round(len(states) * val_frac)), len(states) - 1)
    val_states = set(states[:n_val])
    train = [row for row in rows if row["state"] not in val_states]
    val = [row for row in rows if row["state"] in val_states]
    return train, val


def make_collate(tokenizer, max_len: int):
    """Each row becomes one (state, option text) pair per option, scored as a group."""

    def collate(batch):
        pairs, sizes, targets = [], [], []
        for row in batch:
            pairs += [
                (row["state"], text_question(row["type"], row["instructions"], option))
                for option in row["options"]
            ]
            sizes.append(len(row["options"]))
            targets.append(torch.tensor(row["target"], dtype=torch.float))
        return tokenizer_method(tokenizer, pairs, max_len), sizes, targets

    return collate


# ---------- loss, metrics, calibration ----------


def soft_loss(log_probs: list[torch.Tensor], targets: list[torch.Tensor]) -> torch.Tensor:
    return torch.stack([-(t * lp).sum() for lp, t in zip(log_probs, targets, strict=True)]).mean()


@torch.no_grad()
def collect(model, loader, device) -> tuple[list[torch.Tensor], list[torch.Tensor]]:
    """Run the model once and keep the raw logits per group, for metrics and calibration."""
    model.eval()
    groups, targets = [], []
    for enc, sizes, batch_targets in loader:
        logits = model(**{k: v.to(device) for k, v in enc.items()}).float().cpu()
        groups += list(torch.split(logits, sizes))
        targets += batch_targets
    return groups, targets


def metrics(groups, targets, temperature: float = 1.0, n_bins: int = 10) -> dict:
    n = len(targets)
    if not n:
        return {"loss": None, "accuracy": None, "ece": None, "n": 0}
    loss, confidences, hits = 0.0, [], []
    for group, target in zip(groups, targets, strict=True):
        log_probs = torch.log_softmax(group / temperature, dim=-1)
        probs = log_probs.exp()
        loss += -(target * log_probs).sum().item()
        confidences.append(probs.max().item())
        hits.append(float(probs.argmax() == target.argmax()))
    # ECE: mean gap between stated confidence and real accuracy, per confidence bin
    ece = 0.0
    for b in range(n_bins):
        idx = [i for i, c in enumerate(confidences) if b / n_bins < c <= (b + 1) / n_bins]
        if idx:
            accuracy = sum(hits[i] for i in idx) / len(idx)
            confidence = sum(confidences[i] for i in idx) / len(idx)
            ece += len(idx) / n * abs(accuracy - confidence)
    return {
        "loss": round(loss / n, 4),
        "accuracy": round(sum(hits) / n, 4),
        "ece": round(ece, 4),
        "n": n,
    }


def fit_temperature(groups, targets) -> float:
    """One scalar temperature fitted on validation logits. 1.0 means no change."""
    if not targets:
        return 1.0
    log_t = torch.zeros(1, requires_grad=True)
    opt = torch.optim.LBFGS([log_t], lr=0.05, max_iter=200)

    def closure():
        opt.zero_grad()
        t = log_t.exp()
        loss = torch.stack(
            [
                -(target * torch.log_softmax(group / t, dim=-1)).sum()
                for group, target in zip(groups, targets, strict=True)
            ]
        ).mean()
        loss.backward()
        return loss

    opt.step(closure)
    temperature = float(log_t.detach().exp().clamp(0.05, 20.0))
    if temperature != temperature:  # NaN: the fit diverged, keep the logits untouched
        print("  warning: temperature fit diverged, keeping 1.0")
        return 1.0
    return temperature


# ---------- training ----------


def build_student(base: str, pooling: str, tokenizer, max_len: int) -> SystemOne:
    """Create the student and fail before training if max_len cannot fit the encoder."""
    model = SystemOne(base, pooling=pooling)
    check_max_len(max_len, model.encoder, tokenizer)
    return model


def main(argv: list[str] | None = None):
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--db", help="SQLite database (default: FALCO_DB or falco.db)")
    add_project_flag(ap)
    ap.add_argument("--dataset", default=repo.DEFAULT_NAME, help="dataset to train on")
    ap.add_argument(
        "--base",
        default="microsoft/mdeberta-v3-base",
        help="base encoder (multilingual). Lighter: distilbert-base-multilingual-cased",
    )
    ap.add_argument("--output", help="model folder (default: models/<project>/model_s1)")
    ap.add_argument("--epochs", type=int, default=4)
    ap.add_argument("--lr", type=float, default=2e-5)
    ap.add_argument(
        "--batch",
        type=int,
        default=8,
        help="questions per batch (each one expands into its options)",
    )
    ap.add_argument("--max-len", type=int, default=384)
    ap.add_argument(
        "--pooling",
        choices=POOLINGS,
        default=DEFAULT_POOLING,
        help="how a pair becomes one vector: first token (cls) or average of tokens (mean)",
    )
    ap.add_argument("--val", type=float, default=0.1)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument(
        "--keep-local",
        action="store_true",
        help="with FALCO_MODEL_STORE=s3, keep the local folder after uploading it",
    )
    args = parse_with_project(ap, argv)
    try:
        store = model_store_from_env(Path.cwd())
    except ValueError as error:
        raise SystemExit(str(error)) from error
    args.output = str(training_folder(args.project, args.output, store.kind))

    torch.manual_seed(args.seed)
    device = choice_device()
    try:
        repo.check_name(args.dataset)
    except ValueError as error:
        raise SystemExit(str(error)) from error
    with connect(resolve_db_path(args.db)) as conn:
        train_rows, val_rows = load_and_split(conn, args.project, args.dataset, args.val, args.seed)
    print(f"Device: {device} | train: {len(train_rows)} | validation: {len(val_rows)}")

    tokenizer = AutoTokenizer.from_pretrained(args.base)
    try:
        model = build_student(args.base, args.pooling, tokenizer, args.max_len).to(device)
    except ValueError as error:
        raise SystemExit(str(error)) from error
    collate = make_collate(tokenizer, args.max_len)
    train_loader = DataLoader(train_rows, batch_size=args.batch, shuffle=True, collate_fn=collate)
    val_loader = DataLoader(val_rows, batch_size=args.batch * 2, shuffle=False, collate_fn=collate)

    opt = torch.optim.AdamW(
        [
            {"params": model.encoder.parameters(), "lr": args.lr},
            {"params": model.head.parameters(), "lr": args.lr * 20},  # the head starts from scratch
        ],
        weight_decay=0.01,
    )
    total_steps = max(1, len(train_loader) * args.epochs)
    sched = get_linear_schedule_with_warmup(opt, int(0.06 * total_steps), total_steps)

    best = float("inf")
    for epoch in range(1, args.epochs + 1):
        model.train()
        running = 0.0
        for step, (enc, sizes, targets) in enumerate(train_loader, 1):
            logits = model(**{k: v.to(device) for k, v in enc.items()}).float()
            loss = soft_loss(log_probs_by_group(logits, sizes), [t.to(device) for t in targets])
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            sched.step()
            running += loss.item()
            if step % 50 == 0:
                print(f"  epoch {epoch} step {step}/{len(train_loader)} loss {running / step:.4f}")

        val = metrics(*collect(model, val_loader, device))
        print(f"Epoch {epoch}: validation {val}")
        if val["loss"] is not None and val["loss"] < best:
            best = val["loss"]
            model.save(args.output, tokenizer, args.max_len)
            print(f"  saved (best so far) in {args.output}/")

    if best == float("inf"):
        raise SystemExit("no epoch improved: nothing was saved")

    # Calibrate the best checkpoint on the validation split
    model, tokenizer, _ = SystemOne.load(args.output)
    model.to(device)
    groups, targets = collect(model, val_loader, device)
    before = metrics(groups, targets)
    temperature = fit_temperature(groups, targets)
    after = metrics(groups, targets, temperature)
    model.temperature.fill_(temperature)
    model.save(args.output, tokenizer, args.max_len)
    print(f"Calibration: temperature={temperature:.3f}\n  before: {before}\n  after:  {after}")
    write_metrics(args.output, after, args.epochs, args.dataset)
    ref = publish_trained_model(
        resolve_db_path(args.db),
        args.project,
        Path(args.output),
        args.base,
        store,
        keep_local=args.keep_local,
    )
    where = Path(args.output).resolve() if ref.store == "local" else ref.uri
    print(f"Final model in {where} (project {args.project})")


if __name__ == "__main__":
    main()
