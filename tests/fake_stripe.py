"""The few parts of Stripe that service/pay.js uses, in memory. Paying = opening the payment page."""
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlsplit

PORT = 8788
calls, subs, sessions, prices, configs, waiting = [], {}, {}, [], [], {}
down = threading.Event()  # set: Stripe does not answer
cards_only = threading.Event()  # set: the account cannot do Bancontact
asks = threading.Event()  # set: the bank wants the player to agree to a payment
debit = threading.Event()  # set: paid by direct debit, which cannot wait with a change until the money is there
refused = threading.Event()  # set: the card is refused
underway = threading.Event()  # set: the bank is still collecting a direct debit
charged = []  # cents, for changes in the middle of a period


def total(sub, cities):
    p = next(x for x in prices if x["id"] == sub["price"])
    return cities * int(next(p[f"tiers[{i}][unit_amount]"] for i in range(3) if p[f"tiers[{i}][up_to]"] == "inf" or cities <= int(p[f"tiers[{i}][up_to]"])))


def rest(sub, cities, at):
    """What a change to so many cities costs for the rest of the period, against what was billed last."""
    i = sub["items"]["data"][0]
    part = (i["current_period_end"] - int(at)) / (i["current_period_end"] - i["current_period_start"])
    return [-round(total(sub, sub["billed"]) * part), round(total(sub, cities) * part)]


def change(sub, cities, at):
    charged.append(sum(rest(sub, cities, at)))
    sub["items"]["data"][0]["quantity"] = sub["billed"] = cities


def renew(sub):
    i = sub["items"]["data"][0]
    i["current_period_start"], i["current_period_end"] = i["current_period_end"], i["current_period_end"] + 30 * 86400
    sub["billed"] = i["quantity"]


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
            if "cancel_at_period_end" in p:
                s["cancel_at_period_end"] = p["cancel_at_period_end"] == "true"
            s["metadata"].update({k[9:-1]: v for k, v in p.items() if k.startswith("metadata[")})
            if "items[0][id]" in p:
                i, cities = s["items"]["data"][0], int(p["items[0][quantity]"])
                assert p["items[0][id]"] == i["id"]
                if p["proration_behavior"] == "none":
                    i["quantity"] = cities
                    return s
                if debit.is_set() and p["payment_behavior"] == "pending_if_incomplete":
                    raise ValueError("Not with direct debit")
                if refused.is_set():
                    raise PermissionError("Card declined")
                if asks.is_set():
                    waiting[m[1]] = (s, cities, p["proration_date"])
                    return {**s, "pending_update": {}, "latest_invoice": {"hosted_invoice_url": f"http://localhost:{PORT}/bank/{m[1]}"}}
                change(s, cities, p["proration_date"])
                if debit.is_set():
                    s["status"], s["latest_invoice"] = "past_due", "in_1"
        return s
    if path == "/invoice_payments":
        assert p["invoice"] == "in_1"
        return {"data": [{"payment": {"payment_intent": {"status": "processing" if underway.is_set() else "requires_payment_method"}}}]}
    if path == "/invoices/create_preview":
        s = subs[p["subscription"]]
        assert p["subscription_details[items][0][id]"] == s["items"]["data"][0]["id"] and p["subscription_details[proration_behavior]"] == "always_invoice"
        parts = rest(s, int(p["subscription_details[items][0][quantity]"]), p["subscription_details[proration_date]"])
        return {"lines": {"data": [{"amount": x, "parent": {"subscription_item_details": {"proration": True}}} for x in parts]}}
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
                       "metadata": {}, "price": s["line_items[0][price]"], "billed": int(s["line_items[0][quantity]"]),
                       "items": {"data": [{"id": "si_" + n, "quantity": int(s["line_items[0][quantity]"]), "price": {"recurring": {"interval_count": months}},
                                           "current_period_start": int(time.time()), "current_period_end": int(time.time()) + months * 30 * 86400}]}}
            return self.reply(303, "", Location=s["success_url"])
        if url.path.startswith("/bank/"):
            change(*waiting.pop(url.path[6:]))
            return self.reply(200, "<title>Bank</title>")
        if url.path == "/card":
            return self.reply(200, "<title>Card</title>")
        if not url.path.startswith("/v1/"):
            return self.reply(404, "")
        if down.is_set() or self.headers["Authorization"] != "Bearer sk_test_fake":
            return self.reply(500, '{"error": {"message": "down"}}')
        try:
            self.reply(200, json.dumps(answer(self.command, url.path.removeprefix("/v1"), dict(parse_qsl(text)))))
        except PermissionError as e:
            self.reply(402, json.dumps({"error": {"message": str(e)}}))
        except ValueError as e:
            self.reply(400, json.dumps({"error": {"message": str(e)}}))
        except KeyError as e:
            self.reply(404, json.dumps({"error": {"message": str(e)}}))

    do_GET = do_POST = do_DELETE = handle_api

    def log_message(self, *a):
        pass


def start():
    threading.Thread(target=ThreadingHTTPServer(("localhost", PORT), Handler).serve_forever, daemon=True).start()
