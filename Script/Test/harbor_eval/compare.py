"""Paired BFCL model comparison. Never embeds prompts, tool arguments, or credentials."""
import argparse
import csv
import json
from pathlib import Path
from statistics import median

from .report import ARMS, summarize


def extract(path):
    rows = [json.loads(line) for line in path.read_text(encoding="utf8").splitlines()]
    summary = summarize(rows, 50)
    if any(not 0 <= r["n_cache_tokens"] <= r["n_input_tokens"] for r in rows):
        raise ValueError("Invalid cache counters")
    if all("finish_ms" in r and "start_ms" in r for r in rows):
        if any(r["finish_ms"] < r["start_ms"] for r in rows):
            raise ValueError("Invalid wall clock")
        wall = max(r["finish_ms"] for r in rows)
    else:
        wall = None
    details = []
    for r in sorted(rows, key=lambda x: (int(x["case"].split("_")[-1]), ARMS.index(x["agent"]))):
        m = r["metadata"]
        details.append(dict(
            case=r["case"], agent=r["agent"], passed=int(r["passed"]), expected=r["expected"], calls=r["calls"],
            startup=m["startup_ms"], turn=m["turn_ms"], answer=m["answer_ms"], tail=m["total_ms"]-m["answer_ms"],
            total=m["total_ms"], input=r["n_input_tokens"], cached=r["n_cache_tokens"],
            uncached=r["n_input_tokens"]-r["n_cache_tokens"], output=r["n_output_tokens"]))
    for agent, stats in summary["groups"].items():
        sample = [r for r in details if r["agent"] == agent]
        stats["zero_calls"] = sum(r["calls"] == 0 for r in sample)
        for field in ("startup", "turn", "answer", "tail", "total"):
            data = sorted(r[field] for r in sample)
            stats[field] = dict(sum=sum(data), mean=sum(data)/len(data), median=median(data),
                                p95=data[47], maximum=data[-1])
    retries = [dict(agent=r["agent"], case=r["case"], error=r["first_error"], ms=r["retry_ms"])
               for r in rows if "first_error" in r]
    return dict(settings=summary["settings"], wall=wall, rows=details, groups=summary["groups"], retries=retries)


def compare(old, new):
    if any(old["settings"][k] != new["settings"][k] for k in ("workers", "reasoning", "grading")):
        raise ValueError("Different test configurations")
    changes = {a: {"gained": [], "lost": []} for a in ARMS}
    for a, b in zip(old["rows"], new["rows"], strict=True):
        if any(a[k] != b[k] for k in ("case", "agent", "expected")):
            raise ValueError("Mismatched questions")
        if a["passed"] != b["passed"]:
            changes[b["agent"]]["gained" if b["passed"] else "lost"].append(b["case"])
    return changes


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("baseline", type=Path)
    parser.add_argument("current", type=Path)
    parser.add_argument("--also", type=Path, help="Second baseline for the same questions")
    args = parser.parse_args()
    old, new = extract(args.baseline), extract(args.current)
    changes = compare(old, new)
    data = dict(old=old, new=new, changes=changes)
    datasets = [old, new]
    if args.also:
        extra = extract(args.also)
        data.update(extra=extra, extraChanges=compare(extra, new))
        datasets.insert(0, extra)
    template = Path(__file__).with_name("comparison.html").read_text(encoding="utf8")
    payload = json.dumps(data, ensure_ascii=True).replace("<", "\\u003c")
    args.current.with_suffix(".comparison.html").write_text(template.replace("/*DATA*/", payload), encoding="utf8")
    args.current.with_suffix(".comparison.json").write_text(json.dumps(data, indent=2), encoding="utf8")
    with args.current.with_suffix(".comparison.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["model", *old["rows"][0].keys()])
        writer.writeheader()
        for dataset in datasets:
            for row in dataset["rows"]:
                writer.writerow({"model": dataset["settings"]["model"], **row})
    print(json.dumps({"wall_ms": new["wall"], "groups": new["groups"], "changes": changes}, indent=2))


if __name__ == "__main__":
    main()
