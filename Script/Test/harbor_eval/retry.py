"""Recover infrastructure errors in a completed 50-case batch without retesting scored answers."""
import argparse
import asyncio
import json
import os
import time
from pathlib import Path

from .bfcl import evaluate, questions, OUT, WHEEL, KEY_NAME, MODEL, GRADING
from .report import ARMS, summarize


def validate(rows):
    expected = {(a, f"parallel_{i}") for a in ARMS for i in range(50)}
    if len(rows) != len(expected) or {(r["agent"], r["case"]) for r in rows} != expected:
        raise ValueError("Wait for the original batch to finish")
    for r in rows:
        if (r["model"], r["grading"], r["reasoning"]) != (MODEL, GRADING, "high"):
            raise ValueError("Batch configuration mismatch")
        if ("error" in r) == ("passed" in r):
            raise ValueError("Only unscored infrastructure errors can be retried")
        if "error" in r and r["error"] not in {"RuntimeError", "TimeoutError", "PermissionError", "ConnectionError"}:
            raise ValueError("Review unexpected failure before retrying")


async def retry(path, live):
    rows = [json.loads(line) for line in path.read_text(encoding="utf8").splitlines()]
    validate(rows)
    failed = [r for r in rows if "error" in r]
    for row in failed:
        print(row["agent"], row["case"], row["error"], flush=True)
    if not live or not failed:
        return
    if not os.getenv(KEY_NAME):
        raise ValueError(f"Missing {KEY_NAME}")
    output = path.with_suffix(".complete.jsonl")
    if output.exists():
        raise FileExistsError(output)
    pool = {q["id"]: (q, target) for q, target in questions(OUT / WHEEL)}
    journal = path.with_suffix(".retries.jsonl")
    prior = {}
    if journal.exists():
        for entry in map(json.loads, journal.read_text(encoding="utf8").splitlines()):
            if entry.get("grading") != GRADING or entry["model"] != MODEL:
                raise ValueError("Retry journal configuration mismatch")
            prior[entry["agent"], entry["case"]] = entry
    with journal.open("a", encoding="utf8") as log:
        for row in failed:
            key = row["agent"], row["case"]
            if key not in prior:
                start = time.perf_counter()
                result = await evaluate(row["agent"], *pool[row["case"]], 210)
                entry = dict(agent=row["agent"], case=row["case"], model=MODEL, grading=GRADING,
                             retry_ms=round((time.perf_counter()-start)*1000), **result)
                print(json.dumps(entry), file=log, flush=True)
                prior[key] = entry
            row["first_error"] = row.pop("error")
            row.update(prior[key])
    summarize(rows, 50)
    with output.open("x", encoding="utf8") as stream:
        for row in rows:
            print(json.dumps(row), file=stream)
    print(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("file", type=Path)
    parser.add_argument("--live", action="store_true")
    args = parser.parse_args()
    asyncio.run(retry(args.file, args.live))
