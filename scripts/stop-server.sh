#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PID_FILE="$ROOT_DIR/.pixel-fights-server.pid"

if [[ ! -f "$PID_FILE" ]]; then
  echo "PIXEL FIGHTS LAN Server is not running (no PID file found)."
  exit 0
fi

PID=$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pid||'')}catch{}" "$PID_FILE")
if [[ -z "$PID" ]] || ! kill -0 "$PID" 2>/dev/null; then
  echo "Stale PID file found; cleaning up."
  rm -f "$PID_FILE"
  exit 0
fi

echo "Stopping PIXEL FIGHTS LAN Server (PID $PID) safely..."
kill -SIGTERM "$PID"

for _ in $(seq 1 20); do
  if ! kill -0 "$PID" 2>/dev/null; then
    rm -f "$PID_FILE"
    echo "PIXEL FIGHTS LAN Server stopped cleanly."
    exit 0
  fi
  sleep 0.25
done

echo "Server did not exit in time; sending SIGKILL..."
kill -SIGKILL "$PID" 2>/dev/null || true
rm -f "$PID_FILE"
echo "Server terminated."
