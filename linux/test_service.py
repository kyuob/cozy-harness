"""Installed-service test. All homes are disposable and all transcript data is synthetic."""
import http.client
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, "/usr/lib/cozy-harness")
from service import Service


def request(worker, url, code, auth=True, origin=None, payload=None):
    client = http.client.HTTPConnection(worker.origin.split("//")[1], timeout=4)
    headers = {"X-Cozy-Session": worker.key} if auth else {}
    if origin:
        headers["Origin"] = origin
    if payload is not None:
        headers["Content-Type"] = "application/json"
    client.request("POST" if payload is not None else "GET", url,
                   body=json.dumps(payload) if payload is not None else None, headers=headers)
    res = client.getresponse()
    data = res.read()
    client.close()
    assert res.status == code, (url, res.status)
    if code == 200:
        return json.loads(data)


def until(worker, predicate):
    for _ in range(80):
        snapshot = request(worker, "/api/snapshot", 200)
        if predicate(snapshot):
            return
        time.sleep(.15)
    raise AssertionError("Expected state not observed")


def emit(path, event, **values):
    with path.open("a") as out:
        out.write(json.dumps({"type": "event_msg", "payload": {"type": event, **values}}, ensure_ascii=False) + "\n")


def exercise(home):
    events = home / ".codex/sessions/task-12345678.jsonl"
    events.parent.mkdir(parents=True)
    emit(events, "user_message", message="예약 확인")
    emit(events, "approval_request")
    fake = home / "elsewhere"
    fake.mkdir()
    emit(fake / "bad-87654321.jsonl", "user_message", message="not selected")
    (events.parent / "linked").symlink_to(fake)
    (events.parent / "bad-87654321.jsonl").symlink_to(fake / "bad-87654321.jsonl")
    for other in [".claude/projects/p/c.jsonl", ".gemini/antigravity-cli/brain/id/.system_generated/logs/transcript.jsonl"]:
        path = home / other
        path.parent.mkdir(parents=True)
        path.write_text("{}\n")
    for choice, expected in [("none", []), ("codex", ["codex"]), ("claude", ["claude"]), ("agy", ["antigravity"])]:
        script = 'import {discoverRecentTranscripts as list} from "./src/server/sources.ts";console.log(JSON.stringify(list().map(x=>x.provider)))'
        data = subprocess.check_output(["bun", "-e", script], env=dict(os.environ, COZY_APP_PROVIDERS=choice,
                                       COZY_LINUX_DESKTOP="1"), text=True)
        assert json.loads(data) == expected
    print("PASS Linux provider isolation and symlink exclusion")
    workers = []
    try:
        for selection in ([], ["codex"]):
            worker = Service(home, selection)
            workers.append(worker)
            worker.connect()
            request(worker, "/api/snapshot", 403, False)
            request(worker, "/api/hook", 403, False, payload={})
            request(worker, "/ws", 403, False)
            request(worker, "/api/snapshot", 403, True, "https://example.org")
            request(worker, "/api/council/run", 403, payload={"demo": False})
            themes = request(worker, "/api/themes", 200)
            assert sorted(t["id"] for t in themes["themes"]) == ["airport", "buffet", "coworking", "library", "studio"]
            if not selection:
                assert request(worker, "/api/snapshot", 200)["mode"] == "demo"
                request(worker, "/api/council/pick-workspace", 403, payload={})
                request(worker, "/api/council/preview", 400, payload={"demo": False})
            else:
                assert worker.origin != workers[0].origin
                until(worker, lambda s: any(c["state"] == "requires_action" and not c.get("synthetic") for c in s["chefs"]))
                emit(events, "task_complete", last_agent_message="완료 확인")
                until(worker, lambda s: "완료 확인" in str(s["servedDishes"]))
        print("PASS packaged service, two sessions, authorization, five themes and Korean completion")
    finally:
        for worker in workers:
            worker.close()
            assert worker.process.poll() is not None


with tempfile.TemporaryDirectory(prefix="Cozy 검증 ") as tmp:
    os.environ["HOME"] = tmp
    exercise(Path(tmp))
