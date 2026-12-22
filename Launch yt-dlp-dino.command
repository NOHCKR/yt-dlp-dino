#!/bin/zsh
set -euo pipefail

# Ensure Homebrew binaries (node, yt-dlp, ffmpeg) are on PATH
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-3847}"
URL="http://127.0.0.1:${PORT}"

cd "$SCRIPT_DIR"

echo ""
echo "  🦖 YT-DLP DINO Launcher"
echo "  ───────────────────────────────────────"

# If already running, just open the browser
if curl -sf "${URL}/api/config" >/dev/null 2>&1; then
  echo "  Already running at ${URL}"
  echo "  Opening in your default browser..."
  open "$URL"
  sleep 1
  exit 0
fi

# Verify Node.js is installed
if ! command -v node >/dev/null 2>&1; then
  echo "  [!] Node.js not found. Install it with: brew install node"
  read -r "?Press Enter to close..."
  exit 1
fi

echo "  Starting local server at ${URL} ..."
echo "  Keep this window open while downloading (press Ctrl+C to stop)."
echo ""

# Open the browser once the server starts accepting connections
(
  for _ in {1..30}; do
    if curl -sf "${URL}/api/config" >/dev/null 2>&1; then
      open "$URL"
      exit 0
    fi
    sleep 0.2
  done
) &

exec node server.js
