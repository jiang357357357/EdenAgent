"""Codex CLI assessment lane, with only a local simulated MCP service."""
import asyncio
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path

from .agents import ROOT, milliseconds, BASE_URL, MODEL_ID, PROVIDER, KEY_NAME


def executable():
    explicit = os.getenv("CODEX_BIN")
    if explicit:
        return explicit
    if sys.platform == "win32":
        npm = Path(os.environ["APPDATA"]) / "npm/node_modules/@openai/codex/node_modules"
        binary = npm / "@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
        if binary.is_file():
            return str(binary)
    return shutil.which("codex") or "codex"


async def query(prompt, tools, ctx):
    with tempfile.TemporaryDirectory(dir=ROOT / ".run/harbor") as folder:
        home = Path(folder)
        cwd = home / "work"
        cwd.mkdir()
        shutil.copyfile(Path(__file__).with_name("mock_mcp.py"), home / "mock_mcp.py")
        (home / "tools.json").write_text(json.dumps(tools), encoding="utf8")
        config = {
            "model_provider": "exam", "model_providers.exam.name": PROVIDER,
            "model_providers.exam.base_url": BASE_URL,
            "model_providers.exam.env_key": KEY_NAME,
            "model_providers.exam.wire_api": "responses", "model_reasoning_effort": "high",
            "features.shell_tool": False, "features.incremental_tools": False,
            "approval_policy": "never", "shell_environment_policy.exclude": [KEY_NAME],
            "mcp_servers.quiz.command": sys.executable, "mcp_servers.quiz.required": True,
            "mcp_servers.quiz.args": ["-I", str(home / "mock_mcp.py")],
        }
        cmd = [executable(), "exec", "--ephemeral", "--skip-git-repo-check", "--json",
               "-s", "read-only", "-m", MODEL_ID]
        for key, value in config.items():
            cmd.extend(["-c", key + "=" + json.dumps(value, ensure_ascii=False)])
        env = {k: v for k, v in os.environ.items() if k.upper() in {
            "SYSTEMROOT", "PATH", "PATHEXT", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP",
            "USERPROFILE", "COMSPEC", "WINDIR", "HOME", KEY_NAME}}
        env["CODEX_HOME"] = folder
        start = time.perf_counter()
        proc = await asyncio.create_subprocess_exec(
            *cmd, "-", cwd=cwd, env=env, stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, limit=2**20)
        meta = ctx.metadata = {"scope": "whole_cli_turn"}
        try:
            policy = ("Use only the simulated quiz MCP tools. Issue all requested independent calls in "
                      "your first response. Do not invent missing required values. Then stop.\n")
            proc.stdin.write((policy + prompt).encode())
            await proc.stdin.drain()
            proc.stdin.close()
            async for line in proc.stdout:
                event = json.loads(line)
                if event["type"] == "turn.started":
                    meta["startup_ms"] = milliseconds(start)
                if event["type"] == "turn.completed":
                    meta["answer_ms"] = milliseconds(start)
                    meta["turn_ms"] = meta["answer_ms"] - meta["startup_ms"]
                    usage = event["usage"]
                    ctx.n_input_tokens = usage["input_tokens"]
                    ctx.n_cache_tokens = usage.get("cached_input_tokens")
                    ctx.n_output_tokens = usage["output_tokens"]
            if await proc.wait() or "turn_ms" not in meta:
                raise RuntimeError("Codex run failed")
        finally:
            if proc.returncode is None:
                proc.kill()
            await proc.wait()
            meta["total_ms"] = milliseconds(start)
        log = home / "calls.jsonl"
        return [json.loads(l) for l in log.read_text(encoding="utf8").splitlines()] if log.exists() else []
