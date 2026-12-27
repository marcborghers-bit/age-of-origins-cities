# City planner

A page where players log in, add their Age of Origins cities and choose what the bot does in each one. The bot reads those settings and its owner picks the cities it works on. The bot itself is not in this repository.

- **Page:** `public/`, plain HTML, CSS and JavaScript without a build step.
- **Service:** `service/`, a Cloudflare Worker with a D1 database in the EU. It serves the page too: https://aoo-cities.getallenstraat.workers.dev/
- **Settings:** `public/schema.js` lists every setting. The page draws its form from it and the service checks with it. The bot has its own list (`bot/online.py` in the bot's repository): change both.

## What is stored

User name, cities (name, nation number) and their settings. No e-mail address and no game login. The browser turns the password into a key (PBKDF2) and sends only that key; the service keeps a salted hash of it. Recovery codes, login tokens and bot keys are kept as hashes too.

## Putting it online

Each change on `main` goes to Cloudflare after the test passes (`.github/workflows/online.yml`), if these secrets are set under Settings > Secrets and variables > Actions: `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit and D1 Edit). Without them nothing changes online.

The page was on GitHub Pages first. While this repository is public, `moved/` sends the old links on.

A pause (`city.paused`) works at once and is not part of the settings. Change the database only with a new file in `service/migrations/`.

## Who sees all cities

A bot key gives the cities of its own account. The key of an admin gives those of everybody. To make an account admin, in the Cloudflare dashboard under D1 > aoo-cities > Console:

    UPDATE account SET admin = 1 WHERE name_key = 'user name in lower case';

## Testing

    pip install playwright && playwright install chromium
    python3 tests/test_app.py    # needs Node.js too; runs the service on this computer
