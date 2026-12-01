#!/bin/sh
# WARNING: injects a demo event and then resets ALL simulation statuses/events.
set -eu
BASE="${SOCNO_API_URL:-http://localhost:1880/api/socno}"
if ! command -v curl >/dev/null 2>&1; then echo 'curl is required'; exit 1; fi
printf 'Health: '
curl --fail --silent --show-error "$BASE/health"
printf '\nInitial state (first 800 characters):\n'
curl --fail --silent --show-error "$BASE/state" | cut -c1-800
printf '\nInject cable event:\n'
curl --fail --silent --show-error -X POST "$BASE/events" \
  -H 'Content-Type: application/json' \
  -d '{"type":"CableCut","target":"https://www.w3id.org/SOCNO#Sim_Cable_C1"}'
printf '\nReset simulation:\n'
curl --fail --silent --show-error -X POST "$BASE/reset" -H 'Content-Type: application/json' -d '{}'
printf '\n'
