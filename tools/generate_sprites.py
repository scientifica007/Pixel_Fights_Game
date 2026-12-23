#!/usr/bin/env python3
"""
High-craft 16-bit Pixel Art Fighter Sprite Sheet Baker for PIXEL FIGHTS.
Generates 6 unique arcade fighter sprite sheets (96x96 per frame, 20 animation
states, 68 frames per fighter) with heroic Neo Geo / Street Fighter proportions,
3/4 martial arts stances, sculpted armor/gi/fur silhouettes, 4-tone directional
pixel shading, selective dark outlines, and crisp crescent combat slash arcs.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Dict, List, Tuple
from PIL import Image

OUT_DIR = Path("/home/antigravity/Pixel_Fights_Game/public/assets/sprites")

FRAME_W = 96
FRAME_H = 96
GROUND_Y = 89

Color = Tuple[int, int, int, int]

ANIM_SPECS: List[Tuple[str, int]] = [
    ("intro", 4),
    ("idle", 4),
    ("walk_forward", 4),
    ("walk_backward", 4),
    ("dash", 3),
    ("jump", 3),
    ("fall", 2),
    ("crouch", 2),
    ("light_attack", 4),
    ("heavy_attack", 5),
    ("kick", 4),
    ("special_attack", 6),
    ("block", 2),
    ("dodge", 3),
    ("hit_reaction", 3),
    ("knockback", 3),
    ("knockdown", 3),
    ("recovery", 3),
    ("victory", 4),
    ("defeat", 2),
]

TOTAL_FRAMES = sum(c for _, c in ANIM_SPECS)
COLS = 8
ROWS = math.ceil(TOTAL_FRAMES / COLS)


def ramp(base: Tuple[int, int, int]) -> Tuple[Color, Color, Color, Color]:
    """Generate 4-tone pixel shading ramp: (deep, shadow, base, highlight)."""
    r, g, b = base
    deep = (max(10, int(r * 0.40)), max(10, int(g * 0.38)), max(14, int(b * 0.48)), 255)
    shad = (max(16, int(r * 0.67)), max(16, int(g * 0.64)), max(20, int(b * 0.72)), 255)
    mid = (r, g, b, 255)
    hi = (min(255, int(r * 1.28 + 24)), min(255, int(g * 1.25 + 22)), min(255, int(b * 1.22 + 20)), 255)
    return deep, shad, mid, hi


FIGHTER_STYLES = {
    "atlas": {
        "scale_x": 1.24,
        "scale_y": 1.12,
        "chest_w": 14.5,
        "waist_w": 10.5,
        "shoulder_r": 7.6,
        "arm_r": 5.2,
        "fist_r": 6.0,
        "thigh_r": 6.2,
        "shin_r": 5.6,
        "primary": (114, 128, 146),      # Gunmetal steel armor
        "secondary": (222, 174, 58),     # Gold trim & giant pauldrons
        "accent": (68, 228, 255),        # Cyan reactor core & kinetic lightning
        "skin": (146, 158, 174),         # Armored steel jaw/visor
        "cloth": (48, 58, 76),           # Dark under-mech joints
        "eye": (108, 244, 255),
        "outline": (16, 20, 32, 255),
        "style": "titan",
    },
    "kage": {
        "scale_x": 0.96,
        "scale_y": 0.98,
        "chest_w": 10.2,
        "waist_w": 7.6,
        "shoulder_r": 4.8,
        "arm_r": 3.8,
        "fist_r": 4.0,
        "thigh_r": 5.5,
        "shin_r": 4.0,
        "primary": (48, 44, 82),         # Midnight indigo shinobi garb
        "secondary": (208, 38, 52),      # Flowing crimson scarf
        "accent": (196, 98, 255),        # Violet shadow energy
        "skin": (218, 172, 134),
        "cloth": (28, 26, 48),           # Dark shinobi wraps
        "eye": (222, 128, 255),
        "outline": (14, 10, 26, 255),
        "style": "shinobi",
    },
    "zephyr": {
        "scale_x": 1.00,
        "scale_y": 1.02,
        "chest_w": 10.8,
        "waist_w": 8.0,
        "shoulder_r": 5.0,
        "arm_r": 4.0,
        "fist_r": 4.2,
        "thigh_r": 5.6,
        "shin_r": 4.5,
        "primary": (34, 146, 138),       # Jade teal martial monk gi
        "secondary": (236, 242, 246),    # White lapel sash & windswept hair
        "accent": (92, 255, 214),        # Emerald-cyan wind aura
        "skin": (226, 178, 136),
        "cloth": (24, 88, 92),
        "eye": (176, 255, 244),
        "outline": (12, 28, 34, 255),
        "style": "aeromancer",
    },
    "ignis": {
        "scale_x": 1.05,
        "scale_y": 1.03,
        "chest_w": 12.0,
        "waist_w": 8.6,
        "shoulder_r": 5.4,
        "arm_r": 4.5,
        "fist_r": 4.8,
        "thigh_r": 5.8,
        "shin_r": 4.8,
        "primary": (54, 46, 54),         # Charcoal obsidian torn jacket
        "secondary": (212, 46, 42),      # Crimson flame trim & hair
        "accent": (255, 176, 38),        # Molten gold-orange fire
        "skin": (228, 176, 130),
        "cloth": (34, 28, 34),
        "eye": (255, 214, 52),
        "outline": (28, 12, 12, 255),
        "style": "flame",
    },
    "aegis": {
        "scale_x": 1.14,
        "scale_y": 1.08,
        "chest_w": 13.0,
        "waist_w": 9.8,
        "shoulder_r": 6.6,
        "arm_r": 4.6,
        "fist_r": 4.8,
        "thigh_r": 5.8,
        "shin_r": 5.4,
        "primary": (44, 96, 186),        # Royal cobalt plate armor
        "secondary": (238, 188, 62),     # Polished gold crest & tower shield
        "accent": (255, 228, 108),       # Radiant golden kinetic shield
        "skin": (54, 72, 108),
        "cloth": (30, 52, 122),          # Royal cobalt cape
        "eye": (118, 232, 255),
        "outline": (14, 18, 38, 255),
        "style": "paladin",
    },
    "fenrir": {
        "scale_x": 1.04,
        "scale_y": 0.99,
        "chest_w": 11.8,
        "waist_w": 8.6,
        "shoulder_r": 5.8,
        "arm_r": 4.5,
        "fist_r": 4.5,
        "thigh_r": 5.6,
        "shin_r": 4.8,
        "primary": (148, 154, 166),      # Silver-gray wolf pelt hood
        "secondary": (136, 86, 50),      # Feral fur mantle & leather wraps
        "accent": (255, 186, 42),        # Amber feral glow & claw slash
        "skin": (214, 162, 118),
        "cloth": (74, 50, 36),
        "eye": (255, 200, 38),
        "outline": (22, 16, 14, 255),
        "style": "feral",
    },
}


class PixelCanvas:
    def __init__(self, w: int = FRAME_W, h: int = FRAME_H):
        self.w = w
        self.h = h
        self.buf: List[List[Color | None]] = [[None] * w for _ in range(h)]

    def set_px(self, x: int, y: int, col: Color) -> None:
        if 0 <= x < self.w and 0 <= y < self.h:
            if col[3] >= 250 or self.buf[y][x] is None:
                self.buf[y][x] = col
            else:
                bg = self.buf[y][x]
                assert bg is not None
                a = col[3] / 255.0
                self.buf[y][x] = (
                    int(col[0] * a + bg[0] * (1 - a)),
                    int(col[1] * a + bg[1] * (1 - a)),
                    int(col[2] * a + bg[2] * (1 - a)),
                    min(255, bg[3] + col[3]),
                )

    def shaded_capsule(
        self,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
        r0: float,
        r1: float,
        col_ramp: Tuple[Color, Color, Color, Color],
        band: Tuple[Color, Color, Color, Color] | None = None,
        band_range: Tuple[float, float] = (0.45, 0.72),
    ) -> None:
        min_x = max(0, int(min(x0, x1) - max(r0, r1) - 2))
        max_x = min(self.w - 1, int(max(x0, x1) + max(r0, r1) + 2))
        min_y = max(0, int(min(y0, y1) - max(r0, r1) - 2))
        max_y = min(self.h - 1, int(max(y0, y1) + max(r0, r1) + 2))
        dx = x1 - x0
        dy = y1 - y0
        len_sq = dx * dx + dy * dy

        for py in range(min_y, max_y + 1):
            for px in range(min_x, max_x + 1):
                t = 0.0 if len_sq < 0.001 else max(0.0, min(1.0, ((px - x0) * dx + (py - y0) * dy) / len_sq))
                cx = x0 + t * dx
                cy = y0 + t * dy
                rad = r0 + (r1 - r0) * t
                vx = px - cx
                vy = py - cy
                dist = math.hypot(vx, vy)
                if dist <= rad:
                    nx = vx / (rad + 0.01)
                    ny = vy / (rad + 0.01)
                    light = nx * 0.45 - ny * 0.72 + (1.0 - dist / (rad + 0.1)) * 0.25
                    use_ramp = band if (band is not None and band_range[0] <= t <= band_range[1]) else col_ramp
                    if light > 0.42:
                        c = use_ramp[3]
                    elif light > 0.02:
                        c = use_ramp[2]
                    elif light > -0.34:
                        c = use_ramp[1]
                    else:
                        c = use_ramp[0]
                    self.set_px(px, py, c)

    def shaded_ellipse(
        self,
        cx: float,
        cy: float,
        rx: float,
        ry: float,
        col_ramp: Tuple[Color, Color, Color, Color],
    ) -> None:
        min_x = max(0, int(cx - rx - 1))
        max_x = min(self.w - 1, int(cx + rx + 1))
        min_y = max(0, int(cy - ry - 1))
        max_y = min(self.h - 1, int(cy + ry + 1))
        for py in range(min_y, max_y + 1):
            for px in range(min_x, max_x + 1):
                nx = (px - cx) / max(0.5, rx)
                ny = (py - cy) / max(0.5, ry)
                d2 = nx * nx + ny * ny
                if d2 <= 1.0:
                    light = nx * 0.45 - ny * 0.72 + (1.0 - math.sqrt(d2)) * 0.22
                    if light > 0.40:
                        c = col_ramp[3]
                    elif light > 0.02:
                        c = col_ramp[2]
                    elif light > -0.35:
                        c = col_ramp[1]
                    else:
                        c = col_ramp[0]
                    self.set_px(px, py, c)

    def shaded_poly(self, pts: List[Tuple[float, float]], col_ramp: Tuple[Color, Color, Color, Color]) -> None:
        if len(pts) < 3:
            return
        min_x = min(p[0] for p in pts)
        max_x = max(p[0] for p in pts)
        min_y = max(0, int(min(p[1] for p in pts)))
        max_y = min(self.h - 1, int(max(p[1] for p in pts)))
        span_x = max(1.0, max_x - min_x)
        span_y = max(1.0, max_y - min_y)
        for y in range(min_y, max_y + 1):
            xs: List[float] = []
            n = len(pts)
            for i in range(n):
                x1, y1 = pts[i]
                x2, y2 = pts[(i + 1) % n]
                if (y1 <= y < y2) or (y2 <= y < y1):
                    xs.append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
            xs.sort()
            for i in range(0, len(xs) - 1, 2):
                for x in range(max(0, int(xs[i])), min(self.w, int(xs[i + 1]) + 1)):
                    nx = ((x - min_x) / span_x) * 2.0 - 1.0
                    ny = ((y - min_y) / span_y) * 2.0 - 1.0
                    light = nx * 0.45 - ny * 0.65
                    if light > 0.42:
                        c = col_ramp[3]
                    elif light > -0.05:
                        c = col_ramp[2]
                    elif light > -0.45:
                        c = col_ramp[1]
                    else:
                        c = col_ramp[0]
                    self.set_px(x, y, c)

    def draw_crescent_slash(
        self,
        cx: float,
        cy: float,
        radius: float,
        a0: float,
        a1: float,
        thickness: float,
        core_col: Color,
        glow_col: Color,
    ) -> None:
        """Draw a smooth solid pixel-art crescent smear without noisy gaps."""
        min_x = max(0, int(cx - radius - thickness - 2))
        max_x = min(self.w - 1, int(cx + radius + thickness + 2))
        min_y = max(0, int(cy - radius - thickness - 2))
        max_y = min(self.h - 1, int(cy + radius + thickness + 2))
        for py in range(min_y, max_y + 1):
            for px in range(min_x, max_x + 1):
                vx = px - cx
                vy = py - cy
                dist = math.hypot(vx, vy)
                ang = math.atan2(vy, vx)
                # Normalize angle check
                if a0 <= ang <= a1:
                    t = (ang - a0) / max(0.01, a1 - a0)
                    w = thickness * math.sin(t * math.pi)
                    diff = abs(dist - radius)
                    if diff <= w * 0.48:
                        self.set_px(px, py, core_col)
                    elif diff <= w:
                        self.set_px(px, py, glow_col)

    def apply_outline(self, outline_col: Color) -> None:
        to_outline: List[Tuple[int, int]] = []
        for y in range(self.h):
            for x in range(self.w):
                if self.buf[y][x] is not None and self.buf[y][x][3] >= 220:  # type: ignore[index]
                    continue
                for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < self.w and 0 <= ny < self.h:
                        nb = self.buf[ny][nx]
                        if nb is not None and nb[3] >= 220:
                            to_outline.append((x, y))
                            break
        for x, y in to_outline:
            self.buf[y][x] = outline_col

    def to_image(self) -> Image.Image:
        img = Image.new("RGBA", (self.w, self.h), (0, 0, 0, 0))
        px = img.load()
        for y in range(self.h):
            row = self.buf[y]
            for x in range(self.w):
                c = row[x]
                if c is not None:
                    px[x, y] = c
        return img


def get_pose(state: str, frame: int, count: int) -> Dict[str, float]:
    """Heroic wide-stanced 3/4 arcade fighting poses, facing RIGHT."""
    t = frame / max(1, count)
    phase = t * math.tau
    p: Dict[str, float] = {
        "hip_x": 44.0,
        "hip_y": 60.0,
        "lean": 3.0,
        "head_dx": 1.5,
        "head_dy": 0.0,
        "f_foot_x": 58.0,
        "f_foot_y": GROUND_Y - 2,
        "b_foot_x": 28.0,
        "b_foot_y": GROUND_Y - 2,
        "f_hand_x": 63.0,
        "f_hand_y": 42.0,
        "b_hand_x": 51.0,
        "b_hand_y": 46.0,
        "scarf_wave": math.sin(phase) * 3.5,
        "effect": 0.0,
        "body_angle": 0.0,
    }

    if state == "intro":
        bob = math.sin(t * math.pi) * 3.5
        p["hip_y"] = 60.0 - bob
        p["f_hand_x"] = 58.0 + frame * 2.5
        p["f_hand_y"] = 48.0 - frame * 5.5
        p["b_hand_x"] = 46.0 + frame * 2.0
        p["b_hand_y"] = 46.0 - frame * 2.5
        p["effect"] = 4.0 if frame >= 2 else 0.0

    elif state == "idle":
        breathe = math.sin(phase) * 1.8
        p["hip_y"] = 60.0 + breathe
        p["f_hand_x"] = 63.0 + math.cos(phase) * 1.8
        p["f_hand_y"] = 42.0 + breathe * 1.2
        p["b_hand_x"] = 51.0 - math.cos(phase) * 1.4
        p["b_hand_y"] = 46.0 + breathe

    elif state == "walk_forward":
        s = math.sin(phase)
        c = math.cos(phase)
        p["lean"] = 6.0
        p["hip_y"] = 59.0 + abs(s) * 2.2
        p["f_foot_x"] = 46.0 + s * 14.0
        p["f_foot_y"] = GROUND_Y - 2 - max(0.0, c) * 5.0
        p["b_foot_x"] = 42.0 - s * 14.0
        p["b_foot_y"] = GROUND_Y - 2 - max(0.0, -c) * 5.0
        p["f_hand_x"] = 61.0 - s * 4.5
        p["f_hand_y"] = 43.0 + s * 2.0
        p["b_hand_x"] = 50.0 + s * 4.5
        p["b_hand_y"] = 46.0 - s * 2.0

    elif state == "walk_backward":
        s = math.sin(phase)
        c = math.cos(phase)
        p["lean"] = -1.0
        p["hip_y"] = 60.0 + abs(s) * 2.0
        p["f_foot_x"] = 49.0 - s * 12.0
        p["f_foot_y"] = GROUND_Y - 2 - max(0.0, -c) * 4.0
        p["b_foot_x"] = 37.0 + s * 12.0
        p["b_foot_y"] = GROUND_Y - 2 - max(0.0, c) * 4.0
        p["f_hand_x"] = 61.0
        p["f_hand_y"] = 40.0

    elif state == "dash":
        p["lean"] = 13.0
        p["hip_x"] = 46.0 + frame * 2.0
        p["hip_y"] = 63.0
        p["f_foot_x"] = 62.0
        p["f_foot_y"] = GROUND_Y - 4
        p["b_foot_x"] = 21.0
        p["b_foot_y"] = GROUND_Y - 6
        p["f_hand_x"] = 68.0
        p["f_hand_y"] = 45.0
        p["b_hand_x"] = 44.0
        p["b_hand_y"] = 48.0
        p["scarf_wave"] = -6.5

    elif state == "jump":
        lift = 7.0 + frame * 4.0
        p["hip_y"] = 54.0 - lift * 0.35
        p["lean"] = 5.0
        p["f_foot_x"] = 58.0
        p["f_foot_y"] = GROUND_Y - 14 - lift * 0.45
        p["b_foot_x"] = 33.0
        p["b_foot_y"] = GROUND_Y - 8 - lift * 0.35
        p["f_hand_x"] = 63.0
        p["f_hand_y"] = 34.0 - lift * 0.25
        p["b_hand_x"] = 45.0
        p["b_hand_y"] = 38.0 - lift * 0.25

    elif state == "fall":
        p["hip_y"] = 52.0 + frame * 2.0
        p["lean"] = 2.0
        p["f_foot_x"] = 56.0
        p["f_foot_y"] = GROUND_Y - 10
        p["b_foot_x"] = 32.0
        p["b_foot_y"] = GROUND_Y - 14
        p["f_hand_x"] = 63.0
        p["f_hand_y"] = 33.0
        p["b_hand_x"] = 42.0
        p["b_hand_y"] = 33.0

    elif state == "crouch":
        p["hip_y"] = 72.0 + frame * 0.8
        p["lean"] = 7.0
        p["f_foot_x"] = 61.0
        p["b_foot_x"] = 29.0
        p["f_hand_x"] = 63.0
        p["f_hand_y"] = 56.0
        p["b_hand_x"] = 50.0
        p["b_hand_y"] = 58.0

    elif state == "light_attack":
        if frame == 0:
            p["lean"] = 0.0
            p["f_hand_x"] = 51.0
            p["f_hand_y"] = 43.0
            p["b_hand_x"] = 48.0
            p["b_hand_y"] = 47.0
        elif frame in (1, 2):
            ext = 84.0 if frame == 1 else 79.0
            p["lean"] = 9.0
            p["hip_x"] = 48.0
            p["f_foot_x"] = 65.0
            p["b_foot_x"] = 28.0
            p["f_hand_x"] = ext
            p["f_hand_y"] = 39.0
            p["b_hand_x"] = 48.0
            p["b_hand_y"] = 46.0
            p["effect"] = 1.0
        else:
            p["lean"] = 4.0
            p["f_hand_x"] = 68.0
            p["f_hand_y"] = 42.0

    elif state == "heavy_attack":
        if frame <= 1:
            p["lean"] = -5.0 - frame * 2.5
            p["hip_x"] = 40.0
            p["hip_y"] = 62.0
            p["f_hand_x"] = 36.0 - frame * 2.0
            p["f_hand_y"] = 34.0 - frame * 3.0
            p["b_hand_x"] = 52.0
            p["b_hand_y"] = 45.0
        elif frame in (2, 3):
            p["lean"] = 14.0
            p["hip_x"] = 51.0
            p["hip_y"] = 61.0
            p["f_foot_x"] = 68.0
            p["b_foot_x"] = 26.0
            p["f_hand_x"] = 88.0 if frame == 2 else 85.0
            p["f_hand_y"] = 39.0 + (frame - 2) * 4.0
            p["b_hand_x"] = 57.0
            p["b_hand_y"] = 45.0
            p["effect"] = 2.0
        else:
            p["lean"] = 6.0
            p["hip_x"] = 47.0
            p["f_hand_x"] = 70.0
            p["f_hand_y"] = 45.0

    elif state == "kick":
        if frame == 0:
            p["lean"] = -3.0
            p["hip_y"] = 58.0
            p["f_foot_x"] = 52.0
            p["f_foot_y"] = 69.0
            p["b_foot_x"] = 36.0
        elif frame in (1, 2):
            p["lean"] = -6.0
            p["hip_x"] = 46.0
            p["hip_y"] = 57.0
            p["b_foot_x"] = 35.0
            p["f_foot_x"] = 87.0 if frame == 1 else 83.0
            p["f_foot_y"] = 46.0 if frame == 1 else 50.0
            p["f_hand_x"] = 56.0
            p["f_hand_y"] = 39.0
            p["b_hand_x"] = 42.0
            p["b_hand_y"] = 45.0
            p["effect"] = 3.0
        else:
            p["f_foot_x"] = 60.0
            p["f_foot_y"] = GROUND_Y - 4

    elif state == "special_attack":
        if frame <= 1:
            p["lean"] = -5.0
            p["hip_y"] = 64.0
            p["f_hand_x"] = 42.0
            p["f_hand_y"] = 45.0
            p["b_hand_x"] = 39.0
            p["b_hand_y"] = 49.0
            p["effect"] = 4.0
        elif frame <= 4:
            p["lean"] = 14.0
            p["hip_x"] = 52.0
            p["hip_y"] = 59.0
            p["f_foot_x"] = 70.0
            p["b_foot_x"] = 24.0
            p["f_hand_x"] = 89.0
            p["f_hand_y"] = 39.0
            p["b_hand_x"] = 75.0
            p["b_hand_y"] = 44.0
            p["effect"] = 4.0
        else:
            p["lean"] = 5.0
            p["f_hand_x"] = 68.0
            p["f_hand_y"] = 43.0

    elif state == "block":
        p["lean"] = -3.0
        p["hip_y"] = 63.0 + frame * 0.8
        p["f_foot_x"] = 58.0
        p["b_foot_x"] = 28.0
        p["f_hand_x"] = 60.0
        p["f_hand_y"] = 38.0
        p["b_hand_x"] = 56.0
        p["b_hand_y"] = 44.0
        p["effect"] = 5.0

    elif state == "dodge":
        p["lean"] = -9.0 + frame * 4.5
        p["hip_x"] = 38.0 - frame * 2.0
        p["hip_y"] = 66.0
        p["f_foot_x"] = 54.0
        p["b_foot_x"] = 24.0
        p["f_hand_x"] = 52.0
        p["f_hand_y"] = 49.0

    elif state == "hit_reaction":
        recoil = 8.0 - frame * 2.0
        p["lean"] = -recoil
        p["hip_x"] = 40.0 - recoil * 0.4
        p["hip_y"] = 60.0
        p["head_dx"] = -3.0
        p["f_hand_x"] = 54.0
        p["f_hand_y"] = 38.0
        p["b_hand_x"] = 40.0
        p["b_hand_y"] = 46.0
        p["effect"] = 6.0 if frame == 0 else 0.0

    elif state == "knockback":
        p["lean"] = -15.0
        p["hip_x"] = 36.0
        p["hip_y"] = 56.0 + frame * 5.0
        p["f_foot_x"] = 58.0
        p["f_foot_y"] = GROUND_Y - 14 + frame * 4.0
        p["b_foot_x"] = 38.0
        p["b_foot_y"] = GROUND_Y - 10 + frame * 3.0
        p["f_hand_x"] = 46.0
        p["f_hand_y"] = 34.0 + frame * 5.0
        p["b_hand_x"] = 30.0
        p["b_hand_y"] = 42.0 + frame * 5.0
        p["body_angle"] = -0.55 - frame * 0.25

    elif state == "knockdown":
        p["body_angle"] = -1.48
        p["hip_x"] = 44.0
        p["hip_y"] = GROUND_Y - 7
        p["f_foot_x"] = 72.0
        p["f_foot_y"] = GROUND_Y - 4
        p["b_foot_x"] = 65.0
        p["b_foot_y"] = GROUND_Y - 3
        p["f_hand_x"] = 34.0
        p["f_hand_y"] = GROUND_Y - 5
        p["b_hand_x"] = 24.0
        p["b_hand_y"] = GROUND_Y - 6

    elif state == "recovery":
        rise = frame / 2.0
        p["hip_y"] = GROUND_Y - 14 - rise * 15.0
        p["lean"] = 8.0 * (1.0 - rise)
        p["f_foot_x"] = 58.0
        p["b_foot_x"] = 33.0
        p["f_hand_x"] = 58.0
        p["f_hand_y"] = GROUND_Y - 10 - rise * 33.0

    elif state == "victory":
        pump = math.sin(phase) * 3.0
        p["hip_y"] = 58.0 - abs(pump) * 0.4
        p["lean"] = 0.0
        p["f_hand_x"] = 59.0
        p["f_hand_y"] = 19.0 - pump
        p["b_hand_x"] = 35.0
        p["b_hand_y"] = 25.0 + pump
        p["effect"] = 4.0 if frame in (1, 2) else 0.0

    elif state == "defeat":
        p["hip_y"] = GROUND_Y - 15 + frame * 3.0
        p["lean"] = 10.0
        p["head_dy"] = 4.0
        p["f_foot_x"] = 56.0
        p["b_foot_x"] = 32.0
        p["f_hand_x"] = 55.0
        p["f_hand_y"] = GROUND_Y - 4
        p["b_hand_x"] = 40.0
        p["b_hand_y"] = GROUND_Y - 4

    return p


def render_fighter_frame(fighter_id: str, state: str, frame: int, count: int) -> Image.Image:
    st = FIGHTER_STYLES[fighter_id]
    p = get_pose(state, frame, count)
    c = PixelCanvas(FRAME_W, FRAME_H)

    prim = ramp(st["primary"])
    sec = ramp(st["secondary"])
    acc = ramp(st["accent"])
    skin = ramp(st["skin"])
    cloth = ramp(st["cloth"])
    steel = ramp((212, 224, 238))
    eye_col: Color = (*st["eye"], 255)
    style = st["style"]

    sx = st["scale_x"]
    sy = st["scale_y"]

    hip_x = p["hip_x"]
    hip_y = p["hip_y"]
    lean = p["lean"]
    ang = p["body_angle"]

    torso_h = 20.5 * sy
    if abs(ang) > 0.05:
        sh_x = hip_x + math.sin(ang) * torso_h
        sh_y = hip_y - math.cos(ang) * torso_h
        head_x = sh_x + math.sin(ang) * 11.5
        head_y = sh_y - math.cos(ang) * 11.5
    else:
        sh_x = hip_x + lean
        sh_y = hip_y - torso_h
        head_x = sh_x + p["head_dx"] + lean * 0.16
        head_y = sh_y - 10.5 * sy + p["head_dy"]

    # Bent heroic fighting knees
    b_knee_x = (hip_x - 4 + p["b_foot_x"]) * 0.5 + 4.5
    b_knee_y = (hip_y + p["b_foot_y"]) * 0.5 - 2.5
    f_knee_x = (hip_x + 4 + p["f_foot_x"]) * 0.5 + 5.5
    f_knee_y = (hip_y + p["f_foot_y"]) * 0.5 - 2.5

    b_elb_x = (sh_x - 3 + p["b_hand_x"]) * 0.5 - 2.0
    b_elb_y = (sh_y + 3 + p["b_hand_y"]) * 0.5 + 3.5
    f_elb_x = (sh_x + 3 + p["f_hand_x"]) * 0.5 - 1.5
    f_elb_y = (sh_y + 3 + p["f_hand_y"]) * 0.5 + 3.0

    thigh_r = st["thigh_r"]
    shin_r = st["shin_r"]
    arm_r = st["arm_r"]
    fist_r = st["fist_r"]
    wave = p["scarf_wave"]

    # --- 1. Trailing Cape / Scarf / Wind Sashes / Flame Aura ---
    if style == "shinobi":
        # Wide flowing crimson twin-tail ninja scarf
        c.shaded_capsule(sh_x - 2, sh_y - 2, sh_x - 18, sh_y - 2 + wave, 3.8, 2.8, sec)
        c.shaded_capsule(sh_x - 16, sh_y - 2 + wave, sh_x - 32, sh_y + 2 - wave * 0.8, 2.8, 1.0, sec)
        c.shaded_capsule(sh_x - 14, sh_y + 1 + wave * 0.6, sh_x - 27, sh_y + 9 - wave * 0.6, 2.2, 0.9, sec)
    elif style == "paladin":
        cape_pts = [
            (sh_x - 5, sh_y - 2),
            (sh_x - 21, sh_y + 14 + wave * 0.4),
            (hip_x - 22, GROUND_Y - 10 + wave * 0.6),
            (hip_x - 6, hip_y + 10),
        ]
        c.shaded_poly(cape_pts, cloth)
    elif style == "aeromancer":
        c.shaded_capsule(hip_x - 5, hip_y + 1, hip_x - 22, hip_y + 6 + wave, 2.8, 1.4, sec)
        c.shaded_capsule(sh_x - 5, sh_y + 4, sh_x - 20, sh_y - 2 - wave, 2.2, 1.0, acc)
    elif style == "flame":
        # Torn fluttering flame-vest coat tail + embers
        coat_pts = [
            (hip_x - 5, hip_y - 2),
            (hip_x - 17, hip_y + 13 + wave * 0.4),
            (hip_x - 5, hip_y + 14),
        ]
        c.shaded_poly(coat_pts, sec)
    elif style == "feral":
        # Shaggy wolf pelt back cape
        pelt_pts = [
            (sh_x - 4, sh_y - 1),
            (sh_x - 17, sh_y + 12 + wave * 0.3),
            (hip_x - 14, hip_y + 10 + wave * 0.3),
            (hip_x - 3, hip_y + 3),
        ]
        c.shaded_poly(pelt_pts, prim)

    # --- 2. Back Arm ---
    b_arm_col = prim if style in ("titan", "paladin", "shinobi") else skin
    c.shaded_capsule(sh_x - 3, sh_y + 3, b_elb_x, b_elb_y, arm_r * 0.95, arm_r * 0.85, b_arm_col)
    c.shaded_capsule(b_elb_x, b_elb_y, p["b_hand_x"], p["b_hand_y"], arm_r * 0.88, fist_r * 0.92, sec if style in ("titan", "paladin") else cloth)

    # --- 3. Back Leg (Heroic flared fighter pants / armored greaves) ---
    b_thigh_col = prim if style in ("titan", "paladin", "aeromancer") else cloth
    c.shaded_capsule(hip_x - 4, hip_y + 1, b_knee_x, b_knee_y, thigh_r, thigh_r * 0.86, b_thigh_col)
    c.shaded_capsule(b_knee_x, b_knee_y, p["b_foot_x"], p["b_foot_y"] - 1, shin_r * 0.95, shin_r * 0.82, prim if style in ("titan", "paladin", "feral") else b_thigh_col)
    # Chunky arcade fighter boot
    c.shaded_ellipse(p["b_foot_x"] + 3.0, p["b_foot_y"] + 0.2, 5.8 * sx * 0.9, 3.0, sec if style in ("titan", "paladin") else cloth)

    # --- 4. Heroic V-Tapered Torso + Belt / Sash / Skirt ---
    chest_w = st["chest_w"]
    waist_w = st["waist_w"]
    torso_col = skin if style == "feral" else prim
    if abs(ang) <= 0.05:
        torso_pts = [
            (sh_x - chest_w * 0.62, sh_y - 1),
            (sh_x + chest_w * 0.68, sh_y - 1),
            (hip_x + waist_w * 0.62, hip_y + 3),
            (hip_x - waist_w * 0.62, hip_y + 3),
        ]
        c.shaded_poly(torso_pts, torso_col)
        # Belt / Waist Guard
        c.shaded_capsule(hip_x - waist_w * 0.58, hip_y + 1, hip_x + waist_w * 0.58, hip_y + 1, 3.4, 3.4, sec if style in ("titan", "paladin", "aeromancer") else cloth)
    else:
        c.shaded_capsule(sh_x, sh_y + 2, hip_x, hip_y + 1, chest_w * 0.65, waist_w * 0.62, torso_col)

    # Fighter-specific Torso Armor / Gi / Markings
    if style == "titan":
        # Gold armored chest harness + big glowing cyan arc core
        c.shaded_capsule(sh_x - 7, sh_y + 1, sh_x + 7, sh_y + 3, 2.6, 2.6, sec)
        c.shaded_ellipse(sh_x + 3.5, sh_y + 8.5, 4.5, 4.5, acc)
        c.shaded_ellipse(sh_x + 3.5, sh_y + 8.5, 2.2, 2.2, ramp((230, 252, 255)))
    elif style == "shinobi":
        # Crimson scarf collar + crossed kunai belt
        c.shaded_capsule(sh_x - 5, sh_y - 1, sh_x + 6, sh_y, 3.6, 3.2, sec)
        c.shaded_capsule(sh_x - 4, sh_y + 4, hip_x + 5, hip_y, 2.0, 2.0, cloth)
    elif style == "aeromancer":
        # Crisp white crossed monk gi lapel + flared waist hakama apron
        c.shaded_capsule(sh_x - 2, sh_y, hip_x + 4, hip_y - 1, 3.0, 2.4, sec)
        c.shaded_poly([(hip_x - 6, hip_y + 2), (hip_x + 7, hip_y + 2), (hip_x + 9, hip_y + 11), (hip_x - 8, hip_y + 11)], prim)
    elif style == "flame":
        # Exposed muscular chest + bold crimson-edged sleeveless battle jacket
        c.shaded_capsule(sh_x + 2, sh_y + 3, hip_x + 2, hip_y - 1, 4.2, 3.2, skin)
        c.shaded_capsule(sh_x - 5, sh_y + 1, hip_x - 3, hip_y + 1, 3.4, 3.0, prim)
        c.shaded_capsule(sh_x - 1, sh_y + 1, hip_x + 1, hip_y, 1.8, 1.6, sec)
    elif style == "paladin":
        # Ornate gold filigree breastplate & knight tassets
        c.shaded_capsule(sh_x - 3, sh_y + 3, sh_x + 7, sh_y + 7, 2.5, 2.5, sec)
        c.shaded_poly([(hip_x - 6, hip_y + 2), (hip_x + 8, hip_y + 2), (hip_x + 10, hip_y + 10), (hip_x - 7, hip_y + 10)], prim)
        c.shaded_capsule(hip_x - 6, hip_y + 9, hip_x + 8, hip_y + 9, 1.5, 1.5, sec)
    elif style == "feral":
        # Muscular chest with crossed leather straps & thick fur mantle
        c.shaded_capsule(sh_x - 8, sh_y + 1, sh_x + 7, sh_y + 3, 5.2, 4.4, sec)
        c.shaded_capsule(sh_x - 5, sh_y + 5, hip_x + 5, hip_y, 2.0, 2.0, cloth)
        c.shaded_capsule(sh_x + 5, sh_y + 5, hip_x - 5, hip_y, 1.8, 1.8, cloth)

    # --- 5. Front Leg & Boot (Heroic muscular/baggy fighting stance) ---
    f_thigh_col = prim if style in ("titan", "paladin", "aeromancer") else cloth
    c.shaded_capsule(hip_x + 3, hip_y + 1, f_knee_x, f_knee_y, thigh_r * 1.08, thigh_r * 0.90, f_thigh_col)
    c.shaded_capsule(f_knee_x, f_knee_y, p["f_foot_x"], p["f_foot_y"] - 1, shin_r * 1.05, shin_r * 0.88, prim if style in ("titan", "paladin", "feral") else f_thigh_col)
    if style in ("titan", "paladin"):
        # Kneepad plate
        c.shaded_ellipse(f_knee_x + 2, f_knee_y, 3.6, 3.2, sec)
    c.shaded_ellipse(p["f_foot_x"] + 3.2, p["f_foot_y"] + 0.2, 6.2 * sx * 0.9, 3.2, sec if style in ("titan", "paladin") else cloth)

    # --- 6. Expressive Head / Helmet / Spiky Hair / Wolf Hood ---
    head_r = 6.8 * (1.12 if style == "titan" else 1.0)
    if style == "titan":
        c.shaded_ellipse(head_x, head_y, head_r, head_r * 1.06, prim)
        c.shaded_capsule(head_x - 5, head_y - 3, head_x + 7, head_y - 3, 2.4, 2.2, sec)
        for dx in (2, 3, 4, 5):
            c.set_px(int(head_x + dx), int(head_y - 1), eye_col)
            c.set_px(int(head_x + dx), int(head_y), (235, 255, 255, 255))
    elif style == "shinobi":
        c.shaded_ellipse(head_x, head_y, head_r * 1.06, head_r * 1.10, prim)
        c.shaded_capsule(head_x - 7, head_y - 3, head_x - 1, head_y - 7, 3.4, 2.6, prim)
        c.shaded_ellipse(head_x + 2.5, head_y - 1, 3.6, 1.8, skin)
        c.set_px(int(head_x + 3), int(head_y - 1), eye_col)
        c.set_px(int(head_x + 4), int(head_y - 1), eye_col)
        c.set_px(int(head_x + 5), int(head_y - 1), (255, 235, 255, 255))
    elif style == "aeromancer":
        c.shaded_ellipse(head_x, head_y, head_r * 0.98, head_r * 1.02, skin)
        for dx, dy in ((-6, -5), (-2, -8), (3, -8), (-8, -1), (-7, 2), (5, -5)):
            c.shaded_capsule(head_x, head_y - 3, head_x + dx * 1.4, head_y + dy * 1.3, 3.2, 1.2, sec)
        c.set_px(int(head_x + 3), int(head_y - 1), (25, 35, 45, 255))
        c.set_px(int(head_x + 4), int(head_y - 1), eye_col)
    elif style == "flame":
        c.shaded_ellipse(head_x, head_y, head_r * 0.98, head_r * 1.02, skin)
        for dx, dy in ((-6, -7), (-2, -10), (3, -9), (-8, -2), (6, -6)):
            c.shaded_capsule(head_x, head_y - 3, head_x + dx * 1.4, head_y + dy * 1.35, 3.4, 1.2, sec)
            c.shaded_ellipse(head_x + dx * 1.25, head_y + dy * 1.2, 1.8, 1.8, acc)
        c.set_px(int(head_x + 3), int(head_y - 1), eye_col)
        c.set_px(int(head_x + 4), int(head_y - 1), (255, 255, 220, 255))
    elif style == "paladin":
        # Flowing royal helmet plume
        c.shaded_capsule(head_x - 1, head_y - 7, head_x - 14, head_y - 4 + wave * 0.4, 4.2, 2.0, prim)
        c.shaded_ellipse(head_x, head_y, head_r * 1.08, head_r * 1.12, prim)
        c.shaded_capsule(head_x - 3, head_y - 7, head_x + 5, head_y - 5, 2.2, 2.0, sec)
        for dx in (2, 3, 4, 5):
            c.set_px(int(head_x + dx), int(head_y - 1), eye_col)
    elif style == "feral":
        # Iconic wolf-head pelt hood with fierce ears & amber eyes
        c.shaded_ellipse(head_x, head_y + 1, head_r * 0.98, head_r * 0.98, skin)
        c.shaded_ellipse(head_x - 1, head_y - 3.5, head_r * 1.28, head_r * 0.92, prim)
        c.shaded_capsule(head_x - 4, head_y - 7, head_x - 6, head_y - 14, 2.6, 1.0, prim)
        c.shaded_capsule(head_x + 2, head_y - 7, head_x + 4, head_y - 14, 2.6, 1.0, prim)
        c.set_px(int(head_x + 3), int(head_y), eye_col)
        c.set_px(int(head_x + 4), int(head_y), (255, 255, 200, 255))
        c.set_px(int(head_x + 4), int(head_y - 4), eye_col)
        c.set_px(int(head_x + 5), int(head_y - 4), eye_col)

    # --- 7. Front Pauldron & Front Arm ---
    if style in ("titan", "paladin"):
        c.shaded_ellipse(sh_x + 1, sh_y + 2, st["shoulder_r"], st["shoulder_r"] * 0.92, sec if style == "titan" else prim)
        c.shaded_capsule(sh_x - 3, sh_y - 2, sh_x + 6, sh_y, 2.0, 2.0, sec)
    elif style == "feral":
        c.shaded_ellipse(sh_x + 1, sh_y + 2, 5.2, 4.2, sec)

    f_arm_col = prim if style in ("titan", "paladin", "shinobi") else skin
    c.shaded_capsule(sh_x + 2, sh_y + 3, f_elb_x, f_elb_y, arm_r * 1.08, arm_r * 0.95, f_arm_col)
    c.shaded_capsule(f_elb_x, f_elb_y, p["f_hand_x"], p["f_hand_y"], arm_r * 0.95, fist_r * 1.08, prim if style == "titan" else sec if style == "paladin" else cloth)

    # --- 8. Signature Weapons / Gauntlets / Energy Shield ---
    hx, hy = p["f_hand_x"], p["f_hand_y"]
    if style == "titan":
        c.shaded_ellipse(hx + 1, hy, fist_r * 1.18, fist_r * 1.08, sec)
        c.shaded_ellipse(hx + 3, hy - 1, 2.5, 2.5, acc)
    elif style == "shinobi":
        blade_len = 15.0 if p["effect"] in (1.0, 2.0, 4.0) else 10.5
        c.shaded_capsule(hx + 1, hy, hx + blade_len, hy - 2.5, 2.2, 0.8, steel)
        if p["effect"] > 0:
            c.shaded_capsule(hx + 3, hy - 1, hx + blade_len + 3, hy - 3, 1.5, 0.6, acc)
    elif style == "aeromancer":
        c.shaded_ellipse(hx, hy, 4.8, 4.8, prim)
        if frame % 2 == 0 or p["effect"] > 0:
            c.draw_crescent_slash(hx, hy, 6.8, -1.3, 1.5, 2.0, (235, 255, 250, 255), acc[2])
    elif style == "flame":
        c.shaded_ellipse(hx, hy, 5.0, 5.0, sec)
        c.shaded_ellipse(hx + 1.5, hy - 1, 3.6, 3.8, acc)
        if p["effect"] in (1.0, 2.0, 4.0):
            c.shaded_ellipse(hx + 4, hy - 2, 6.5, 5.8, acc)
    elif style == "paladin":
        # Big iconic glowing hexagonal golden tower shield
        sh_cx = hx + (4.5 if state == "block" else 2.5)
        sh_cy = hy + (3.0 if state == "block" else 2.0)
        sh_h = 17.5 if state == "block" else 14.5
        sh_w = 7.5 if state == "block" else 6.0
        shield_pts = [
            (sh_cx - sh_w * 0.4, sh_cy - sh_h),
            (sh_cx + sh_w, sh_cy - sh_h * 0.65),
            (sh_cx + sh_w, sh_cy + sh_h * 0.65),
            (sh_cx - sh_w * 0.4, sh_cy + sh_h),
            (sh_cx - sh_w * 0.9, sh_cy + sh_h * 0.5),
            (sh_cx - sh_w * 0.9, sh_cy - sh_h * 0.5),
        ]
        c.shaded_poly(shield_pts, sec)
        c.shaded_capsule(sh_cx + 1, sh_cy - sh_h * 0.55, sh_cx + 1, sh_cy + sh_h * 0.55, 2.8, 2.8, acc)
        c.shaded_ellipse(sh_cx + 1, sh_cy, 2.6, 3.2, ramp((255, 252, 224)))
    elif style == "feral":
        cl = 14.0 if p["effect"] in (1.0, 2.0, 4.0) else 10.0
        c.shaded_capsule(hx + 1, hy - 3, hx + cl, hy - 6, 1.8, 0.5, steel)
        c.shaded_capsule(hx + 1, hy, hx + cl + 1.5, hy - 2, 1.8, 0.5, steel)
        c.shaded_capsule(hx + 1, hy + 3, hx + cl - 1, hy + 2, 1.6, 0.5, steel)

    # --- 9. Apply Crisp 1px Selective Dark Outline ---
    c.apply_outline(st["outline"])

    # --- 10. Smooth Crisp Arcade Slash / Energy Effects ---
    eff = p["effect"]
    core_white: Color = (255, 255, 248, 248)
    glow: Color = (acc[2][0], acc[2][1], acc[2][2], 225)
    if eff == 1.0:
        c.draw_crescent_slash(hx - 10, hy, 15.0, -0.75, 0.75, 3.2, core_white, glow)
    elif eff == 2.0:
        c.draw_crescent_slash(hx - 14, hy + 1, 21.0, -1.1, 0.95, 4.8, core_white, glow)
    elif eff == 3.0:
        c.draw_crescent_slash(p["f_foot_x"] - 14, p["f_foot_y"] + 4, 19.0, -1.0, 0.65, 4.2, core_white, glow)
    elif eff == 4.0:
        if frame <= 1:
            c.draw_crescent_slash(sh_x, sh_y + 8, 17.0 + frame * 3, -3.14, 3.14, 2.8, core_white, glow)
        else:
            c.draw_crescent_slash(hx - 13, hy, 22.0, -1.3, 1.3, 5.5, core_white, glow)
            c.draw_crescent_slash(hx - 10, hy, 14.0, -0.95, 0.95, 3.0, core_white, sec[3])
    elif eff == 5.0:
        c.draw_crescent_slash(hx - 1, hy + 6, 16.0, -1.05, 1.05, 3.2, (230, 250, 255, 235), (72, 204, 255, 195))

    return c.to_image()


def bake_all() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    metadata: Dict[str, object] = {
        "frameWidth": FRAME_W,
        "frameHeight": FRAME_H,
        "groundY": GROUND_Y,
        "cols": COLS,
        "rows": ROWS,
        "animations": {},
    }

    idx = 0
    for anim_name, count in ANIM_SPECS:
        metadata["animations"][anim_name] = {"start": idx, "count": count}  # type: ignore[index]
        idx += count

    showcase_anims = ["idle", "light_attack", "heavy_attack", "kick", "special_attack", "block"]
    showcase = Image.new("RGBA", (FRAME_W * len(showcase_anims), FRAME_H * len(FIGHTER_STYLES)), (24, 28, 42, 255))

    for row_i, fighter_id in enumerate(FIGHTER_STYLES.keys()):
        sheet = Image.new("RGBA", (COLS * FRAME_W, ROWS * FRAME_H), (0, 0, 0, 0))
        frame_idx = 0
        for anim_name, count in ANIM_SPECS:
            for f in range(count):
                fr_img = render_fighter_frame(fighter_id, anim_name, f, count)
                col = frame_idx % COLS
                row = frame_idx // COLS
                sheet.paste(fr_img, (col * FRAME_W, row * FRAME_H))
                if anim_name in showcase_anims:
                    target_f = 1 if anim_name in ("light_attack", "kick") else 2 if anim_name in ("heavy_attack", "special_attack") else 0
                    if f == target_f:
                        sc_col = showcase_anims.index(anim_name)
                        showcase.alpha_composite(fr_img, (sc_col * FRAME_W, row_i * FRAME_H))
                frame_idx += 1

        out_path = OUT_DIR / f"{fighter_id}.png"
        sheet.save(out_path, format="PNG", optimize=True)
        print(f"Baked sprite sheet {fighter_id}: {sheet.size} ({out_path.stat().st_size // 1024} KB)")

    (OUT_DIR / "sprites.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    showcase_path = Path("/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0993dfd5-1e68-49f8-b9e1-19ceaeb77c4e/scratch/sprites_showcase.png")
    showcase_path.parent.mkdir(parents=True, exist_ok=True)
    showcase.resize((showcase.width * 2, showcase.height * 2), Image.Resampling.NEAREST).save(showcase_path)
    print(f"Saved upgraded sprite showcase: {showcase_path}")


if __name__ == "__main__":
    bake_all()
