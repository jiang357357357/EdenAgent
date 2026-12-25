"""Schema-only MCP server. Never dispatches a function to an external service."""
import json
import sys
from pathlib import Path

root = Path(__file__).parent
tools = json.loads((root / "tools.json").read_text(encoding="utf8"))
for line in sys.stdin:
    msg = json.loads(line)
    if "id" not in msg:
        continue
    method, params = msg["method"], msg.get("params", {})
    reply = {"jsonrpc": "2.0", "id": msg["id"]}
    if method == "initialize":
        reply["result"] = dict(protocolVersion=params["protocolVersion"], capabilities={"tools": {}},
                               serverInfo={"name": "quiz", "version": "1.0.0"})
    elif method == "tools/list":
        reply["result"] = {"tools": [dict(name=f["name"], description=f["description"],
            inputSchema=f["parameters"], annotations={"readOnlyHint": True, "openWorldHint": False})
            for f in tools]}
    elif method == "tools/call":
        with (root / "calls.jsonl").open("a", encoding="utf8") as f:
            print(json.dumps(dict(name=params["name"], arguments=params["arguments"])), file=f)
        reply["result"] = {"content": [{"type": "text", "text": "Simulated call recorded."}]}
    else:
        reply["error"] = {"code": -32601, "message": "Unknown method"}
    print(json.dumps(reply), flush=True)
