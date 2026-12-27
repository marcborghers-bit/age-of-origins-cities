"""Whole route in a real browser, against the service on this computer (needs Node.js).

Usage: python3 tests/test_app.py [folder for screenshots]
"""
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

import fake_stripe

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
    # recovery code: works once
    assert post("/recover", {"name": "Rival", "pass": b, "code": "nope"})[1] == {"error": "code"}
    assert post("/recover", {"name": "Rival", "pass": b, "code": one["recovery"]})[0] == 200
    assert post("/me", token=t)[0] == 401 and post("/recover", {"name": "Rival", "pass": a, "code": one["recovery"]})[0] == 403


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
    assert (city()["paid"], city()["paused"]) == (False, -1) and not pay()["on"]
    assert post("/pay", {"plan": "free"}, t)[1] == {"error": "plan"}
    assert post("/pay/stop", {"stop": True}, t)[1] == {"error": "plan"} and post("/pay/card", token=t)[1] == {"error": "plan"}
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
    assert (city()["paid"], city()["paused"]) == (True, 0)
    assert abs(pay()["until"] - time.time() - 180 * 86400) < 60
    assert post("/pay", {"plan": "month"}, t)[1] == {"error": "paid"}
    assert len({p["lookup_key"] for p in fake.prices}) == len(fake.prices) == 2, fake.prices
    assert {(p["unit_amount"], p["recurring[interval_count]"], p["currency"]) for p in fake.prices} == {("1000", "1", "usd"), ("5000", "6", "usd")}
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


def tries_test():
    codes = [post("/login", {"name": "Rival", "pass": "c" * 64})[0] for _ in range(24)]
    assert codes[0] == 403 and codes[-1] == 429, codes


def sql(q):
    subprocess.run([*WRANGLER, "d1", "execute", "aoo-cities", "--local", "--persist-to", STATE, "--command", q], cwd=ROOT / "service", check=True, capture_output=True)


def page_test(p):
    browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"))
    page = browser.new_page(viewport={"width": 1100, "height": 800}, locale="en-GB")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "status of 40" not in m.text else None)

    def shot(name):
        if SHOTS:
            page.screenshot(path=SHOTS / f"{name}.png", full_page=True)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), f"{name} is too wide"

    def section(title):
        return page.locator(f'details[data-title="{title}"]')

    page.goto(PAGE)
    expect(page.locator("#enter")).to_be_visible()
    shot("1-login")
    page.click('[data-mode="register"]')
    page.fill("#user", "Tester")
    page.fill("#pass", "a long password")
    page.click("#enter-go")
    expect(page.locator("#secret")).to_be_visible()
    code = page.inner_text("#secret-value")
    page.click("#secret-close")
    # first city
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
    section("Monsters").locator("summary").click()
    section("Monsters").get_by_label("Attack monsters").check()
    section("Monsters").get_by_label("From level").fill("9")
    page.click("#save")
    expect(page.locator("#say")).to_contain_text("above the to level")
    section("Monsters").get_by_label("To level").fill("20")
    section("Troops").locator("summary").click()
    section("Troops").get_by_text("Add workshop").click()
    section("Troops").get_by_label("Remove Camp 1").click()
    expect(section("Troops").locator(".building")).to_have_count(5)
    shot("2-city")
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    page.reload()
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
    page.fill("#city-nation", "124")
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
    for c in got:
        assert c["login"] == {"kind": "facebook", "name": "First"}
        s = c["config"]
        assert c["nation"] == 123 and s["gather"]["resources"] == ["steel", "food", "mineral", "ore"] and s["gather"]["min_level"] == 3, s
        assert (s["monsters"]["min_level"], s["monsters"]["max_level"]) == (9, 20) and "monsters" in s["tasks"]
        assert [b["name"] for b in s["recruit"]["buildings"]] == ["Camp 1", "Factory 1", "Factory 2", "Workshop 1", "Workshop 2"]
    if SHOTS:
        (SHOTS / "cities.json").write_text(json.dumps(got))
    # no subscription yet: the bot does nothing here
    assert [(c["paid"], c["paused"]) for c in got] == [(False, -1)] * 2
    page.fill("#city-nation", "125")
    page.click("text=$10 every month")
    page.click("#ask-no")  # not saved yet
    page.fill("#city-nation", "123")
    page.click("#save")
    expect(page.locator("#say")).to_have_text("Saved")
    shot("7-subscribe")
    page.click("text=$10 every month")
    expect(page.locator("#plan-text")).to_contain_text("renews on")
    assert page.url == PAGE + "/"
    shot("8-subscribed")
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
    # phone, in the dark
    page.set_viewport_size({"width": 360, "height": 780})
    page.emulate_media(color_scheme="dark")
    section("Troops").locator("summary").click()
    shot("4-phone")
    # log out, forgotten password, remove everything
    page.click("#account-open")
    page.click("#logout")
    expect(page.locator("#enter")).to_be_visible()
    shot("5-phone-login")
    page.click('[data-mode="recover"]')
    page.fill("#user", "tester")
    page.fill("#code", code)
    page.fill("#pass", "another password")
    page.click("#enter-go")
    expect(page.locator("#secret")).to_be_visible()
    page.click("#secret-close")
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
fake_stripe.start()
log = open(Path(STATE) / "service.log", "w+")
dev = subprocess.Popen([*WRANGLER, "dev", "--port", "8787", "--persist-to", STATE, "--var", "STRIPE_KEY:sk_test_fake",
                        "--var", f"STRIPE_API:http://localhost:{fake_stripe.PORT}"], cwd=ROOT / "service",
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
    service_test()
    address = "10.0.0.2"
    pay_test()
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
