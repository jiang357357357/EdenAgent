"""EDEN, DSH and native Telecom benchmark. Run with tau2 9daa383 and DEEPSEEK_API_KEY."""
import argparse
import json
import os
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "True"
os.environ["LITELLM_LOG"] = "ERROR"
from loguru import logger
from tau2.agent.llm_agent import LLMAgent
from tau2.data_model.message import AssistantMessage, MultiToolMessage, UserMessage
from tau2.data_model.simulation import TextRunConfig
from tau2.registry import registry
from tau2.runner.batch import _load_run_tasks, get_run_info, run_single_task
from tau2.runner.presets import load_frame, resolve_configs

ROOT = Path(__file__).resolve().parents[3]
MODEL = "deepseek/deepseek-flash"
current = threading.local()


class BridgeAgent(LLMAgent):
    def _generate_next_message(self, message, state):
        if current.proc is None:
            current.proc = subprocess.Popen(
                (["node", "Script/Test/tau2/dsh/bridge.mjs"] if current.variant == "DSH"
                 else ["node", "--import", "tsx", "Script/Test/tau2/eden.mjs"]),
                cwd=ROOT, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                text=True, encoding="utf-8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            self.send(dict(variant=current.variant, policy=self.system_prompt,
                           tools=[t.openai_schema["function"] for t in self.tools]))
        if isinstance(message, UserMessage):
            state.messages.append(message)
            self.send(dict(text=message.content))
        else:
            results = message.tool_messages if isinstance(message, MultiToolMessage) else [message]
            state.messages.extend(results)
            self.send(dict(results=[dict(id=m.id, content=m.content) for m in results]))
        timer = threading.Timer(150, current.proc.kill)
        timer.start()
        try:
            line = current.proc.stdout.readline()
        finally:
            timer.cancel()
        if not line:
            raise RuntimeError(f"{current.variant} bridge stopped")
        data = json.loads(line)
        current.tokens += data["usage"]["totalTokens"]
        current.calls += len(data["tool_calls"] or [])
        return AssistantMessage(role="assistant", **data)

    def send(self, payload):
        print(json.dumps(payload), file=current.proc.stdin, flush=True)


def factory(tools, domain_policy, llm, llm_args, **kwargs):
    return BridgeAgent(tools, domain_policy, llm, llm_args)


def run(job):
    index, task, variant = job
    path = args.output / f"{index:02}-{variant}.json"
    if path.exists():
        prior = json.loads(path.read_text(encoding="utf-8"))
        if (prior["task"] != task.id or prior["variant"] != variant
                or prior["model"] != MODEL or prior["seed"] != 42):
            raise ValueError("output belongs to another run")
        return
    current.variant, current.proc = variant, None
    current.tokens = current.calls = 0
    start = time.monotonic()
    try:
        result = run_single_task(config, task, seed=42, language_context=info.language_tasks[task.id])
        if result.reward_info is None or result.termination_reason.value in {
            "infrastructure_error", "unexpected_error", "agent_error", "user_error"
        }:
            raise RuntimeError(str(result.termination_reason))
        if variant == "native":
            replies = [m for m in result.messages or [] if isinstance(m, AssistantMessage)]
            current.tokens = sum(m.usage["prompt_tokens"] + m.usage["completion_tokens"]
                                 for m in replies if m.usage)
            current.calls = sum(len(m.tool_calls or []) for m in replies)
            if current.proc is not None or not current.tokens:
                raise RuntimeError("Unexpected native agent execution or missing usage")
        record = dict(task=task.id, variant=variant, model=MODEL, seed=42,
                      reward=result.reward_info.reward, reason=result.termination_reason,
                      seconds=round(time.monotonic() - start, 2), agent_tokens=current.tokens,
                      tools=current.calls, messages=len(result.messages or []))
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
        temp.replace(path)
        print(index, record, flush=True)
    finally:
        if current.proc:
            current.proc.kill()
            current.proc.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--agent", choices=["eden", "dsh", "native"], default="eden")
    parser.add_argument("--limit", type=int, default=1, choices=range(1, 51))
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--output", type=Path, default=ROOT.parent / ".run" / "tau2")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    if not os.environ.get("DEEPSEEK_API_KEY"):
        raise RuntimeError("DEEPSEEK_API_KEY required")
    logger.remove()
    logger.add(lambda msg: print(msg, flush=True), level="ERROR",
               filter=lambda record: record["function"] != "get_response_cost")
    settings = {"temperature": 0, "extra_body": {"thinking": {"type": "disabled"}}}
    if args.agent == "native":
        agent = "llm_agent"  # Keep the benchmark's built-in factory and system prompt.
        agent_options = {"llm_args_agent": {**settings, "max_tokens": 4096}}
    else:
        agent = args.agent
        registry.register_agent_factory(factory, agent)
        agent_options = {}
    template = TextRunConfig(domain="telecom", agent=agent, llm_agent=MODEL, llm_user=MODEL,
                             llm_args_user=settings, **agent_options)
    config, = resolve_configs(load_frame("text"), template, args.output,
                              languages=["zh"], domains=["telecom"]).configs
    tasks = _load_run_tasks(config)
    assert len(tasks) == 50
    info = get_run_info(config, tasks=tasks)
    variants = {"eden": ["A", "B"], "dsh": ["DSH"], "native": ["native"]}[args.agent]
    jobs = [(i, t, v) for i, t in enumerate(tasks[:args.limit], 1)
            for v in (variants if i % 2 else reversed(variants))]
    print("Verified text-v1 zh telecom, simulations:", len(jobs), flush=True)
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        list(pool.map(run, jobs))
