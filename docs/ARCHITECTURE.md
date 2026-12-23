# Architecture — PIXEL FIGHTS (v1.0.0 LAN Edition)

## Design Goals & Technology Selection

| Layer | Technology | Rationale |
| --- | --- | --- |
| Shared Core | TypeScript (ES2022, pure functions/classes) | Single deterministic combat engine runs identically in browser Single/Local/Training, authoritative Node.js LAN Server, and Replay Player. |
| Rendering | HTML5 Canvas 2D (`480×270` virtual resolution, `imageSmoothingEnabled = false`) | Zero heavy engine overhead (~125 KB total JS bundle), crisp nearest-neighbor pixel art, shared seamlessly by 1/2/4-canvas Admin Spectator views without WebGL context loss. |
| Local Server | Node.js 22 native `http` + `ws` | Only **1 runtime npm dependency** (`ws`). Keeps idle memory ~75–83 MB RSS and 4-match CPU under 8%. |
| Build Tooling | Vite 6 + TypeScript (`tsc`) | Separates Public GitHub Pages bundle (`dist-pages/`, excluding `admin/`) from LAN Edition bundle (`dist-client/` + `dist-server/`). |
| Audio | Web Audio API procedural 16-bit SFX synth | Instant playback, zero copyrighted audio files, zero network fetches, zero background music. |
| QR Code | Self-contained ISO/IEC 18004 TypeScript encoder | 100% offline SVG (Admin UI) and Unicode half-block QR (Terminal). |

## Repository Layout

```text
Pixel_Fights_Game/
├── index.html                  # Client entry point (root for both LAN & GitHub Pages)
├── shared/
│   ├── types/                  # Core contracts: MatchState, FighterState, ReplayData, Diagnostics
│   ├── characters/             # 6 balanced fighter definitions + frame data + validation
│   ├── arenas/                 # 4 arena definitions + weather/lighting metadata
│   ├── combat-engine/          # Deterministic 60Hz fixed-timestep engine, Mulberry32 PRNG, input bitmask
│   ├── ai/                     # Fair 4-tier local AI with delayed visual observation
│   ├── protocol/               # Strict WebSocket schemas, parser, XSS sanitization
│   └── replay/                 # Delta-input ReplayRecorder, ReplayPlayer, determinism verifier
├── client/
│   ├── i18n/                   # English, Arabic (RTL), French translations
│   ├── audio/                  # Web Audio API 16-bit arcade SFX (no music)
│   ├── renderer/               # Async asset cache + 480x270 FightRenderer
│   ├── input/                  # Customizable Keyboard P1/P2, focus-loss guard, Gamepad, Multi-touch
│   ├── network/                # Auto-derived ws:// LAN client with reconnect & ping tracking
│   └── ui/                     # Complete arcade SPA controller & screens
├── admin/                      # Loopback-only Administration Center, Live Spectator & Replay Player
├── server/                     # Separated LanServer (0.0.0.0:8080) & AdminServer (127.0.0.1:8081)
├── public/assets/              # Baked offline pixel-art PNG sprites, portraits, arenas, icons
├── scripts/                    # start-server.sh, stop-server.sh, server-status.sh
├── tools/                      # Art pipeline, sprite baker, load benchmark, Playwright verifier
├── tests/                      # Vitest combat, character, AI, replay, network, admin, security suites
└── docs/                       # Engineering documentation & verified screenshots
```

## Simulation & Network Separation

- **Simulation Tick Rate:** Fixed **60 Hz** (`16.67 ms` step) using integer tick counters and seeded PRNG (`Mulberry32`).
- **Network Snapshot Rate:** **30 Hz** (every 2 ticks, plus immediate broadcast on combat events) over WebSocket using compact bitmask inputs from clients (`11 bits` packed in an integer).
- **Rendering Frame Rate:** Browser `requestAnimationFrame` (up to 60 FPS on full canvas; automatically throttled to 30 FPS in 2-up spectator and 20 FPS in 2×2 spectator grid; paused when tab is hidden).

## Future Evolution Path: Remote Online Multiplayer (GM-07)

Remote Online Multiplayer is intentionally **out of scope for v1.0.0**, but the architecture was deliberately designed so it can be added without rewriting `shared/combat-engine` or `client/renderer`:

1. **Deterministic Core Ready for Rollback Netcode:** `CombatEngine` is already pure, zero-DOM, fixed-timestep (60 Hz), and uses compact bitmask inputs (`shared/combat-engine/input-mask.ts`) and state hashing (`computeStateHash()`). Adding GGPO-style rollback requires only adding a `serializeState() / restoreState()` ring buffer around `CombatEngine.state`.
2. **Transport Abstraction:** `client/network/lan-client.ts` consumes typed `ServerToClientMessage` frames and emits `ClientToServerMessage` inputs. An online transport adapter (`wss://` relay or WebRTC DataChannel) can implement the exact same interface.
3. **Matchmaking & Edge Server:** `server/room-manager.ts` has zero local-filesystem coupling except the optional `ReplayStore` dependency; it can be hosted behind TLS (`wss://`) with regional room pools when remote play is desired in a future v2.0 milestone.
