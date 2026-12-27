"""Pays on the live app with Stripe's test card, cancels and keeps the subscription, then removes the account.
Works only while the service has a Stripe TEST key. Started by hand: workflow "Try a payment".
Prints no page text: the log of this repository is public."""
import re, secrets, sys
from datetime import datetime, timezone
from playwright.sync_api import sync_playwright

SITE = 'https://aoo-cities.getallenstraat.workers.dev'
NAME, PASS = 'pay-' + secrets.token_hex(6), secrets.token_hex(12)


def register(page):
    page.goto(SITE)
    page.click('[data-mode=register]')
    page.fill('#user', NAME); page.fill('#pass', PASS); page.click('#enter-go')
    page.click('#secret-close')
    page.wait_for_selector('#plan:visible')


def methods(page):
    """The ways to pay that the payment page offers."""
    try:
        page.wait_for_selector('#cardNumber, [data-testid$="-accordion-item"], [data-testid$="-accordion-item-button"], [name=payment-method-accordion-item-title]', state='attached', timeout=20000)
    except Exception:
        for f in page.frames:
            print('Frame', f.url.split('#')[0].split('?')[0], f.evaluate('''() => [...document.querySelectorAll('input, button, select, [data-testid], [role=alert]')]
                .map(e => [e.tagName, e.id, e.name, e.type, e.dataset.testid, e.getAttribute('data-value')].filter(Boolean).join(' ')).slice(0, 50)'''))
        raise
    page.wait_for_timeout(3000)
    ids = page.eval_on_selector_all('[data-testid]', 'es => es.map(e => e.dataset.testid)')
    return sorted({m[1] for i in ids if (m := re.match(r'([a-z_]+)-(?:accordion-item|tab)', i))}) or ['card (only)']


def checkout(page, button):
    page.click(f'#plan-buttons >> text={button}')
    page.wait_for_url(re.compile(r'https://checkout\.stripe\.com/.*'), timeout=45000)
    found = methods(page)
    text = page.inner_text('body')
    print(button, '| ways to pay:', ', '.join(found), '| in euro:', '€' in text, '| Bancontact named:', 'bancontact' in text.lower())


def pay(page):
    card = page.locator('[data-testid=card-accordion-item-button]')
    if card.count() and not page.locator('#cardNumber').is_visible():
        card.first.click(force=True)
    for field, value in {'#email': 'test@example.com', '#cardNumber': '4242424242424242', '#cardExpiry': '12 / 34', '#cardCvc': '123',
                         '#billingName': 'Test Player'}.items():
        if page.locator(field).count():
            page.locator(field).press_sequentially(value, delay=40)
    if page.locator('#billingCountry').count():
        page.select_option('#billingCountry', 'BE')
    box = page.locator('#enableStripePass')
    if box.count() and box.is_checked():
        box.uncheck(force=True)
    page.click('[data-testid=hosted-payment-submit-button]')
    try:
        page.wait_for_url(SITE + '/**', timeout=60000)
    except Exception:
        print('Not paid. Field errors:', page.locator('.FieldError').all_inner_texts(),
              '| robot check:', any('hcaptcha' in f.url for f in page.frames))
        raise SystemExit(1)


def plan(page, words):
    page.wait_for_function('w => document.getElementById("plan-text").textContent.includes(w)', arg=words, timeout=30000)
    text = page.inner_text('#plan-text')
    print('App says:', text)
    return text


def days(text):
    end = datetime.strptime(re.search(r'on (\w+ \d+, \d{4})', text)[1], '%B %d, %Y').replace(tzinfo=timezone.utc)
    return (end - datetime.now(timezone.utc)).days


with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(locale='en-US')
    page.set_default_timeout(30000)
    made = False
    try:
        register(page); made = True
        checkout(page, 'every 6 months')
        page.goto(SITE); page.wait_for_selector('#plan:visible')
        checkout(page, 'every month')
        pay(page)
        assert 26 <= days(plan(page, 'renews on')) <= 31
        page.click('text=Cancel subscription'); page.click('#ask-yes')
        assert 26 <= days(plan(page, 'ends on')) <= 31
        page.click('text=Keep my subscription')
        plan(page, 'renews on')
        page.click('text=Card and invoices')
        page.wait_for_url(re.compile(r'https://billing\.stripe\.com/.*'), timeout=45000)
        print('The page with the card and invoices opens.')
        print('All good')
    finally:
        if made:  # ends the subscription too
            page.goto(SITE); page.click('#account-open'); page.fill('#gone', PASS)
            page.locator('#gone').press('Enter'); page.click('#ask-yes')
            page.wait_for_selector('#enter:visible'); print('Test account removed.')
        browser.close()
