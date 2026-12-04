#!/usr/bin/env bash
# Usage: test/bombadil/run.sh [time-limit] [extra bombadil args...]
#
# Builds the app without Clerk into a fresh work directory, serves it on an
# ephemeral port, and runs the Bombadil spec against /app/.
#   BOMBADIL_WORK=dir       parent for per-run work directories (default: $TMPDIR or /tmp)
#   BOMBADIL_NO_SANDBOX=1   pass --no-sandbox to Chrome (containers, Ubuntu 24.04+ AppArmor)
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

VITE_CLERK_PUBLISHABLE_KEY= npx vite build --logLevel error --outDir "$work/dist" --emptyOutDir

# Serve this build only, on a port the OS picks; the server reports it once it is listening.
(cd "$work" && exec node --input-type=module -e "
  import { writeFileSync } from 'node:fs';
  import { createAppServer } from $(node -p 'JSON.stringify(process.argv[1])' "$root/server.js");
  const server = createAppServer();
  server.listen(0, '127.0.0.1', () => writeFileSync('port', String(server.address().port)));
" 2>"$work/server.log") &
server=$!
for _ in $(seq 100); do
  [ -s "$work/port" ] && break
  kill -0 "$server" 2>/dev/null || { echo "App server failed to start:" >&2; cat "$work/server.log" >&2; exit 1; }
  sleep 0.1
done
[ -s "$work/port" ] || { echo "App server did not report a port within 10 s" >&2; exit 1; }
port=$(cat "$work/port")

sandbox=()
if [ "${BOMBADIL_NO_SANDBOX:-}" = 1 ]; then sandbox=(--no-sandbox); fi

npx bombadil browser test --headless ${sandbox[@]+"${sandbox[@]}"} --time-limit "$limit" --exit-on-violation \
  --output-path "$work/trace" "$@" \
  "http://127.0.0.1:$port/app/" test/bombadil/ide.spec.ts
