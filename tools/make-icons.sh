#!/usr/bin/env bash
# Regenerates app/icons/*.png from app/dev/icon.html (the game's own fencer renderer).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for s in 512 192 180; do
  OUT="$ROOT/app/icons/icon-$s.png"
  SIZE="$s,$s" "$ROOT/tools/shot.sh" "app/dev/icon.html?size=$s" "$OUT"
done
