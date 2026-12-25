import contextlib, csv, hashlib, io, json, sys, warnings
from pathlib import Path
from collections import Counter
import pyarrow.parquet as pq

base = Path(__file__).resolve().parents[4]/".run/gaia"
data = Path.home()/"Downloads"
if hashlib.sha256((base/"scorer.py").read_bytes()).hexdigest() != "0d44c07f3046eec521697c22e3eaca8719cc81e422a8eaf32695c5f22bdac6e2":
    raise ValueError("Check the scorer revision")
sys.path.insert(0,str(base))
from scorer import question_scorer

questions = pq.read_table(data/"metadata.parquet",columns=["task_id","Level","file_name","Final answer"]).to_pylist()
rows = []
tools = Counter()
for i,q in enumerate(questions,1):
    path = base/"eden"/f"{i:03}.json"
    name = q["file_name"] or ""
    record = json.loads(path.read_text(encoding="utf8")) if path.exists() else {}
    if record and record["id"] != q["task_id"]:
        raise ValueError(i)
    answer = record.get("answer","")
    status = "answered" if answer else "empty" if record else "excluded" if i==90 else "missing" if name and not (data/name).exists() else "pending"
    with contextlib.redirect_stdout(io.StringIO()), warnings.catch_warnings():
        warnings.simplefilter("ignore")
        score = int(bool(answer) and question_scorer(answer,q["Final answer"]))
    trace = record.get("trace",[])
    tools.update(map(tuple,trace))
    searches = [s for t,s in trace if t=="web_search"]
    reads = [s for t,s in trace if t=="read_attachment"]
    rows.append(dict(index=i,level=q["Level"],attachment=Path(name).suffix,status=status,
                     score=score,tokens=record.get("tokens",0),seconds=record.get("seconds",0),
                     calls=len(trace),limited=int(any(s=="limit" for _,s in trace)),
                     search_errors=searches.count("DDGSException"),search_ok=searches.count("ok"),
                     reads=" ".join(reads)))
with (base/"scores.csv").open("w",newline="") as f:
    writer = csv.DictWriter(f,fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
for level in (None,1,2,3):
    group = [r for r in rows if not level or int(r["level"])==level]
    print(level,len(group),sum(r["score"] for r in group),Counter(r["status"] for r in group),sum(r["tokens"] for r in group))
print(tools)
