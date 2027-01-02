# City Watch

A page where players log in, add their Age of Origins cities and choose what the bot does in each one. The bot reads those settings and its owner picks the cities it works on. The bot itself is not in this repository.

- **Page:** `public/`, plain HTML, CSS and JavaScript without a build step.
- **Service:** `service/`, a Cloudflare Worker with a D1 database in the EU. It serves the page too: https://aoo-cities.getallenstraat.workers.dev/
- **Settings:** `public/schema.js` lists every setting. The page draws its form from it and the service checks with it. The bot has its own list (`bot/online.py` in the bot's repository): change both.

## What is stored

User name, language, cities (name, nation number, the kind and a nickname of the login in the game), their settings and the counters of today. No game login. With Telegram connected also the number of that chat, and per bot key when the bot was last heard from. Commands from Telegram are kept for a day (which city, what, when). With payments on also the customer number at Stripe and until when was paid; the e-mail address and the card stay at Stripe. The browser turns the password into a key (PBKDF2) and sends only that key; the service keeps a salted hash of it. Recovery codes, login tokens and bot keys are kept as hashes too.

## Putting it online

Each change on `main` goes to Cloudflare after the test passes (`.github/workflows/online.yml`), if these secrets are set under Settings > Secrets and variables > Actions: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit, Workers KV Storage Edit and D1 Edit). Without them nothing changes online.

The page was on GitHub Pages first. While this repository is public, `moved/` sends the old links on.

A pause (`city.paused`) works at once and is not part of the settings. The bot's window can pause too (`POST /bot/pause`, only for cities of the key's own account).

The card Today shows how often the bot did what is limited per day (`COUNTERS` in `public/schema.js`). The bot sends that when it changes (`POST /bot/today`, only for cities of the key's own account); `city.today` keeps the last one.

The tab Advice (`public/advice.js`) tells what makes a city stronger: what to build next, from the levels of the buildings that the player fills in (`levels` in the settings), what raises the scores of the game's Strength Analysis (`strength`, also filled in by the player), which officers to use when, what the bot can do there, and good habits. The rules come from guides by players, named there with the date. The bot has the same in `bot/advice.py`; `tests/advice_cases.json` is the same file in both repositories.

How often a task runs and the times of the world battle can be `null`: not known yet. The page then shows them empty and the bot keeps its own value, and tells it once through `POST /bot/city`.

Change the database only with a new file in `service/migrations/`.

## Who sees all cities

A bot key gives the cities of its own account. The key of an admin gives those of everybody. To make an account admin, in the Cloudflare dashboard under D1 > aoo-cities > Console:

    UPDATE account SET admin = 1 WHERE name_key = 'user name in lower case';

## Connecting a bot

The bot shows a code and opens the page at `/#link=ABCD-1234`; its user allows it there and the bot picks up a key of its own (`POST /bot/link`, `POST /bot/link/claim`). Such a key gives the cities of that account only, also for an admin. A key made by hand still works. Each account keeps its 10 newest computers.

Updates of the bot are in the KV namespace `aoo-cities-releases`, for accounts with a subscription: write the zip as `file:<version>` first, then `release` = `{"version", "sha256", "size", "runtime"}`. Without `release` there is no update.

## Payments

`service/pay.js` sells subscriptions through Stripe: a price per city, every month or every 6 months, that goes down from 5 and from 10 cities for all cities of the player (`PLANS` in `public/schema.js`). They renew until the player cancels on the page. The bot gets cities that are not paid for as paused. Admins do not pay.

- **A city more:** the page asks first, with the price for the rest of the period; the bot starts there after the payment.
- **A city less:** no money back. The place stays paid until the renewal and can be used for another city; the renewal costs less.
- **Changing a price:** a change in `PLANS` makes a new price at Stripe. Subscriptions that run keep the old one, but the page would show the new amounts, so move them first.
- **On:** store a Stripe test key as the secret `STRIPE_KEY` of the Worker (Cloudflare dashboard: aoo-cities > Settings > Variables and Secrets, type Secret). Never put a key in this repository. Without the key nobody has to pay.
- **Only test mode:** `pays` refuses live keys. Before going live, change that, replace the test text on the page (`plan-test`), and empty the test data: `UPDATE account SET customer = NULL, sub = '{}', checked = 0;`
- The price, the product and the settings of Stripe's card page are made by themselves the first time.
- Bancontact pays the first time; Stripe collects the renewals by SEPA direct debit. Naming Bancontact needs the older Stripe version `NAMED`. If Stripe refuses, the payment page opens with what the Stripe account offers.
- `tests/live_pay.py` pays with test money on the live page: start the workflow "Try a payment" by hand.
- Stripe is asked when a player opens the page and at most once an hour for the bot. A subscription that is ended in the Stripe dashboard is noticed then. There is no webhook.

## Warnings on Telegram

`service/telegram.js` sends one message when a bot reports a problem it cannot solve (`POST /bot/status`, every 5 minutes) or is not heard from for 20 minutes (the cron trigger). When it is solved, that message is changed, without a new one. Paused cities, cities without a subscription and a bot that was stopped on purpose give no warning. Players connect under their account.

A bot also reports when a special event starts in the game (`POST /bot/event`, `EVENTS` in `service/telegram.js`): with `minutes` when it still has to start: one message per event and city, or per day for the events of a whole day, which come without a sound. Players can switch those off.

Players can also send commands there: `public/commands.js` has the list with the explanation in every language, for the page (Your account), `/help` and Telegram's own menu. `service/commands.js` carries them out, only for the cities of the account that the chat is connected to. `/pause`, `/resume`, `/settings`, `/on` and `/off` work here at once. `/shield`, `/switch`, `/status`, `/report` and `/screenshot` wait in the table `command` for the bot, which asks for them at `POST /bot/commands` (an answer comes as soon as there is one, or after 50 seconds) and gives the outcome at `POST /bot/command`. The cron trigger tells the player when no bot took a command. A version of the bot that does not ask for commands yet is recognised (`bot.hears`), and the player hears that.

- **On:** make a bot with @BotFather on Telegram and store its token as the secret `TELEGRAM_TOKEN` of the Worker (type Secret). Never put it in this repository. Without it the page does not offer warnings. The webhook is set each time a player connects.

## The program for Windows

`GET /download` gives the installer of the bot, without a login, and the page shows a button for it. It comes from the KV namespace `RELEASES`: the pieces `setup:<version>:0` and on (at most 25 MiB each), then `setup` = `{version, sha256, size, parts}`. Without `setup` there is no button and `/download` gives 404. The build of the bot, in its own repository, publishes it.

## Help

`/help` (`public/help.html`, `help.js`, `help-words.js`) explains the site and the bot to players, in every language. The tasks, commands and prices there come from the lists the site uses, so they stay right by themselves. The steps to install the program show only once it can be downloaded (`setup` in KV). Change `help-words.js` when the site or the bot starts to work differently.

## Languages

English, German, French, Dutch, Italian and Spanish. The page starts in the language of the browser; the choice is kept with the account and is also used for Telegram and the payment page. `public/words.js` has the texts of the page with the English one as key, `service/words.js` those on Telegram. Names from the game stay English, because the bot needs the game in English. `node tests/words.mjs` tells what is missing.

## Testing

    pip install playwright && playwright install chromium
    python3 tests/test_app.py    # needs Node.js too; runs the service on this computer
