"""The few parts of Stripe that service/pay.js uses, in memory. Paying = opening the payment page."""
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit

PORT = 8788
calls, subs, sessions, prices, configs = [], {}, {}, [], []
down = threading.Event()  # set: Stripe does not answer
cards_only = threading.Event()  # set: the account cannot do Bancontact


def answer(method, path, p):
    calls.append((method, path, p))
    if path == "/customers":
        return {"id": f"cus_{len(calls)}"}
    if path == "/prices":
        if method == "POST":
            prices.append({**p, "id": f"price_{len(prices)}"})
            return prices[-1]
        return {"data": [x for x in prices if x["lookup_key"] == p["lookup_keys[]"]]}
    if path == "/checkout/sessions":
        if method == "GET":
            return {"data": [s for s in sessions.values() if s["customer"] == p["customer"] and s["status"] == "open"]}
        if cards_only.is_set() and "bancontact" in p.values():
            raise ValueError("Bancontact is not switched on")
        n = f"cs_{len(sessions)}"
        sessions[n] = {**p, "id": n, "status": "open", "url": f"http://localhost:{PORT}/pay/{n}"}
        return sessions[n]
    if m := re.fullmatch(r"/checkout/sessions/(\w+)/expire", path):
        sessions[m[1]]["status"] = "expired"
        return sessions[m[1]]
    if path == "/subscriptions":
        return {"data": [s for s in subs.values() if s["customer"] == p["customer"]]}
    if m := re.fullmatch(r"/subscriptions/(\w+)", path):
        s = subs[m[1]]
        if method == "DELETE":
            s["status"] = "canceled"
        else:
            s["cancel_at_period_end"] = p["cancel_at_period_end"] == "true"
        return s
    if path == "/billing_portal/configurations":
        if method == "POST":
            configs.append({"id": "bpc_1"})
            return configs[-1]
        return {"data": configs}
    if path == "/billing_portal/sessions":
        return {"url": f"http://localhost:{PORT}/card"}
    raise KeyError(path)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body, **head):
        self.send_response(code)
        for k, v in head.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body.encode())

    def handle_api(self):
        url = urlsplit(self.path)
        text = url.query if self.command == "GET" else self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        if url.path.startswith("/pay/"):
            s = sessions[url.path[5:]]
            if s["status"] != "open":
                return self.reply(410, "This page has expired")
            s["status"] = "complete"
            months = int(next(x for x in prices if x["id"] == s["line_items[0][price]"])["recurring[interval_count]"])
            n = f"sub_{len(subs)}"
            subs[n] = {"id": n, "customer": s["customer"], "status": "active", "cancel_at_period_end": False, "cancel_at": None,
                       "items": {"data": [{"current_period_end": int(time.time()) + months * 30 * 86400}]}}
            return self.reply(303, "", Location=s["success_url"])
        if url.path == "/card":
            return self.reply(200, "<title>Card</title>")
        if not url.path.startswith("/v1/"):
            return self.reply(404, "")
        if down.is_set() or self.headers["Authorization"] != "Bearer sk_test_fake":
            return self.reply(500, '{"error": {"message": "down"}}')
        try:
            self.reply(200, json.dumps(answer(self.command, url.path.removeprefix("/v1"), dict(parse_qsl(text)))))
        except ValueError as e:
            self.reply(400, json.dumps({"error": {"message": str(e)}}))
        except KeyError as e:
            self.reply(404, json.dumps({"error": {"message": str(e)}}))

    do_GET = do_POST = do_DELETE = handle_api

    def log_message(self, *a):
        pass


def start():
    threading.Thread(target=ThreadingHTTPServer(("localhost", PORT), Handler).serve_forever, daemon=True).start()
