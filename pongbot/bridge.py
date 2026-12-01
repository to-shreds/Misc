#!/usr/bin/env python3
"""Optional local browser-to-Pongbot relay. No credentials persisted or logged."""
import http.server
import json
import pathlib
import re
import ssl
import urllib.error
import urllib.request

HOST = "127.0.0.1:8765"
ORIGIN = "http://" + HOST
ROOT = pathlib.Path(__file__).resolve().parent
BASE = "https://intelpace.futuremind.com.cn"
POST_PATHS = {
    "/app/user/login/userlogin",
    "/app/machine/productSeriesMachine/queryDevices",
    "/app/machine/sport/querySportListByDevice",
    "/app/machine/queryMachineConfigByPost",
    "/app/machine/userGroup/queryUserFolderGroup",
    "/app/machine/userGroup/createCustomGroup",
    "/app/machine/groupConfig/queryGroupCustomerParam",
    "/app/machine/userGroupConfig/queryDefaultSingleBall",
}
DETAIL = re.compile(r"/app/machine/userGroup/queryGroupDetail/[0-9]+\Z")
STATIC = {"/": ("index.html", "text/html; charset=utf-8"),
          "/index.html": ("index.html", "text/html; charset=utf-8"),
          "/core.js": ("core.js", "text/javascript; charset=utf-8"),
          "/app.js": ("app.js", "text/javascript; charset=utf-8"),
          "/README.md": ("README.md", "text/plain; charset=utf-8")}
HEADERS = ("Content-Type", "Accept", "Authorization", "versionNo", "sn",
           "appOs", "clientType", "deviceMode", "Accept-Language")

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

OPENER = urllib.request.build_opener(
    NoRedirect(), urllib.request.ProxyHandler({}),
    urllib.request.HTTPSHandler(context=ssl.create_default_context()))

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, *args):
        pass

    def send_bytes(self, code, body, content_type="application/json; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def failure(self, code, msg):
        self.send_bytes(code, json.dumps({"code": code, "message": msg}).encode())

    def host_ok(self):
        return self.headers.get("Host") == HOST

    def vendor_ok(self):
        return (self.host_ok()
                and self.headers.get("Sec-Fetch-Site") == "same-origin"
                and self.headers.get("Origin") in (None, ORIGIN))

    def do_GET(self):
        if not self.host_ok():
            return self.failure(403, "Invalid local host.")
        if self.path in STATIC:
            file, mime = STATIC[self.path]
            try:
                return self.send_bytes(200, (ROOT / file).read_bytes(), mime)
            except OSError:
                return self.failure(404, "Missing local site file.")
        if self.path.startswith("/vendor/") and DETAIL.fullmatch(self.path[7:]):
            return self.forward("GET", self.path[7:])
        return self.failure(404, "Not found.")

    def do_POST(self):
        if not self.path.startswith("/vendor/") or self.path[7:] not in POST_PATHS:
            return self.failure(404, "Endpoint not permitted.")
        return self.forward("POST", self.path[7:])

    def forward(self, method, path):
        if not self.vendor_ok():
            return self.failure(403, "Same-origin browser requests only.")
        body = None
        if method == "POST":
            if self.headers.get("Origin") != ORIGIN:
                return self.failure(403, "Invalid origin.")
            if "application/json" not in self.headers.get("Content-Type", ""):
                return self.failure(415, "JSON required.")
            try:
                length = int(self.headers.get("Content-Length", "-1"))
                if not 0 < length <= 500_000:
                    raise ValueError()
                body = self.rfile.read(length)
                parsed = json.loads(body)
                if not isinstance(parsed, dict):
                    raise ValueError()
            except (ValueError, OSError):
                return self.failure(400, "Invalid JSON request.")
        headers = {k: self.headers.get(k, "") for k in HEADERS}
        request = urllib.request.Request(BASE + path, headers=headers, data=body, method=method)
        try:
            with OPENER.open(request, timeout=22) as response:
                raw = response.read(4_000_001)
                if len(raw) > 4_000_000:
                    return self.failure(502, "Vendor response too large.")
                json.loads(raw)
                return self.send_bytes(response.status, raw)
        except urllib.error.HTTPError as exc:
            return self.failure(exc.code, "Vendor HTTP error.")
        except (ValueError, OSError):
            return self.failure(502, "Vendor connection or JSON error.")

if __name__ == "__main__":
    print("Open " + ORIGIN + " in your browser. Ctrl+C to stop.")
    print("Loopback only. No credential logging, no cloud relay, no hardware commands.")
    with http.server.ThreadingHTTPServer(("127.0.0.1", 8765), Handler) as server:
        server.serve_forever()
