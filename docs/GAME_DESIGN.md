# Game Design — PIXEL FIGHTS: Clash of Champions

## Design Pillars

- **Family-Friendly Arcade Action:** Energetic 16-bit fantasy martial arts with hit sparks, glowing energy arcs, and knockdowns — zero blood or gore.
- **Easy to Pick Up, Deep to Master:** Simple 1-button attacks (`Light`, `Kick`, `Heavy`, `Special`, `Block`, `Dodge`) layered with **Input Buffering (6 frames)**, **Golden Perfect Parry (6-frame guard window)**, **Combo Damage Scaling**, **Anti-Stunlock Knockdown (5-hit cap)**, and **Wakeup Invulnerability (20 frames)**.

## Original Fighter Roster

| Fighter | Archetype | Max HP | Walk Speed | Defense Mult | Signature Special |
| --- | --- | ---: | ---: | ---: | --- |
| **ATLAS** — *The Iron Guardian* | Heavy Titan | 1180 | 2.15 | 0.84x | **Seismic Shockwave** (ground kinetic wave projectile + heavy knockback) |
| **KAGE** — *The Silent Shadow* | Speed Assassin | 920 | 3.75 | 1.12x | **Shadow Blink Strike** (brief invulnerable phase dash + swift blade strike) |
| **ZEPHYR** — *The Storm Walker* | Aerial Monk | 980 | 3.30 | 1.00x | **Tempest Cyclone** (rising anti-air leap + launching emerald wind vortex) |
| **IGNIS** — *The Flame Warrior* | Flame Pressure | 1020 | 3.05 | 0.98x | **Blaze Fireball** (high-speed fire projectile for mid/long-range pressure) |
| **AEGIS** — *The Fortress* | Tactical Defender | 1150 | 2.45 | 0.80x | **Aegis Counter-Bash** (armored shield advance absorbing hitstun into counter blow) |
| **FENRIR** — *The Wild Challenger* | Feral Rushdown | 960 | 3.55 | 1.05x | **Feral Frenzy Rush** (rapid 3-hit advancing claw combo lunge) |

## Combat Frame & Anti-Exploit Rules

- **Single-Hit Guarantee:** Every attack spawns a unique `attackInstanceId`. Defenders track hit keys (`attackInstanceId * 16 + subHitIndex`) so single hits can never register twice across multiple active frames.
- **Combo Scaling:** Consecutive combo hits scale damage by `100% → 85% → 72% → 58% → 45%`, with hitstun decay (`-10%` per hit) and forced knockdown on the 5th hit — eliminating infinite loops and permanent stunlock.
- **Blocking & Perfect Parry:** Holding `Block` while facing the attacker reduces damage to chip damage (`~15%`) and grants meter. Pressing `Block` within the **first 6 frames** before impact triggers **Perfect Parry**: `0` damage, `+18` Special Meter, golden burst, and immediate counterattack advantage.
- **Match Format:** Best of 3 rounds (first to 2 round wins), 60-second round clock. Handles K.O., Double K.O. draws, Time Up (highest HP% wins; equal HP% draws), forfeits, disconnects, and admin match termination.

## Arenas

1. **Neon City** — Rain-slicked futuristic midnight rooftop with neon reflections and subtle rain streaks.
2. **Desert Fortress** — Weathered sandstone battlements at golden sunset with drifting sand dust.
3. **Ancient Forest** — Sunlit shrine clearing with waterfall, mossy stonework, and drifting emerald leaves.
4. **Frozen Summit** — Crystalline alpine ice temple beneath a shimmering aurora and falling snow.

## 4-Tier Local AI

Implemented locally in `shared/ai/ai-controller.ts` without any external API:
- Uses a **fair delayed visual observation queue** (3 to 18 frames of reaction delay depending on tier) rather than reading frame-0 player inputs.
- Scales across **Easy**, **Normal**, **Hard**, and **Expert** via reaction speed, block/dodge discipline, combo follow-ups, whiff punishing, and archetype strategy — never by unfairly inflating CPU HP or damage.
