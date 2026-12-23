import { ARENA_IDS } from '@shared/arenas/arenas.js';
import { FIGHTER_IDS } from '@shared/characters/roster.js';
import type { ArenaId, FighterAnimation, FighterId } from '@shared/types/index.js';

export interface SpriteSheetMeta {
  frameWidth: number;
  frameHeight: number;
  groundY: number;
  cols: number;
  rows: number;
  animations: Record<FighterAnimation, { start: number; count: number }>;
}

export interface LoadedAssets {
  spriteMeta: SpriteSheetMeta;
  sprites: Record<FighterId, HTMLImageElement>;
  portraits: Record<FighterId, HTMLImageElement>;
  arenas: Record<ArenaId, HTMLImageElement>;
  loadTimeMs: number;
}

function resolveAssetUrl(relPath: string): string {
  // Works cleanly for both Vite base '/Pixel_Fights_Game/' (GitHub Pages) and '/' (LAN Server & Admin)
  const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const cleanRel = relPath.startsWith('/') ? relPath.slice(1) : relPath;
  return `${normalizedBase}${cleanRel}`;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load asset: ${url}`));
    img.src = url;
  });
}

let cachedPromise: Promise<LoadedAssets> | null = null;

export function getAssetUrl(relPath: string): string {
  return resolveAssetUrl(relPath);
}

export function loadAllGameAssets(): Promise<LoadedAssets> {
  if (cachedPromise) return cachedPromise;
  cachedPromise = (async () => {
    const t0 = performance.now();
    const metaResp = await fetch(resolveAssetUrl('assets/sprites/sprites.json'));
    if (!metaResp.ok) throw new Error(`Failed to load sprites.json (${metaResp.status})`);
    const spriteMeta = (await metaResp.json()) as SpriteSheetMeta;

    const spriteEntries = await Promise.all(
      FIGHTER_IDS.map(async (id) => [id, await loadImage(resolveAssetUrl(`assets/sprites/${id}.png`))] as const),
    );
    const portraitEntries = await Promise.all(
      FIGHTER_IDS.map(async (id) => [id, await loadImage(resolveAssetUrl(`assets/portraits/${id}.png`))] as const),
    );
    const arenaEntries = await Promise.all(
      ARENA_IDS.map(async (id) => [id, await loadImage(resolveAssetUrl(`assets/arenas/${id}.png`))] as const),
    );

    const sprites = Object.fromEntries(spriteEntries) as Record<FighterId, HTMLImageElement>;
    const portraits = Object.fromEntries(portraitEntries) as Record<FighterId, HTMLImageElement>;
    const arenas = Object.fromEntries(arenaEntries) as Record<ArenaId, HTMLImageElement>;

    return {
      spriteMeta,
      sprites,
      portraits,
      arenas,
      loadTimeMs: Math.round(performance.now() - t0),
    };
  })();
  return cachedPromise;
}
