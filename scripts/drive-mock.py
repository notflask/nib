#!/usr/bin/env python3
"""Tiny in-memory stand-in for the Google Drive v3 calls Nib uses. Test only:
   python3 scripts/drive-mock.py PORT   then   NIB_DRIVE_MOCK=http://127.0.0.1:PORT cargo test drive_client_against_mock -- --ignored"""
import hashlib, json, re, sys, uuid
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs

FILES = {}  # id -> dict(name, mimeType, parents, data, trashed)
FILES["root"] = dict(name="root", mimeType="application/vnd.google-apps.folder", parents=[], data=b"", trashed=False)

def meta(f, fid):
    m = dict(id=fid, name=f["name"], mimeType=f["mimeType"])
    if f["mimeType"] != "application/vnd.google-apps.folder":
        m["md5Checksum"] = hashlib.md5(f["data"]).hexdigest()
    return m

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, obj=None, raw=None):
        body = raw if raw is not None else json.dumps(obj).encode()
        self.send_response(code); self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def auth(self):
        if self.headers.get("Authorization") != "Bearer mock-token":
            self.send(401, {"error": {"message": "bad token"}}); return False
        return True
    def body(self):
        return self.rfile.read(int(self.headers.get("Content-Length", 0)))
    def do_GET(self):
        if not self.auth(): return
        u = urlparse(self.path); q = parse_qs(u.query)
        m = re.fullmatch(r"/drive/v3/files/([^/]+)", u.path)
        if m:
            f = FILES.get(m.group(1))
            if not f: return self.send(404, {"error": {"message": "not found"}})
            if q.get("alt") == ["media"]: return self.send(200, raw=f["data"])
            return self.send(200, meta(f, m.group(1)))
        if u.path == "/drive/v3/files":
            qs = q["q"][0]
            parent = re.search(r"'([^']+)' in parents", qs).group(1)
            name = re.search(r" name = '((?:[^'\\]|\\.)*)'", qs)
            mime = "application/vnd.google-apps.folder" in qs and "mimeType = " in qs
            out = []
            for fid, f in FILES.items():
                if parent not in f["parents"] or f["trashed"]: continue
                if name and f["name"] != name.group(1).replace("\\'", "'"): continue
                if mime and f["mimeType"] != "application/vnd.google-apps.folder": continue
                out.append(meta(f, fid))
            return self.send(200, {"files": out})
        self.send(404, {"error": {"message": "no route " + u.path}})
    def do_POST(self):
        if not self.auth(): return
        u = urlparse(self.path); data = self.body()
        if u.path == "/drive/v3/files":
            j = json.loads(data); fid = uuid.uuid4().hex
            FILES[fid] = dict(name=j["name"], mimeType=j["mimeType"], parents=j["parents"], data=b"", trashed=False)
            return self.send(200, {"id": fid})
        if u.path == "/upload/drive/v3/files":
            ct = self.headers["Content-Type"]
            assert ct.startswith("multipart/related; boundary="), ct
            b = ("--" + ct.split("boundary=")[1]).encode()
            parts = data.split(b)
            head, content = parts[1], parts[2]
            j = json.loads(head.split(b"\r\n\r\n", 1)[1].strip())
            blob = content.split(b"\r\n\r\n", 1)[1]
            assert blob.endswith(b"\r\n"), "missing CRLF before closing boundary"
            blob = blob[:-2]
            fid = uuid.uuid4().hex
            FILES[fid] = dict(name=j["name"], mimeType="application/octet-stream", parents=j["parents"], data=blob, trashed=False)
            return self.send(200, meta(FILES[fid], fid))
        self.send(404, {"error": {"message": "no route"}})
    def do_PATCH(self):
        if not self.auth(): return
        u = urlparse(self.path); data = self.body()
        m = re.fullmatch(r"/(upload/)?drive/v3/files/([^/]+)", u.path)
        f = FILES.get(m.group(2)) if m else None
        if not f: return self.send(404, {"error": {"message": "not found"}})
        if m.group(1): f["data"] = data
        else: f["trashed"] = json.loads(data).get("trashed", f["trashed"])
        self.send(200, meta(f, m.group(2)))

HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
