#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PID_FILE="$ROOT_DIR/.pixel-fights-server.pid"

if [[ ! -f "$PID_FILE" ]]; then
  echo "PIXEL FIGHTS LAN Server Status: STOPPED"
  exit 1
fi

INFO=$(node -e "const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); console.log(d.pid, d.lanPort, d.adminPort);" "$PID_FILE" 2>/dev/null || true)
read -r PID LAN_PORT ADMIN_PORT <<< "$INFO"

if [[ -z "${PID:-}" ]] || ! kill -0 "$PID" 2>/dev/null; then
  echo "PIXEL FIGHTS LAN Server Status: STOPPED (stale PID file)"
  exit 1
fi

echo "PIXEL FIGHTS LAN Server Status: RUNNING (PID $PID)"
curl -fsS "http://127.0.0.1:${ADMIN_PORT}/api/status" | node -e "
  const d = JSON.parse(require('fs').readFileSync(0,'utf8'));
  console.log('  Version:           ', d.version);
  console.log('  Uptime:            ', d.metrics.uptimeSeconds + 's');
  console.log('  Game URL:          ', d.gameUrl);
  console.log('  Admin URL:         ', d.adminUrl);
  console.log('  Connected Players: ', d.counts.connectedPlayers + ' / ' + d.config.maxPlayers);
  console.log('  Active Rooms:      ', d.counts.availableRooms + ' / ' + d.config.maxRooms);
  console.log('  Active Matches:    ', d.counts.activeMatches);
  console.log('  CPU / RAM:         ', d.metrics.cpuPercent + '% / ' + d.metrics.ramRssMb + ' MB');
" || echo "  (Admin status endpoint unreachable on port ${ADMIN_PORT})"
