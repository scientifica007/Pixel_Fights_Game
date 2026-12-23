# Security & Privacy — PIXEL FIGHTS (v1.0.0 LAN Edition)

## Security Boundaries

1. **Dual-Listener Isolation:**
   - **LAN Game Server** (`0.0.0.0:8080` or `--host <LAN_IP>`) serves **only** the public game client and `/ws` gameplay socket. Any request to `/admin*`, `/api*`, `/replays*`, or path traversal (`..`) receives HTTP `403 Forbidden`.
   - **Administration Center** (`127.0.0.1:8081`) is bound **exclusively to the loopback interface** (`127.0.0.1`). Devices on the Wi-Fi LAN cannot establish a TCP connection to port `8081`.
2. **Defense-in-Depth on Loopback Admin Server:**
   - Verifies `req.socket.remoteAddress` is loopback (`127.0.0.1`, `::1`, or `::ffff:127.0.0.1`).
   - Enforces strict `Host` header validation (`127.0.0.1:8081` or `localhost:8081`) to block DNS rebinding.
   - Enforces `Origin` header validation to block cross-site requests from external web pages.
   - Injects a fresh per-launch 48-hex-char cryptographic `X-Admin-Token` into the loopback HTML page, required for every mutating REST action (`POST`/`DELETE`) and for upgrading `/admin-ws`.
3. **Authoritative Server & Input Hardening:**
   - Clients only send compact 11-bit input masks (`{ type: 'input', seq, mask }`). Clients can never set HP, damage, meter, or match winners.
   - WebSocket payloads are capped at `8 KB` (`1009 Message Too Big` on violation).
   - Per-client token-bucket rate limiter caps floods at `180 messages/sec`.
   - Player nicknames and room names are sanitized (`shared/protocol/messages.ts`) and HTML-escaped on render to prevent XSS/HTML injection.
   - Spectator WebSocket connections (`/admin-ws`) accept only `subscribe` messages and ignore any combat input attempts.
4. **Least-Privilege Execution:**
   - Both `scripts/start-server.sh` and `server/index.ts` refuse to start as `root`.
   - No UPnP, no port forwarding, no public tunnels, and no automatic Ubuntu boot service installed.

## Privacy Guarantees

- Zero user accounts, zero emails, zero passwords, zero ads, zero external analytics/telemetry.
- Live Spectator Mode reconstructs matches solely from in-game simulation coordinates and states — never capturing camera, microphone, or device screen contents.
- Players in the LAN Lobby see an explicit notice stating that the local LAN host administrator can view active matches.
- Diagnostic JSON exports remain strictly local on the user's device and exclude credentials, tokens, and personal files.
