#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node.js 12-13 on Windows 7 (13.14.0 x64: https://nodejs.org/dist/v13.14.0/node-v13.14.0-x64.msi) or a newer version on Linux/macOS, then run again."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm install
fi

if [ ! -f .setup-done-121 ]; then
  echo "Downloading the browser (Chromium 101, a few minutes)..."
  node node_modules/playwright/cli.js install chromium
  echo done > .setup-done-121
fi

node src/cli.mjs
