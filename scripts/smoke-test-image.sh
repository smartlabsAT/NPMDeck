#!/usr/bin/env bash
# Starts a built NPMDeck image and checks that it serves the app.
# Usage: scripts/smoke-test-image.sh <image>
set -euo pipefail

readonly IMAGE="${1:?Usage: $0 <image>}"
readonly CONTAINER_PORT=3000
readonly TIMEOUT_SECONDS=30
readonly REQUEST_TIMEOUT_SECONDS=5
readonly ROUTES=("/" "/proxy-hosts")

container_id="$(docker run -d -p "127.0.0.1::${CONTAINER_PORT}" "$IMAGE")"
trap 'docker rm -f "$container_id" >/dev/null' EXIT

fail() {
  echo "FAIL: $1" >&2
  docker logs "$container_id" >&2 || true
  exit 1
}

is_running() {
  [ "$(docker inspect -f '{{.State.Running}}' "$container_id")" = "true" ]
}

address="$(docker port "$container_id" "$CONTAINER_PORT" 2>/dev/null | head -n 1)" || true
[ -n "$address" ] || fail "container exited before publishing its port"

deadline=$((SECONDS + TIMEOUT_SECONDS))
for route in "${ROUTES[@]}"; do
  until curl -fsS -m "$REQUEST_TIMEOUT_SECONDS" -o /dev/null "http://${address}${route}" 2>/dev/null; do
    is_running || fail "container exited during startup"
    [ "$SECONDS" -lt "$deadline" ] || fail "${route} did not return 200 within ${TIMEOUT_SECONDS}s"
    sleep 1
  done
  echo "OK: ${route}"
done
