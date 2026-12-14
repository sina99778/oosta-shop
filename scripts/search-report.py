"""Convert official English Search Console ZIP exports to a private overview.json."""
import csv
import io
import json
import sys
import zipfile
from urllib.parse import urlsplit


def path(url):
    address = urlsplit(url)
    if address.hostname != "oostaai.store":
        raise ValueError("Unexpected Search Console property")
    # Keep neither query strings nor fragments.
    return address.path[:400]


def metrics(rows, pages=False):
    return [dict(key="https://oostaai.store"+path(key) if pages else key,
                 clicks=int(clicks), impressions=int(impressions), position=float(pos or 0))
            for key, clicks, impressions, _, pos in rows]


def convert(files):
    result = {"issues": []}
    for file in files:
        with zipfile.ZipFile(file) as archive:
            def rows(name):
                if archive.getinfo(name).file_size > 2000000:
                    raise ValueError("Oversized export")
                with archive.open(name) as stream:
                    return list(csv.reader(io.TextIOWrapper(stream, encoding="utf-8-sig")))[1:]
            if "Queries.csv" in archive.namelist():
                result["days"] = sorted(metrics(rows("Chart.csv")), key=lambda r: r["key"])
                result["queries"] = metrics(rows("Queries.csv"))
                result["pages"] = metrics(rows("Pages.csv"), True)
            elif "Table.csv" in archive.namelist():
                reason = dict(rows("Metadata.csv"))["Issue"]
                result["issues"].extend(dict(path=path(row[0]), reason=reason) for row in rows("Table.csv"))
            else:
                day, excluded, indexed, _ = rows("Chart.csv")[-1]
                result["coverage"] = dict(date=day, indexed=int(indexed), excluded=int(excluded))
    if not result.get("days") or not result.get("coverage"):
        raise ValueError("Both Performance and Coverage exports are required")
    return result


if __name__ == "__main__":
    report = convert(sys.argv[2:])
    with open(sys.argv[1], "x", encoding="utf-8") as output:
        json.dump(report, output, ensure_ascii=False, allow_nan=False)
    print(len(report["days"]), "days,", len(report["queries"]), "queries,", len(report["issues"]), "examples")
