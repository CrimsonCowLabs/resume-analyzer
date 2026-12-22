#!/usr/bin/env bash
# Builds the outage notifier's image, starts it with its compose.yaml on a free
# port, and runs the tests tagged @containers. Those also run the example proxy
# configuration in Caddy. Removes everything it started.
#
# Set IMAGE_TAG to choose the image's tag, and KEEP_IMAGE=1 to keep the image.
set -euo pipefail
cd "$(dirname "$0")/.."

project="resume-analyzer-notifier-test-$$"
export IMAGE_TAG="${IMAGE_TAG:-$project}"
export LISTEN_ADDRESS=127.0.0.1 LISTEN_PORT=0
# Made-up settings, enough to start. The app's address is the notifier's own, so
# a check always gets an answer and never leads to an email.
export APP_ADDRESS=http://127.0.0.1:3001 RESEND_API_KEY=made-up
export EMAIL_FROM=alerts@example.com ALERT_TO=maintainer@example.com
compose=(docker compose --file notifier/compose.yaml --project-name "$project" --env-file /dev/null)

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then "${compose[@]}" logs || true; fi
  "${compose[@]}" down --volumes --timeout 5 || true
  if [ -z "${KEEP_IMAGE:-}" ]; then
    docker image rm "ghcr.io/crimsoncowlabs/resume-analyzer-notifier:$IMAGE_TAG" || true
  fi
  exit "$status"
}
trap cleanup EXIT

"${compose[@]}" up --build --detach --wait --wait-timeout 60

# Its record must be writable by its own user and outlive its container.
state() { "${compose[@]}" exec -T notifier sh -c 'cat "$DATA_DIR/state.json"'; }
visit() { curl --silent --output /dev/null "http://$("${compose[@]}" port notifier 3001)"; }
test "$(state)" = "{}"
visit
before="$(state)"
[[ "$before" == *firstFailedAt* ]]
"${compose[@]}" up --detach --wait --wait-timeout 60 --force-recreate
test "$(state)" = "$before"

docker pull --quiet caddy:2.11.7-alpine
NOTIFIER_ORIGIN="http://$("${compose[@]}" port notifier 3001)" \
  npx playwright test --grep @containers
