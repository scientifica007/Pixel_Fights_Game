# LAN Server, Network Protocol, Administration & Replay Format

## 1. Local LAN Server Operation

Start with a single command:
```bash
./scripts/start-server.sh
```
Check status:
```bash
./scripts/server-status.sh
```
Stop safely:
```bash
./scripts/stop-server.sh
```

### Network Discovery
- `server/network-info.ts` enumerates active non-internal IPv4 interfaces, prioritizing private home LAN ranges (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`) on Wi-Fi/Ethernet adapters (`wl*`, `en*`, `eth*`) ahead of Docker/VPN bridges.
- When multiple interfaces exist, all detected LAN URLs are printed in the terminal and listed inside the Administration Center.
- An offline QR Code (ISO/IEC 18004) is rendered in both the Terminal (Unicode half-blocks) and the Admin Dashboard (SVG) so phones can connect with a single camera scan.

## 2. WebSocket Protocol (`/ws`)

Clients derive `ws://<window.location.host>/ws` automatically — never hardcoding `localhost`.

### Client → Server Messages (Max 8 KB, Rate-Limited 180 msg/s)
- `hello`: `{ type: 'hello', nickname, reconnectToken? }`
- `list_rooms`: `{ type: 'list_rooms' }`
- `create_room`: `{ type: 'create_room', roomName, arenaId, fighterId }`
- `join_room`: `{ type: 'join_room', roomId, fighterId }`
- `leave_room`: `{ type: 'leave_room' }`
- `select_fighter`: `{ type: 'select_fighter', fighterId }`
- `select_arena`: `{ type: 'select_arena', arenaId }` (Room host P1 only)
- `set_ready`: `{ type: 'set_ready', ready }`
- `input`: `{ type: 'input', seq, mask }` (11-bit bitmask of controls)
- `rematch`: `{ type: 'rematch' }`
- `ping`: `{ type: 'ping', clientTime }`

### Server → Client Messages
- `welcome`, `error`, `room_list`, `room_update`, `room_closed`, `match_start`, `match_state` (30 Hz authoritative snapshot), `match_end`, `pong`.

## 3. Administration Center (`http://127.0.0.1:8081`)

- Bound exclusively to `127.0.0.1`.
- REST API:
  - `GET /api/status` — live server metrics, QR SVG, players, rooms, matches, recent logs
  - `GET /api/diagnostics` — full JSON server diagnostic bundle
  - `GET /api/replays`, `GET /api/replays/:id`, `DELETE /api/replays/:id`
  - `POST /api/rooms/:id/close`, `POST /api/matches/:id/terminate`, `POST /api/players/:id/kick`
  - `POST /api/config` — update `maxPlayers`, `maxRooms`, `acceptingPlayers`, `recordingEnabled`
  - `POST /api/shutdown` — graceful shutdown
- Admin Live Spectator WebSocket (`/admin-ws?token=<ephemeral>`):
  - Subscribe to up to 4 active room IDs (`{ type: 'subscribe', roomIds }`).
  - Receives authoritative `spectator_state` frames; cannot inject gameplay inputs.
  - Supports **1 Full View** (60 FPS), **2 Side-by-Side** (30 FPS), and **4 Grid 2×2** (20 FPS), pausing rendering when the tab is hidden.

## 4. Replay Format (`replays/*.json.gz`)

Replays are stored as gzipped JSON files with automatic retention (up to 50 files / 50 MB max).

```json
{
  "formatVersion": "1.0",
  "engineVersion": "1.0.0",
  "recordedAt": "2026-12-23T02:20:00.000Z",
  "matchId": "m_example_1",
  "config": { "matchId": "...", "seed": 123456, "arenaId": "neon_city", "fighters": ["atlas", "kage"], "nicknames": ["P1", "P2"], "roundTimeSeconds": 60, "roundsToWin": 2 },
  "durationTicks": 1840,
  "inputs": [{ "tick": 130, "slot": 0, "mask": 2 }],
  "checkpoints": [{ "tick": 60, "round": 1, "phase": "intro", "hp": [1180, 920], "x": [150, 330], "hash": "a1b2c3d4" }],
  "events": [],
  "roundResults": [],
  "winnerSlot": 0,
  "endReason": "ko"
}
```

### Version Compatibility & Determinism
- `shared/replay/replay.ts` validates schema integrity, handles corrupted files cleanly, warns if `engineVersion` differs from the current engine, and verifies every 60-tick FNV-1a state checkpoint hash via `verifyReplayDeterminism()`.
- Replays from the same `engineVersion` are **tested and verified deterministic** across both natural K.O./timeout endings and externally terminated matches.
