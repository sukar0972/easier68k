#!/usr/bin/env bash
# Usage: test/bombadil/run.sh [time-limit] [extra bombadil args...]
#
# Builds the test app (fake Clerk, in-memory cloud API) into a fresh work directory,
# serves it on an ephemeral port (test/ide/serve.js), and runs the Bombadil spec against /app/.
#   BOMBADIL_WORK=dir       parent for per-run work directories (default: $TMPDIR or /tmp)
#   BOMBADIL_NO_SANDBOX=1   pass --no-sandbox to Chrome (containers, Ubuntu 24.04+ AppArmor)
#   BOMBADIL_START_TIMEOUT  seconds to wait for the build and server (default 60)
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
limit=${1:-2m}
if [ $# -gt 0 ]; then shift; fi

parent=${BOMBADIL_WORK:-${TMPDIR:-/tmp}}
mkdir -p "$parent"
parent=$(cd "$parent" && pwd)
work=$(mktemp -d "$parent/bombadil.XXXXXX")
server=""
cleanup() {
  status=$?
  if [ -n "$server" ] && kill -0 "$server" 2>/dev/null; then kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; fi
  rm -rf "$work/dist" "$work/bin" "$work/port"
  if [ "$status" -ne 0 ] && [ -f "$work/trace" ]; then echo "Bombadil trace kept at $work/trace" >&2; else rm -rf "$work"; fi
  exit "$status"
}
trap cleanup EXIT

cd "$root"

# Bombadil looks for Chrome/Chromium on PATH; fall back to Playwright's Chromium.
if ! command -v chromium >/dev/null && ! command -v google-chrome >/dev/null && ! command -v chromium-browser >/dev/null; then
  chrome=$(node -e "import('@playwright/test').then(m => console.log(m.chromium.executablePath()))")
  if [ ! -x "$chrome" ]; then
    echo "No Chrome found. Install one, or run: npx playwright install chromium" >&2
    exit 1
  fi
  mkdir -p "$work/bin" && ln -sf "$chrome" "$work/bin/chromium" && export PATH="$work/bin:$PATH"
fi

# Build the test app and serve it on a port the OS picks (shared with the drive CLI).
node test/ide/serve.js "$work" 2>"$work/server.log" &
server=$!
budget=${BOMBADIL_START_TIMEOUT:-60}
for _ in $(seq $((budget * 10))); do
  [ -s "$work/port" ] && break
  kill -0 "$server" 2>/dev/null || { echo "App server failed to start:" >&2; cat "$work/server.log" >&2; exit 1; }
  sleep 0.1
done
[ -s "$work/port" ] || { echo "App build and server did not start within ${budget} s:" >&2; cat "$work/server.log" >&2; exit 1; }
port=$(cat "$work/port")

sandbox=()
if [ "${BOMBADIL_NO_SANDBOX:-}" = 1 ]; then sandbox=(--no-sandbox); fi

npx bombadil browser test --headless ${sandbox[@]+"${sandbox[@]}"} --time-limit "$limit" --exit-on-violation \
  --output-path "$work/trace" "$@" \
  "http://127.0.0.1:$port/app/" test/bombadil/ide.spec.ts
