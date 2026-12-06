#!/usr/bin/env python3
"""Public URL connectivity probe; no credentials, paid APIs, database or configuration writes.

python3 scripts/probe-robotics-sources.py
Tests original registry URLs plus configured RSS/list endpoints. Success is HTTP reachability,
not a substitute for the application's check-robotics-sources.ts parser check.
"""
import concurrent.futures
import datetime
import json
from pathlib import Path
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[1]


def probe(url):
    request = urllib.request.Request(url, headers={"User-Agent": "RoboHotBot/1.0", "Accept": "*/*"})
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            # Read only a small prefix to distinguish a real response from a failed connection.
            response.read(1024)
            return {"url": url, "status": "http_response", "httpStatus": response.status,
                    "finalUrl": response.url, "contentType": response.headers.get("Content-Type", "")}
    except urllib.error.HTTPError as error:
        return {"url": url, "status": "http_error", "httpStatus": error.code}
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        return {"url": url, "status": "connection_failed", "error": str(error)}


def main():
    registry = json.loads((ROOT / "industry/source-registry.json").read_text())["sources"]
    configured = json.loads((ROOT / "industry/sources.json").read_text())["sources"]
    urls = sorted({s["url"] for s in registry} | {
        str(s["config"].get("feedUrl") or s["config"].get("url"))
        for s in configured if s["kind"] in ("rss", "web_list")
    })
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(probe, urls))
    out = ROOT / ".data/robotics-source-connectivity.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps({"checkedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                              "results": results}, ensure_ascii=False, indent=2) + "\n")
    failed = sum(r["status"] != "http_response" for r in results)
    print(f"URL 总数 {len(results)}，收到正常 HTTP 响应 {len(results)-failed}，失败 {failed}")
    print(f"报告：{out}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
