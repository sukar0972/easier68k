#!/usr/bin/env bash
# Usage: test/bombadil/run.sh [time-limit] [extra bombadil args...]
# Builds the app without Clerk, serves it, and runs the Bombadil spec against /app/.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
work=${BOMBADIL_WORK:-$(mktemp -d)}
port=${BOMBADIL_PORT:-41900}
limit=${1:-2m}; shift || true
cd "$root"
# Bombadil looks for Chrome/Chromium on PATH; fall back to Playwright's Chromium.
if ! command -v chromium >/dev/null && ! command -v google-chrome >/dev/null && ! command -v chromium-browser >/dev/null; then
  chrome=$(node -e "import('@playwright/test').then(m => console.log(m.chromium.executablePath()))")
  mkdir -p "$work/bin" && ln -sf "$chrome" "$work/bin/chromium" && export PATH="$work/bin:$PATH"
fi
VITE_CLERK_PUBLISHABLE_KEY= npx vite build --logLevel error --outDir "$work/dist" --emptyOutDir
(cd "$work" && PORT=$port exec node "$root/server.js") & server=$!
trap 'kill $server 2>/dev/null' EXIT
for _ in $(seq 50); do curl -sf "http://127.0.0.1:$port/app/" >/dev/null && break; sleep 0.1; done
npx bombadil browser test --headless --no-sandbox --time-limit "$limit" --exit-on-violation \
  --output-path "$work/trace" --output-path-overwrite "$@" \
  "http://127.0.0.1:$port/app/" test/bombadil/ide.spec.ts
