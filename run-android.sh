#!/data/data/com.termux/files/usr/bin/bash
# Launcher for Android (Termux). See README, section "اجرا روی گوشی اندروید".
# Uses the Chromium, Node.js and Playwright packages from the Termux repository
# (the Playwright 1.21 download used on Windows 7 does not run on Android).
set -e
cd "$(dirname "$0")"

if [ -z "$PREFIX" ] || ! command -v pkg >/dev/null 2>&1; then
  echo "این اسکریپت فقط داخل Termux روی اندروید کار می‌کند."
  echo "روی ویندوز از run.bat و روی لینوکس/مک از run.sh استفاده کن."
  exit 1
fi

need=0
[ -f "$PREFIX/lib/node_modules/playwright/package.json" ] || need=1
if ! command -v chromium-browser >/dev/null 2>&1 && ! command -v chromium >/dev/null 2>&1; then
  need=1
fi
if [ "$need" = "1" ]; then
  echo "در حال نصب Node.js، Chromium و Playwright از مخزن Termux (چند دقیقه، اینترنت لازم است)..."
  pkg update -y || true
  pkg install -y x11-repo
  pkg update -y || true
  pkg install -y playwright
fi

# Point the project at Termux's Playwright (newer version, knows about Android)
# instead of the Playwright 1.21 pinned for Windows 7.
mkdir -p node_modules
if [ ! -L node_modules/playwright ]; then
  rm -rf node_modules/playwright
  ln -s "$PREFIX/lib/node_modules/playwright" node_modules/playwright
fi

CHROME="$(command -v chromium-browser || command -v chromium || true)"
if [ -z "$CHROME" ]; then
  echo "Chromium پیدا نشد. این را اجرا کن و دوباره امتحان کن: pkg install x11-repo chromium"
  exit 1
fi

export BF_ANDROID=1
export BF_CHROMIUM="$CHROME"
export PLAYWRIGHT_BROWSERS_PATH=0
export BF_HEADLESS="${BF_HEADLESS:-1}"

if [ "$BF_HEADLESS" = "0" ] && [ -z "$DISPLAY" ]; then
  echo "حالت با پنجره انتخاب شده ولی DISPLAY خالی است. اول Termux:X11 را اجرا کن:"
  echo "  termux-x11 :0 -ac &"
  echo "  DISPLAY=:0 BF_HEADLESS=0 ./run-android.sh"
  exit 1
fi

exec node src/cli.mjs "$@"
