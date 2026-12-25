import unittest

from .bfcl import grade, prepare, GRADING
from .report import summarize
from .agents import execute, MODEL
from .retry import validate
from .smoke import Fixture
from .compare import compare


def call(value):
    return {"name": "ask", "arguments": {"x": value}}


class Grading(unittest.TestCase):
    def test_retry_rejects_partial_and_scored_errors(self):
        rows = [dict(agent=agent, case=f"parallel_{i}", model=MODEL, reasoning="high",
                     grading=GRADING, passed=False)
                for i in range(50) for agent in ["eden", "dsh", "codex"]]
        with self.assertRaises(ValueError):
            validate(rows[:-1])
        rows[0]["error"] = "PermissionError"
        with self.assertRaises(ValueError):
            validate(rows)
        del rows[0]["passed"]
        validate(rows)

    def test_argument_pairing(self):
        meta = dict(turn_ms=4, startup_ms=2, answer_ms=6, total_ms=9)
        row = dict(agent="eden", model="test", case="parallel_50", scope="first_reply", reasoning="high",
                   grading=GRADING, workers=3, passed=True, calls=2, expected=2,
                   n_input_tokens=3, n_cache_tokens=0, n_output_tokens=2, metadata=meta)
        before = dict(row, agent="eden-before", passed=False)
        arms = ["eden-before", "eden"]
        result = summarize([row, before], 1, arms, 50)
        self.assertEqual(result["argument_changes"], {"gained": ["parallel_50"], "lost": []})
        trial = summarize([dict(before, agent="eden"), dict(row, agent="eden-arguments")], 1,
                          ["eden", "eden-arguments"], 50)
        self.assertEqual(trial["argument_changes"], result["argument_changes"])
        for change in [dict(grading="strict-v1"), dict(expected=3)]:
            with self.assertRaises(ValueError):
                summarize([row, dict(before, **change)], 1, arms, 50)

    def test_model_pairing(self):
        row = dict(case="parallel_0", agent="eden", expected=2, passed=True)
        initial = dict(rows=[row], settings=dict(model="before", workers=3, reasoning="high", grading="strict-v1"))
        final = dict(rows=[dict(row, passed=False)], settings=dict(initial["settings"], model="after"))
        self.assertEqual(compare(initial, final)["eden"]["lost"], ["parallel_0"])
        self.assertEqual(compare(final, initial)["eden"]["gained"], ["parallel_0"])
        for change in (dict(expected=3), dict(agent="dsh"), dict(case="parallel_1")):
            with self.assertRaises(ValueError):
                compare(initial, dict(final, rows=[dict(row, **change)]))
        with self.assertRaises(ValueError):
            compare(initial, dict(final, settings=dict(final["settings"], workers=1)))

    def test_unordered_and_ambiguous(self):
        targets = [{"ask": {"x": [1, 2]}}, {"ask": {"x": [1]}}]
        self.assertTrue(grade([call(1), call(2)], targets))
        self.assertTrue(grade([call(2), call(1)], targets))
        self.assertFalse(grade([call(2), call(2)], targets))
        self.assertFalse(grade([call(1)], targets))
        self.assertFalse(grade([call(1), call(1), call(2)], targets))

    def test_types_and_omissions(self):
        key = [{"ask": {"x": [1], "y": ["", "default"]}}]
        self.assertTrue(grade([call(1)], key))
        self.assertFalse(grade([call(True)], key))
        self.assertFalse(grade([call("1")], key))
        self.assertFalse(grade([dict(name="ask", arguments={"x": 1, "z": 1})], key))
        self.assertFalse(grade([dict(name="guess", arguments={"x": 1})], key))

    def test_nested_candidates(self):
        expected = [{"ask": {"x": [{"count": [1, 2], "flag": ["", False]}]}}]
        self.assertTrue(grade([call({"count": 2})], expected))
        self.assertTrue(grade([call({"count": 1, "flag": False})], expected))
        for bad in [{}, {"count": True}, {"count": [1, 2]}, {"count": 3}, {"count": 1, "extra": 0}]:
            self.assertFalse(grade([call(bad)], expected))
        nested = [{"ask": {"x": [[{"value": [1]}, {"value": [2]}]]}}]
        self.assertTrue(grade([call([{"value": 1}, {"value": 2}])], nested))
        self.assertFalse(grade([call([{"value": True}, {"value": 2}])], nested))

    def test_conversion(self):
        function = {"name": "math.sum", "description": "test", "parameters": {
            "type": "dict", "properties": {"xs": {"type": "array", "items": {"type": "float"}}}}}
        _, tools, mapping = prepare({"function": [function], "question": [[{"role": "user", "content": "add"}]]})
        self.assertEqual(mapping, {"math_sum": "math.sum"})
        self.assertEqual(tools[0]["parameters"]["properties"]["xs"]["items"]["type"], "number")

    def test_reject_incomplete_comparison(self):
        row = dict(agent="eden", model="test", case="parallel_0", scope="first_reply", reasoning="high",
                   grading="strict-v1", workers=1, passed=True, calls=2, expected=2,
                   n_input_tokens=3, n_cache_tokens=0, n_output_tokens=2,
                   metadata=dict(turn_ms=4, startup_ms=2, answer_ms=6, total_ms=90))
        self.assertEqual(summarize([row], 1, ["eden"])["groups"]["eden"]["turn_ms"], 4)
        for batch in [[row], [row, row], [{**row, "error": "timeout"}]]:
            with self.assertRaises(ValueError):
                summarize(batch, 1)


class Safety(unittest.IsolatedAsyncioTestCase):
    async def test_fixture_does_not_execute_shell(self):
        env = object.__new__(Fixture)
        await env.start(False)
        self.assertFalse((await env.exec("submit " + env.value)).return_code == 0)
        self.assertNotEqual((await env.exec("cat input.txt && echo OTHER")).return_code, 0)
        with self.assertRaises(ValueError):
            await execute(env, {"name": "other", "arguments": {"command": "cat input.txt"}})
        self.assertFalse(env.solved)
        self.assertEqual((await env.exec("cat input.txt")).stdout, env.value)
        await env.exec("submit " + env.value)
        self.assertTrue(env.solved)
