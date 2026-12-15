"""Oosta host checks. No request bodies, tokens or customer data in alerts/logs."""
import json
import os
from pathlib import Path
import shutil
import sys
import time
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def fetch(url, data=None):
    opener = urllib.request.build_opener(NoRedirect)
    request = urllib.request.Request(url, data=data, headers={
        "User-Agent": "OostaHealth/1", "Content-Type": "application/json",
    })
    with opener.open(request, timeout=6) as response:
        if response.status != 200:
            raise OSError()
        return response.read(512000)


def checks():
    errors = []
    public = "https://oostaai.store"
    for name, url in [
        ("web", public + "/fa"),
        ("product", public + "/fa/products/chatgpt"),
        ("api", public + "/api/health"),
        ("db", "http://127.0.0.1:4400/health/db"),
        ("ready", "http://127.0.0.1:4400/health/ready"),
    ]:
        try:
            body = fetch(url)
            if name in ("web", "product"):
                ok = b"<h1" in body and b"NEXT_HTTP_ERROR_FALLBACK;404" not in body
            else:
                ok = json.loads(body)["status"] == "ok"
        except Exception:
            ok = False
        if not ok:
            errors.append(name)
    disk = shutil.disk_usage("/")
    if disk.free < disk.total * 0.15:
        errors.append("disk")
    return errors


def telegram(method, payload):
    token = os.environ["TELEGRAM_BOT_TOKEN"]
    chat = int(os.environ["TELEGRAM_ADMIN_ID"])
    body = json.dumps(dict(payload, chat_id=chat)).encode()
    reply = json.loads(fetch("https://api.telegram.org/bot" + token + "/" + method, body))
    if not reply.get("ok"):
        raise OSError()
    target = reply["result"] if method == "getChat" else reply["result"]["chat"]
    if target["type"] != "private" or target["id"] != chat:
        raise OSError()


def send(text):
    telegram("sendMessage", {"text": "OostaAI | " + text})


def update(state, issues, now):
    active = state.setdefault("active", [])
    previous = state.get("previous", [])
    # Two consecutive failures open each incident. A successful probe clears it.
    confirmed = sorted(set(issues).intersection(previous + active))
    state["previous"] = issues
    if confirmed != active or (confirmed and now - state["sent"] >= 3600):
        send("هشدار اختلال در " + ", ".join(confirmed) if confirmed else "همه بررسی‌ها دوباره موفق شدند.")
        state.update(active=confirmed, sent=now)


def main():
    if "--check" in sys.argv:
        telegram("getChat", {})
        errors = checks()
        print("private admin verified, failed checks:", errors)
        return int(bool(errors))
    path = Path(os.environ["STATE_DIRECTORY"]) / "state.json"
    state = json.loads(path.read_text()) if path.exists() else {}
    issues = checks()
    print("failed checks:", issues)
    try:
        update(state, issues, int(time.time()))
    finally:
        temp = path.with_suffix(".tmp")
        temp.write_text(json.dumps(state))
        temp.replace(path)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print("monitor failed:", type(error).__name__, file=sys.stderr)
        sys.exit(1)
