#!/usr/bin/env bash
# Builds the Docker image, starts it with compose.yaml on a free port, and runs
# the tests tagged @image against it. Then starts it again with a fake inbox, so
# that a test can sign in and upload. Removes everything it started.
#
# Set IMAGE_TAG to choose the image's tag, and KEEP_IMAGE=1 to keep the image.
set -euo pipefail
cd "$(dirname "$0")/.."

project="resume-analyzer-test-$$"
export IMAGE_TAG="${IMAGE_TAG:-$project}"
export LISTEN_ADDRESS=127.0.0.1 LISTEN_PORT=0
# Made-up settings, enough to start. No @image test signs in or sends email.
export PUBLIC_ORIGIN=http://localhost:3000
export AUTH_SECRET=a-secret-that-only-the-tests-use
export RESEND_API_KEY=made-up EMAIL_FROM=links@example.com
compose=(docker compose --project-name "$project" --env-file /dev/null)

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then "${compose[@]}" logs || true; fi
  "${compose[@]}" down --volumes --timeout 5 || true
  if [ -z "${KEEP_IMAGE:-}" ]; then
    docker image rm "ghcr.io/crimsoncowlabs/resume-analyzer:$IMAGE_TAG" || true
  fi
  exit "$status"
}
trap cleanup EXIT

"${compose[@]}" up --build --detach --wait --wait-timeout 60

# Data must be writable by the app's own user and outlive its container.
"${compose[@]}" exec -T app sh -c 'echo kept > "$DATA_DIR/volume-check"'
"${compose[@]}" up --detach --wait --wait-timeout 60 --force-recreate
test "$("${compose[@]}" exec -T app sh -c 'cat "$DATA_DIR/volume-check"')" = kept

address="$("${compose[@]}" port app 3000)"
APP_ORIGIN="http://localhost:${address##*:}" npx playwright test --grep @image

# Uploading needs a User, so this copy writes its email to files. Links in them
# need the real port, so choose it first.
LISTEN_PORT="$(node -e 'const s = require("node:net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')"
export LISTEN_PORT PUBLIC_ORIGIN="http://localhost:$LISTEN_PORT"
compose+=(--file compose.yaml --file tests/support/compose.yaml)
"${compose[@]}" up --detach --wait --wait-timeout 60
UPLOAD_CONTAINER="$("${compose[@]}" ps --quiet app)" APP_ORIGIN="$PUBLIC_ORIGIN" \
  npx playwright test --grep @upload-container
