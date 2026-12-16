"""Single-request, private stdio adapter for the installed Study-Agent."""
import json
import sys

from backend.trained_client import TrainedModelClient


def main():
    request = json.load(sys.stdin)
    client = TrainedModelClient()
    if not client.available(client.model_name):
        raise RuntimeError("Study-Agent native model unavailable")
    text = client.chat_complete(
        [{"role": "user", "content": json.dumps(request["dto"], ensure_ascii=False)}],
        system_prompt=request["system"],
        temperature=0,
        max_tokens=512,
        response_schema=request["format"],
        timeout=35,
    )
    if not text.strip() or client.last_done_reason in ("length", "error", "cancelled"):
        raise RuntimeError("Incomplete inference")
    print(json.dumps({"model": client.model_name, "result": json.loads(text)}))


if __name__ == "__main__":
    main()
