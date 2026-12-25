"""Produce a paired report only when every requested arm has a valid run."""
import argparse
import csv
import json
from pathlib import Path
from statistics import median

ARMS = ("eden", "dsh", "codex")


def summarize(rows, limit, agents=ARMS, offset=0):
    if not 1 <= limit <= 50 or offset < 0 or not agents or len(agents) != len(set(agents)):
        raise ValueError("Invalid cohort")
    index = {}
    cases = [f"parallel_{i}" for i in range(offset, offset + limit)]
    fields = ("model", "reasoning", "grading", "workers")
    conditions = set()
    for row in rows:
        key = (row["agent"], row["case"])
        if key in index or row.get("error") or not isinstance(row.get("passed"), bool):
            raise ValueError(f"Duplicate, invalid or failed run: {key}")
        if row["scope"] != ("whole_cli_turn" if row["agent"] == "codex" else "first_reply"):
            raise ValueError(f"Unexpected scope: {key}")
        if row["passed"] and row["calls"] != row["expected"]:
            raise ValueError(f"Invalid passing result: {key}")
        meta = row["metadata"]
        if not (0 <= meta["turn_ms"] <= meta["answer_ms"] <= meta["total_ms"]
                and abs(meta["startup_ms"] + meta["turn_ms"] - meta["answer_ms"]) <= 2):
            raise ValueError(f"Invalid timing: {key}")
        conditions.add(tuple(row[k] for k in fields))
        index[key] = row
    if len(conditions) != 1 or set(index) != {(a, c) for a in agents for c in cases}:
        raise ValueError("Missing cases, extra cases or mixed settings")
    if any(len({index[a, case]["expected"] for a in agents}) != 1 for case in cases):
        raise ValueError("Mismatched expected calls")
    groups = {}
    for agent in agents:
        runs = [index[agent, case] for case in cases]
        count = sum(r["passed"] for r in runs)
        mismatched = [r["case"] for r in runs if r["calls"] != r["expected"]]
        groups[agent] = dict(
            scope=runs[0]["scope"], passed=count, n=limit, percent=round(100 * count / limit, 2),
            calls=sum(r["calls"] for r in runs), expected=sum(r["expected"] for r in runs),
            missing=sum(r["calls"] < r["expected"] for r in runs),
            extra=sum(r["calls"] > r["expected"] for r in runs),
            wrong_count=mismatched, wrong_arguments_or_name=limit-count-len(mismatched),
            tokens={k: sum(r[k] for r in runs) for k in ("n_input_tokens", "n_cache_tokens", "n_output_tokens")},
            **{k: median(r["metadata"][k] for r in runs)
               for k in ("startup_ms", "turn_ms", "answer_ms", "total_ms")})
    paired = {c: [a for a in agents if index[a, c]["passed"]] for c in cases}
    result = dict(settings=dict(zip(fields, conditions.pop())), groups=groups, passed_by_case=paired)
    # The initial trial used eden-before/eden while the candidate was staged in the host.
    before, after = ("eden-before", "eden") if "eden-before" in groups else ("eden", "eden-arguments")
    if before in groups and after in groups:
        result["argument_changes"] = {
            "gained": [c for c, passed in paired.items() if after in passed and before not in passed],
            "lost": [c for c, passed in paired.items() if before in passed and after not in passed],
        }
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("file", type=Path)
    parser.add_argument("--limit", type=int, default=50)
    parser.add_argument("--offset", type=int, default=0)
    parser.add_argument("--agents", nargs="+", choices=(*ARMS, "eden-before", "eden-arguments"), default=ARMS)
    args = parser.parse_args()
    rows = [json.loads(line) for line in args.file.read_text(encoding="utf8").splitlines()]
    result = summarize(rows, args.limit, args.agents, args.offset)
    args.file.with_suffix(".summary.json").write_text(json.dumps(result, indent=2), encoding="utf8")
    with args.file.with_suffix(".csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["case", *args.agents])
        for case, passed in result["passed_by_case"].items():
            writer.writerow([case, *(int(agent in passed) for agent in args.agents)])
    print(json.dumps(result["groups"], indent=2))
