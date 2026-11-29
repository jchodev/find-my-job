#!/bin/sh
# Starts find-my-job on a Mac (or Linux). On a Mac, double-click start.command.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed."
  echo "Install the LTS version (24 or newer) from https://nodejs.org, then double-click start.command again."
  exit 1
fi

version=$(node -v)
major=${version#v}
major=${major%%.*}
if [ "$major" -lt 24 ]; then
  echo "You have Node.js $version. Version 24 or newer is needed for PDF reading."
  echo "The app will still start. Word files and pasted text work."
fi

if [ ! -f node_modules/unpdf/package.json ]; then
  echo "Setting up PDF reading. This happens once and needs the internet."
  npm install --omit=dev --ignore-scripts --no-audit --no-fund ||
    echo "PDF setup failed. The app still works with Word files and pasted text."
fi

exec node server.mjs
