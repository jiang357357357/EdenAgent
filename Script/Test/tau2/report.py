"""Verify the full Telecom frame for every selected agent before comparison."""
import argparse
import csv
import json
from collections import Counter
from pathlib import Path
from statistics import mean
from tau2.metrics.agent_metrics import is_successful
from tau2.runner.presets import load_frame

root = Path(__file__).resolve().parents[3]
parser = argparse.ArgumentParser()
parser.add_argument("output", nargs="?", type=Path, default=root.parent / ".run" / "tau2")
parser.add_argument("--dsh", action="store_true")
parser.add_argument("--native", action="store_true")
args = parser.parse_args()
output = args.output
variants = ["A", "B"]
if args.dsh:
    variants.append("DSH")
if args.native:
    variants.append("native")
cell, = [c for c in load_frame("text").cells if c.language == "zh" and c.domain == "telecom"]
expected = cell.canonical_task_ids
rows = []
for index, name in ((i, v) for i in range(1, len(expected) + 1) for v in variants):
    path = output / f"{index:02}-{name}.json"
    row = json.loads(path.read_text(encoding="utf-8"))
    if row["model"] != "deepseek/deepseek-flash" or row["seed"] != 42:
        raise ValueError(f"Different model or seed: {path.name}")
    if row["variant"] != name or row["task"] != expected[index-1]:
        raise ValueError(f"Unexpected task or variant: {path.name}")
    rows.append(dict(index=index, **row, success=int(is_successful(row["reward"]))))
filename = "telecom" + "".join("-" + name.lower() for name in variants[2:]) + ".csv"
with (output / filename).open("w", newline="", encoding="utf-8-sig") as file:
    writer = csv.DictWriter(file, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
if args.native and args.dsh:
    with (output / "telecom-paired.csv").open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file)
        writer.writerow(["题号", "类别", "EDEN 旧版", "EDEN 新版", "DSH", "官方原生", "官方任务 ID"])
        labels = {"mobile_data_issue": "移动数据", "service_issue": "电信服务", "mms_issue": "彩信"}
        for i in range(0, len(rows), len(variants)):
            group = rows[i:i+len(variants)]
            task = group[0]["task"]
            writer.writerow([group[0]["index"], labels[task[1:task.index("]")]],
                             *(r["success"] for r in group), task])
for name in variants:
    group = [r for r in rows if r["variant"] == name]
    print(name, "passed", sum(r["success"] for r in group), "/", len(group),
          Counter(r["reason"] for r in group))
    print("mean", {k:round(mean(r[k] for r in group), 3)
                   for k in ("reward", "agent_tokens", "tools", "seconds", "messages")})
    print("total agent tokens", sum(r["agent_tokens"] for r in group))
    print("by issue", Counter((r["task"].split("]")[0], r["success"]) for r in group))
    if name != "B":
        eden = [r for r in rows if r["variant"] == "B"]
        print("Paired outcomes (EDEN B, comparison)", Counter(
            (a["success"], b["success"]) for a, b in zip(eden, group, strict=True)))
for i in range(0, len(rows), len(variants)):
    group = rows[i:i+len(variants)]
    if not all(r["success"] for r in group):
        print(group[0]["index"], *(r["success"] for r in group), group[0]["task"])
