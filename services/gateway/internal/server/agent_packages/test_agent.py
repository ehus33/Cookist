import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import agent


class FakeContext:
    def __init__(self, agent_id):
        self.agent_id = agent_id
        self.calls = []

    def complete(self, role, instruction, schema, data):
        self.calls.append((role, data))
        return {
            "strategist": {"positioning": "A useful offer."},
            "launch-planner": {"plan": ["Validate", "Reach customers", "Measure"]},
            "website-copywriter": {
                "name": "Example",
                "style": "modern",
                "blocks": [{"type": "heading", "text": "Welcome"}, {"type": "text", "text": "Our service"}],
            },
        }[role]


class CompanyAgentTest(unittest.TestCase):
    def test_bundle_runs_roles_in_order_and_passes_handoffs(self):
        context = FakeContext("company-builder")
        result = agent.run({"brief": "A service", "site": {"name": "Existing"}}, context)
        self.assertEqual([call[0] for call in context.calls], list(agent._ROLES))
        self.assertEqual(context.calls[1][1]["strategy"], "A useful offer.")
        self.assertEqual(context.calls[2][1]["launchPlan"], result["plan"])
        self.assertEqual(context.calls[2][1]["site"], {"name": "Existing"})
        self.assertEqual(result["draft"]["blocks"][0]["type"], "heading")

    def test_each_specialist_runs_only_its_role(self):
        for role, result_key in (
            ("strategist", "positioning"),
            ("launch-planner", "plan"),
            ("website-copywriter", "draft"),
        ):
            with self.subTest(role=role):
                context = FakeContext(role)
                result = agent.run({"brief": "A service"}, context)
                self.assertEqual([call[0] for call in context.calls], [role])
                self.assertEqual(result["package"], role)
                self.assertIn(result_key, result)

    def test_rejects_invalid_input_and_model_output(self):
        context = FakeContext("strategist")
        with self.assertRaises(ValueError):
            agent.run({"brief": "a" * 1201}, context)
        with self.assertRaises(ValueError):
            agent.run({"brief": "valid", "unexpected": True}, context)
        context.complete = lambda *args: {"positioning": ""}
        with self.assertRaises(ValueError):
            agent.run({"brief": "valid"}, context)

    def test_lambda_host_checks_manifest_and_invokes_bedrock(self):
        requests = []

        class FakeBedrock:
            def converse(self, **kwargs):
                requests.append(kwargs)
                return {"output": {"message": {"content": [{"text": '{"positioning":"A useful offer."}'}]}}}

        with tempfile.TemporaryDirectory() as directory:
            manifest = Path(directory) / "agent.json"
            manifest.write_text(json.dumps({"id": "strategist", "requestedTools": ["model.generate"]}), encoding="utf-8")
            spec = importlib.util.spec_from_file_location("test_lambda_host", Path(__file__).with_name("lambda_function.py"))
            module = importlib.util.module_from_spec(spec)
            with patch.dict(sys.modules, {"boto3": SimpleNamespace(client=lambda service: FakeBedrock())}):
                spec.loader.exec_module(module)
            module.__file__ = str(Path(directory) / "lambda_function.py")
            with patch.dict(os.environ, {"COOKIST_AGENT_ID": "strategist", "COOKIST_BEDROCK_MODEL_ID": "example-model"}):
                result = module.handler({"brief": "Help", "site": {"name": "Example"}}, None)
                self.assertEqual(result["positioning"], "A useful offer.")
                self.assertEqual(requests[0]["modelId"], "example-model")
                self.assertIn('"name": "Example"', requests[0]["messages"][0]["content"][0]["text"])
                manifest.write_text(json.dumps({"id": "launch-planner", "requestedTools": ["model.generate"]}), encoding="utf-8")
                with self.assertRaises(ValueError):
                    module.handler({"brief": "Help"}, None)


if __name__ == "__main__":
    unittest.main()
