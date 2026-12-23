#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

if [[ "$(id -u)" -eq 0 ]]; then
  echo "[ERROR] Do not run PIXEL FIGHTS server as root. Run as your normal Ubuntu user." >&2
  exit 1
fi

PID_FILE="$ROOT_DIR/.pixel-fights-server.pid"
if [[ -f "$PID_FILE" ]]; then
  EXISTING_PID=$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pid||'')}catch{}" "$PID_FILE")
  if [[ -n "$EXISTING_PID" ]] && kill -0 "$EXISTING_PID" 2>/dev/null; then
    echo "[WARN] PIXEL FIGHTS LAN Server is already running (PID $EXISTING_PID)."
    echo "Run ./scripts/server-status.sh for details or ./scripts/stop-server.sh to stop it."
    exit 1
  else
    rm -f "$PID_FILE"
  fi
fi

if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
  echo "[INFO] Installing local dependencies..."
  npm ci || npm install
fi

if [[ ! -d "$ROOT_DIR/dist-client" || ! -f "$ROOT_DIR/dist-server/server/index.js" ]]; then
  echo "[INFO] Building PIXEL FIGHTS client, admin UI, and LAN server..."
  npm run build
fi

exec node dist-server/server/index.js "$@"
