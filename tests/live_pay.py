"""Pays on the live app with Stripe's test card or test bank (card or bancontact), cancels and keeps the subscription, then removes the account.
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
    page.click('[data-tab=Purchase]')


def add(page, name):
    page.click('#cities .add')
    page.fill('#city-name', name); page.fill('#city-nation', '1'); page.click('#save')
    page.wait_for_function('n => document.querySelector("#cities [aria-current]")?.textContent.includes(n)', arg=name)


def more(page):
    """Pays for the cities without a place; gives the price that was shown."""
    page.click('[data-tab=Purchase]')
    page.click('text=Pay for these cities')
    page.wait_for_selector('#ask-yes:visible')
    price = page.inner_text('#ask-yes')
    print('Asks:', page.inner_text('#ask-text'))
    page.click('#ask-yes')
    try:
        page.wait_for_selector('#plan-more', state='hidden')
    except Exception:
        print('Not paid. Said:', page.inner_text('#plan-error'), '| now at', page.url.split('?')[0][:40])
        raise SystemExit(1)
    return price


def invoices(page):
    page.click('[data-tab=Purchase]')
    page.click('text=Card and invoices')
    page.wait_for_url(re.compile(r'https://billing\.stripe\.com/.*'), timeout=45000)
    page.wait_for_timeout(5000)
    text = page.inner_text('body')
    print('Amounts on the page with the invoices:', re.findall(r'€\s?[\d.,]+', text))
    return text.lower()


def frame(page, selector):
    """The frame of the payment page that holds this field."""
    for _ in range(60):
        for f in page.frames:
            if f.locator(selector).count():
                return f
        page.wait_for_timeout(500)
    for f in page.frames:
        print('Frame', f.url.split('?')[0].split('#')[0][:60], '| fields:', f.eval_on_selector_all('input, select, button', 'es => es.map(e => e.id || e.dataset.testid || e.type).slice(0, 30)'))
    print('Text:', ' / '.join(page.inner_text('body').split('\n'))[:300])
    raise SystemExit('Not on the payment page: ' + selector)


# Stripe serves two layouts of its payment page: the fields of each
NUMBER, EMAIL, OWNER = '#payment-numberInput, #cardNumber', '#linkAuthentication-emailInput, #email', '#payment-nameInput, #billingName'
EXPIRY, CVC, COUNTRY = '#payment-expiryInput, #cardExpiry', '#payment-cvcInput, #cardCvc', '#payment-countryInput, #billingCountry'
LINK, SUBMIT = '#payment-linkOptInInput, #enableStripePass', '[data-testid=payment-form-submit-button], [data-testid=hosted-payment-submit-button]'


def checkout(page, button):
    page.click('[data-tab=Purchase]')
    page.click(f'#plan-buttons >> text={button}')
    page.wait_for_url(re.compile(r'https://checkout\.stripe\.com/.*'), timeout=45000)
    frame(page, NUMBER); page.wait_for_timeout(2000)
    # outside the euro countries Stripe offers another currency too, and Bancontact only shows in euros
    euro = [e for f in page.frames for e in [f.locator('#currency-eur').or_(f.get_by_role('button', name=re.compile(r'\bEUR\b'))).first] if e.count()]
    if euro:
        euro[0].evaluate('e => e.click()'); page.wait_for_timeout(4000)
    form, text = frame(page, NUMBER).inner_text('body').lower(), page.inner_text('body')
    assert 'City Watch' in text, 'another name'
    print(button, '| amounts:', re.findall(r'[€$]\s?[\d.,]+', text)[:4], '| choice of currency:', bool(euro),
          '| offered:', [w for w in ('card', 'bancontact', 'sepa', 'paypal', 'klarna') if re.search(rf'^{w}$', form, re.M)])
    assert re.search(r'€\s?' + re.search(r'\d+', button)[0] + r'\.00', text), 'another amount'


def pay(page, way='card'):
    f = frame(page, NUMBER)
    if way != 'card':
        button = f.locator(f'[data-testid={way}-accordion-item-button]')
        if button.count():
            button.first.evaluate('e => e.click()')
        else:
            f.get_by_text(re.compile(f'^{way}$', re.I)).first.click()
        page.wait_for_timeout(2000)
        print('Fields for', way + ':', f.eval_on_selector_all('input, select', 'es => es.filter(e => e.offsetParent).map(e => e.id)'))
    values = {EMAIL: 'test@example.com', OWNER: 'Test Player'}
    if way == 'card':
        f.select_option(COUNTRY, 'BE')
        box = f.locator(LINK)
        if box.count() and box.first.is_checked():
            box.first.uncheck(force=True)
        values |= {NUMBER: '4242424242424242', EXPIRY: '1234', CVC: '123'}
    for field, value in values.items():
        for x in f.locator(field).all():
            if x.is_visible() and x.is_editable():
                x.press_sequentially(value, delay=40)
    f.click(SUBMIT)
    try:
        if way != 'card':  # Stripe's stand-in for the bank
            page.get_by_text(re.compile('authorize test payment', re.I)).first.click(timeout=30000)
        page.wait_for_url(SITE + '/**', timeout=40000)
    except Exception:
        print('Not paid. Now at', page.url.split('?')[0].split('#')[0][:60], '| said:',
              [t for g in page.frames for t in g.locator('[role=alert], .Error, .p-FieldError, .FieldError').all_inner_texts() if t][:5])
        raise SystemExit(1)


def plan(page, words):
    try:
        page.wait_for_function('w => document.getElementById("plan-text").textContent.includes(w)', arg=words, timeout=30000)
    except Exception:
        for wait in (0, 40, 60):  # direct debit is slower: does it change by itself?
            page.wait_for_timeout(wait * 1000); page.goto(SITE); page.click('[data-tab=Purchase]')
            print(f'Not "{words}". After {wait} more seconds the app says:', page.text_content('#plan-text'))
        raise SystemExit(1)
    text = page.text_content('#plan-text')
    print('App says:', text)
    return text


def days(text):
    end = datetime.strptime(re.search(r'on (\w+ \d+, \d{4})', text)[1], '%B %d, %Y').replace(tzinfo=timezone.utc)
    return (end - datetime.now(timezone.utc)).days


def by_card(page):
    add(page, 'One'); add(page, 'Two')
    checkout(page, '€100 every 6 months')
    page.goto(SITE); page.click('[data-tab=Purchase]')
    checkout(page, '€20 every month')
    pay(page)
    assert 26 <= days(plan(page, 'renews on')) <= 31
    page.click('[data-tab=Purchase]'); page.click('text=Cancel subscription'); page.click('#ask-yes')
    assert 26 <= days(plan(page, 'ends on')) <= 31
    page.click('text=Keep my subscription')
    plan(page, 'renews on')
    add(page, 'Three')
    page.click('[data-tab=Purchase]')
    three = page.locator('#choose').get_by_label('Three')
    three.click(); page.wait_for_selector('#plan-more', state='hidden')  # not this one
    three.click(); page.wait_for_selector('#plan-more:visible')
    assert more(page) in ('Pay €10', 'Pay €9.99')
    plan(page, '€30. Cities paid for: 3')
    page.click('[data-tab="City details"]'); page.click('#remove'); page.click('#ask-yes')
    plan(page, '€20. Cities paid for: 3')  # no money back, the place stays
    add(page, 'Four'); plan(page, '€30. Cities paid for: 3')
    page.click('[data-tab="City details"]'); page.click('#remove'); page.click('#ask-yes'); plan(page, '€20. Cities paid for: 3')
    add(page, 'Five'); add(page, 'Six')
    assert more(page) in ('Pay €10', 'Pay €9.99')  # one more than was paid for, not two
    plan(page, '€40. Cities paid for: 4')
    invoices(page)


def by_bancontact(page):
    add(page, 'One')
    checkout(page, '€10 every month')
    pay(page, 'bancontact')
    assert 26 <= days(plan(page, 'renews on')) <= 31
    add(page, 'Two')
    more(page)
    plan(page, '€20. Cities paid for: 2')
    text = invoices(page)
    print('Kept for the renewals:', [w for w in ('sepa', 'iban', 'bancontact', 'visa') if w in text])


with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(locale='en-US')
    page.set_default_timeout(30000)
    made = False
    try:
        register(page); made = True
        {'card': by_card, 'bancontact': by_bancontact}[sys.argv[1]](page)
        print('All good')
    finally:
        if made:  # ends the subscription too
            page.goto(SITE); page.click('#account-open'); page.fill('#gone', PASS)
            page.locator('#gone').press('Enter'); page.click('#ask-yes')
            page.wait_for_selector('#enter:visible'); print('Test account removed.')
        browser.close()
