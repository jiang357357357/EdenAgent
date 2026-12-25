"""Exercise Harbor BaseAgent.run with a literal, non-executing terminal fixture."""
import asyncio
import os
import secrets
from pathlib import Path
from tempfile import TemporaryDirectory

os.environ.setdefault("LITELLM_LOCAL_MODEL_COST_MAP", "True")
from harbor.environments.base import BaseEnvironment, ExecResult
from harbor.environments.capabilities import EnvironmentCapabilities
from harbor.models.trial.config import TrialConfig
from harbor.models.verifier.result import VerifierResult
from harbor.trial.trial import Trial
from harbor.verifier.base import BaseVerifier
from .agents import MODEL, ROOT


class Fixture(BaseEnvironment):
    @staticmethod
    def type():
        return "eden-fixture"

    @property
    def capabilities(self):
        return EnvironmentCapabilities(mounted=True, disable_internet=True)

    def _validate_definition(self):
        if self.environment_dir.name != "environment":
            raise ValueError("Invalid fixture")

    async def start(self, force_build):
        self.value = secrets.token_hex(5)
        self.read = self.solved = False

    async def stop(self, delete):
        self.value = None

    async def upload_file(self, *args, **kwargs):
        raise NotImplementedError("The fixture has no filesystem")

    upload_dir = download_dir = download_file = upload_file

    async def exec(self, command, **kwargs):
        if command.strip() == "cat input.txt":
            self.read = True
            return ExecResult(stdout=self.value, return_code=0)
        if self.read and command.strip() == "submit " + self.value:
            self.solved = True
            return ExecResult(stdout="accepted", return_code=0)
        return ExecResult(stderr="Only cat input.txt and submit VALUE are valid.", return_code=1)


class Check(BaseVerifier):
    async def verify(self):
        return VerifierResult(rewards={"reward": int(self.environment.solved)})


async def main():
    out = ROOT / ".run/harbor"
    out.mkdir(parents=True, exist_ok=True)
    for name in ["EdenAgent", "DshAgent"]:
        with TemporaryDirectory(dir=out) as folder:
            task = Path(folder) / "terminal-fixture"
            (task / "environment").mkdir(parents=True)
            (task / "tests").mkdir()
            # Harbor validates the task layout even with an external verifier.
            (task / "tests/test.sh").write_text("echo 'Requires the fixture verifier' >&2\nexit 1\n", encoding="utf8")
            (task / "task.toml").write_text('schema_version = "1.4"\n', encoding="utf8")
            (task / "instruction.md").write_text(
                "Use exec_command with exactly cat input.txt. Then use exec_command with submit VALUE "
                "where VALUE is the returned stdout, without quotes. After acceptance, reply done.", encoding="utf8")
            config = TrialConfig.model_validate(dict(
                task={"path": task}, trials_dir=Path(folder) / "trials",
                environment={"import_path": "Script.Test.harbor_eval.smoke:Fixture"},
                verifier={"import_path": "Script.Test.harbor_eval.smoke:Check"},
                agent={"import_path": f"Script.Test.harbor_eval.agents:{name}", "model_name": MODEL}))
            trial = await Trial.create(config)
            result = await asyncio.wait_for(trial.run(), 150)
            if result.exception_info:
                raise RuntimeError(result.exception_info.exception_message)
            print(name, result.verifier_result, result.agent_result, flush=True)
            if result.verifier_result.rewards["reward"] != 1:
                raise RuntimeError(f"{name} failed")


if __name__ == "__main__":
    asyncio.run(main())
