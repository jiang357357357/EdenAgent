import asyncio
import os
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from harbor.models.agent.context import AgentContext
from . import agents


class Bridge(unittest.IsolatedAsyncioTestCase):
    async def test_sol_terminal_default_and_override(self):
        agent = object.__new__(agents.EdenAgent)
        with patch.object(agents, "MODEL", "rwhub/gpt-6.2-sol"), patch.dict(os.environ), \
                patch.object(agents.EdenAgent, "exchange", new_callable=AsyncMock) as exchange:
            os.environ.pop("EDEN_TERMINAL_MAX_TOKENS", None)
            await agent.run("test", object(), AgentContext())
            self.assertEqual(exchange.await_args.kwargs["max_tokens"], 16384)
            os.environ["EDEN_TERMINAL_MAX_TOKENS"] = "8192"
            await agent.run("test", object(), AgentContext())
            self.assertEqual(exchange.await_args.kwargs["max_tokens"], 8192)

    async def exercise(self, mode, limit, failure=None):
        commands = []
        spawn = asyncio.create_subprocess_exec
        hook = Path(__file__).with_name("fixture-transport.mjs").resolve().as_uri()

        async def offline(node, *args, **kwargs):
            env = dict(os.environ, BRIDGE_FIXTURE=mode, RWHUB_KEY="offline")
            env.pop("DEEPSEEK_API_KEY", None)
            return await spawn(node, "--import", hook, *args, **kwargs, env=env)

        async def execute(command, timeout_sec):
            commands.append(command)
            return SimpleNamespace(return_code=0, stdout="offline", stderr="")

        ctx = AgentContext()
        agent = object.__new__(agents.EdenAgent)
        with patch.object(agents, "MODEL", "rwhub/gpt-6.2-sol"), patch.object(asyncio, "create_subprocess_exec", offline):
            call = agent.exchange("test", [agents.COMMAND], ctx, SimpleNamespace(exec=execute), max_tokens=limit)
            if failure:
                with self.assertRaisesRegex(RuntimeError, failure):
                    await asyncio.wait_for(call, 60)
                if mode != "turns":
                    self.assertEqual(ctx.metadata["exit_code"], 1)
                    self.assertFalse(ctx.metadata.get("terminated_by_host"))
            else:
                self.assertEqual(await asyncio.wait_for(call, 60), [])
                self.assertEqual(ctx.metadata["exit_code"], 0)
        self.assertEqual(commands, ["pwd"] * (32 if mode == "turns" else 1))
        self.assertNotIn("fixture-private-message", str(ctx.metadata))
        trace = ctx.metadata["trace"]
        self.assertEqual({t["limit"] for t in trace if t["kind"] == "request"}, {limit})
        return ctx.metadata

    async def test_turn_limit(self):
        meta = await self.exercise("turns", 8192, "Exceeded model turn limit")
        self.assertEqual(meta["failure"], {"reason": "turn_limit", "step": 32})

    async def test_length(self):
        meta = await self.exercise("limit", 4096, "output_limit")
        self.assertEqual(meta["failure"]["stopReason"], "length")

    async def test_bad_request(self):
        meta = await self.exercise("bad", 8192, "http_400")
        self.assertEqual(meta["failure"]["status"], 400)
        self.assertEqual(sum(t["kind"] == "request" for t in meta["trace"]), 2)

    async def test_transient_failure_after_tool(self):
        meta = await self.exercise("retry", 16384)
        self.assertTrue(any(t["kind"] == "model_request_retry" for t in meta["trace"]))
        self.assertEqual(sum(t["kind"] == "request" for t in meta["trace"]), 3)
