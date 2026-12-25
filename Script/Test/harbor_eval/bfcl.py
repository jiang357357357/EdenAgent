"""BFCL V4 parallel subset. Strict internal grading, not the official AST leaderboard."""
import argparse
import asyncio
import hashlib
import json
import os
import re
import time
from pathlib import Path
from zipfile import ZipFile

os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")
from harbor.agents.factory import AgentFactory
from harbor.models.agent.context import AgentContext
from .agents import MODEL, ROOT, KEY_NAME

OUT = ROOT / ".run/harbor"
GRADING = "strict-v2"
WHEEL = "bfcl_eval-2026.3.23-py3-none-any.whl"
DIGEST = "3bb6dfa5f0c68ad403c9ec50b00db2bb3b4cc9b38ab1ff33f48fe30d853d3a0a"


def questions(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != DIGEST:
        raise ValueError("Unexpected BFCL wheel digest")
    with ZipFile(path) as z:
        def load(folder):
            data = z.read(f"bfcl_eval/data/{folder}BFCL_v4_parallel.json")
            return [json.loads(line) for line in data.splitlines() if line]
        keys = {r["id"]: r["ground_truth"] for r in load("possible_answer/")}
        return [(r, keys[r["id"]]) for r in load("")]


def schema(p):
    result = dict(p)
    result["type"] = {"dict": "object", "float": "number"}.get(p["type"], p["type"])
    if "properties" in p:
        result["properties"] = {k: schema(v) for k, v in p["properties"].items()}
    if "items" in p:
        result["items"] = schema(p["items"])
    return result


def prepare(row):
    tools, names = [], {}
    for f in row["function"]:
        alias = re.sub(r"[^a-zA-Z0-9_-]", "_", f["name"])
        if alias in names:
            raise ValueError("Ambiguous function")
        names[alias] = f["name"]
        tools.append(dict(name=alias, description=f["description"], parameters=schema(f["parameters"])))
    (messages,) = row["question"]
    (question,) = messages
    assert question["role"] == "user"
    return question["content"], tools, names


def value_matches(actual, candidate):
    # BFCL encodes object members as lists of alternatives, even inside an array.
    if isinstance(candidate, dict):
        return fields_match(actual, candidate)
    if isinstance(candidate, list):
        return (isinstance(actual, list) and len(actual) == len(candidate)
                and all(value_matches(a, b) for a, b in zip(actual, candidate)))
    return isinstance(actual, bool) == isinstance(candidate, bool) and actual == candidate


def fields_match(args, options):
    if options is None or not isinstance(args, dict) or args.keys() - options.keys():
        return False
    for k, choices in options.items():
        if k not in args:
            if "" not in choices:
                return False
        elif not any(v != "" and value_matches(args[k], v) for v in choices):
            return False
    return True


def matches(call, expected):
    return fields_match(call["arguments"], expected.get(call["name"]))


def grade(calls, expected):
    """One-to-one matching: order does not matter, duplicated calls cannot earn credit twice."""
    if len(calls) != len(expected) or not expected:
        return False
    owners = {}

    def place(i, seen):
        for j, target in enumerate(expected):
            if j in seen or not matches(calls[i], target):
                continue
            seen.add(j)
            if j not in owners or place(owners[j], seen):
                owners[j] = i
                return True
        return False

    return all(place(i, set()) for i in range(len(calls)))


async def evaluate(name, row, expected, timeout):
    prompt, tools, names = prepare(row)
    ctx = AgentContext()
    if name == "codex":
        from .codex import query
        calls = await asyncio.wait_for(query(prompt, tools, ctx), timeout)
    else:
        agent = AgentFactory.create_agent_from_import_path(
            "Script.Test.harbor_eval.agents:" + {"eden": "EdenAgent", "eden-arguments": "EdenAgent", "dsh": "DshAgent"}[name],
            logs_dir=OUT, model_name=MODEL)
        await agent.setup(None)
        calls = await asyncio.wait_for(agent.exchange(prompt, tools, ctx, argument_trial=name == "eden-arguments"), timeout)
    for call in calls:
        call["name"] = names.get(call["name"], call["name"])
    return dict(passed=grade(calls, expected), calls=len(calls), expected=len(expected),
                **ctx.model_dump(exclude_none=True))


async def main(args):
    cases = questions(args.wheel)[args.offset:args.offset + args.limit]
    if len(cases) != args.limit or args.offset < 0 or not 1 <= args.limit <= 50:
        raise ValueError("Invalid sample")
    for row, _ in cases:
        prepare(row)
    if not args.live:
        print("Validated", len(cases), "questions. No API calls.")
        return
    if not os.getenv(KEY_NAME):
        raise ValueError(f"Missing {KEY_NAME}")
    output = OUT / args.output
    if output.exists():
        raise FileExistsError("Choose a new --output filename to preserve prior results")
    errors = []
    slots = asyncio.Semaphore(args.workers)
    started = time.perf_counter()
    with output.open("x", encoding="utf8") as f:
        async def run_case(i, row, expected):
            k = i % len(args.agents)
            for name in args.agents[k:] + args.agents[:k]:
                record = dict(agent=name, case=row["id"], model=MODEL, reasoning="high", grading=GRADING,
                              workers=args.workers, scope="whole_cli_turn" if name == "codex" else "first_reply")
                try:
                    async with slots:
                        record["start_ms"] = round((time.perf_counter() - started) * 1000)
                        record.update(await evaluate(name, row, expected, args.timeout))
                except Exception as exc:
                    record["error"] = type(exc).__name__
                    errors.append(record)
                record["finish_ms"] = round((time.perf_counter() - started) * 1000)
                print(json.dumps(record), file=f, flush=True)
                print(name, row["id"], record.get("passed", record.get("error")), flush=True)
        await asyncio.gather(*(run_case(i, row, expected) for i, (row, expected) in enumerate(cases)))
    if errors:
        raise SystemExit(f"{len(errors)} infrastructure errors. See {output}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--wheel", type=Path, default=OUT / WHEEL)
    p.add_argument("--agents", nargs="+", choices=["eden", "eden-arguments", "dsh", "codex"], default=["eden", "dsh"])
    p.add_argument("--limit", type=int, default=2)
    p.add_argument("--offset", type=int, default=0)
    p.add_argument("--timeout", type=int, default=120)
    p.add_argument("--workers", type=int, choices=range(1, 5), default=1)
    p.add_argument("--output", default="bfcl.jsonl")
    p.add_argument("--live", action="store_true")
    args = p.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9_-]+\.jsonl", args.output) or len(args.agents) != len(set(args.agents)):
        p.error("Use a unique list of agents and a simple JSONL filename")
    asyncio.run(main(args))
