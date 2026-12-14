import json
import base64
import io
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs
from urllib.error import HTTPError

import gsc_sync as sync


def google(body):
    dim = body["dimensions"][0]
    key = dict(date="2026-12-12", query="test", page=sync.SITE+"item?x=1")[dim]
    return {"rows": [dict(keys=[key], clicks=1, impressions=4, position=1.5)]}


class SyncTest(unittest.TestCase):
    def test_rank_filters_and_private_url(self):
        calls = []
        def request(body):
            calls.append(body)
            keys = ["2026-12-12", "brand", "irn", "MOBILE"]
            if "page" in body["dimensions"]:
                keys.append(sync.SITE+"fa?token=private")
            return {"rows": [dict(keys=keys, clicks=1, impressions=4, position=4.25)]}
        data = sync.rankings(request, date(2026, 12, 12))
        self.assertEqual(len(calls), 2)
        self.assertEqual(data["rows"][0][-1], None)
        self.assertEqual(data["rows"][1][-1], "/fa")
        self.assertNotIn("private", str(data))
        with self.assertRaises(ValueError):
            sync.rankings(lambda _: {}, date(2026, 12, 12))

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dest = Path(tmp.name)/"overview.json"
        self.data = dict(coverage=dict(date="2026-12-11", indexed=4, excluded=1),
                         issues=[dict(path="/item", reason="Redirect error")],
                         **sync.analytics(google, date(2026, 12, 14)))
        self.dest.write_text(json.dumps(self.data))

    def test_denial_no_retry(self):
        error = HTTPError(sync.API, 403, "denied", {}, None)
        with patch("gsc_sync.build_opener") as opener:
            opener.return_value.open.side_effect = error
            with self.assertRaises(HTTPError):
                sync.post(sync.API, b"{}", {})
            opener.return_value.open.assert_called_once()

    def test_account_rotation(self):
        account = self.dest.parent/"gsc.json"
        account.write_bytes(b"old")
        with patch.object(sync, "ROOT", self.dest.parent), patch("sys.stdin") as stream, patch.object(sync, "fetch_report") as fetch:
            stream.buffer = io.BytesIO(b"bad")
            fetch.side_effect = PermissionError()
            with self.assertRaises(PermissionError):
                sync.install_account(self.data)
            self.assertEqual(account.read_bytes(), b"old")
            stream.buffer = io.BytesIO(b"new")
            fetch.side_effect = None
            fetch.return_value = self.data
            sync.install_account(self.data)
            self.assertEqual(account.read_bytes(), b"new")

    def test_readonly_jwt(self):
        from cryptography.hazmat.primitives import hashes, serialization as fmt
        from cryptography.hazmat.primitives.asymmetric import padding, rsa
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        pem = key.private_bytes(fmt.Encoding.PEM, fmt.PrivateFormat.PKCS8, fmt.NoEncryption())
        account = dict(type="service_account", client_email="stub@example.invalid",
                       private_key=pem.decode(), token_uri="https://invalid.example/")
        with patch("gsc_sync.post", return_value={"access_token": "stub"}) as post, patch("pathlib.Path.stat") as stat:
            self.dest.write_text(json.dumps(account))
            stat.return_value.st_mode = 0o100600
            self.assertEqual(sync.access_token(self.dest), "stub")
            url, data, _ = post.call_args.args
            self.assertEqual(url, sync.TOKEN)
            body, signature = parse_qs(data)[b"assertion"][0].rsplit(b".", 1)
            key.public_key().verify(base64.urlsafe_b64decode(signature+b"=="), body, padding.PKCS1v15(), hashes.SHA256())
            claims = json.loads(base64.urlsafe_b64decode(body.split(b".")[1]+b"=="))
            self.assertEqual(claims["scope"], "https://www.googleapis.com/auth/webmasters.readonly")
            stat.return_value.st_mode = 0o100644
            with self.assertRaises(PermissionError):
                sync.access_token(self.dest)

    def test_window(self):
        category = sync.SITE+"fa/products?category=ai-tools"
        self.assertEqual(sync.report_path(category+"&q=private"),"/fa/products")
        self.assertEqual(sync.report_path(category+"#private"),"/fa/products")
        self.assertEqual(sync.report_path(category),"/fa/products?category=ai-tools")
        def category_request(body):
            result = google(body)
            if body["dimensions"] == ["page"]:
                result["rows"][0]["keys"] = [category]
            return result
        self.assertEqual(sync.analytics(category_request,date(2026,12,14))["pages"][0]["key"],category)
        calls = []
        def request(body):
            calls.append(body)
            return google(body)
        result = sync.analytics(request, date(2026, 12, 14))
        self.assertEqual(len(result["days"]), 28)
        self.assertEqual(result["pages"][0]["key"], sync.SITE+"item")
        self.assertEqual(calls[-1]["startDate"], "2026-11-15")
        self.assertEqual(calls[-1]["endDate"], "2026-12-12")
        self.assertEqual(calls[-1]["dataState"], "final")
        sync.publish(result, self.dest)
        self.assertEqual(json.loads(self.dest.read_bytes())["issues"], self.data["issues"])

    def test_no_access_or_partial(self):
        for result in [{}, PermissionError()]:
            def bad(body):
                if isinstance(result, Exception):
                    raise result
                return result
            with self.assertRaises((ValueError, PermissionError)):
                sync.analytics(bad, date(2026, 12, 14))

    def test_reject_invalid(self):
        before = self.dest.read_bytes()
        for change in [dict(days=self.data["days"][:-1]), dict(pages=[]),
                       dict(queries=[dict(self.data["queries"][0], clicks=-1)]),
                       dict(coverage=dict(self.data["coverage"], date="2026-11-01")),
                       dict(pages=[dict(self.data["pages"][0], key="https://invalid.example/")])]:
            with self.assertRaises(ValueError):
                sync.publish({**self.data, **change}, self.dest)
            self.assertEqual(self.dest.read_bytes(), before)

    def test_disk_failure(self):
        before = self.dest.read_bytes()
        with patch("os.replace", side_effect=OSError()), self.assertRaises(OSError):
            sync.publish(self.data, self.dest)
        self.assertEqual(self.dest.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
