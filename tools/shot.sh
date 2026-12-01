#!/usr/bin/env bash
# Usage: tools/shot.sh <path-relative-to-project-root[?query]> <out.png> [js-snippet]
# Serves the project root over http (ES modules don't load from file://),
# screenshots with headless Chrome at 1040x600 (override: SIZE=W,H, DPR=2), prints any "Uncaught" console line.
# js-snippet is appended to the URL as a hash (#js=<urlencoded>) for the page to read if it wants.
set -u
PAGE="${1:?page path}"; OUT="${2:?out png}"; JS="${3:-}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-8765}"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
SRV_PID=""
ours() { curl -sI "http://localhost:$PORT/" 2>/dev/null | grep -qi '^x-distance-game'; }
busy() { curl -s -o /dev/null "http://localhost:$PORT/"; }
if ! ours; then
  while busy; do PORT=$((PORT+1)); done  # port held by a foreign server: move on
  node "$ROOT/tools/serve.mjs" "$PORT" >/dev/null 2>&1 &
  SRV_PID=$!
  for _ in $(seq 1 30); do ours && break; sleep 0.1; done
fi
trap '[ -n "$SRV_PID" ] && kill "$SRV_PID" 2>/dev/null' EXIT
URL="http://localhost:$PORT/$PAGE"
[ -n "$JS" ] && URL="$URL#js=$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$JS")"
FLAGS=(--headless=new --disable-gpu --window-size="${SIZE:-1040,600}" --virtual-time-budget=400 --force-device-scale-factor="${DPR:-1}")
mkdir -p "$(dirname "$OUT")"
"$CHROME" "${FLAGS[@]}" --screenshot="$(cygpath -w "$OUT" 2>/dev/null || echo "$OUT")" "$URL" >/dev/null 2>&1
[ -f "$OUT" ] && echo "wrote $OUT" || echo "screenshot FAILED"
"$CHROME" "${FLAGS[@]}" --enable-logging=stderr --v=0 --dump-dom "$URL" 2>&1 >/dev/null | grep Uncaught
exit 0
