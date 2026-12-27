"""The few parts of Telegram that service/telegram.js uses, in memory."""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = 8789
TOKEN = "123:fake"
messages = []  # [{chat_id, text}], changed when the service edits one
hook = {}      # what setWebhook got
down, blocked = threading.Event(), threading.Event()


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        p = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        method, code, result = self.path.removeprefix(f"/bot{TOKEN}/"), 200, True
        if down.is_set():
            code = 500
        elif method == "getMe":
            result = {"username": "fake_bot"}
        elif method == "getWebhookInfo":
            result = {"url": ""}
        elif method == "setWebhook":
            hook.update(p)
        elif method == "sendMessage" and blocked.is_set():
            code = 403
        elif method == "sendMessage":
            messages.append(p)
            result = {"message_id": len(messages)}
        elif method == "editMessageText":
            messages[p["message_id"] - 1]["text"] = p["text"]
        else:
            code = 404
        self.send_response(code)
        self.end_headers()
        self.wfile.write(json.dumps({"ok": True, "result": result} if code == 200 else {"ok": False, "description": "no"}).encode())

    def log_message(self, *a):
        pass


def start():
    threading.Thread(target=ThreadingHTTPServer(("localhost", PORT), Handler).serve_forever, daemon=True).start()
