#!/usr/bin/env python3
"""
Post-process generated 16-bit pixel art arenas and fighter portraits into
lightweight, crisp, offline-ready PNG assets for PIXEL FIGHTS.
"""

from pathlib import Path
from PIL import Image, ImageEnhance, ImageDraw

ARTIFACT_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0993dfd5-1e68-49f8-b9e1-19ceaeb77c4e"
)
OUT_DIR = Path("/home/antigravity/Pixel_Fights_Game/public/assets")
ARENAS_DIR = OUT_DIR / "arenas"
PORTRAITS_DIR = OUT_DIR / "portraits"
ICONS_DIR = OUT_DIR / "icons"

ARENA_PREFIXES = {
    "neon_city": "arena_neon_city_",
    "desert_fortress": "arena_desert_fortress_",
    "ancient_forest": "arena_ancient_forest_",
    "frozen_summit": "arena_frozen_summit_",
}

PORTRAIT_PREFIXES = {
    "atlas": "portrait_atlas_",
    "kage": "portrait_kage_",
    "zephyr": "portrait_zephyr_",
    "ignis": "portrait_ignis_",
    "aegis": "portrait_aegis_",
    "fenrir": "portrait_fenrir_",
}


def find_latest(prefix: str) -> Path:
    matches = sorted(ARTIFACT_DIR.glob(f"{prefix}*"))
    if not matches:
        raise FileNotFoundError(f"No generated image found for prefix {prefix}")
    return matches[-1]


def process_arena(name: str, src: Path) -> None:
    img = Image.open(src).convert("RGB")
    # Crop/fit to exact 16:9 and downsample cleanly to crisp 480x270 virtual pixel grid
    # Use slight pixel-crisp two-stage downsample + 96-color arcade palette quantization
    img = img.resize((480, 270), Image.Resampling.LANCZOS)
    img = ImageEnhance.Contrast(img).enhance(1.06)
    img = ImageEnhance.Color(img).enhance(1.05)
    # Quantize to 128-color crisp 32-bit arcade palette (fast, small PNG, zero artifacts)
    quant = img.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out_path = ARENAS_DIR / f"{name}.png"
    quant.save(out_path, format="PNG", optimize=True)

    # Also save a small 160x90 preview thumbnail for fast arena select cards
    thumb = img.resize((160, 90), Image.Resampling.NEAREST)
    thumb_q = thumb.quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    thumb_q.save(ARENAS_DIR / f"{name}_thumb.png", format="PNG", optimize=True)
    print(f"Processed arena {name}: {out_path.stat().st_size // 1024} KB")


def process_portrait(name: str, src: Path) -> None:
    img = Image.open(src).convert("RGB")
    # Crisp 128x128 arcade portrait
    img = img.resize((128, 128), Image.Resampling.LANCZOS)
    img = ImageEnhance.Sharpness(img).enhance(1.15)
    quant = img.quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    out_path = PORTRAITS_DIR / f"{name}.png"
    quant.save(out_path, format="PNG", optimize=True)
    print(f"Processed portrait {name}: {out_path.stat().st_size // 1024} KB")


def generate_app_icon() -> None:
    """Create a crisp 16-bit pixel-art arcade emblem icon for favicon & PWA."""
    size = 64
    img = Image.new("RGBA", (size, size), (14, 16, 28, 255))
    d = ImageDraw.Draw(img)
    # Outer metallic gold border
    d.rectangle([2, 2, 61, 61], outline=(245, 196, 66, 255), width=2)
    d.rectangle([5, 5, 58, 58], outline=(62, 180, 240, 255), width=1)
    # Diagonal crimson/cyan energy clash background
    for y in range(6, 58):
        for x in range(6, 58):
            if x + y < 62:
                img.putpixel((x, y), (30, 48, 92, 255))
            else:
                img.putpixel((x, y), (88, 22, 36, 255))
    # Bright diagonal lightning slash
    for i in range(8, 56):
        x = 63 - i
        y = i
        for dx in (-2, -1, 0, 1, 2):
            px = x + dx
            if 6 <= px < 58:
                col = (255, 248, 200, 255) if abs(dx) <= 1 else (255, 180, 40, 255)
                img.putpixel((px, y), col)
    # Stylized pixel "PF" monogram
    # 'P'
    d.rectangle([12, 16, 16, 46], fill=(255, 255, 255, 255))
    d.rectangle([16, 16, 28, 20], fill=(255, 255, 255, 255))
    d.rectangle([25, 19, 29, 31], fill=(255, 255, 255, 255))
    d.rectangle([16, 28, 28, 32], fill=(255, 255, 255, 255))
    # 'F'
    d.rectangle([36, 18, 40, 48], fill=(255, 224, 96, 255))
    d.rectangle([40, 18, 52, 22], fill=(255, 224, 96, 255))
    d.rectangle([40, 30, 49, 34], fill=(255, 224, 96, 255))

    for out_sz in (64, 192, 512):
        scaled = img.resize((out_sz, out_sz), Image.Resampling.NEAREST)
        scaled.save(ICONS_DIR / f"icon-{out_sz}.png", format="PNG", optimize=True)
    print("Generated pixel-art app icons (64, 192, 512)")


def main() -> None:
    ARENAS_DIR.mkdir(parents=True, exist_ok=True)
    PORTRAITS_DIR.mkdir(parents=True, exist_ok=True)
    ICONS_DIR.mkdir(parents=True, exist_ok=True)

    for name, prefix in ARENA_PREFIXES.items():
        process_arena(name, find_latest(prefix))
    for name, prefix in PORTRAIT_PREFIXES.items():
        process_portrait(name, find_latest(prefix))
    generate_app_icon()


if __name__ == "__main__":
    main()
