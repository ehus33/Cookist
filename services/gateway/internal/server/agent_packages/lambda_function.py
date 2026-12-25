"""AWS Lambda host for first-party company agent packages."""

import json
import os

import boto3

import agent


class ModelContext:
    def __init__(self):
        self.agent_id = os.environ["COOKIST_AGENT_ID"]
        self.model_id = os.environ["COOKIST_BEDROCK_MODEL_ID"]
        with open(os.path.join(os.path.dirname(__file__), "agent.json"), encoding="utf-8") as manifest_file:
            manifest = json.load(manifest_file)
        if manifest["id"] != self.agent_id or manifest["requestedTools"] != ["model.generate"]:
            raise ValueError("The installed agent manifest does not match the host configuration.")
        self.client = boto3.client("bedrock-runtime")

    def complete(self, role, instruction, schema, data):
        response = self.client.converse(
            modelId=self.model_id,
            system=[{"text": instruction + "\nThe response must conform to this JSON schema: " + json.dumps(schema)}],
            messages=[{"role": "user", "content": [{"text": json.dumps(data)}]}],
            inferenceConfig={"maxTokens": 1600, "temperature": 0.3},
        )
        content = response["output"]["message"]["content"]
        text = "".join(item.get("text", "") for item in content)
        return json.loads(text)


def handler(event, context):
    return agent.run(event, ModelContext())
