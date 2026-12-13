"""HWP/HWPX -> PDF converter for web-reader-mcp (Cloud Run).

POST /convert?k=<gate key>&name=<file name>   body: raw file bytes  -> application/pdf
GET  /?k=<gate key>                                                  -> status JSON

LibreOffice + H2Orestart (Java extension). One conversion at a time per instance
(Cloud Run concurrency 1); a lock guards the shared LibreOffice profile anyway.
"""
import json
import os
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

KEYS = [k.strip() for k in os.environ.get("HWP_RENDER_KEYS", "").split(",") if k.strip()]
MAX_BYTES = int(os.environ.get("HWP_MAX_BYTES", str(30 * 1024 * 1024)))
TIMEOUT = int(os.environ.get("HWP_TIMEOUT", "100"))
PROFILE = os.environ.get("LO_PROFILE", "/opt/lo-profile")
VERSION = "1.0.1"
H2O_VERSION = os.environ.get("H2O_VERSION", "?")
LOCK = threading.Lock()
STATS = {"started": time.time(), "ok": 0, "failed": 0}


def key_label(k):
    if not k:
        return "(none)"
    parts = k.split("_")
    return parts[1] if k.startswith("plk_") and len(parts) > 2 else k[:8] + "…"


def kind_of(buf, name):
    if buf[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        return "hwp"
    if buf[:2] == b"PK":
        return "hwpx"
    low = (name or "").lower()
    if low.endswith(".hwpx"):
        return "hwpx"
    if low.endswith(".hwp"):
        return "hwp"
    return None


def kill_office():
    subprocess.run(["pkill", "-9", "-f", "soffice"], check=False,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def convert(buf, kind):
    work = tempfile.mkdtemp(prefix="hwp_")
    try:
        src = os.path.join(work, "in." + kind)
        with open(src, "wb") as f:
            f.write(buf)
        cmd = ["soffice", "-env:UserInstallation=file://" + PROFILE, "--headless",
               "--norestore", "--nolockcheck", "--convert-to", "pdf", "--outdir", work, src]
        t0 = time.time()
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             start_new_session=True)
        try:
            out, _ = p.communicate(timeout=TIMEOUT)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGKILL)
            kill_office()
            return None, "변환 시간 초과(%d초)" % TIMEOUT, time.time() - t0
        pdf = os.path.join(work, "in.pdf")
        if not os.path.exists(pdf) or os.path.getsize(pdf) == 0:
            msg = (out or b"").decode("utf-8", "replace").strip().splitlines()
            tail = msg[-1] if msg else ""
            if "could not be loaded" in tail:
                why = "파일을 열지 못함(암호·배포용 문서이거나 손상된 파일일 수 있음)"
            else:
                why = "변환 실패(" + tail[:120] + ")"
            return None, why, time.time() - t0
        with open(pdf, "rb") as f:
            return f.read(), None, time.time() - t0
    finally:
        shutil.rmtree(work, ignore_errors=True)


class H(BaseHTTPRequestHandler):
    server_version = "hwp-render/" + VERSION

    def log_message(self, fmt, *args):  # quiet default access log
        pass

    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _gate(self, q):
        k = (q.get("k") or [None])[0] or self.headers.get("x-gate-key")
        allowed = bool(KEYS) and bool(k) and k in KEYS
        print("[gate] method=%s path=%s caller=%s allowed=%s" % (
            self.command, urlparse(self.path).path, key_label(k), allowed), flush=True)
        if not allowed:
            self._json(401, {"error": "unauthorized"})
        return allowed

    def do_GET(self):
        u = urlparse(self.path)
        if not self._gate(parse_qs(u.query)):
            return
        self._json(200, {"ok": True, "service": "hwp-render", "version": VERSION,
                         "h2orestart": H2O_VERSION, "converted_ok": STATS["ok"],
                         "converted_failed": STATS["failed"],
                         "uptime_s": int(time.time() - STATS["started"])})

    def _drain(self, n):
        # 응답 전에 본문을 끝까지 읽어 둔다 — 덜 읽고 답하면 구글 앞단이 연결을 끊어 401 대신 502가 간다(2026-12-13 실측)
        left = n
        while left > 0:
            chunk = self.rfile.read(min(left, 1024 * 1024))
            if not chunk:
                break
            left -= len(chunk)

    def do_POST(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BYTES:
            self._drain(n)
            if not self._gate(q):
                return
            return self._json(413, {"error": "파일이 너무 큼(%d바이트 초과)" % MAX_BYTES})
        buf = self.rfile.read(n) if n > 0 else b""
        if not self._gate(q):
            return
        if u.path.rstrip("/") not in ("/convert", ""):
            return self._json(404, {"error": "not found"})
        if n <= 0:
            return self._json(400, {"error": "본문(파일)이 비어 있음"})
        name = (q.get("name") or [""])[0]
        kind = kind_of(buf, name)
        if not kind:
            return self._json(415, {"error": "한글(HWP·HWPX) 파일이 아님"})
        with LOCK:
            pdf, why, secs = convert(buf, kind)
        if pdf is None:
            STATS["failed"] += 1
            print("[convert] kind=%s bytes=%d failed=%s secs=%.1f" % (kind, n, why, secs), flush=True)
            return self._json(422, {"error": why, "kind": kind, "seconds": round(secs, 1)})
        STATS["ok"] += 1
        print("[convert] kind=%s bytes=%d pdf=%d secs=%.1f" % (kind, n, len(pdf), secs), flush=True)
        self.send_response(200)
        self.send_header("Content-Type", "application/pdf")
        self.send_header("Content-Length", str(len(pdf)))
        self.send_header("X-Convert-Seconds", "%.1f" % secs)
        self.send_header("X-Source-Kind", kind)
        self.end_headers()
        self.wfile.write(pdf)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    print("hwp-render %s listening on %d (keys=%d)" % (VERSION, port, len(KEYS)), flush=True)
    ThreadingHTTPServer(("", port), H).serve_forever()
