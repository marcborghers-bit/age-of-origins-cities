#!/bin/bash
# Checks the service that is online with an account of its own, which it removes again.
set -euo pipefail
S=https://aoo-cities.getallenstraat.workers.dev; T=; PASS=$(openssl rand -hex 32)
send() { curl -sS --fail-with-body --retry 5 --retry-delay 5 -X POST -H "Origin: $S" -H 'Content-Type: application/json' -H "Authorization: Bearer $T" -d "$2" "$S$1"; }
curl -sS --fail-with-body "$S/" | grep "<title>City Watch" > /dev/null # not -q: that stops reading too early for curl
T=$(send /register "{\"name\":\"check-$(openssl rand -hex 6)\",\"pass\":\"$PASS\"}" | jq -er .token)
trap 'send /account/delete "{\"pass\":\"$PASS\"}" > /dev/null' EXIT
send /city '{"name":"Check","nation":1,"config":{"tasks":["gather"]}}' | jq -e '.config.tasks == ["gather"]' > /dev/null
ID=$(send /me '{}' | jq -er '.cities[0].id')
send /city/pause "{\"id\":\"$ID\",\"minutes\":null}" | jq -e '.paused == -1' > /dev/null
send /lang '{"lang":"nl"}' > /dev/null && send /me '{}' | jq -e '.lang == "nl"' > /dev/null
curl -sS --fail-with-body "$S/help" | cmp - "$(dirname "$0")/../public/help.html"
for f in app.js help.js help-words.js lang.js schema.js style.css words.js words-more.js world.js; do curl -sS --fail-with-body "$S/$f" | cmp - "$(dirname "$0")/../public/$f"; done
KEY=$(send /key '{}' | jq -er .key)
# the world scan: saved on the page, read by the bot
send /world '{"nation":1,"config":{"alliances":["ABC"],"tops":{"20":5},"max_level":38},"updated":""}' | jq -e '.config.alliances == ["ABC"] and .config.max_level == 38' > /dev/null
send /world/found '{"nation":1}' | jq -e '.rows == []' > /dev/null
curl -sS --fail-with-body -X POST -H "Authorization: Bearer $KEY" "$S/bot/cities" | jq -e '.worlds[0].config.tops == {"20":5}' > /dev/null
curl -sS --fail-with-body -X POST -H "Authorization: Bearer $KEY" "$S/bot/cities" | jq -e '.all == false and (.cities | length) == 1' > /dev/null
curl -sS --fail-with-body -X POST -H "Authorization: Bearer $KEY" -d "{\"id\":\"$ID\",\"age\":0,\"changes\":{\"task.heal\":[false,true]}}" "$S/bot/city" | jq -e '.kept == []' > /dev/null
send /me '{}' | jq -e '.cities[0].config.tasks == ["heal", "gather"]' > /dev/null
# connecting a computer with a code
CODE="$(openssl rand -hex 2 | tr a-f A-F)-$(openssl rand -hex 2 | tr a-f A-F)"; SECRET=$(openssl rand -hex 32)
bot() { curl -sS --fail-with-body --retry 5 --retry-delay 5 -X POST -H "Authorization: Bearer ${3:-}" -d "$2" "$S$1"; }
bot /bot/link "{\"code\":\"$CODE\",\"secret\":\"$SECRET\"}" > /dev/null
bot /bot/link/claim "{\"secret\":\"$SECRET\"}" | jq -e '.status == "waiting"' > /dev/null
send /link "{\"code\":\"$CODE\",\"allow\":true}" > /dev/null
LINKED=$(bot /bot/link/claim "{\"secret\":\"$SECRET\"}" | jq -er .key)
bot /bot/cities '{}' "$LINKED" | jq -e '(.cities | length) == 1' > /dev/null
bot /bot/version '{}' "$LINKED" | jq -e 'type == "object"' > /dev/null
bot /bot/status '{"problem":""}' "$LINKED" | jq -e 'type == "object"' > /dev/null
# the program for Windows: published or not, without a login
curl -sS --fail-with-body "$S/setup" | jq -r '"Installer on the page: " + (.version // "none")'
# Telegram knows the token and accepts the webhook
send /telegram/start '{}' | jq -er 'select(.url | startswith("https://t.me/")) | "Telegram \(.bot), last delivery error: " + (.trouble | if . == "" then "none" else . end)'
echo "The service works."
