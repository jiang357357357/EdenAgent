"""Harbor host agents. All task commands go through Harbor's environment."""
import asyncio
import json
import os
import re
import time
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.models.agent.context import AgentContext

ROOT = Path(__file__).resolve().parents[3]
MODEL = os.environ.get("EDEN_BFCL_MODEL", "deepseek/deepseek-flash")
PROVIDERS = {
    "deepseek/deepseek-flash": ("https://api.deepseek.com/v1", "DEEPSEEK_API_KEY"),
    "rwhub/gpt-6.2-sol": ("https://ai.rwhub.net/v1", "RWHUB_KEY"),
    "rwhub/gpt-6.3-astra": ("https://ai.rwhub.net/v1", "RWHUB_KEY"),
}
BASE_URL, KEY_NAME = PROVIDERS[MODEL]
PROVIDER, MODEL_ID = MODEL.split("/")
COMMAND = dict(name="exec_command", description="Execute one shell command inside the assigned task environment. "
               "The working directory resets on each call. Use the result to complete and verify the task.",
               parameters={"type": "object", "properties": {"command": {"type": "string"}},
                           "required": ["command"], "additionalProperties": False})


def milliseconds(start):
    return round((time.perf_counter() - start) * 1000)


async def execute(environment, call):
    args = call["arguments"]
    if call["name"] != COMMAND["name"] or not isinstance(args.get("command"), str):
        raise ValueError("Invalid tool invocation")
    result = await environment.exec(command=args["command"], timeout_sec=60)
    return json.dumps({"exit_code": result.return_code, "stdout": (result.stdout or "")[:16000],
                       "stderr": (result.stderr or "")[:4000]}, ensure_ascii=False)


class EdenAgent(BaseAgent):
    @staticmethod
    def name():
        return "eden"

    def version(self):
        return "runtime-pi-harbor-1"

    async def setup(self, environment):
        if self.model_name != MODEL:
            raise ValueError(f"Use {MODEL}")
        if not os.getenv(KEY_NAME):
            raise ValueError(f"Missing {KEY_NAME}")

    async def run(self, instruction, environment, context):
        limit = 4096
        if self.name() == "eden":
            default = "16384" if MODEL == "rwhub/gpt-6.2-sol" else "4096"
            limit = int(os.environ.get("EDEN_TERMINAL_MAX_TOKENS", default))
        await self.exchange(instruction, [COMMAND], context, environment, max_tokens=limit)

    async def exchange(self, instruction, tools, context: AgentContext, environment=None, *, argument_trial=False,
                       max_tokens=4096):
        """Without an environment, stop at the first model reply for BFCL scoring."""
        cmd = (["node", "Script/Test/tau2/dsh/bridge.mjs"] if self.name() == "dsh"
               else ["node", "--import", "tsx", "Script/Test/tau2/eden.mjs"])
        policy = ("Use only the provided simulated functions. Issue all requested independent calls "
                  "in your first response. Do not invent missing required values." if environment is None
                  else "Work only inside the given task environment. Verify the result before finishing.")
        if max_tokens not in (4096, 8192, 16384) or (self.name() != "eden" and max_tokens != 4096):
            raise ValueError("Unsupported evaluation output limit")
        start = time.perf_counter()
        proc = await asyncio.create_subprocess_exec(
            *cmd, cwd=ROOT, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE, limit=2**20)
        meta = context.metadata = {"requests": 0, "batches": [], "tool_ms": 0, "trace": [], "max_tokens": max_tokens}
        context.n_input_tokens = context.n_cache_tokens = context.n_output_tokens = 0

        async def drain_errors():
            tail = b""
            while chunk := await proc.stderr.read(8192):
                tail = (tail + chunk)[-16384:]
            if tail:
                # Do not retain source lines, provider bodies or user text from stderr.
                meta["stderr_codes"] = re.findall(
                    r"\b(?:TypeError|SyntaxError|RangeError|ReferenceError|Error|EPIPE|ECONNRESET|"
                    r"ERR_MODULE_NOT_FOUND|ETIMEDOUT|ENOMEM|ERR_STREAM_PREMATURE_CLOSE)\b",
                    tail.decode("utf8", "replace"))[-8:]

        stderr = asyncio.create_task(drain_errors())

        async def ask(value):
            proc.stdin.write((json.dumps(value) + "\n").encode())
            await proc.stdin.drain()
            while True:
                line = await proc.stdout.readline()
                if not line:
                    meta["failure"] = {"reason": "unexpected_eof"}
                    raise RuntimeError("Bridge stdout ended before reply")
                reply = json.loads(line)
                if "bridgeTrace" not in reply:
                    return reply
                meta["trace"].append(dict(reply["bridgeTrace"], step=meta["requests"], elapsed_ms=milliseconds(start)))

        try:
            ready = await ask(dict(handshake=True, reasoning="high", tools=tools, policy=policy,
                                   examModel=MODEL, argumentTrial=argument_trial,
                                   diagnostics=self.name() == "eden", maxTokens=max_tokens))
            if ready != {"ready": True}:
                raise RuntimeError("Missing bridge handshake")
            meta["startup_ms"] = milliseconds(start)
            turn = time.perf_counter()
            payload = {"text": instruction}
            for _ in range(32):
                meta["requests"] += 1
                msg = await ask(payload)
                usage = msg.get("usage") or {}
                cache = usage.get("cacheRead", usage.get("cacheReadTokens", 0))
                context.n_cache_tokens += cache
                context.n_input_tokens += usage.get("input", usage.get("inputTokens", 0)) + cache
                context.n_output_tokens += usage.get("output", usage.get("outputTokens", 0))
                if "bridgeError" in msg:
                    meta["failure"] = msg["bridgeError"]
                    raise RuntimeError("EDEN: " + msg["bridgeError"]["reason"])
                calls = msg.get("tool_calls") or []
                if calls:
                    meta["batches"].append(len(calls))
                if environment is None or not calls:
                    meta["finish"] = "first_reply" if calls else "final_reply"
                    meta["turn_ms"] = milliseconds(turn)
                    meta["answer_ms"] = milliseconds(start)
                    return calls
                if len(calls) > 32:
                    raise RuntimeError("Exceeded tool batch limit")
                tool_start = time.perf_counter()
                results = []
                for call in calls:
                    result = await execute(environment, call)
                    results.append({"id": call["id"], "content": result})
                meta["tool_ms"] += milliseconds(tool_start)
                payload = {"results": results}
            meta["failure"] = {"reason": "turn_limit", "step": meta["requests"]}
            raise RuntimeError("Exceeded model turn limit")
        except asyncio.CancelledError:
            meta["failure"] = {"reason": "host_cancelled", "step": meta["requests"]}
            raise
        except (BrokenPipeError, ConnectionResetError, json.JSONDecodeError) as exc:
            meta["failure"] = {"reason": "bridge_io", "type": type(exc).__name__, "step": meta["requests"]}
            raise
        finally:
            if proc.stdin:
                proc.stdin.close()
            graceful = meta.get("finish") == "final_reply" or meta.get("failure", {}).get("reason") not in (
                None, "host_cancelled", "bridge_io", "turn_limit")
            if proc.returncode is None and graceful:
                try:
                    await asyncio.wait_for(proc.wait(), 3)
                except asyncio.TimeoutError:
                    pass
            if proc.returncode is None:
                meta["terminated_by_host"] = True
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
            meta["exit_code"] = await proc.wait()
            await stderr
            meta["total_ms"] = milliseconds(start)


class DshAgent(EdenAgent):
    @staticmethod
    def name():
        return "dsh"

    def version(self):
        return "0.2.1-rc.2"
