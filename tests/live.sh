#!/bin/bash
# Checks the service that is online with an account of its own, which it removes again.
set -euo pipefail
S=https://aoo-cities.getallenstraat.workers.dev; T=; PASS=$(openssl rand -hex 32)
send() { curl -sS --fail-with-body --retry 5 --retry-delay 5 -X POST -H "Origin: $S" -H 'Content-Type: application/json' -H "Authorization: Bearer $T" -d "$2" "$S$1"; }
curl -sS --fail-with-body "$S/" | grep -q "<title>City planner"
T=$(send /register "{\"name\":\"check-$(openssl rand -hex 6)\",\"pass\":\"$PASS\"}" | jq -er .token)
trap 'send /account/delete "{\"pass\":\"$PASS\"}" > /dev/null' EXIT
send /city '{"name":"Check","nation":1,"config":{"tasks":["gather"]}}' | jq -e '.config.tasks == ["gather"]' > /dev/null
ID=$(send /me '{}' | jq -er '.cities[0].id')
send /city/pause "{\"id\":\"$ID\",\"minutes\":null}" | jq -e '.paused == -1' > /dev/null
KEY=$(send /key '{}' | jq -er .key)
curl -sS --fail-with-body -X POST -H "Authorization: Bearer $KEY" "$S/bot/cities" | jq -e '.all == false and (.cities | length) == 1' > /dev/null
echo "The service works."
