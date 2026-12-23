# Changelog

## v1.0.0 — LAN Edition (2026-12-23)

### Added
- **Original 16-bit Pixel Art Fighting Game:** 6 original fighters (`ATLAS`, `KAGE`, `ZEPHYR`, `IGNIS`, `AEGIS`, `FENRIR`) with baked 68-frame sprite sheets (20 animation states each), custom pixel-art portraits, and 4 atmospheric pixel-art arenas (`Neon City`, `Desert Fortress`, `Ancient Forest`, `Frozen Summit`).
- **Deterministic 60 Hz Combat Engine:** Horizontal movement, jumping, crouching, dashing, light/kick/heavy/special attacks, blocking, Golden Perfect Parry, dodge with cooldown, input buffering, combo damage scaling, anti-stunlock knockdown, wakeup invulnerability, projectiles, and Best-of-3 rounds.
- **Game Modes:** Single Player with 4-tier local AI (`Easy`, `Normal`, `Hard`, `Expert`), Local Versus (2P), Training Mode (Hitboxes + Dummy modes), LAN Multiplayer, Live Spectator Mode, and 2×2 Multi-Match Spectator Grid.
- **Authoritative LAN Server:** Lightweight Node.js + `ws` server with auto LAN IP discovery, offline QR code (Terminal & Admin UI), multiple simultaneous isolated matches, reconnect grace window, rate limiting, and one-command Ubuntu launcher scripts (`start-server.sh`, `stop-server.sh`, `server-status.sh`).
- **Loopback-Only Administration Center (`127.0.0.1:8081`):** Live metrics, player/room/match management, Live Spectator, Multi-Match view, gzipped Replay recording/playback/verification, and JSON diagnostics export.
- **Localization & Accessibility:** English, Arabic (full RTL), and French; customizable keyboard controls, Gamepad API support, multi-touch mobile landscape controls, Reduced Motion option, procedural Web Audio SFX (no background music).
- **CI & Public Web Edition:** GitHub Actions CI + GitHub Pages deployment excluding Admin Center.
