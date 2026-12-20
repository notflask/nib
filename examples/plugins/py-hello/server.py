import json
import sys

next_id = 1


def send(msg):
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()


def notify(method, params):
    send({"jsonrpc": "2.0", "method": method, "params": params})


def respond(req_id, result=None, error=None):
    msg = {"jsonrpc": "2.0", "id": req_id}
    if error is not None:
        msg["error"] = error
    else:
        msg["result"] = result
    send(msg)


def call_app(method, params):
    global next_id
    req_id = next_id
    next_id += 1
    send({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params})
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        msg = json.loads(line)
        if msg.get("id") == req_id and ("result" in msg or "error" in msg):
            return msg
    return {"error": {"code": -32000, "message": "stdin closed"}}


def handle_request(msg):
    req_id = msg.get("id")
    method = msg.get("method")
    params = msg.get("params") or {}

    if method == "initialize":
        notify("log", {"message": "py-hello initialized"})
        respond(req_id, {"ok": True})
        return

    if method == "command":
        cmd_id = params.get("id")
        if cmd_id == "hello-note":
            res = call_app(
                "notes.create",
                {
                    "title": "Hello from Python",
                    "folder": "",
                    "body": "# Hello\n\nCreated by py-hello process plugin.\n",
                    "tags": ["py-hello"],
                },
            )
            if "error" in res:
                respond(req_id, error=res["error"])
            else:
                notify("toast", {"message": "Created Hello from Python note"})
                respond(req_id, {"ok": True, "note": res.get("result")})
            return
        respond(req_id, error={"code": -32601, "message": f"Unknown command: {cmd_id}"})
        return

    if req_id is not None:
        respond(req_id, error={"code": -32601, "message": f"Unknown method: {method}"})


def main():
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as exc:
            sys.stderr.write(f"invalid json: {exc}\n")
            sys.stderr.flush()
            continue
        if "method" in msg:
            handle_request(msg)


if __name__ == "__main__":
    main()
