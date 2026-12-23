# PIXEL FIGHTS — Clash of Champions (v1.0.0 — LAN Edition)

An original, family-friendly 2D Pixel Art arcade fighting game built for **offline-first local Wi-Fi multiplayer** across phones and computers, alongside a **Public Web Edition** hosted on GitHub Pages.

- **Public Web Edition (Play Online):** https://scientifica007.github.io/Pixel_Fights_Game/
- **Repository:** https://github.com/scientifica007/Pixel_Fights_Game

---

## Features

- **6 Original Fighters:** `ATLAS` (Iron Guardian), `KAGE` (Silent Shadow), `ZEPHYR` (Storm Walker), `IGNIS` (Flame Warrior), `AEGIS` (The Fortress), and `FENRIR` (Wild Challenger) — each with distinct sprites, 20 animation states, stats, frame data, lore, and signature Special Ability.
- **4 Atmospheric Pixel-Art Arenas:** Neon City, Desert Fortress, Ancient Forest, and Frozen Summit with parallax motion, dynamic weather particles, and impact effects.
- **Tactical 60 Hz Deterministic Combat Engine:** Light, Kick, Heavy, Special attacks, Block, Golden Perfect Parry, Dodge with cooldown, Dash, Input Buffering, Combo Scaling, Anti-Stunlock Knockdown, Wakeup Invulnerability, Hit-Stop, and Best-of-3 rounds.
- **Game Modes:**
  - **Single Player** vs 4-tier local AI (`Easy`, `Normal`, `Hard`, `Expert`) — zero internet required.
  - **Local Versus (2P)** on the same computer (shared keyboard or gamepads).
  - **Training Mode** with Hitbox/Hurtbox overlay and Dummy behavior (`Stand`, `Auto-Block`, `Sparring CPU`).
  - **LAN Multiplayer** (LAN Edition): Phone vs Phone, Computer vs Computer, Phone vs Computer, multiple simultaneous isolated rooms.
  - **Live Spectator & Multi-Match View** (LAN Edition Admin Center): Watch 1, 2, or 4 live matches simultaneously from the host computer without affecting gameplay.
- **Match Replays & Diagnostics:** Lightweight gzipped input-log replays with deterministic checkpoint verification, playback controls (`Play/Pause/Restart/0.5x/1x/2x`), and JSON diagnostics export.
- **Localized UI:** English, **العربية (full RTL)**, and Français.
- **16-bit Arcade SFX:** Procedural Web Audio API sound effects with volume/mute controls and **no background music**.
- **Zero External Runtime Dependencies:** No accounts, no ads, no cloud databases, no CDNs, and no internet needed during LAN play.

---

## Playing the Public Web Edition

Open **https://scientifica007.github.io/Pixel_Fights_Game/** in any modern browser on desktop or mobile.

The Public Web Edition supports Single Player, Local Versus (2P on desktop), Training Mode, Character/Arena Selection, Settings, How to Play, and offline PWA caching after initial load. LAN Multiplayer and the Administration Center are intentionally excluded from the public web build.

---

## Running the Local LAN Server (Ubuntu / Linux)

### 1. Prerequisites
- **Node.js 20+** (tested on Node.js 22 LTS) and `npm`.
- Do **not** run the server as `root`.

### 2. Clone & Install
```bash
git clone https://github.com/scientifica007/Pixel_Fights_Game.git
cd Pixel_Fights_Game
npm ci
npm run build
```

### 3. Start the LAN Server (One Command)
```bash
./scripts/start-server.sh
```

The terminal displays:
- Detected local Wi-Fi IP address and **Game URL** (for example `http://192.168.1.15:8080`)
- **Administration URL** (`http://127.0.0.1:8081`, bound strictly to loopback)
- A scannable **QR Code** directly in the terminal

Optional flags:
```bash
./scripts/start-server.sh --port 8080 --admin-port 8081 --max-players 16 --max-rooms 8
./scripts/start-server.sh --host 192.168.1.15   # Bind to a specific home Wi-Fi interface
./scripts/start-server.sh --no-replays          # Disable match recording at startup
```

### 4. Connect Phones & Computers on Home Wi-Fi
1. Ensure every phone/computer is connected to the **same home Wi-Fi router** (internet access is **not** required).
2. Scan the QR code shown in the terminal (or Admin Dashboard) or enter the Game URL (e.g. `http://192.168.1.15:8080`) in the browser.
3. Choose **LAN Multiplayer**, enter a nickname, create or join a room, pick a fighter, and mark **Ready!**.

> **Firewall Note (Ubuntu UFW):** If phones on your Wi-Fi cannot open port `8080`, allow LAN-only traffic on port `8080` without exposing port `8081`:
> ```bash
> sudo ufw allow from 192.168.0.0/16 to any port 8080 proto tcp
> ```
> Never open port `8081` or forward ports on your router.

### 5. Open the Administration Center & Live Spectator
On the host computer only, open:
```text
http://127.0.0.1:8081
```
From the Administration Center you can:
- View server health (CPU, RAM, Tick time, Event Loop Delay, traffic, logs) and scan-ready QR code.
- Watch active matches live in **1 Full View**, **2 Side-by-Side**, or **4 Grid (2×2)**.
- Manage players, close rooms, terminate matches, adjust max players, or pause new joins.
- Play back, export, or delete recorded match replays.
- Export server diagnostics JSON or initiate a safe shutdown.

### 6. Check Status & Stop Safely
```bash
./scripts/server-status.sh
./scripts/stop-server.sh
```
Or press `Ctrl+C` in the server terminal or click **Safe Shutdown** in the Administration Center.

---

## Controls Summary

| Action | Player 1 (Keyboard) | Player 2 (Keyboard) | Mobile Touch |
| --- | --- | --- | --- |
| Move Left / Right | `A` / `D` | `←` / `→` | Left D-Pad `◀` / `▶` |
| Jump / Crouch | `W` / `S` | `↑` / `↓` | Left D-Pad `▲` / `▼` |
| Light / Kick / Heavy | `F` / `C` / `G` | `J` / `M` / `K` | Right `L` / `K` / `H` |
| Special Attack | `H` | `L` | Right `SP` |
| Block / Perfect Parry | `R` | `I` | Right `BLK` |
| Dash / Dodge | `E` / `Q` | `U` / `O` | Right `DG` |

All keyboard controls can be customized and reset in **Settings**. Standard USB/Bluetooth Gamepads are also supported via the browser Gamepad API.

---

## Documentation Index

- [Architecture & Future Online Roadmap](docs/ARCHITECTURE.md)
- [Game Design, Fighters & Frame Data](docs/GAME_DESIGN.md)
- [LAN Server, Protocol & Replay Format](docs/LAN_AND_ADMIN.md)
- [Security & Privacy Model](docs/SECURITY.md)
- [Performance & Test Report](docs/PERFORMANCE_AND_TESTS.md)
- [Changelog](CHANGELOG.md)
- [Third-Party Licenses](THIRD_PARTY_LICENSES.md)

---

## Reporting Issues

Export a diagnostics JSON file from **Settings → Export Diagnostics JSON** (client) or **Admin Center → Export Diagnostics JSON** (server) and open an issue at https://github.com/scientifica007/Pixel_Fights_Game/issues. Diagnostic files never include secrets, passwords, or unrelated personal files.
