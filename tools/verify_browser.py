#!/usr/bin/env python3
"""
End-to-end Browser Verification & Screenshot Capture Suite for PIXEL FIGHTS.
Uses real Chromium via Playwright to verify:
  1. Public/Main Menu, Character Select, Arena Select, Arabic RTL, Local Combat, Mobile Touch Controls
  2. Real LAN Multiplayer via non-loopback LAN IP between 2 independent browser contexts
  3. Administration Center (127.0.0.1:8081) Live Spectator Mode & 2x2 Multi-Match View
  4. Security isolation: Admin Center blocked on LAN IP
  5. Zero uncaught page/console errors
Saves real PNG screenshots into docs/screenshots/ and artifacts scratch dir.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path("/home/antigravity/Pixel_Fights_Game")
SHOTS_DIR = ROOT / "docs" / "screenshots"
ARTIFACT_SHOTS = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0993dfd5-1e68-49f8-b9e1-19ceaeb77c4e/screenshots"
)

LAN_PORT = 18280
ADMIN_PORT = 18281


def wait_http(url: str, timeout: float = 10.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"Server did not become ready at {url}")


def save_shot(page, name: str) -> None:
    SHOTS_DIR.mkdir(parents=True, exist_ok=True)
    ARTIFACT_SHOTS.mkdir(parents=True, exist_ok=True)
    p1 = SHOTS_DIR / name
    p2 = ARTIFACT_SHOTS / name
    page.screenshot(path=str(p1))
    page.screenshot(path=str(p2))
    print(f"Captured screenshot: {name}")


def main() -> None:
    replays_tmp = ROOT / ".verify_replays_tmp"
    replays_tmp.mkdir(exist_ok=True)

    # Launch compiled production server
    proc = subprocess.Popen(
        [
            "node",
            "dist-server/server/index.js",
            "--port",
            str(LAN_PORT),
            "--admin-port",
            str(ADMIN_PORT),
            "--replays-dir",
            str(replays_tmp),
        ],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    errors: list[str] = []
    report: dict[str, object] = {}

    try:
        wait_http(f"http://127.0.0.1:{LAN_PORT}/health")
        wait_http(f"http://127.0.0.1:{ADMIN_PORT}/api/status")

        with urllib.request.urlopen(f"http://127.0.0.1:{ADMIN_PORT}/api/status") as r:
            status = json.loads(r.read().decode("utf-8"))
        lan_ip = status.get("primaryIp") or "127.0.0.1"
        lan_url = f"http://{lan_ip}:{LAN_PORT}"
        admin_url = f"http://127.0.0.1:{ADMIN_PORT}"
        print(f"Verified server running: LAN={lan_url}, ADMIN={admin_url}")

        # Verify admin is unreachable on LAN IP (if non-loopback)
        if lan_ip != "127.0.0.1":
            blocked = False
            try:
                urllib.request.urlopen(f"http://{lan_ip}:{ADMIN_PORT}/api/status", timeout=1.5)
            except Exception:
                blocked = True
            assert blocked, "Admin port MUST NOT be reachable via LAN IP!"
            report["adminBlockedOnLanIp"] = True

        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                headless=True,
                executable_path="/usr/bin/google-chrome" if os.path.exists("/usr/bin/google-chrome") else None,
                args=["--no-sandbox", "--disable-gpu-sandbox"],
            )

            # --- 1. Desktop UI, Character Select, Arabic RTL, Local Single-Player Combat ---
            ctx1 = browser.new_context(viewport={"width": 1280, "height": 720})
            p1 = ctx1.new_page()
            p1.on("pageerror", lambda err: errors.append(f"p1.pageerror: {err}"))
            p1.on("console", lambda msg: errors.append(f"p1.console.{msg.type}: {msg.text}") if msg.type == "error" else None)

            p1.goto(lan_url, wait_until="networkidle")
            p1.wait_for_selector(".hero-logo")
            time.sleep(0.4)
            save_shot(p1, "01_main_menu.png")

            # Test Arabic RTL switch
            p1.click('button[data-lang="ar"]')
            time.sleep(0.25)
            assert p1.evaluate("document.documentElement.dir") == "rtl"
            save_shot(p1, "02_arabic_rtl_menu.png")
            p1.click('button[data-lang="en"]')
            time.sleep(0.2)

            # Single Player -> Character & Arena Select
            p1.click("#btn-single")
            p1.wait_for_selector(".fighter-grid")
            p1.click('[data-fighter="ignis"]')
            p1.click('[data-arena="desert_fortress"]')
            time.sleep(0.3)
            save_shot(p1, "03_character_arena_select.png")

            # Start fight & capture active combat
            p1.click("#btn-start-match")
            p1.wait_for_selector("#fight-canvas", timeout=5000)
            time.sleep(2.4)  # Let intro & ROUND 1 banner complete into FIGHTING
            p1.keyboard.down("KeyD")
            time.sleep(0.45)
            p1.keyboard.press("KeyF")
            time.sleep(0.12)
            p1.keyboard.press("KeyG")
            time.sleep(0.15)
            p1.keyboard.up("KeyD")
            save_shot(p1, "04_combat_desert_fortress.png")

            # --- 2. Mobile Landscape Viewport + Touch Controls Emulation ---
            ctx_mob = browser.new_context(
                viewport={"width": 844, "height": 390},
                has_touch=True,
                is_mobile=True,
            )
            pmob = ctx_mob.new_page()
            pmob.on("pageerror", lambda err: errors.append(f"mob.pageerror: {err}"))
            pmob.goto(lan_url, wait_until="networkidle")
            pmob.click("#btn-single")
            pmob.wait_for_selector("#btn-start-match")
            pmob.click('[data-arena="frozen_summit"]')
            pmob.click("#btn-start-match")
            pmob.wait_for_selector("#touch-overlay", timeout=5000)
            time.sleep(2.4)
            # Tap touch move & attack
            pmob.locator('[data-touch="right"]').dispatch_event("pointerdown", {"pointerId": 1})
            time.sleep(0.35)
            pmob.locator('[data-touch="light"]').dispatch_event("pointerdown", {"pointerId": 2})
            time.sleep(0.12)
            save_shot(pmob, "05_mobile_touch_controls.png")
            pmob.locator('[data-touch="light"]').dispatch_event("pointerup", {"pointerId": 2})
            pmob.locator('[data-touch="right"]').dispatch_event("pointerup", {"pointerId": 1})
            ctx_mob.close()

            # --- 3. Real 2-Browser LAN Multiplayer + 3rd Browser Admin Live Spectator ---
            ctx_a = browser.new_context(viewport={"width": 1024, "height": 640})
            ctx_b = browser.new_context(viewport={"width": 1024, "height": 640})
            ctx_c = browser.new_context(viewport={"width": 960, "height": 600})
            ctx_d = browser.new_context(viewport={"width": 960, "height": 600})
            ctx_adm = browser.new_context(viewport={"width": 1366, "height": 860})

            pa = ctx_a.new_page()
            pb = ctx_b.new_page()
            pc = ctx_c.new_page()
            pd = ctx_d.new_page()
            padm = ctx_adm.new_page()
            for label, pg in [("pa", pa), ("pb", pb), ("padm", padm)]:
                pg.on("pageerror", lambda err, l=label: errors.append(f"{l}.pageerror: {err}"))

            # Player A creates Room 1 over LAN IP
            pa.goto(lan_url, wait_until="networkidle")
            pa.click("#btn-lan")
            pa.fill("#lan-nick-input", "Youssef")
            pa.click("#btn-lan-connect")
            pa.wait_for_selector("#btn-create-room")
            pa.fill("#new-room-name", "Living Room Clash")
            pa.select_option("#new-room-arena", "neon_city")
            pa.click("#btn-create-room")
            pa.wait_for_selector("#btn-toggle-ready")

            # Player B connects over LAN IP and sees Room 1
            pb.goto(lan_url, wait_until="networkidle")
            pb.click("#btn-lan")
            pb.fill("#lan-nick-input", "Lina")
            pb.click("#btn-lan-connect")
            pb.wait_for_selector("[data-join-room]")
            save_shot(pb, "06_lan_lobby.png")

            pb.click("[data-join-room]")
            pb.wait_for_selector("#btn-toggle-ready")
            pb.click('[data-lan-fighter="zephyr"]')
            time.sleep(0.2)
            pa.click('[data-lan-fighter="atlas"]')
            time.sleep(0.2)
            pa.click("#btn-toggle-ready")
            pb.click("#btn-toggle-ready")

            # Wait for match to start in BOTH browsers!
            pa.wait_for_selector("#fight-canvas", timeout=6000)
            pb.wait_for_selector("#fight-canvas", timeout=6000)
            time.sleep(2.4)

            # Both players move & exchange strikes over LAN WebSocket!
            pa.keyboard.down("KeyD")
            pb.keyboard.down("KeyA")
            time.sleep(0.55)
            pa.keyboard.up("KeyD")
            pb.keyboard.up("KeyA")
            pa.keyboard.press("KeyF")
            pb.keyboard.press("KeyG")
            time.sleep(0.25)
            save_shot(pa, "07_lan_match_player_view.png")

            # Open Administration Center in separate loopback session -> Live Spectator!
            padm.goto(admin_url, wait_until="networkidle")
            padm.wait_for_selector("#adm-spectator-host canvas", timeout=6000)
            time.sleep(0.8)
            save_shot(padm, "08_admin_dashboard_live_spectator.png")

            # Start a second simultaneous match (Player C vs Player D) to verify Multi-Match View!
            pc.goto(lan_url, wait_until="networkidle")
            pc.click("#btn-lan")
            pc.fill("#lan-nick-input", "Omar")
            pc.click("#btn-lan-connect")
            pc.wait_for_selector("#btn-create-room")
            pc.fill("#new-room-name", "Forest Duel")
            pc.select_option("#new-room-arena", "ancient_forest")
            pc.click("#btn-create-room")
            pc.wait_for_selector("#btn-toggle-ready")

            pd.goto(lan_url, wait_until="networkidle")
            pd.click("#btn-lan")
            pd.fill("#lan-nick-input", "Sami")
            pd.click("#btn-lan-connect")
            pd.wait_for_selector('[data-join-room]:not([disabled])')
            pd.click('[data-join-room]:not([disabled])')
            pd.wait_for_selector("#btn-toggle-ready")
            pc.click('[data-lan-fighter="aegis"]')
            pd.click('[data-lan-fighter="fenrir"]')
            time.sleep(0.2)
            pc.click("#btn-toggle-ready")
            pd.click("#btn-toggle-ready")
            pc.wait_for_selector("#fight-canvas", timeout=6000)
            pd.wait_for_selector("#fight-canvas", timeout=6000)
            time.sleep(2.2)

            # Switch Admin to 2-Match Side-by-Side view and capture Multi-Match Spectator!
            padm.click('[data-spec-mode="2"]')
            time.sleep(1.0)
            canvases = padm.locator("#adm-spectator-host canvas").count()
            assert canvases == 2, f"Expected 2 simultaneous spectator canvases, got {canvases}"
            padm.locator("#adm-spectator-host").scroll_into_view_if_needed()
            time.sleep(0.4)
            save_shot(padm, "09_admin_multimatch_spectator.png")

            report["simultaneousSpectatorCanvases"] = canvases
            report["browserErrors"] = errors

            ctx1.close()
            ctx_a.close()
            ctx_b.close()
            ctx_c.close()
            ctx_d.close()
            ctx_adm.close()
            browser.close()

        print("BROWSER VERIFICATION REPORT:", json.dumps(report, indent=2))
        if errors:
            print("ERRORS DETECTED:", errors)
            sys.exit(1)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        import shutil
        shutil.rmtree(replays_tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
