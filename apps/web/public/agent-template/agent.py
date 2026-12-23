"""First-party, read-only Cookist agent template."""

import json
import sys


def run(payload, context):
    """Inspect a draft supplied by the caller. No tools are requested."""
    if not isinstance(payload, dict) or set(payload) != {"title", "body"}:
        raise ValueError("Provide exactly title and body.")

    title, body = payload["title"], payload["body"]
    if not isinstance(title, str) or len(title) > 160:
        raise ValueError("Title must be a string of at most 160 characters.")
    if not isinstance(body, str) or len(body) > 4000:
        raise ValueError("Body must be a string of at most 4,000 characters.")

    findings = []
    if not title.strip():
        findings.append("missing_title")
    words = body.split()
    if not words:
        findings.append("missing_body")
    return {"wordCount": len(words), "findings": findings}


if __name__ == "__main__":
    try:
        request = sys.stdin.buffer.read(65537)
        if len(request) > 65536:
            raise ValueError("Input must not exceed 64 KiB.")
        result = run(json.loads(request), None)
    except ValueError as error:
        print(f"Invalid agent input: {error}", file=sys.stderr)
        sys.exit(2)
    print(json.dumps(result))
