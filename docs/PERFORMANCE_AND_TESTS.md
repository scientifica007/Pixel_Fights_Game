# Performance & Test Report — PIXEL FIGHTS v1.0.0

## 1. Automated Test Suite Results (`npm test`)

Executed with **Vitest v2.1.9** on Node.js v22.23.5 (Ubuntu Linux AMD64):

| Test Suite | Tests | Result | Scope |
| --- | ---: | --- | --- |
| `tests/combat.test.ts` | 9 | PASS | Movement, stage bounds, gravity/jump, single-hit guard, damage calc, block chip, Perfect Parry, dodge invulnerability, all 6 specials & projectiles, knockdown/wakeup invuln, Best-of-3, timeout & draw |
| `tests/characters-ai.test.ts` | 5 | PASS | 6 distinct fighters, invalid config rejection, all 20 baked animations in `sprites.json`, all 4 AI tiers completing matches without loops, Expert AI demonstrably outperforming Easy AI & blocking |
| `tests/replay.test.ts` | 2 | PASS | Recording, gzipped persistence, 100% deterministic checkpoint hash match, playback/restart, corrupted replay rejection |
| `tests/network-admin-security.test.ts` | 4 | PASS | XSS nickname sanitization, LAN vs loopback Admin isolation, Host/Origin/Token enforcement, 2 simultaneous isolated rooms, reconnect token, Live Spectator ignoring inputs, rate limit & oversized payload close (`1009`) |
| **Total** | **20** | **20/20 PASS** | Duration: ~1.4s |

## 2. Browser E2E Verification (`tools/verify_browser.py` — Chromium)

Distinction of verification methods:
- **Automated Unit/Integration Tests:** Executed (20/20 PASS).
- **Browser Simulation (Chromium Desktop 1280×720 + Mobile Landscape 844×390 Touch Emulation):** Executed (PASS, 0 console/page errors).
- **Local Network Interface Test (`192.168.0.2:18280` + loopback `127.0.0.1:18281`):** Executed (PASS; verified players join via non-loopback LAN IP and Admin port is unreachable on LAN IP).
- **Real Multi-Device Physical Wi-Fi Test (Android / iPhone / 2nd Laptop):** Pending Human Acceptance Testing at home (HAT-05 to HAT-13).

## 3. Server Load & Resource Measurements (`npm run benchmark`)

Measured via `tools/load-benchmark.ts` using automated WebSocket load clients (note: benchmark runs under `tsx`; production `node dist-server/server/index.js` measured even lower at **~49.8 MB RSS / 9.3 MB Heap** during live 2-match Chromium verification).

| Scenario | Clients | Matches | CPU % | RAM RSS (MB) | Heap (MB) | Tick Avg / Max (ms) | Event Loop (ms) | Msg/s | KB/s | Errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Idle (0 players) | 0 | 0 | 1.28% | 83.37 | 11.16 | 0.000 / 0.000 | 20.21 | 0 | 0.00 | 0 |
| 2. 2 players (lobby) | 2 | 0 | 1.10% | 83.62 | 11.76 | 0.000 / 0.000 | 20.22 | 0 | 0.00 | 0 |
| 3. 1 active match | 2 | 1 | 7.34% | 76.22 | 11.71 | 0.216 / 1.678 | 20.21 | 124 | 105.83 | 0 |
| 4. 2 simultaneous matches | 4 | 2 | 7.52% | 75.39 | 12.33 | 0.277 / 0.591 | 20.20 | 252 | 219.11 | 0 |
| 5. 4 simultaneous matches | 8 | 4 | 7.72% | 75.89 | 12.38 | 0.326 / 0.852 | 20.18 | 523 | 455.30 | 0 |
| 6. 1 match + live spectator | 2 | 1 | 5.28% | 75.14 | 12.06 | 0.258 / 1.142 | 20.21 | 128 | 112.51 | 0 |
| 7. 4 matches + 2×2 spectator | 8 | 4 | 7.14% | 76.01 | 12.75 | 0.314 / 0.973 | 20.17 | 516 | 451.69 | 0 |
| 8. Replay recording & playback | 8 | 0 | 9.47% | 77.64 | 12.71 | 0.314 / 0.973 | 20.20 | 128 | 118.91 | 0 |

Production build footprint:
- **Client JS Bundle (Public Pages):** `124.98 KB` (`35.50 KB` gzipped)
- **Client CSS Bundle:** `9.84 KB` (`2.78 KB` gzipped)
- **All Baked Pixel-Art Assets (4 Arenas + 6 Portraits + 6×68-frame Sprite Sheets + Icons):** `~900 KB` total
- **Compiled Node.js Production Server RSS (2 active matches + live spectator):** `49.79 MB` RSS (`9.33 MB` Heap), `4.32%` CPU.
