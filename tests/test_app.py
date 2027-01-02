"""Whole route in a real browser, against the service on this computer (needs Node.js).

Usage: python3 tests/test_app.py [folder for screenshots]
"""
import base64
import http.client
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

import fake_stripe
import fake_telegram

ROOT = Path(__file__).resolve().parent.parent
SHOTS = Path(sys.argv[1]) if len(sys.argv) > 1 else None
address = "10.0.0.1"  # the service counts calls per address; each part of the test has its own
SERVICE = PAGE = "http://localhost:8787"
WRANGLER = ["npx", "--yes", "wrangler@4.177.0"]


def post(path, body=None, token="", origin=PAGE):
    req = urllib.request.Request(SERVICE + path, json.dumps(body or {}).encode(), {
        "Content-Type": "application/json", "Authorization": "Bearer " + token, "CF-Connecting-IP": address, **({"Origin": origin} if origin else {})})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.load(r)
    except urllib.error.HTTPError as e:
        text = e.read()
        return e.code, json.loads(text) if text else {}


def service_test():
    """Rules of the service that the page never runs into."""
    a, b = "a" * 64, "b" * 64
    assert post("/me", origin="https://example.com")[0] == 403
    assert post("/me", token="x")[1] == {"error": "session"}
    assert post("/register", {"name": "x y", "pass": a})[1] == {"error": "name"}
    assert post("/register", {"name": "Rival", "pass": "secret"})[1] == {"error": "password"}
    code, one = post("/register", {"name": "Rival", "pass": a})
    assert code == 200 and one["recovery"]
    assert post("/register", {"name": "rival", "pass": a})[1] == {"error": "taken"}
    t = one["token"]
    assert post("/city", {"name": 'x" }', "nation": 1}, t)[1] == {"error": "city_name"}
    assert post("/city", {"name": "Farm", "nation": "1"}, t)[1] == {"error": "nation"}
    assert post("/city", {"name": "Farm", "nation": 1, "config": {"tasks": ["gather"], "gather": {"resources": []}}}, t)[1] == {"error": "config"}
    code, farm = post("/city", {"name": "Farm", "nation": 1, "config": {"tasks": ["gather", "rm -rf"], "monsters": {"armies": 99}, "evil": 1}}, t)
    assert code == 200 and farm["config"]["tasks"] == ["gather"] and farm["config"]["monsters"]["armies"] == 5 and "evil" not in farm["config"]
    assert post("/city", {"name": "farm", "nation": 1}, t)[1] == {"error": "twin"}
    # the language
    assert post("/me", token=t)[1]["lang"] == "" and post("/lang", {"lang": "xx"}, t)[1] == post("/lang", {"lang": "toString"}, t)[1] == {"error": "lang"}
    assert post("/lang", {"lang": "it"}, t)[0] == 200 and post("/me", token=t)[1]["lang"] == "it"
    assert post("/bot/cities", token=post("/key", token=t)[1]["key"], origin="")[1]["lang"] == "it"
    # the login in the game: a kind and a nickname
    login = lambda kind, name: post("/city", {"id": farm["id"], "name": "Farm", "nation": 1, "login": {"kind": kind, "name": name}}, t)[1]
    assert farm["login"] == {"kind": "", "name": ""} and login("google", " Second ")["login"] == {"kind": "google", "name": "Second"}
    assert login("google", "a@b.c") == login("bank", "x") == {"error": "login_name"}
    # pausing: for a time, until further notice, not any more; saving leaves it alone
    pause = lambda minutes, token=t: post("/city/pause", {"id": farm["id"], "minutes": minutes}, token)
    assert farm["paused"] == 0 and abs(pause(90)[1]["paused"] - time.time() - 5400) < 5
    assert pause(None)[1]["paused"] == -1
    assert post("/city", {"id": farm["id"], "name": "Farm", "nation": 1, "config": farm["config"]}, t)[1]["paused"] == -1
    assert [pause(x)[1] for x in (-1, 1.5, "5", 43201)] == [{"error": "minutes"}] * 4
    assert pause(0)[1]["paused"] == 0
    sql(f"UPDATE city SET paused = {int(time.time()) - 5}")
    assert post("/me", token=t)[1]["cities"][0]["paused"] == 0
    # somebody else cannot change or remove it
    other = post("/register", {"name": "Other", "pass": a})[1]["token"]
    assert post("/city", {"id": farm["id"], "name": "Mine", "nation": 1}, other)[1] == {"error": "gone"}
    post("/city/delete", {"id": farm["id"]}, other)
    assert pause(None, other)[1] == {"error": "gone"}
    assert len(post("/me", token=t)[1]["cities"]) == 1
    # the bot key: own cities, and those of everybody for an admin
    key = post("/key", token=other)[1]["key"]
    assert post("/bot/cities", token="aoo_wrong", origin="")[0] == 401
    assert post("/bot/cities", token=t, origin="")[0] == 401
    assert post("/bot/cities", token=key, origin="")[1]["cities"] == []
    sql("UPDATE account SET admin = 1 WHERE name_key = 'other'")
    got = post("/bot/cities", token=key, origin="")[1]
    assert got["all"] and [(c["name"], c["owner"]) for c in got["cities"]] == [("Farm", "Rival")]
    # settings changed in the window of the bot
    global address
    address = "10.0.0.6"  # too many calls for one place
    mine = post("/city", {"name": "Mine", "nation": 2, "config": {"tasks": ["gather", "heal"]}}, other)[1]
    send = lambda changes, age=0, id=mine["id"], key=key: post("/bot/city", {"id": id, "age": age, "changes": changes}, key, origin="")
    here = lambda: next(c["config"] for c in post("/me", token=other)[1]["cities"] if c["id"] == mine["id"])
    assert send({"task.heal": [True, False], "gather.max_level": [6, 4]}) == (200, {"kept": []})
    assert here()["tasks"] == ["gather"] and here()["gather"]["max_level"] == 4 and here()["gather"]["min_level"] == 1
    assert send({"task.heal": [True, False], "gather.max_level": [6, 4]}, 50) == (200, {"kept": []})  # twice does no harm
    assert send({"gather.max_level": [6, 5], "task.uranium": [False, True]}, 50)[1] == {"kept": ["gather.max_level"]}  # newer here
    assert here()["gather"]["max_level"] == 4 and here()["tasks"] == ["gather", "uranium"]
    time.sleep(1.1)
    assert send({"gather.max_level": [6, 5]})[1] == {"kept": []} and here()["gather"]["max_level"] == 5     # newer there
    assert send({"gather.min_level": [1, 6]})[1] == send({"evil.x": [1, 2]})[1] == send({"gather.max_level": [5, "6"]})[1] == {"error": "config"}
    assert send({"task.gather": [True, False]}, id=farm["id"]) == (409, {"error": "gone"})  # an admin sees it, but it is not theirs
    assert send({"task.gather": [True, False]}, key="aoo_wrong")[0] == 401 and send({}, 0)[0] == 400
    # what the page does not know yet is empty until the bot tells it
    assert here()["gather"]["interval"] is None and here()["world_battle"]["week"] is None
    assert send({"gather.interval": [None, 15], "world_battle.week": [None, 1], "world_battle.until": [None, 22], "task.iron_grip": [False, True]}) == (200, {"kept": []})
    assert here()["gather"]["interval"] == 15 and here()["world_battle"] == {"troops_home": False, "week": 1, "hours_before": None, "until": 22} and "iron_grip" in here()["tasks"]
    assert send({"gather.interval": [15, None]})[1] == {"error": "config"} and send({"task.iron_grip": [True, False]})[0] == 200
    # a pause from the window of the bot: the same as here, only for its own cities
    halt = lambda minutes, id=mine["id"], key=key: post("/bot/pause", {"id": id, "minutes": minutes}, key, origin="")
    now_ = lambda: next(c["paused"] for c in post("/me", token=other)[1]["cities"] if c["id"] == mine["id"])
    assert halt(None) == (200, {"paused": -1}) and now_() == -1
    assert halt(90)[1]["paused"] == now_() and 5300 < now_() - time.time() < 5500
    assert halt(0) == (200, {"paused": 0}) and now_() == 0
    assert halt(1.5)[1] == {"error": "minutes"} and halt(5, id=farm["id"]) == (409, {"error": "gone"}) and halt(5, key="aoo_wrong")[0] == 401
    # the counters of today: only for its own cities, only what is known, and never in the way of the settings
    def count(counts, id=mine["id"], key=key, day=time.strftime("%Y-%m-%d", time.gmtime())):
        return post("/bot/today", {"cities": [{"id": id, "day": day, "counts": counts}]}, key, origin="")
    shown = lambda: next(c for c in post("/me", token=other)[1]["cities"] if c["id"] == mine["id"])
    before = shown()
    assert before["today"] == {} and count({"mother_of_doom": [3, 10], "deep_mining": [None, 2], "r5": [1, "2"], "antique_explore": [4, None], "elite_zombie": [-1, 2], "evil": [1, 2]}) == (200, {})
    after = shown()
    assert after["today"]["counts"] == {"mother_of_doom": [3, 10], "deep_mining": [None, 2], "antique_explore": [4, None]} and abs(after["today"]["at"] / 1000 - time.time()) < 5
    assert {**after, "today": {}} == before
    assert count({}, id=farm["id"])[0] == 200 and sql_value(f"SELECT today FROM city WHERE id = '{farm['id']}'") == "{}"  # not theirs: nothing happens
    assert count({}, day="today")[0] == count(None, day=None)[0] == 400 and count({}, key="aoo_wrong")[0] == 401
    address = "10.0.0.7"
    # the page saves with what it had: only its own changes count
    old = mine["config"]
    post("/city", {"id": mine["id"], "name": "Mine", "nation": 2, "was": old, "config": {**old, "tasks": ["gather", "heal", "ranking"]}}, other)
    assert here()["tasks"] == ["gather", "ranking", "uranium"] and here()["gather"]["max_level"] == 5
    assert post("/city", {"id": mine["id"], "name": "Mine", "nation": 2, "was": old, "config": {**old, "gather": {**old["gather"], "min_level": 6}}}, other)[1] == {"error": "newer"}
    # recovery code: works once
    assert post("/recover", {"name": "Rival", "pass": b, "code": "nope"})[1] == {"error": "code"}
    assert post("/recover", {"name": "Rival", "pass": b, "code": one["recovery"]})[0] == 200
    assert post("/me", token=t)[0] == 401 and post("/recover", {"name": "Rival", "pass": a, "code": one["recovery"]})[0] == 403


def link_test():
    """Linking a computer with a code."""
    link = lambda code, secret, **more: post("/bot/link", {"code": code, "secret": secret * 32, "expires": 600, **more}, origin="")
    claim = lambda secret: post("/bot/link/claim", {"secret": secret * 32}, origin="")
    bot = lambda key: post("/bot/cities", token=key, origin="")
    t = post("/register", {"name": "Linker", "pass": "a" * 64})[1]["token"]
    post("/city", {"name": "Mine", "nation": 1}, t)
    by_hand = post("/key", token=t)[1]["key"]
    assert link("abc", "a")[1] == {"error": "link"} and link("AAAA-1111", "")[1] == {"error": "secret"}
    assert link("AAAA-1111", "a")[0] == 200 and link("AAAA-1111", "b")[0] == 409
    assert claim("a")[1] == {"status": "waiting"} and claim("b")[0] == 410
    assert post("/link", {"code": "AAAA-1111", "allow": True})[0] == 401  # needs a login
    assert post("/link", {"code": "AAAA-1111"}, t)[0] == 200 and claim("a")[1] == {"status": "waiting"}  # only looked
    assert post("/link", {"code": "AAAA-1111", "allow": True}, t)[0] == 200
    assert post("/link", {"code": "AAAA-1111", "allow": True}, t)[0] == 410  # works once
    got = claim("a")[1]
    assert got["status"] == "ok" and claim("a")[0] == 410
    # next to the key made by hand; own cities only, also for an admin
    sql("UPDATE account SET admin = 1 WHERE name_key = 'linker'")
    assert bot(by_hand)[1]["all"] is True and bot(got["key"])[1]["all"] is False
    assert [c["name"] for c in bot(got["key"])[1]["cities"]] == ["Mine"] and "config" in bot(got["key"])[1]["cities"][0]
    # updates of the bot: nothing there, published, and only with a key and a subscription
    ask = lambda key: post("/bot/version", token=key, origin="")
    def download(key):
        try:
            with urllib.request.urlopen(urllib.request.Request(SERVICE + "/bot/download", headers={"Authorization": "Bearer " + key, "CF-Connecting-IP": address})) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, b""
    assert ask(got["key"]) == (200, {}) and download(got["key"])[0] == 404 and ask("aoo_no")[0] == 401
    release = {"version": "1.0.1", "sha256": "ab" * 32, "size": 9, "runtime": "x"}
    kv("release", json.dumps(release)), kv("file:1.0.1", "the files")
    assert ask(got["key"])[1] == release and download(got["key"]) == (200, b"the files") and download("aoo_no")[0] == 401
    sql("UPDATE account SET admin = 0 WHERE name_key = 'linker'")
    assert ask(got["key"]) == (200, {}) and download(got["key"])[0] == 403
    # refused, and too old
    link("BBBB-1111", "b"); link("CCCC-1111", "c")
    assert post("/link", {"code": "BBBB-1111", "allow": False}, t)[0] == 200 and claim("b")[0] == 410
    sql("UPDATE link SET until = 1")
    assert post("/link", {"code": "CCCC-1111", "allow": True}, t)[0] == 410 and claim("c")[0] == 410
    assert post("/me", token=t)[1]["computers"] == 1 and post("/unlink", token=t)[0] == 200
    assert bot(got["key"])[0] == 401 and bot(by_hand)[0] == 200


def setup_test():
    """The program for Windows, in pieces: anybody can download it once it is published."""
    def get(path):
        try:
            with urllib.request.urlopen(urllib.request.Request(SERVICE + path, headers={"CF-Connecting-IP": address})) as r:
                return r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            return e.code, e.read(), e.headers
        except http.client.IncompleteRead as e:
            return "broken", e.partial, {}
    pieces = [os.urandom(3_000_000), os.urandom(2_000_000), b"end"]
    whole = b"".join(pieces)
    for i, piece in enumerate(pieces):
        path = Path(STATE) / "piece"
        path.write_bytes(piece)
        kv(f"setup:1.0.0:{i}", None, path)
    assert get("/setup")[:2] == (200, b"{}") and get("/download")[0] == 404
    kv("setup", json.dumps({"version": "1.0.0", "sha256": "x", "size": len(whole), "parts": 3}))
    assert json.loads(get("/setup")[1]) == {"version": "1.0.0", "size": len(whole)}
    code, data, head = get("/download")
    assert code == 200 and data == whole and head["Content-Length"] == str(len(whole)) and "CityWatch-Setup.exe" in head["Content-Disposition"]
    assert post("/download", origin=None)[0] == 403 and post("/setup")[0] == 404
    kv("setup", json.dumps({"version": "1.0.0", "sha256": "x", "size": len(whole) + 9, "parts": 4}))
    code, data, head = get("/download")
    assert code == "broken", (code, len(data), data[:80])  # a piece is missing: never looks complete
    kv("setup", json.dumps({"version": "2.0.0", "sha256": "x", "size": 5, "parts": 1}))
    assert get("/download")[0] == 404


def pay_test():
    """Payments, against a made-up Stripe."""
    fake = fake_stripe
    code, me = post("/register", {"name": "Payer", "pass": "a" * 64})
    t = me["token"]
    farm = post("/city", {"name": "Farm", "nation": 1}, t)[1]
    key = post("/key", token=t)[1]["key"]
    city = lambda: post("/bot/cities", token=key, origin="")[1]["cities"][0]
    old = lambda: sql("UPDATE account SET checked = 1 WHERE name_key = 'payer'")  # as if an hour passed
    pay = lambda: post("/me", token=t)[1]["pay"]
    assert (city()["paid"], city()["paused"]) == (False, -1) and "config" not in city() and not pay()["on"]
    assert post("/pay", {"plan": "free"}, t)[1] == {"error": "plan"}
    assert post("/pay/stop", {"stop": True}, t)[1] == {"error": "plan"} and post("/pay/card", token=t)[1] == {"error": "plan"}
    # Bancontact is asked for; without it in the Stripe account the payment page opens all the same
    post("/pay", {"plan": "month"}, t)
    assert list(fake.sessions.values())[-1]["payment_method_types[1]"] == "bancontact"
    fake.cards_only.set()
    assert post("/pay", {"plan": "month"}, t)[0] == 200 and "payment_method_types[1]" not in list(fake.sessions.values())[-1]
    fake.cards_only.clear()
    # two payment pages: the first one closes; no second subscription
    first, second = (post("/pay", {"plan": "half"}, t)[1]["url"] for _ in range(2))
    try:
        urllib.request.urlopen(first)
        raise AssertionError("paid twice")
    except urllib.error.HTTPError as e:
        assert e.code == 410
    urllib.request.urlopen(second)
    # paid, but the player never came back to the page: the bot finds out
    old()
    assert (city()["paid"], city()["paused"]) == (True, 0) and "config" in city()
    assert abs(pay()["until"] - time.time() - 180 * 86400) < 60
    assert post("/pay", {"plan": "month"}, t)[1] == {"error": "paid"}
    assert len({p["lookup_key"] for p in fake.prices}) == len(fake.prices) == 2, fake.prices
    assert [[p[f"tiers[{i}][{x}]"] for i in range(3) for x in ("up_to", "unit_amount")] for p in sorted(fake.prices, key=lambda p: p["recurring[interval_count]"])] == [
        ["4", "1000", "9", "800", "inf", "750"], ["4", "5000", "9", "4000", "inf", "3750"]] and {(p["tiers_mode"], p["currency"]) for p in fake.prices} == {("volume", "eur")}
    # Stripe is down: nothing changes for who paid
    fake.down.set()
    old()
    assert city()["paid"] and pay()["on"] and post("/pay/stop", {"stop": True}, t)[1] == {"error": "pay"}
    assert post("/account/delete", {"pass": "a" * 64}, t)[1] == {"error": "pay"}
    fake.down.clear()
    # the card is refused at a renewal; cancelling then ends it at once
    s = list(fake.subs.values())[-1]
    s["status"] = "past_due"
    old()
    assert not city()["paid"] and pay()["late"]
    assert post("/pay/stop", {"stop": True}, t)[1]["late"] is False and s["status"] == "canceled"
    # a player's own pause is still there after paying; removing the account ends the subscription
    post("/city/pause", {"id": farm["id"], "minutes": 60}, t)
    urllib.request.urlopen(post("/pay", {"plan": "month"}, t)[1]["url"])
    old()
    assert city()["paid"] and city()["paused"] > time.time()
    s = list(fake.subs.values())[-1]
    assert s["status"] == "active" and post("/account/delete", {"pass": "a" * 64}, t)[0] == 200 and s["status"] == "canceled"


def places_test():
    """The price goes by the number of cities: adding, removing and renewing."""
    fake = fake_stripe
    t = post("/register", {"name": "Lord", "pass": "a" * 64})[1]["token"]
    key = post("/key", token=t)[1]["key"]
    add = lambda name: post("/city", {"name": name, "nation": 1}, t)[1]
    more = lambda **b: post("/pay/more", b, t)
    works = lambda: {c["name"] for c in post("/bot/cities", token=key, origin="")[1]["cities"] if c["paid"]}

    def pay():
        global address
        address = "10.1.0." + str(len(fake.calls) % 250)  # so many calls: not all from one place
        sql("UPDATE account SET checked = 1 WHERE name_key = 'lord'")
        p = post("/me", token=t)[1]["pay"]
        return p["places"], p.get("next", 0), len(p["unpaid"])

    assert more()[1] == {"error": "plan"}
    c = {n: add(n) for n in "ZYXW"}
    assert c["W"]["pay"]["places"] == 0 and len(c["W"]["pay"]["unpaid"]) == 4
    urllib.request.urlopen(post("/pay", {"plan": "month"}, t)[1]["url"])
    s = list(fake.subs.values())[-1]
    i = s["items"]["data"][0]
    assert pay() == (4, 4, 0) and works() == set("ZYXW") and more()[1] == {"error": "changed"}
    # halfway: a fifth city changes nothing (4 x 10 = 5 x 8), a sixth costs half of 8 euro. It works only after the yes.
    i["current_period_start"] -= 15 * 86400
    i["current_period_end"] -= 15 * 86400
    c["V"] = add("V")
    assert c["V"]["pay"]["unpaid"] == [c["V"]["id"]] and works() == set("ZYXW")
    offer = more()[1]
    assert (offer["cities"], offer["now"]) == (5, 0) and pay() == (4, 4, 1)
    c["A"] = add("A")
    assert more(cities=5, at=offer["at"])[1] == {"error": "changed"}  # another city in the meantime
    offer = more()[1]
    assert (offer["cities"], offer["now"]) == (6, 400), offer
    assert more(cities=6, at=offer["at"] + 86400)[1] == more(cities=6, at=offer["at"] - 86400)[1] == {"error": "changed"}
    fake.refused.set()
    assert more(cities=6, at=offer["at"]) == (402, {"error": "card"}) and pay() == (4, 4, 2)
    fake.refused.clear()
    assert more(cities=6, at=offer["at"])[1]["pay"]["places"] == 6 and fake.charged[-1] == 400 and works() == set("ZYXWVA")
    assert more(cities=6, at=offer["at"])[1] == {"error": "changed"}  # not twice
    # two go: no money back, the places stay for others, the renewal gets cheaper
    charged = len(fake.charged)
    gone = post("/city/delete", {"id": c["Z"]["id"]}, t)[1]["pay"]
    assert (gone["places"], gone["next"], gone["unpaid"]) == (6, 5, [])
    post("/city/delete", {"id": c["Y"]["id"]}, t)
    assert pay() == (6, 4, 0)
    add("B")
    assert pay() == (6, 5, 0) and "B" in works() and len(fake.charged) == charged
    # the bank wants to know: the place comes after the player agreed there
    add("C"), add("D")
    assert pay() == (6, 6, 1)
    fake.asks.set()
    offer = more()[1]
    url = more(cities=7, at=offer["at"])[1]["url"]
    assert pay() == (6, 6, 1)
    urllib.request.urlopen(url)
    fake.asks.clear()
    assert pay() == (7, 7, 0) and fake.charged[-1] == offer["now"] == 400
    # direct debit
    add("E")
    fake.debit.set(), fake.underway.set()
    offer = more()[1]
    assert more(cities=8, at=offer["at"])[1]["pay"]["places"] == 8
    assert pay() == (8, 8, 0) and "E" in works()  # days later the bank is still busy
    fake.underway.clear()  # it did not work after all
    assert pay() == (0, 0, 8) and not works() and post("/me", token=t)[1]["pay"]["late"]
    fake.debit.clear()
    s["status"] = "active"
    pay()
    # Stripe is down when a city goes: the city goes, the renewal follows later
    fake.down.set()
    assert post("/city/delete", {"id": c["X"]["id"]}, t)[0] == 200
    fake.down.clear()
    assert pay() == (8, 7, 0)
    fake.renew(s)
    assert pay() == (7, 7, 0)
    # not chosen: the bot stops there, the place is free for another one, and choosing it again does not push out a city
    choose = lambda x, yes: post("/city/choose", {"id": x["id"], "chosen": yes}, t)
    names = works()
    first, new = c["W"], add("New")
    assert pay() == (7, 7, 1) and works() == names
    assert choose(first, False)[1]["pay"]["unpaid"] == [] and works() == names - {"W"} | {"New"}
    assert choose(first, True)[1]["pay"]["unpaid"] == [first["id"]] and works() == names - {"W"} | {"New"}
    assert choose(first, True)[0] == 200 and pay() == (7, 7, 1)
    assert more()[1]["cities"] == 8
    choose(first, False), choose(new, False)
    assert pay() == (7, 6, 0) and works() == names - {"W"}
    assert not next(x for x in post("/me", token=t)[1]["cities"] if x["name"] == "W")["chosen"]
    other = post("/register", {"name": "Stranger", "pass": "a" * 64})[1]["token"]
    assert post("/city/choose", {"id": first["id"], "chosen": True}, other)[1] == {"error": "gone"} and choose(first, 1)[1] == {"error": "chosen"}
    # the last one keeps a place, so that there is something to renew
    for x in post("/me", token=t)[1]["cities"]:
        post("/city/delete", {"id": x["id"]}, t)
    assert pay() == (7, 1, 0)
    fake.renew(s)
    assert pay() == (1, 1, 0) and post("/account/delete", {"pass": "a" * 64}, t)[0] == 200


def chat(text, number=77, secret=None, kind="private", lang=None, ago=0):
    """Somebody sends the bot on Telegram a message."""
    req = urllib.request.Request(SERVICE + "/bot/telegram", json.dumps({"message": {"chat": {"id": number, "type": kind}, "from": {"language_code": lang}, "text": text, "date": int(time.time()) - ago}}).encode(), {
        "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret or fake_telegram.hook["secret_token"]})
    try:
        return urllib.request.urlopen(req).status
    except urllib.error.HTTPError as e:
        return e.code


def warning_test():
    """Warnings on Telegram: one for each problem."""
    global address
    fake, sent = fake_telegram, fake_telegram.messages
    t = post("/register", {"name": "Warned", "pass": "a" * 64})[1]["token"]
    sql("UPDATE account SET admin = 1 WHERE name_key = 'warned'")  # no subscription needed
    farm = post("/city", {"name": "Farm", "nation": 1}, t)[1]
    key = post("/key", token=t)[1]["key"]
    status = lambda problem="", key=key, **more: post("/bot/status", {"problem": problem, **more}, key, origin="")
    cron = lambda: urllib.request.urlopen(SERVICE + "/__scheduled?cron=*").read()
    old = lambda minutes=21: sql(f"UPDATE bot SET seen = {int(time.time() * 1000) - minutes * 60000} WHERE seen > 0")
    new = lambda: [m["text"] for m in sent[seen:]]
    assert status(key="aoo_no")[0] == 401 and status()[0] == 200
    seen = len(sent)
    chat_id = lambda n: sum(m["chat_id"] == n for m in sent)
    assert status("game")[0] == 200 and not new()  # nobody connected yet
    # connecting
    assert post("/telegram/test", token=t)[1] == {"error": "telegram"}
    code = post("/telegram/start", token=t)[1]["url"].removeprefix("https://t.me/fake_bot?start=")
    assert fake.hook["url"] == PAGE + "/bot/telegram" and chat("/start " + code, secret="wrong") == 403
    chat("/start AAAA-1111"), chat("/start " + code, kind="group")
    assert post("/telegram", token=t)[1] == {"on": False, "silent": True, "events": True}
    assert chat("/start " + code) == 200 and post("/telegram", token=t)[1]["on"] and "Warned" in sent[-1]["text"]
    chat("/start " + code, 99)  # works once
    assert "15 minutes" in sent[-1]["text"] and post("/telegram/test", token=t)[0] == 200 and sent[-1]["chat_id"] == "77"
    # in the language of the account; without an account in that of Telegram
    seen = len(sent)
    post("/lang", {"lang": "de"}, t), status("login"), post("/telegram/test", token=t)
    assert "abgemeldet" in new()[0] and "Das ist ein Test" in new()[1], new()
    status()
    assert "Das ist vorbei" in new()[0] and "abgemeldet" in new()[0]
    for lang, word in (("nl-BE", "waarschuwingen"), ("pt", "warnings"), (None, "warnings")):
        chat("hello", 98, lang=lang)
        assert word in sent[-1]["text"], sent[-1]
    post("/lang", {"lang": "en"}, t)
    # one message for a problem, that changes when it is solved
    seen = len(sent)
    status("game"), status("game"), status("emulator"), cron()
    assert len(new()) == 1 and "does not react" in new()[0], new()
    status(), status()
    assert len(new()) == 1 and "This is over" in new()[0]
    status("nonsense"), status("silent"), status(["game"])
    assert len(new()) == 1
    # Telegram is down: at the next report
    seen = len(sent)
    fake.down.set(), status("login"), fake.down.clear()
    assert not new()
    status("login")
    assert len(new()) == 1 and "log in by hand" in new()[0]
    status()
    # not heard from
    seen = len(sent)
    cron(), old(15), cron()
    assert not new()
    old(), cron(), cron()
    assert len(new()) == 1 and "20 minutes" in new()[0], new()
    status()
    assert "This is over" in new()[0]
    old(), cron(), status("game")  # it comes back with another problem
    assert len(new()) == 3
    status()
    # no warning: stopped on purpose, paused, switched off, long ago
    seen = len(sent)
    status(stopped=True), cron()
    status(), old(), post("/city/pause", {"id": farm["id"], "minutes": None}, t), cron()
    post("/city/pause", {"id": farm["id"], "minutes": 60}, t), cron()
    post("/city/pause", {"id": farm["id"], "minutes": 0}, t)
    assert post("/telegram/silent", {"silent": False}, t)[1] == {"on": True, "silent": False, "events": True}
    cron(), post("/telegram/silent", {"silent": True}, t), old(3000), cron()
    assert not new(), new()
    old(), cron()
    assert len(new()) == 1
    # no subscription: the bot does nothing, so silence is no problem
    status(), sql("UPDATE account SET admin = 0 WHERE name_key = 'warned'"), old(), cron()
    assert len(new()) == 1
    address = "10.0.0.5"  # too many calls for one place
    # special events: one message each, per city; those of a whole day once, without a sound
    chat("/start " + post("/telegram/start", token=t)[1]["code"])
    event = lambda name, city="Farm", key=key, **more: post("/bot/event", {"event": name, "city": city, **more}, key, origin="")
    seen = len(sent)
    assert event("elite_wars", key="aoo_no")[0] == 401 and event("party")[1] == {"error": "event"}
    event("elite_wars"), event("elite_wars"), event("elite_wars", "Se<co>nd"), event("mother_of_doom"), event("mother_of_doom", "Second")
    assert new() == ["📣 Elite Wars has started in your city Farm.", "📣 Elite Wars has started in your city Second.", "📣 Today in the game: Mother of Doom."], new()
    assert [m.get("disable_notification") for m in sent[seen:]] == [None, None, True]
    sql("UPDATE event SET at = at - 7200000")  # two hours later: the next battle, still the same day
    event("elite_wars"), event("mother_of_doom")
    assert len(new()) == 4
    fake.down.set()
    assert event("zombie_uprise", "")[0] == 502
    fake.down.clear()
    event("zombie_uprise", "")
    assert new()[4:] == ["📣 Zombie Uprise has started."]
    assert post("/telegram/events", {"events": 1}, t)[0] == 400 and post("/telegram/events", {"events": False}, t)[1]["events"] is False
    event("doom_arena")
    assert len(new()) == 5
    post("/telegram/events", {"events": True}, t), event("world_battle"), event("world_battle", "Second"), event("triangle_war")
    assert new()[5:] == ["📣 Today in the game: World Battle.", "📣 Triangle War has started in your city Farm."], new()
    event("polar_invasion", minutes=29), event("polar_invasion", minutes=1), event("chaosland", "", minutes=5), event("void_war", minutes="<b>")
    assert new()[7:] == ["📣 Polar Invasion starts in 29 min. (Farm)", "📣 Chaosland starts in 5 min.", "📣 Void War has started in your city Farm."], new()
    # by hand: anything gets an answer, the code works without /start; guessing is stopped
    post("/telegram/stop", token=t)
    chat("hello", 55), chat("/start", 55)
    assert chat_id("55") == 2 and "send me the code" in sent[-1]["text"]
    chat(post("/telegram/start", token=t)[1]["code"].lower().replace("-", ""), 55)
    assert post("/telegram", token=t)[1]["on"] and "Connected" in sent[-1]["text"]
    for _ in range(22):
        chat("ABCD-1234", 56)
    assert "Too many" in sent[-1]["text"]
    # stopping: on the page, on Telegram, by blocking the bot
    def connect():
        chat("/start " + post("/telegram/start", token=t)[1]["url"].split("=")[1])
        assert post("/telegram", token=t)[1]["on"]
    assert not post("/telegram/stop", token=t)[1]["on"] and not post("/telegram", token=t)[1]["on"]
    connect(), chat("/stop")
    assert not post("/telegram", token=t)[1]["on"]
    connect(), status(), fake.blocked.set(), status("game"), fake.blocked.clear()
    assert not post("/telegram", token=t)[1]["on"]
    assert post("/account/delete", {"pass": "a" * 64}, t)[0] == 200 and status()[0] == 401


def command_test():
    """What players ask the bot on Telegram."""
    global address
    address = "10.0.0.21"
    fake, sent, photos = fake_telegram, fake_telegram.messages, fake_telegram.photos
    seen = [0]

    def says(text, number=501, **more):
        """What comes back on a message."""
        seen[0] = len(sent)
        assert chat(text, number, **more) == 200
        return new()

    def new():
        out = [m["text"] for m in sent[seen[0]:]]
        seen[0] = len(sent)
        return out
    cron = lambda: urllib.request.urlopen(SERVICE + "/__scheduled?cron=*").read()
    age = lambda minutes: sql(f"UPDATE command SET made = made - {minutes * 60000}, taken = CASE WHEN taken > 0 THEN taken - {minutes * 60000} ELSE 0 END WHERE done = 0")
    people = {}
    for name, number in (("Boss", 501), ("Guest", 502)):
        t = post("/register", {"name": name, "pass": "a" * 64})[1]["token"]
        sql(f"UPDATE account SET admin = 1 WHERE name_key = '{name.lower()}'")
        people[name] = t
    t, other = people["Boss"], people["Guest"]
    farm, second = (post("/city", {"name": n, "nation": 1, "config": {"tasks": ["gather", "antique_explore"]}}, t)[1]["id"] for n in ("Farm", "Drifter"))
    theirs = post("/city", {"name": "Castle", "nation": 1}, other)[1]["id"]
    key = post("/key", token=t)[1]["key"]
    link = lambda t, number: chat("/start " + post("/telegram/start", token=t)[1]["code"], number)
    post("/telegram/start", token=t)
    assert "send me the code" in says("/shield Farm")[0] and "send me the code" in says("/pause")[0]  # not connected: nothing
    assert post("/me", token=t)[1]["cities"][0]["paused"] == 0
    link(t, 501), link(other, 502)
    assert "/shield Farm" in sent[-1]["text"] and [c["command"] for c in fake.menus["501"]][:3] == ["status", "shield", "switch"]
    post("/lang", {"lang": "nl"}, t)
    assert "commando's" in says("/help")[0] and "Gaat nu" in fake.menus["501"][2]["description"]
    post("/lang", {"lang": "en"}, t)
    assert "/screenshot" in says("what can you do")[0] and "/screenshot" in says("/start")[0]
    # no bot, one that is too old, one that listens
    sql("DELETE FROM bot")
    assert "may not be running" in says("/status")[0] and "yourself" in says("/shield Farm")[0]
    sql("DELETE FROM command")
    status = lambda: post("/bot/status", {"problem": ""}, key, origin="")
    status()
    got = says("/shield Farm")
    assert "next update" in got[0] and "NO shield" in got[0] and "next update" in says("/status")[0], got
    assert "5 minutes" in says("/pause 1h")[0]
    says("/resume")
    ALL = ["shield", "switch", "pause", "settings", "status", "report", "screenshot"]
    poll = lambda cities=(farm, second), kinds=ALL, key=key, hold=0: post("/bot/commands", {"cities": list(cities), "kinds": kinds, "hold": hold}, key, origin="")
    ends = lambda c, how, key=key, **facts: post("/bot/command", {"id": c["id"], "outcome": how, "facts": facts}, key, origin="")
    assert poll(key="aoo_no")[0] == 401 and post("/bot/commands", {"cities": 1}, key, origin="")[0] == 400
    assert poll()[1] == {}
    # shield: once, only for own cities, the bot that takes it does it
    got = says("/SHIELD  farm")
    assert "shield Farm" in got[0] and "may not" not in got[0], got
    assert "already working" in says("schild Farm")[0]
    assert poll(cities=[theirs])[1] == {} and poll(kinds=["status"])[1] == {}
    c = poll()[1]["command"]
    assert c["kind"] == "shield" and c["cities"] == [farm] and poll()[1]["command"] == c
    assert ends(c, "taken")[1] == {"ok": True} and ends(c, "taken")[1] == {"ok": False} and poll()[1] == {}
    seen[0] = len(sent)
    fake.down.set()
    assert ends(c, "up", left=28700)[0] == 502
    fake.down.clear()
    assert ends(c, "up", left=28700)[1] == {"ok": True} and ends(c, "up", left=28700)[1] == {"ok": False}
    assert new() == ["🛡 Farm is shielded, for 7 h 58 min."]
    # buttons when it is not clear which city; somebody else's is not known
    for text in ("/shield", "/shield Castle", "/switch"):
        got = says(text)
        assert "Which city" in got[0] and [k[0]["text"].split()[1] for k in sent[-1]["reply_markup"]["keyboard"]] == ["Drifter", "Farm"], sent[-1]
    assert poll()[1] == {}
    assert "too late" in says("/shield Farm", ago=900)[0] and poll()[1] == {}
    for how, word in (("none", "never buys"), ("switch", "NO shield"), ("login", "logged out"), ("game", "in time"), ("unsure", "not sure"), ("<b>", "did not say")):
        says("/shield@city_watch_bot Farm")
        c = poll()[1]["command"]
        ends(c, "taken"), ends(c, how)
        assert word in new()[0], how
    # waiting for a command
    begin = time.time()
    threading.Timer(1, lambda: chat("/switch drif", 501)).start()
    c = poll(hold=20)[1]["command"]
    assert c["kind"] == "switch" and c["cities"] == [second] and time.time() - begin < 8
    ends(c, "taken"), ends(c, "ok")
    assert new()[-1] == "The bot is in Drifter now."
    # nobody takes it, or nothing comes of it
    says("/shield Farm"), age(2), cron()
    assert not new()
    age(2), cron(), cron()
    got = new()
    assert len(got) == 1 and "did not pick up /shield" in got[0] and "NO shield" in got[0], got
    says("/shield Farm")
    ends(poll()[1]["command"], "taken"), age(13), cron()
    assert "did not say how it ended" in new()[0]
    # pause and resume
    state = lambda: {c["name"]: c["paused"] for c in post("/me", token=t)[1]["cities"]}
    hours = lambda name: round((state()[name] - time.time()) / 3600, 1)
    assert "Paused for 1 h: Farm" in says("/pause 1h Farm")[0] and hours("Farm") == 1 and state()["Drifter"] == 0
    c = poll()[1]["command"]
    assert c["kind"] == "pause" and sorted(c["cities"]) == sorted([farm, second])
    seen[0] = len(sent)
    assert ends(c, "taken")[1]["ok"] and ends(c, "ok")[1]["ok"] and not new()
    assert "for 2 h: Drifter, Farm" in says("/pause for 2 hours")[0] and hours("Farm") == hours("Drifter") == 2
    assert "for 1 h 30 min: Farm" in says("/pause Farm 90m")[0] and "until you send /resume: Drifter" in says("/pause drifter")[0] and state()["Drifter"] == -1
    assert "30 days" in says("/pause 0")[0] and "30 days" in says("/pause 99d")[0] and "Which" in says("/pause 1h Castle")[0]
    assert "is paused" in says("/switch Drifter")[0]
    assert "Drifter, Farm" in says("/resume")[0] and state() == {"Farm": 0, "Drifter": 0}
    sql("DELETE FROM command")
    # settings, on and off
    address = "10.0.0.23"
    got = says("/settings farm")
    assert "✅ Gather resources [gather]" in "\n".join(got) and "❌ Attack monsters [monsters]" in "\n".join(got), got
    assert "Start at tile level: 6" in "\n".join(got) and "undefined" not in "\n".join(got) and "[object" not in "\n".join(got)
    for lang in ("de", "fr", "nl", "it", "es", "en"):
        post("/lang", {"lang": lang}, t)
        got = says("/settings farm")
        assert ("Gather resources" in "\n".join(got)) == (lang == "en"), got
        assert sum(map(len, got)) > 2000 and all(len(x) < 4000 for x in got), (lang, list(map(len, got)))
    tasks = lambda: {c["name"]: c["config"]["tasks"] for c in post("/me", token=t)[1]["cities"]}
    assert "Off: Explore antiques (Drifter, Farm)" in says("/off antiques")[0] and tasks() == {"Farm": ["gather"], "Drifter": ["gather"]}
    assert "On: Attack monsters (Farm)" in says("/on monsters Farm")[0] and tasks() == {"Farm": ["monsters", "gather"], "Drifter": ["gather"]}
    assert "antiques" in says("/off")[0] and "antiques" in says("/on constructor")[0] and "Which" in says("/off gather Castle")[0]
    says("/on elitewars Farm")
    assert [c["config"]["event_pause"]["elite_wars"] for c in post("/me", token=t)[1]["cities"]] == [False, True]
    post("/city", {"id": farm, "name": "Farm", "nation": 1, "config": {"tasks": [], "gather": {"resources": []}}}, t)
    assert "⚠️ Farm: Pick at least one resource" in says("/on gather Farm")[0] and tasks()["Farm"] == []
    assert poll()[1]["command"]["kind"] == "settings"
    sql("DELETE FROM command")
    # what the bot tells
    address = "10.0.0.22"
    assert says("/status") == []
    c = poll()[1]["command"]
    ends(c, "taken"), ends(c, "ok", problem="", city=farm, doing="gather", next=second, next_in=600, last=[{"task": "collect", "city": second, "ago": 300}, {"task": "x"}])
    got = new()[0]
    for x in ("is running", "Open city: Farm", "Working on: Gather resources", "Next city: Drifter, in 10 min", "Collect from the buildings in the city, Drifter (5 min)", "• Farm: not paused"):
        assert x in got, got
    says("/report")
    c = poll()[1]["command"]
    ends(c, "taken"), ends(c, "ok", cities=[{"id": farm, "goals": {"food": 100, "oil": 40}, "ago": 600, "done": ["ranking"], "shield": 3600}, {"id": second}, {"id": theirs, "goals": {"food": 1}}])
    got = new()[0]
    for x in ("✅ Food: 100%", "⏳ Oil: 40%", "read 10 min ago", "Finished for today: Collect the Ranking reward", "🛡 1 h", "not read yet"):
        assert x in got, got
    assert "Castle" not in got
    says("/screenshot")
    c = poll()[1]["command"]
    picture = b"\xff\xd8" + bytes(range(256)) * 900
    ends(c, "taken"), ends(c, "ok", jpeg=base64.b64encode(picture).decode())
    assert picture in photos[-1] and b"501" in photos[-1] and not new()
    says("/screenshot")
    c = poll()[1]["command"]
    ends(c, "taken"), ends(c, "other")
    assert "None of your cities" in new()[0]
    # a computer of somebody else cannot see or answer it; the bot of an admin plays for everybody
    says("/shield Farm")
    sql("UPDATE account SET admin = 0 WHERE name_key = 'guest'")
    key2 = post("/key", token=other)[1]["key"]
    c = poll()[1]["command"]
    assert poll(key=key2, cities=[farm, theirs])[1] == {} and ends(c, "taken", key=key2)[1] == {"ok": False} and ends(c, "up", key=key2)[1] == {"ok": False}
    sql("DELETE FROM command"), sql("UPDATE account SET sub = '{}' WHERE name_key = 'guest'")
    assert "no subscription" in says("/shield", 502)[0]
    sql("UPDATE account SET admin = 1 WHERE name_key = 'guest'"), says("/shield", 502), sql("UPDATE account SET admin = 0 WHERE name_key = 'guest'")
    assert poll()[1] == {} and poll(cities=[farm, theirs])[1]["command"]["cities"] == [theirs]
    post("/telegram/stop", token=other)
    assert poll(key=key2, cities=[theirs])[1] == {"wait": 300}
    for x in (t, other):
        assert post("/account/delete", {"pass": "a" * 64}, x)[0] == 200


def world_test():
    """The world scan: settings per world for the page and the bot, and what the bot found."""
    global address
    address = "10.0.0.31"
    t, other = (post("/register", {"name": n, "pass": "a" * 64})[1]["token"] for n in ("Scanner", "Stranger"))
    post("/city", {"name": "One", "nation": 965}, t), post("/city", {"name": "Two", "nation": 965}, t), post("/city", {"name": "Else", "nation": 7}, other)
    key = post("/key", token=t)[1]["key"]
    worlds = lambda: post("/me", token=t)[1]["worlds"]
    assert [w["nation"] for w in worlds()] == [965] and worlds()[0]["config"]["alliances"] == []
    save = lambda config, updated="", nation=965, path="/world", token=t: post(path, {"nation": nation, "config": config, "updated": updated}, token, origin="" if path.startswith("/bot") else PAGE)
    assert save({"on": True})[1] == {"error": "config"} and save({}, nation=7) == (409, {"error": "gone"})
    code, one = save({"on": True, "alliances": ["(HNT)", "KOF", "KOF", 5], "limits": {"25": 100000, "30": "x", "99": 1, "20": -1}, "tops": {"25": 5, "26": 0, "27": "x", "28": 11, "41": 3, "51": 3}, "min_level": 99, "evil": 1})
    assert code == 200 and one["config"] == {"alliances": ["HNT", "KOF"], "limits": {"25": 100000}, "tops": {"25": 5, "41": 3}, "min_level": 50, "max_level": 50}, one
    assert save(one["config"])[1] == {"error": "changed_world"}
    got = post("/bot/cities", token=key, origin="")[1]["worlds"]
    assert got == [one] == worlds()
    time.sleep(0.01)
    code, two = save({**one["config"], "min_level": 20}, one["updated"], path="/bot/world", token=key)
    assert code == 200 and worlds()[0]["config"]["min_level"] == 20
    assert save({}, path="/bot/world", token="aoo_wrong")[0] == 401 and save({}, nation=7, path="/bot/world", token=key)[0] == 409
    row = {"x": 659, "y": 612, "level": 35, "tag": "HNT", "name": "<b>Some\u0000one", "troops": 5, "limit": 4, "top": 7, "most": 6, "why": "both", "at": 1767000000, "info": ["Wall 5", 3], "evil": 1}
    assert post("/bot/world/found", {"nation": 965, "found": {"at": 1767000000, "done": 12, "seen": 40, "rows": [row, {"x": "1"}, None] + [row] * 600}}, key, origin="") == (200, {})
    found = post("/world/found", {"nation": 965}, t)[1]
    assert found["done"] == 12 and len(found["rows"]) == 500 and found["rows"][0] == {**{k: v for k, v in row.items() if k != "evil"}, "name": "<b>Someone", "info": ["Wall 5"]}, found["rows"][0]
    assert worlds()[0]["config"]["min_level"] == 20  # the results leave the settings alone
    assert post("/world/found", {"nation": 965}, other)[1]["rows"] == [] and post("/bot/world/found", {"nation": 7, "found": {}}, key, origin="")[0] == 409
    for x in (t, other):
        assert post("/account/delete", {"pass": "a" * 64}, x)[0] == 200
    assert sql_value("SELECT count(*) FROM world") == 0


def tries_test():
    codes = [post("/login", {"name": "Rival", "pass": "c" * 64})[0] for _ in range(24)]
    assert codes[0] == 403 and codes[-1] == 429, codes


def sql(q):
    subprocess.run([*WRANGLER, "d1", "execute", "aoo-cities", "--local", "--persist-to", STATE, "--command", q], cwd=ROOT / "service", check=True, capture_output=True)


def sql_value(q):
    out = subprocess.run([*WRANGLER, "d1", "execute", "aoo-cities", "--local", "--persist-to", STATE, "--json", "--command", q], cwd=ROOT / "service", check=True, capture_output=True, text=True).stdout
    return next(iter(json.loads(out)[0]["results"][0].values()))


def kv(key, value, path=None):
    subprocess.run([*WRANGLER, "kv", "key", "put", key, *([value] if path is None else ["--path", str(path)]), "--binding", "RELEASES", "--local", "--persist-to", STATE], cwd=ROOT / "service", check=True, capture_output=True)


def help_test(p):
    """The help page: all parts, the languages, the program for Windows only when it is there, on a phone too."""
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
    page = browser.new_page(viewport={"width": 1100, "height": 800}, locale="en-GB")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.context.route("**/setup", lambda r: r.fulfill(json={}))  # does not count for the limit of calls
    page.goto(PAGE)
    with page.expect_popup() as opened:
        page.click("#help-open")
    opened.value.wait_for_url("**/help")
    opened.value.close()
    page.goto(PAGE + "/help")
    expect(page.locator("#help section")).to_have_count(9)
    expect(page.locator("#computer")).to_contain_text("cannot be downloaded yet")
    expect(page.locator("#computer ol")).to_have_count(0)
    expect(page.locator("#tasks dt")).to_have_count(32)
    expect(page.locator("#telegram dl")).to_contain_text("/shield Farm")
    expect(page.locator("#pay table")).to_contain_text("€7.50")
    page.select_option("#lang", "nl")
    expect(page.locator("#start")).to_contain_text("Klik op Opslaan als je klaar bent")
    page.click("#tasks summary >> nth=0")
    expect(page.locator("#tasks")).to_contain_text("Stuurt vrije vloten")
    page.route("**/setup", lambda r: r.fulfill(json={"version": "1.0.0", "size": 104857600}))
    page.goto(PAGE + "/help?x#trouble")  # keeps the language, opens at that part
    expect(page.locator("#computer ol li")).to_have_count(5)
    expect(page.locator("#trouble")).to_be_in_viewport()
    for width in (1100, 390, 320):
        page.set_viewport_size({"width": width, "height": 800})
        for lang in ("en", "de", "fr", "nl", "it", "es"):
            page.select_option("#lang", lang)
            expect(page.locator("html")).to_have_attribute("lang", lang)
            if SHOTS:
                page.screenshot(path=SHOTS / f"help-{width}-{lang}.png", full_page=True)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"help is too wide: {width} {lang}"
            assert not page.evaluate("/[{}*`]|undefined/.test(document.getElementById('help').innerText)"), lang
    assert not errors, errors
    browser.close()


def page_test(p):
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
    page = browser.new_page(viewport={"width": 1100, "height": 800}, locale="en-GB")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "status of 4" not in m.text else None)

    def shot(name):
        if SHOTS:
            page.screenshot(path=SHOTS / f"{name}.png", full_page=True)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{name} is too wide"

    def section(title):
        """Opens the tab, unless it is open already."""
        tab = page.locator(f'#tabs [data-tab="{title}"]')
        if tab.get_attribute("aria-selected") != "true":
            tab.click()
        return page.locator({"City details": "#details", "Purchase": "#plan"}.get(title) or f'#panel[data-title="{title}"]')

    def name(value, nation="123"):
        section("City details")
        page.fill("#city-name", value)
        page.fill("#city-nation", nation)

    page.goto(PAGE)
    expect(page.locator("#enter")).to_be_visible()
    expect(page.locator("#get")).to_be_hidden()
    shot("1-login")
    page.route("**/setup", lambda r: r.fulfill(json={"version": "1.0.0", "size": 104857600}))
    page.reload()
    expect(page.locator("#get")).to_contain_text("Version 1.0.0, 105 MB")
    shot("1-login-download")
    page.click('[data-mode="register"]')
    page.fill("#user", "Tester")
    page.fill("#pass", "a long password")
    page.click("#enter-go")
    expect(page.locator("#secret")).to_be_visible()
    code = page.inner_text("#secret-value")
    page.click("#secret-close")
    # first city, after a look at the prices
    section("Purchase")
    page.click("#cities .add")
    page.click("#save")
    expect(page.locator("#say")).to_contain_text("name of the city")
    page.fill("#city-name", "Bravo")
    page.fill("#city-nation", "123")
    page.select_option("#login-kind", label="Facebook")
    page.fill("#login-name", "me@example.com")
    page.click("#save")
    expect(page.locator("#say")).to_contain_text("nickname")
    page.fill("#login-name", "First")
    gather = section("Gathering")
    gather.get_by_label("Move Steel up").click()
    expect(gather.get_by_label("Move Steel up")).to_be_focused()
    gather.get_by_label("Move Steel up").click()
    gather.get_by_label("Oil", exact=True).uncheck()
    gather.get_by_label("Go down to tile level").fill("3")
    section("Overview").get_by_label("Attack monsters").check()
    expect(section("Monsters").get_by_label("Attack monsters")).to_be_checked()
    section("Monsters").get_by_label("From level").fill("9")
    page.click("#save")
    expect(page.locator("#say")).to_contain_text("above the to level")
    section("Monsters").get_by_label("To level").fill("20")
    section("Troops").get_by_text("Add workshop").click()
    section("Troops").get_by_label("Remove Camp 1").click()
    expect(section("Troops").locator(".building")).to_have_count(5)
    section("World scan").get_by_label("Scan the world with this city").check()
    shot("2-city")
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    # the advice: what to build next, from the levels of the buildings
    advice = section("Advice")
    expect(advice.locator("#advice")).to_contain_text("Fill in the level of your Main Hall")
    for label, level in (("Main Hall", "30"), ("City Wall", "29"), ("Recon Center", "26"), ("Camp", "29")):
        advice.get_by_label(label, exact=True).fill(level)
    expect(advice.locator("#advice li").first).to_contain_text("Upgrade City Wall to level 30")
    expect(advice.locator("#advice")).to_contain_text("It opens troops of level 10.")
    for label, score in (("Equipment", "356"), ("Titan", "423"), ("Officer", "602")):
        advice.get_by_label(label, exact=True).fill(score)
    expect(advice.locator("#advice")).to_contain_text("Make this stronger: Equipment, now 356")
    expect(advice.locator("#advice")).to_contain_text("Zeus, Tifa, Alexandria")
    shot("2-advice")
    page.set_viewport_size({"width": 390, "height": 800})
    shot("2-advice-phone")
    page.set_viewport_size({"width": 1100, "height": 800})
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    page.reload()
    expect(section("Advice").get_by_label("City Wall", exact=True)).to_have_value("29")
    expect(advice.get_by_label("Equipment", exact=True)).to_have_value("356")
    advice.get_by_role("button", name="Switch on: Heal wounded troops").click()
    expect(page.locator('[data-tab="Troops"]')).to_have_attribute("aria-selected", "true")
    # the world scan: a page of its own
    page.get_by_role("link", name="World scan").click()
    expect(page.locator("#city")).to_be_hidden()
    expect(page.locator("#world-who")).to_contain_text("These cities scan: ")
    page.click("#world .bar button")
    expect(page.locator("#world .bar")).to_contain_text("at least one alliance")
    page.fill("#world-tags", "(HNT), KOF")
    page.fill("#world-min", "30")
    page.press("#world-min", "Tab")
    expect(page.locator("#world-limits input")).to_have_count(24)  # up to 41, the highest in the game
    page.fill("#world-max", "20")
    page.press("#world-max", "Tab")
    expect(page.locator("#world-min")).to_have_value("20")
    page.fill("#world-min", "30")
    page.press("#world-min", "Tab")
    expect(page.locator("#world-max")).to_have_value("30")
    page.fill("#world-max", "36")
    page.press("#world-max", "Tab")
    expect(page.locator("#world-limits input")).to_have_count(14)
    page.get_by_label("Level 31: Maximum total troops").fill("250000")
    page.get_by_label("Level 30: Highest troop level").fill("4")
    page.click("#world .bar button")
    expect(page.locator("#world .bar")).to_contain_text("Saved")
    expect(page.locator("#world-tags")).to_have_value("HNT, KOF")
    expect(page.locator("#world-found")).to_contain_text("not scanned this world yet")
    rows = [{"x": 659, "y": 612, "level": 31, "tag": "XYZ", "name": "Somebody", "troops": 300000, "limit": 250000, "top": 4, "most": None, "why": "troops", "at": int(time.time()), "info": ["City Wall 5,200"]},
            {"x": 20, "y": 612, "level": 30, "tag": "", "name": "Commander1", "troops": None, "limit": None, "top": None, "most": 4, "why": "alliance", "at": None, "info": []},
            {"x": 30, "y": 40, "level": 30, "tag": "QQ", "name": "High", "troops": 1000, "limit": None, "top": 6, "most": 4, "why": "level", "at": int(time.time()), "info": []}]
    sql("UPDATE world SET found = '" + json.dumps({"at": int(time.time()), "done": 12, "seen": 2345, "rows": rows}) + "'")
    page.reload()  # stays on this page
    expect(page.locator("#work")).to_be_hidden()
    expect(page.locator("#world-limits input").nth(2)).to_have_value("250000")
    expect(page.locator("#world-rows details")).to_have_count(3)
    page.click("#world-rows summary >> nth=0")
    expect(page.locator("#world-rows")).to_contain_text("300,000 troops, 250,000 allowed")
    shot("2-world")
    page.set_viewport_size({"width": 390, "height": 800})
    shot("2-world-phone")
    page.set_viewport_size({"width": 1100, "height": 800})
    page.get_by_label("Only cities that break a troop rule").check()
    expect(page.locator("#world-rows details")).to_have_count(2)
    expect(page.locator("#world-rows")).to_contain_text("Troop level 6, 4 allowed")
    expect(page.get_by_label("Level 30: Highest troop level")).to_have_value("4")
    page.fill("#world-tags", "HNT")
    page.get_by_role("link", name="Your cities").click()
    page.get_by_role("button", name="Cancel").click()  # not saved: stays here
    expect(page).to_have_url(re.compile("#world$"))
    page.get_by_role("link", name="Your cities").click()
    page.get_by_role("button", name="Throw away").click()
    expect(page.locator("#world")).to_be_hidden()
    expect(page.locator("#city")).to_be_visible()
    # the counters of today: no card until a bot sent some, and nothing of another day
    expect(page.locator("#today")).to_be_hidden()
    for day, rows in (("2026-12-01", 0), (time.strftime("%Y-%m-%d", time.gmtime()), 4)):
        sql("UPDATE city SET today = '" + json.dumps({"day": day, "at": int(time.time() * 1000), "counts": {"mother_of_doom": [3, 10], "elite_zombie": [2, 2], "deep_mining": [None, 2], "antique_explore": [4, None]}}) + "' WHERE name = 'Bravo'")
        page.reload()
        expect(page.locator("#today")).to_be_visible()
        expect(page.locator("#today-list > div")).to_have_count(rows)
    expect(page.locator("#today-list")).to_contain_text("Mother of Doom3 / 10")
    expect(page.locator("#today-list .full")).to_have_text("Challenge Elite Zombie2 / 2")
    expect(page.locator("#today-list")).to_contain_text("– / 2")
    expect(page.locator("#today-list > div", has_text="Explore antiques").locator("dd")).to_have_text("4")
    shot("2-today")
    section("Gathering")
    expect(page.locator("#today")).to_be_hidden()
    # the overview: every switch, and the way to its settings
    view = section("Overview")
    expect(view.get_by_role("switch")).to_have_count(32)
    expect(view.locator("section", has_text="Daily").locator("h3 span")).to_have_text("0 of 8 on")
    view.get_by_label("Take the daily login reward").check()
    expect(view.locator("section", has_text="Daily").locator("h3 span")).to_have_text("1 of 8 on")
    view.get_by_text("Keep the troops home").click()
    expect(page.locator('[data-tab="World battle"]')).to_have_attribute("aria-selected", "true")
    page.click('[data-tab="Overview"]')
    view.get_by_text("Stop during Zombie Uprise").click()  # its day, time and length
    view = section("Special events")
    view.get_by_label("Stop during Zombie Uprise").check()
    view.get_by_label("Starts at").nth(1).select_option("20:30")
    view.get_by_label("Day", exact=True).nth(1).select_option("Thursday")
    view.get_by_label("Stop for").nth(1).fill("90")
    shot("2-events")
    page.focus('[data-tab="World battle"]')
    page.keyboard.press("Home")
    expect(page.locator('[data-tab="Overview"]')).to_be_focused()
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    if SHOTS:
        page.wait_for_timeout(400)
    shot("2-overview")
    page.reload()
    expect(page.locator("#city-title")).to_have_text("Bravo")
    expect(section("Overview").get_by_label("Take the daily login reward")).to_be_checked()
    expect(page.locator("#city-name")).to_have_value("Bravo")
    # second city, with the settings of the first
    page.click("#cities .add")
    page.fill("#city-name", "Alfa")
    expect(page.locator("#login-kind")).to_have_value("facebook")
    page.select_option("#login-kind", label="Google")
    page.fill("#login-name", "Second")
    page.fill("#login-name", "First")  # known: the kind comes along
    page.fill("#city-nation", "123")
    page.select_option("#copy", label="Bravo (#123)")
    page.click("#ask-yes")
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    expect(page.locator("#cities button")).to_have_count(3)
    name("Alfa", "124")
    page.locator("#cities button", has_text="Bravo").click()  # asks first
    page.click("#ask-no")
    expect(page.locator("#city-name")).to_have_value("Alfa")
    page.locator("#cities button", has_text="Bravo").click()
    page.click("#ask-yes")
    page.click("#account-open")
    page.click("#key-new")
    expect(page.locator("#secret")).to_be_visible()
    key = page.inner_text("#secret-value")
    page.click("#secret-close")
    shot("3-account")
    page.click("#account-close")
    got = post("/bot/cities", token=key, origin="")[1]["cities"]
    assert [c["name"] for c in got] == ["Alfa", "Bravo"]
    # changes from the window of the bot: seen here by itself, and not undone by saving something else here
    bot = lambda changes: post("/bot/city", {"id": got[1]["id"], "age": 0, "changes": changes}, key, origin="")
    assert bot({"task.heal": [False, True]}) == (200, {"kept": []})
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    expect(section("Overview").get_by_label("Heal wounded troops")).to_be_checked()
    section("Overview").get_by_label("Collect uranium").check()
    assert bot({"task.heal": [True, False], "monsters.armies": [1, 3]}) == (200, {"kept": []})
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")  # not saved here yet: stays on screen
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    expect(section("Overview").get_by_label("Heal wounded troops")).not_to_be_checked()
    expect(section("Overview").get_by_label("Collect uranium")).to_be_checked()
    expect(section("Monsters").get_by_label("Armies at the same time")).to_have_value("3")
    # how often: empty until it is known, and it can be made empty again
    often = section("Gathering").get_by_label("Runs every")
    expect(often).to_have_value(""), expect(often).to_have_attribute("placeholder", "10")
    often.fill("2000"), often.blur()
    expect(often).to_have_value("1440")
    often.fill(""), often.blur()
    expect(often).to_have_value("")
    often.fill("25")
    battle = section("World battle").get_by_label("Next battle")
    expect(battle.locator("option")).to_have_count(3)
    battle.select_option(index=1)
    day = battle.locator("option:checked").inner_text()
    assert day.startswith("Sunday"), day
    section("World battle").get_by_label("End at").fill("23")
    shot("battle")
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    expect(section("World battle").get_by_label("Next battle").locator("option")).to_have_count(2)
    expect(section("World battle").get_by_label("Next battle").locator("option:checked")).to_have_text(day)
    kept = next(c["config"] for c in post("/me", token=page.evaluate("localStorage.getItem('aoo-token')"))[1]["cities"] if c["id"] == got[1]["id"])
    assert kept["gather"]["interval"] == 25 and kept["world_battle"]["until"] == 23 and kept["world_battle"]["hours_before"] is None and kept["world_battle"]["week"] in (0, 1)
    section("Overview").get_by_label("Collect uranium").uncheck()
    section("Monsters").get_by_label("Armies at the same time").fill("1")
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    # no subscription yet: the bot does nothing here
    assert [(c["paid"], c["paused"], "config" in c) for c in got] == [(False, -1, False)] * 2
    expect(page.locator("#prices-rows tr")).to_have_text(["1 to 4€10€50", "5 to 9€8€40", "10 or more€7.50€37.50"])
    expect(page.locator("#due")).to_contain_text("only works on cities with a subscription")
    name("Bravo", "125")
    page.click("#due-go")
    expect(page.locator("#due")).to_be_hidden()
    expect(page.locator("#save")).to_be_hidden()
    page.click("text=€20 every month")
    page.click("#ask-no")  # not saved yet
    name("Bravo")
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    shot("7-due")
    section("Purchase")
    shot("7-subscribe")
    # which cities to pay for
    pick = lambda who: page.locator("#choose").get_by_label(who)
    pick("Alfa").click()
    expect(page.locator("#plan-buttons button").first).to_have_text("€10 every month")
    pick("Bravo").click()
    expect(page.locator("#plan-buttons")).to_have_text("Choose at least one city.")
    pick("Alfa").click()
    pick("Bravo").click()
    expect(pick("Bravo")).to_be_checked()
    expect(page.locator("#plan-buttons button").first).to_have_text("€20 every month")
    page.click("text=€20 every month")
    expect(page.locator("#plan")).to_be_visible()  # back on the same tab
    expect(page.locator("#plan-text")).to_contain_text("for €20. Cities paid for: 2.")
    expect(page.locator("#prices")).to_be_hidden()
    expect(page.locator("#due")).to_be_hidden()
    assert page.url == PAGE + "/"
    shot("8-subscribed")
    # a third city: nothing happens there until it is paid for
    page.click("#cities .add")
    page.fill("#city-name", "Third")
    page.fill("#city-nation", "123")
    page.click("#save")
    expect(page.locator("#say")).to_contain_text("not paid for yet")
    expect(page.locator("#plan-more")).to_contain_text("not paid for: Third.")
    expect(page.locator("#cities [aria-current]")).to_contain_text("not paid")
    expect(page.locator("#due")).to_contain_text("not paid for: Third.")
    shot("8-third-city")
    page.click("#due-go")
    page.click("text=Pay for these cities")
    expect(page.locator("#ask-text")).to_contain_text("Pay €10 now for the time until")
    expect(page.locator("#ask-text")).to_contain_text("costs €30 for 3 cities")
    if SHOTS:
        page.screenshot(path=SHOTS / "8-price.png")
    page.click("#ask-no")
    # not for the third one after all: nothing to pay, and there the pause switch is on and stuck
    pick("Third").click()
    expect(page.locator("#plan-more")).to_be_hidden()
    expect(page.locator("#plan-text")).to_contain_text("for €20. Cities paid for: 2.")
    section("Overview")
    expect(page.locator("#due")).to_be_hidden()
    expect(page.locator("#pause-on")).to_be_checked()
    expect(page.locator("#pause-on")).to_be_disabled()
    expect(page.locator("#pause-text")).to_contain_text("no payment for this city")
    shot("8-not-chosen")
    page.click("#pause-buy")
    # another city instead of the first
    pick("Alfa").click()
    expect(page.locator("#ask-text")).to_contain_text("Stop paying for Alfa?")
    page.click("#ask-no")
    expect(pick("Alfa")).to_be_checked()
    pick("Alfa").click()
    page.click("#ask-yes")
    expect(page.locator("#plan-text")).to_contain_text("for €10. Cities paid for: 2.")
    pick("Third").click()
    expect(page.locator("#plan-text")).to_contain_text("for €20. Cities paid for: 2.")
    assert [c["paid"] for c in post("/bot/cities", token=key, origin="")[1]["cities"]] == [False, True, True]
    shot("8-chosen")
    pick("Alfa").click()
    page.click("text=Pay for these cities")
    page.click("#ask-yes")
    expect(page.locator("#plan-more")).to_be_hidden()
    expect(page.locator("#plan-text")).to_contain_text("for €30. Cities paid for: 3.")
    section("City details")
    page.click("#remove")
    expect(page.locator("#ask-text")).to_contain_text("You get no money back")
    page.click("#ask-yes")
    expect(page.locator("#plan-text")).to_contain_text("for €20. Cities paid for: 3.")
    section("Purchase")
    page.click("text=Cancel subscription")
    page.click("#ask-yes")
    expect(page.locator("#plan-text")).to_contain_text("ends on")
    page.click("text=Keep my subscription")
    expect(page.locator("#plan-text")).to_contain_text("renews on")
    page.click("text=Card and invoices")
    expect(page).to_have_title("Card")
    page.go_back()
    page.locator("#cities button", has_text="Bravo").click()
    got = post("/bot/cities", token=key, origin="")[1]["cities"]
    for c in got:
        assert c["login"] == {"kind": "facebook", "name": "First"}
        s = c["config"]
        assert c["nation"] == 123 and s["gather"]["resources"] == ["steel", "food", "mineral", "ore"] and s["gather"]["min_level"] == 3, s
        assert (s["monsters"]["min_level"], s["monsters"]["max_level"]) == (9, 20) and "monsters" in s["tasks"]
        assert s["v"] == 4 and "daily_login" in s["tasks"]
        assert s["event_pause"] == {"elite_wars": False, "doom_arena": False, "doom_day": 7, "doom_at": 840, "doom_minutes": 60,
                                    "zombie_uprise": True, "zombie_day": 3, "zombie_at": 1230, "zombie_minutes": 90}, s["event_pause"]
        assert [b["name"] for b in s["recruit"]["buildings"]] == ["Camp 1", "Factory 1", "Factory 2", "Workshop 1", "Workshop 2"]
    if SHOTS:
        (SHOTS / "cities.json").write_text(json.dumps(got))
    # pause: with a time, then without
    assert got[1]["paused"] == 0 and got[1]["paid"]
    page.fill("#pause-hours", "2")
    page.fill("#pause-minutes", "30")
    page.click("#pause .switch")
    expect(page.locator("#pause-text")).to_contain_text("Paused until")
    expect(page.locator("#cities [aria-current]")).to_contain_text("paused")
    paused = lambda: post("/bot/cities", token=key, origin="")[1]["cities"][1]["paused"]
    assert abs(paused() - time.time() - 9000) < 10
    page.reload()
    expect(page.locator("#cities button", has_text="Bravo")).to_contain_text("paused")
    page.locator("#cities button", has_text="Bravo").click()
    page.click("#pause .switch")
    expect(page.locator("#pause-time")).to_be_visible()
    assert paused() == 0
    page.click("#pause .switch")
    expect(page.locator("#pause-text")).to_contain_text("until you switch the bot on")
    assert paused() == -1
    expect(page.locator("#pause-on")).to_be_checked()
    if SHOTS:
        page.wait_for_timeout(400)  # the switch slides
        page.screenshot(path=SHOTS / "6-paused.png")
    # a bot asks to be connected
    ask = lambda n: post("/bot/link", {"code": f"PAGE-000{n}", "secret": str(n) * 40}, origin="")
    claim = lambda n: post("/bot/link/claim", {"secret": str(n) * 40}, origin="")
    ask(1), ask(2)
    page.goto(PAGE + "/#link=page-0001")
    expect(page.locator("#link-code")).to_have_text("PAGE-0001")
    if SHOTS:
        page.screenshot(path=SHOTS / "9-link.png")
    page.click("#link-yes")
    expect(page.locator("#link-text")).to_contain_text("Connected")
    page.click("#link-close")
    assert claim(1)[1]["status"] == "ok" and page.url == PAGE + "/"
    page.goto(PAGE + "/#link=PAGE-0001")
    expect(page.locator("#link-text")).to_contain_text("used already")
    expect(page.locator("#link-yes")).to_be_hidden()
    page.click("#link-close")
    page.reload()
    page.click("#account-open")
    expect(page.locator("#computers-text")).to_contain_text("1 computer")
    page.click("#unlink")
    page.click("#ask-yes")
    expect(page.locator("#computers")).to_be_hidden()
    # warnings on Telegram
    page.click("#telegram-start")
    link = page.locator("#telegram-open")
    expect(link).to_be_visible()
    expect(page.locator("#telegram-hand")).to_contain_text("@fake_bot")
    if SHOTS:
        page.screenshot(path=SHOTS / "13-telegram-code.png")
    shot("11-telegram")
    chat(page.inner_text("#telegram-code"))
    expect(page.locator("#telegram-text")).to_contain_text("is connected", timeout=10000)
    expect(page.locator("#telegram-silent")).to_be_checked()
    page.click("#telegram-test")
    expect(page.locator("#telegram-say")).to_contain_text("Sent")
    page.click("#telegram-events-row")
    expect(page.locator("#telegram-say")).to_have_text("Saved.")
    page.click("#telegram-silent-row")
    expect(page.locator("#telegram-say")).to_have_text("Saved.")
    if SHOTS:
        page.locator("#telegram").scroll_into_view_if_needed()
        page.screenshot(path=SHOTS / "12-telegram-on.png")
    page.reload()
    page.click("#account-open")
    expect(page.locator("#telegram-silent")).not_to_be_checked()
    page.click("#commands summary")
    expect(page.locator("#commands-list dt")).to_have_count(12)
    expect(page.locator("#commands-list")).to_contain_text("puts up a Peace Shield")
    if SHOTS:
        page.locator("#commands").scroll_into_view_if_needed()
        page.screenshot(path=SHOTS / "14-commands.png")
    page.click("#commands summary")
    page.click("#telegram-stop")
    expect(page.locator("#telegram-start")).to_be_visible()
    page.click("#account-close")
    # a free account sees what a new player sees, but cannot pay
    page.set_extra_http_headers({"CF-Connecting-IP": "10.0.0.8"})  # so many calls in a minute
    sql("UPDATE account SET admin = 1 WHERE name_key = 'tester'")
    page.reload()
    expect(page.locator("#due")).to_be_hidden()
    expect(section("Purchase")).to_contain_text("Your account is free")
    expect(page.locator("#prices")).to_contain_text("€7.50")
    expect(page.locator("#plan-buttons button")).to_have_text(["€20 every month", "€100 every 6 months"])
    assert page.locator("#plan :is(button, input):enabled:visible").count() == 0
    shot("11-free")
    sql("UPDATE account SET admin = 0 WHERE name_key = 'tester'")
    page.reload()
    # phone, in every language
    page.set_extra_http_headers({"CF-Connecting-IP": "10.0.0.7"})  # as from another place: so many calls in a minute
    page.set_viewport_size({"width": 360, "height": 780})
    for lang, save in (("de", "Speichern"), ("fr", "Enregistrer"), ("nl", "Opslaan"), ("it", "Salva"), ("es", "Guardar"), ("en", "Save")):
        page.select_option("#lang", lang)
        expect(page.locator("#save")).to_have_text(save)
        for tab in ("Troops", "City details", "Purchase", "Advice", "Overview"):
            section(tab)
            shot(f"lang-{lang}-{tab[:4]}")
        page.click("#account-open")
        assert page.evaluate("(a => a.scrollWidth <= a.clientWidth)(document.getElementById('account'))"), f"account is too wide in {lang}"
        if SHOTS:
            page.screenshot(path=SHOTS / f"lang-{lang}-account.png")
        page.click("#account-close")
    # the account keeps the language, a new visitor gets that of the browser
    page.select_option("#lang", "nl")
    expect(page.locator("#save")).to_have_text("Opslaan")
    page.wait_for_load_state("networkidle")
    page.evaluate("localStorage.removeItem('aoo-lang')")
    page.reload()
    expect(page.locator("#save")).to_have_text("Opslaan")
    page.select_option("#lang", "en")
    page.wait_for_load_state("networkidle")
    for wish, title in (("fr-BE", "Se connecter"), ("pt-PT", "Log in")):
        other = browser.new_page(locale=wish)
        other.goto(PAGE)
        expect(other.locator("#enter-go")).to_have_text(title)
        other.close()
    page.set_extra_http_headers({"CF-Connecting-IP": "10.0.0.6"})  # too many calls for one place
    # in the dark
    page.emulate_media(color_scheme="dark")
    section("Overview")
    shot("4-phone")
    # log out, forgotten password, remove everything
    page.set_extra_http_headers({"CF-Connecting-IP": "10.0.1.1"})  # as from another place: so many calls in a minute
    page.click("#account-open")
    page.click("#logout")
    expect(page.locator("#enter")).to_be_visible()
    shot("5-phone-login")
    page.goto(PAGE + "/#link=PAGE-0002")  # waits until after the login
    page.click('[data-mode="recover"]')
    page.fill("#user", "tester")
    page.fill("#code", code)
    page.fill("#pass", "another password")
    page.click("#enter-go")
    expect(page.locator("#secret")).to_be_visible()
    page.click("#secret-close")
    expect(page.locator("#link-code")).to_have_text("PAGE-0002")
    if SHOTS:
        page.screenshot(path=SHOTS / "10-link-phone.png")
    page.click("#link-no")
    expect(page.locator("#link-text")).to_contain_text("Not connected")
    page.click("#link-close")
    assert claim(2)[0] == 410
    page.click("#account-open")
    page.fill("#gone", "a long password")
    page.click("#delete-form button")
    page.click("#ask-yes")
    expect(page.locator("#account-say")).to_contain_text("not your current password")
    page.fill("#gone", "another password")
    page.click("#delete-form button")
    page.click("#ask-yes")
    expect(page.locator("#enter")).to_be_visible()
    assert post("/bot/cities", token=key, origin="")[0] == 401
    assert not errors, errors
    browser.close()


STATE = tempfile.mkdtemp()
if SHOTS:
    SHOTS.mkdir(parents=True, exist_ok=True)
subprocess.run([*WRANGLER, "d1", "migrations", "apply", "aoo-cities", "--local", "--persist-to", STATE], cwd=ROOT / "service", check=True, capture_output=True)
subprocess.run(["node", ROOT / "tests" / "words.mjs"], check=True)
subprocess.run(["node", ROOT / "tests" / "advice.mjs"], check=True)
fake_stripe.start()
fake_telegram.start()
log = open(Path(STATE) / "service.log", "w+")
dev = subprocess.Popen([*WRANGLER, "dev", "--port", "8787", "--persist-to", STATE, "--var", "STRIPE_KEY:sk_test_fake",
                        "--var", f"STRIPE_API:http://localhost:{fake_stripe.PORT}",
                        "--var", f"TELEGRAM_TOKEN:{fake_telegram.TOKEN}", "--var", f"TELEGRAM_API:http://localhost:{fake_telegram.PORT}", "--test-scheduled"], cwd=ROOT / "service",
                       stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
try:
    for _ in range(60):
        try:
            urllib.request.urlopen(SERVICE, timeout=2)
            break
        except OSError:
            time.sleep(1)
    with sync_playwright() as p:
        page_test(p)
        help_test(p)
    service_test()
    world_test()
    address = "10.0.0.3"
    link_test()
    setup_test()
    address = "10.0.0.4"
    warning_test()
    command_test()
    address = "10.0.0.2"
    pay_test()
    places_test()
    tries_test()
    print("All good")
except BaseException:
    log.seek(0)
    print(log.read()[-3000:])
    raise
finally:
    os.killpg(dev.pid, signal.SIGTERM)
    dev.wait()
    shutil.rmtree(STATE, ignore_errors=True)
