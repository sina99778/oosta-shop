"""Private Search Console publisher. Run on the VPS, independent of HTTP requests."""
import base64
import json
import os
import sys
import tempfile
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zoneinfo import ZoneInfo

ROOT = Path("/opt/oostaAI/shared")
SITE = "https://oostaai.store/"
TOKEN = "https://oauth2.googleapis.com/token"
API = "https://www.googleapis.com/webmasters/v3/sites/" + quote(SITE, safe="") + "/searchAnalytics/query"
LIMIT = 2_000_000
AI_COLLECTIONS = {SITE+lang+"/products?category=ai-tools" for lang in ("fa", "en")}


def report_path(url):
    if not url.startswith(SITE):
        raise ValueError("Wrong site")
    # Keep only canonical public category URLs. Never persist visitor parameters.
    return url[len(SITE)-1:] if url in AI_COLLECTIONS else urlsplit(url).path


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def post(url, data, headers):
    for attempt in range(3):
        try:
            with build_opener(NoRedirect).open(Request(url, data, headers), timeout=30) as resp:
                return json.loads(resp.read(5_000_000))
        except HTTPError as exc:
            if exc.code not in (429, 500, 502, 503, 504) or attempt == 2:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
        time.sleep(3 ** (attempt + 1))


def encoded(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")


def access_token(file):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    if file.is_symlink() or file.stat().st_mode & 0o077:
        raise PermissionError("Use mode 0600")
    account = json.loads(file.read_bytes())
    if account["type"] != "service_account":
        raise ValueError("Service account required")
    now = int(time.time())
    claims = dict(iss=account["client_email"], aud=TOKEN, iat=now, exp=now+600,
                  scope="https://www.googleapis.com/auth/webmasters.readonly")
    body = encoded(b'{"alg":"RS256","typ":"JWT"}') + b"." + encoded(json.dumps(claims).encode())
    key = serialization.load_pem_private_key(account["private_key"].encode(), password=None)
    assertion = body + b"." + encoded(key.sign(body, padding.PKCS1v15(), hashes.SHA256()))
    data = urlencode(dict(grant_type="urn:ietf:params:oauth:grant-type:jwt-bearer",
                          assertion=assertion)).encode()
    return post(TOKEN, data, {})["access_token"]


def analytics(request, today):
    def fetch(dim, start, end):
        response = request(dict(startDate=start.isoformat(), endDate=end.isoformat(),
                                dimensions=[dim], type="web", dataState="final", rowLimit=1000))
        if not response.get("rows"):
            raise ValueError("Missing dimension")
        for row in response["rows"]:
            key, = row["keys"]
            if dim == "page":
                key = SITE[:-1] + report_path(key)
            yield dict(key=key, clicks=row["clicks"], impressions=row["impressions"],
                       position=row["position"])

    by_day = {date.fromisoformat(r["key"]): r for r in
              fetch("date", today-timedelta(days=40), today-timedelta(days=1))}
    end = max(by_day)
    start = end-timedelta(days=27)
    days = [by_day.get(day, dict(key=day.isoformat(), clicks=0, impressions=0, position=0))
            for day in (start+timedelta(days=i) for i in range(28))]
    return dict(days=days, queries=list(fetch("query", start, end)), pages=list(fetch("page", start, end)))


def validate(report):
    def require(ok):
        if not ok:
            raise ValueError("Invalid snapshot")

    def fits(value, size):
        return isinstance(value, str) and 0 < len(value.encode("utf-16-le")) <= 2*size

    def count(value):
        return type(value) is int and 0 <= value < 2**53

    for dim in ("days", "pages", "queries"):
        rows = report[dim]
        require(0 < len(rows) <= (28 if dim == "days" else 1000))
        for row in rows:
            require(fits(row["key"], 500) and count(row["clicks"]) and count(row["impressions"]))
            require(type(row["position"]) in (int, float) and 0 <= row["position"] < 2**53)
            if dim == "pages":
                require(row["key"] == SITE[:-1] + report_path(row["key"]))
    dates = [date.fromisoformat(r["key"]) for r in report["days"]]
    require(dates == sorted(set(dates)) and dates[-1] <= date.today())
    coverage = report["coverage"]
    require(date.fromisoformat(coverage["date"]) <= date.today())
    require(count(coverage["indexed"]) and count(coverage["excluded"]))
    require(len(report["issues"]) <= 5000)
    for row in report["issues"]:
        require(fits(row["path"], 400) and row["path"].startswith("/") and fits(row["reason"], 120))


def publish(update, dest, production=False):
    old = json.loads(dest.read_bytes())
    report = {**old, **update}
    validate(report)
    if (report["days"][-1]["key"] < old["days"][-1]["key"] or
            report["coverage"]["date"] < old["coverage"]["date"]):
        raise ValueError("Older export")
    write_snapshot(report, dest, production)
    print("Performance", report["days"][-1]["key"], "Coverage", report["coverage"]["date"],
          "queries", len(report["queries"]), "pages", len(report["pages"]), "issues", len(report["issues"]))


def write_snapshot(report, dest, production):
    data = json.dumps(report, ensure_ascii=False, allow_nan=False).encode()
    if len(data) > LIMIT:
        raise ValueError("Snapshot too large")
    with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as tmp:
        name = Path(tmp.name)
    try:
        with name.open("wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        if production:
            os.chown(name, 0, 1000)
            os.chmod(name, 0o640)
        os.replace(name, dest)
    finally:
        name.unlink(missing_ok=True)


def rankings(request, end):
    start = end - timedelta(days=89)
    rows = []
    # Property positions cannot be reconstructed by summing page impressions.
    for pages in (False, True):
        dimensions = ["date", "query", "country", "device"] + (["page"] if pages else [])
        result = request(dict(startDate=start.isoformat(), endDate=end.isoformat(),
                              dimensions=dimensions, dataState="final", type="web", rowLimit=10000))
        if not result.get("rows") or len(result["rows"]) >= 10000:
            raise ValueError("Missing or truncated rank report")
        for item in result["rows"]:
            day, term, country, device, *urls = item["keys"]
            clicks, impressions, position = (item[k] for k in ("clicks", "impressions", "position"))
            if (not start <= date.fromisoformat(day) <= end or not 0 < len(term.encode("utf-16-le")) <= 1000
                    or device not in ("MOBILE", "DESKTOP", "TABLET") or len(country) != 3
                    or len(urls) != int(pages) or (pages and not urls[0].startswith(SITE))
                    or type(clicks) is not int or type(impressions) is not int
                    or clicks < 0 or impressions <= 0 or not 1 <= position < 2**53):
                raise ValueError("Invalid rank row")
            path = report_path(urls[0])[:500] if pages else None
            rows.append([day, term, country.lower(), device, clicks, impressions, position, path])
    return dict(start=start.isoformat(), end=end.isoformat(), rows=rows)


def google_query(file):
    token = access_token(file)

    def query(body):
        return post(API, json.dumps(body).encode(),
                    {"Content-Type": "application/json", "Authorization": "Bearer "+token})
    return query


def fetch_report(file):
    return analytics(google_query(file), datetime.now(ZoneInfo("America/Los_Angeles")).date())


def install_account(dest):
    raw = sys.stdin.buffer.read(65537)
    if len(raw) > 65536:
        raise ValueError("Invalid credential size")
    with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as tmp:
        name = Path(tmp.name)
    try:
        name.write_bytes(raw)
        update = fetch_report(name)
        if update["days"][-1]["key"] < dest["days"][-1]["key"]:
            raise ValueError("Stale data")
        validate({**dest, **update})
        os.replace(name, ROOT/"gsc.json")
        print("Read access confirmed. Account installed.")
    finally:
        name.unlink(missing_ok=True)


def main():
    import fcntl
    folder = ROOT/"search-reports"
    with (folder/".sync.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if sys.argv[1:] == ["--install-account"]:
            install_account(json.loads((folder/"overview.json").read_bytes()))
            return
        if sys.argv[1:] == ["--import"]:
            raw = sys.stdin.buffer.read(LIMIT+1)
            if len(raw) > LIMIT:
                raise ValueError("Oversized input")
            update = json.loads(raw)
            if (ROOT/"gsc.json").exists() or update["days"][-1]["key"] < json.loads(
                    (folder/"overview.json").read_bytes())["days"][-1]["key"]:
                update = {k: update[k] for k in ("coverage", "issues")}
        elif not sys.argv[1:]:
            update = fetch_report(ROOT/"gsc.json")
        else:
            raise ValueError("Unexpected argument")
        publish(update, folder/"overview.json", production=True)
        if not sys.argv[1:]:
            end = date.fromisoformat(update["days"][-1]["key"])
            data = rankings(google_query(ROOT/"gsc.json"), end)
            write_snapshot(data, folder/"ranks.json", production=True)
            print("Rank rows", len(data["rows"]), "through", data["end"])


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.exit("Search sync failed: "+type(error).__name__+" "+str(getattr(error, "code", "")))
