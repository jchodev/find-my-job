#!/bin/sh
# Makes the ready-to-run Windows package. Run it on your Mac:  ./build-windows.sh
set -eu
cd "$(dirname "$0")"
NODE_DIR=${NODE_DIR:-../downloads-node/node}
OUT=${OUT:-../dist}
GUIDE=docs/find-my-job-guide.pdf

fail() { echo "$1" >&2; exit 1; }
[ -f "$NODE_DIR/node.exe" ] && [ -f "$NODE_DIR/LICENSE" ] ||
  fail "node.exe and LICENSE (from the Windows zip on nodejs.org) are needed in $NODE_DIR"
[ -f node_modules/unpdf/package.json ] || fail "PDF reading is not set up. Run ./start.sh once, then try again."
[ -f "$GUIDE" ] || fail "The guide is missing: $GUIDE"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
app="$tmp/app"
mkdir -p "$app/node" "$app/node_modules" "$OUT"

# Only these files go in. Your data folder is never copied.
cp start.bat server.mjs package.json README.md "$GUIDE" "$app/"
cp -R lib public "$app/"
cp -R node_modules/unpdf "$app/node_modules/"
cp "$NODE_DIR/node.exe" "$NODE_DIR/LICENSE" "$app/node/"

(cd "$app" && zip -q -r -X "$tmp/package.zip" . -x '*.DS_Store')
cp "$tmp/package.zip" "$OUT/find-my-job-windows.zip"
cp "$GUIDE" "$OUT/"
echo "Ready: $OUT/find-my-job-windows.zip"
echo "Send it together with $OUT/find-my-job-guide.pdf"
