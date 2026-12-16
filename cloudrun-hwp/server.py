"""HWP/HWPX -> PDF converter for web-reader-mcp (Cloud Run). 1.2.0: also DOCX/XLSX/PPTX(+DOC/XLS/PPT) as the
LibreOffice fallback of office-render-mcp when the Microsoft (OneDrive) conversion fails.

POST /convert?k=<gate key>&name=<file name>   body: raw file bytes  -> application/pdf
GET  /?k=<gate key>                                                  -> status JSON

LibreOffice + H2Orestart (Java extension). One conversion at a time per instance
(Cloud Run concurrency 1); a lock guards the shared LibreOffice profile anyway.
"""
import concurrent.futures
import hashlib
import io
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse
import urllib.request

KEYS = [k.strip() for k in os.environ.get("HWP_RENDER_KEYS", "").split(",") if k.strip()]
MAX_BYTES = int(os.environ.get("HWP_MAX_BYTES", str(30 * 1024 * 1024)))
TIMEOUT = int(os.environ.get("HWP_TIMEOUT", "100"))
PROFILE = os.environ.get("LO_PROFILE", "/opt/lo-profile")
VERSION = "1.4.0"
H2O_VERSION = os.environ.get("H2O_VERSION", "?")
LOCK = threading.Lock()
STATS = {"started": time.time(), "ok": 0, "failed": 0}

# 원본 글꼴(맑은 고딕·바탕·굴림·한컴바탕·HY헤드라인M 등) — 사용자 구글 드라이브 '글꼴' 폴더를 Cloud Run 서비스 계정에 '뷰어'로
# 공유해 두고, 서버가 켜질 때 받아 설치한다(키 없음: 메타데이터 서버의 서비스 계정 토큰). 글꼴 파일은 저장소·이미지에 넣지 않는다.
FONT_FOLDER = os.environ.get("HWP_FONT_FOLDER", "1PFDwUUOO1nJW8irOQlMaz5ZtqdQiZMMg")
FONT_DIR = os.environ.get("HWP_FONT_DIR", "/usr/share/fonts/drive")
FONT_SKIP = re.compile(r"_sub", re.I)  # 차트용 일부 글자 글꼴(…_sub_chart.ttf)은 글자가 빠져 있어 쓰지 않는다
FONTS = {"state": "idle", "files": 0, "mb": 0.0, "seconds": None, "error": None, "account": None}
FONTS_READY = threading.Event()
META = "http://metadata.google.internal/computeMetadata/v1/"


def _meta(path):
    req = urllib.request.Request(META + path, headers={"Metadata-Flavor": "Google"})
    with urllib.request.urlopen(req, timeout=5) as r:
        return r.read().decode()


def _drive(url, tok, timeout=60):
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + tok})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def _get_font(f, tok):
    dst = os.path.join(FONT_DIR, re.sub(r"[^\w.\-]", "_", f["name"]))
    last = None
    for _ in range(3):
        try:
            b = _drive("https://www.googleapis.com/drive/v3/files/%s?alt=media" % f["id"], tok, 120)
            if f.get("md5Checksum") and hashlib.md5(b).hexdigest() != f["md5Checksum"]:
                raise ValueError("MD5 불일치")
            with open(dst, "wb") as o:
                o.write(b)
            return len(b)
        except Exception as e:  # noqa: BLE001
            last = e
    raise RuntimeError("%s: %s" % (f["name"], last))


def load_fonts():
    t0 = time.time()
    FONTS["state"] = "loading"
    try:
        try:
            FONTS["account"] = _meta("instance/service-accounts/default/email")
            tok = json.loads(_meta("instance/service-accounts/default/token?scopes="
                                   + quote("https://www.googleapis.com/auth/drive.readonly")))["access_token"]
        except Exception as e:  # noqa: BLE001 — 메타데이터 서버가 없으면(로컬 시험) 대체 글꼴로만 그린다
            FONTS.update(state="skipped", error="서비스 계정 토큰 없음(%s)" % str(e)[:80])
            return
        files, page = [], None
        while True:
            q = quote("'%s' in parents and trashed = false" % FONT_FOLDER)
            url = ("https://www.googleapis.com/drive/v3/files?q=%s&pageSize=200"
                   "&fields=nextPageToken,files(id,name,size,md5Checksum)" % q)
            if page:
                url += "&pageToken=" + quote(page)
            j = json.loads(_drive(url, tok))
            files += j.get("files", [])
            page = j.get("nextPageToken")
            if not page:
                break
        want = [f for f in files if re.search(r"\.(ttf|ttc|otf)$", f["name"], re.I) and not FONT_SKIP.search(f["name"])]
        os.makedirs(FONT_DIR, exist_ok=True)
        keep = set(re.sub(r"[^\w.\-]", "_", f["name"]) for f in want)
        for old in os.listdir(FONT_DIR):  # 폴더에서 지운 글꼴은 다시 받을 때(reload_fonts) 서버에서도 지운다
            if old not in keep:
                try:
                    os.remove(os.path.join(FONT_DIR, old))
                except OSError:
                    pass
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            sizes = list(ex.map(lambda f: _get_font(f, tok), want))
        subprocess.run(["fc-cache", "-f", FONT_DIR], check=False,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        fam = {}
        for f in want:  # 파일마다 글꼴 이름(한글 문서가 부르는 이름) — 같은 글꼴이 두 파일로 들어 있는지 확인용
            fn = os.path.join(FONT_DIR, re.sub(r"[^\w.\-]", "_", f["name"]))
            r = subprocess.run(["fc-scan", "--format", "%{family}|%{style}\n", fn], capture_output=True, text=True)
            fam[f["name"]] = sorted(set(x for x in r.stdout.strip().splitlines() if x))[:6]
        FONTS.update(state="ready", files=len(want), mb=round(sum(sizes) / 1048576, 1),
                     names=sorted(f["name"] for f in want), families=fam)
    except Exception as e:  # noqa: BLE001
        msg = str(e)
        if "403" in msg:
            msg += " — 구글 클라우드 프로젝트에서 Google Drive API를 켰는지, 글꼴 폴더를 서비스 계정에 공유했는지 확인"
        FONTS.update(state="error", error=msg[:300])
    finally:
        FONTS["seconds"] = round(time.time() - t0, 1)
        print("[fonts] %s" % json.dumps(FONTS, ensure_ascii=False), flush=True)
        FONTS_READY.set()


def key_label(k):
    if not k:
        return "(none)"
    parts = k.split("_")
    return parts[1] if k.startswith("plk_") and len(parts) > 2 else k[:8] + "…"


OFFICE_EXT = ("docx", "xlsx", "pptx", "doc", "xls", "ppt")


def kind_of(buf, name):
    """한글(hwp·hwpx)과, Office 화면 확인 서버가 마이크로소프트 변환에 실패했을 때 대신 그릴 워드·엑셀·PPT(1.2.0)."""
    low = (name or "").lower()
    ext = low.rsplit(".", 1)[-1] if "." in low else ""
    if buf[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
        if b"HWP Document File" in buf:
            return "hwp"
        return ext if ext in ("doc", "xls", "ppt") else ("hwp" if ext == "hwp" else None)
    if buf[:2] == b"PK":
        head = buf[:400]
        if b"application/hwp+zip" in head:
            return "hwpx"
        try:
            import zipfile
            names = zipfile.ZipFile(io.BytesIO(buf)).namelist()
        except Exception:  # noqa: BLE001
            names = []
        if any(n.startswith("word/") for n in names):
            return "docx"
        if any(n.startswith("xl/") for n in names):
            return "xlsx"
        if any(n.startswith("ppt/") for n in names):
            return "pptx"
        if any(n.startswith("Contents/") for n in names):
            return "hwpx"
        return None
    return None


def kill_office():
    subprocess.run(["pkill", "-9", "-f", "soffice"], check=False,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


# 1.4.0: 구형 Office 이진 형식을 새 형식으로 바꿔 돌려준다(웹 읽기 서버가 .ppt·.doc를 기존 PPTX·DOCX 읽기로 처리하려고)
TO_FILTER = {"pptx": "pptx:Impress MS PowerPoint 2007 XML", "docx": "docx:MS Word 2007 XML",
             "xlsx": "xlsx:Calc MS Excel 2007 XML"}
TO_FROM = {"pptx": ("ppt",), "docx": ("doc",), "xlsx": ("xls",)}
TO_MIME = {"pdf": "application/pdf",
           "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
           "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
           "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}


def convert(buf, kind, to="pdf"):
    FONTS_READY.wait(timeout=60)  # 켜진 직후 첫 변환은 원본 글꼴을 다 받을 때까지 기다린다
    work = tempfile.mkdtemp(prefix="hwp_")
    try:
        src = os.path.join(work, "in." + kind)
        with open(src, "wb") as f:
            f.write(buf)
        cmd = ["soffice", "-env:UserInstallation=file://" + PROFILE, "--headless",
               "--norestore", "--nolockcheck", "--convert-to", TO_FILTER.get(to, "pdf"), "--outdir", work, src]
        t0 = time.time()
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             start_new_session=True)
        try:
            out, _ = p.communicate(timeout=TIMEOUT)
        except subprocess.TimeoutExpired:
            os.killpg(p.pid, signal.SIGKILL)
            kill_office()
            return None, "변환 시간 초과(%d초)" % TIMEOUT, time.time() - t0
        pdf = os.path.join(work, "in." + to)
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
        q = parse_qs(u.query)
        if not self._gate(q):
            return
        # ?reload_fonts=1 — 드라이브 글꼴 폴더에 글꼴을 더 넣은 뒤 서버를 다시 배포하지 않고 다시 받게 한다
        if (q.get("reload_fonts") or [""])[0] == "1" and FONTS.get("state") != "loading":
            FONTS_READY.clear()
            threading.Thread(target=load_fonts, daemon=True).start()
        self._json(200, {"ok": True, "service": "hwp-render", "version": VERSION,
                         "h2orestart": H2O_VERSION, "converted_ok": STATS["ok"],
                         "converted_failed": STATS["failed"], "fonts": FONTS,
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
            return self._json(415, {"error": "한글(HWP·HWPX)·워드·엑셀·PPT 파일이 아님"})
        to = ((q.get("to") or ["pdf"])[0] or "pdf").lower()
        if to != "pdf" and kind not in TO_FROM.get(to, ()):
            return self._json(400, {"error": "to=%s는 %s 파일에 쓸 수 없음(pptx←ppt, docx←doc, xlsx←xls)" % (to, kind)})
        with LOCK:
            pdf, why, secs = convert(buf, kind, to)
        if pdf is None:
            STATS["failed"] += 1
            print("[convert] kind=%s to=%s bytes=%d failed=%s secs=%.1f" % (kind, to, n, why, secs), flush=True)
            return self._json(422, {"error": why, "kind": kind, "seconds": round(secs, 1)})
        STATS["ok"] += 1
        print("[convert] kind=%s to=%s bytes=%d out=%d secs=%.1f" % (kind, to, n, len(pdf), secs), flush=True)
        self.send_response(200)
        self.send_header("Content-Type", TO_MIME.get(to, "application/pdf"))
        self.send_header("Content-Length", str(len(pdf)))
        self.send_header("X-Convert-Seconds", "%.1f" % secs)
        self.send_header("X-Source-Kind", kind)
        self.end_headers()
        self.wfile.write(pdf)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    print("hwp-render %s listening on %d (keys=%d)" % (VERSION, port, len(KEYS)), flush=True)
    threading.Thread(target=load_fonts, daemon=True).start()
    ThreadingHTTPServer(("", port), H).serve_forever()
