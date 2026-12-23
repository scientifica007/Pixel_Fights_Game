import type { ArenaId } from '../types/index.js';

export interface ArenaConfig {
  id: ArenaId;
  nameKey: string;
  descKey: string;
  imagePath: string;
  thumbPath: string;
  ambientTint: string;
  floorShadowColor: string;
  weather: 'neon_rain' | 'desert_dust' | 'forest_leaves' | 'summit_snow';
  lightingAccent: string;
}

export const ARENA_IDS: readonly ArenaId[] = [
  'neon_city',
  'desert_fortress',
  'ancient_forest',
  'frozen_summit',
] as const;

export const ARENAS: Record<ArenaId, ArenaConfig> = {
  neon_city: {
    id: 'neon_city',
    nameKey: 'arena.neon_city.name',
    descKey: 'arena.neon_city.desc',
    imagePath: 'assets/arenas/neon_city.png',
    thumbPath: 'assets/arenas/neon_city_thumb.png',
    ambientTint: 'rgba(20, 12, 48, 0.12)',
    floorShadowColor: 'rgba(10, 6, 24, 0.55)',
    weather: 'neon_rain',
    lightingAccent: '#48e5ff',
  },
  desert_fortress: {
    id: 'desert_fortress',
    nameKey: 'arena.desert_fortress.name',
    descKey: 'arena.desert_fortress.desc',
    imagePath: 'assets/arenas/desert_fortress.png',
    thumbPath: 'assets/arenas/desert_fortress_thumb.png',
    ambientTint: 'rgba(255, 140, 40, 0.08)',
    floorShadowColor: 'rgba(42, 22, 8, 0.48)',
    weather: 'desert_dust',
    lightingAccent: '#ffaa38',
  },
  ancient_forest: {
    id: 'ancient_forest',
    nameKey: 'arena.ancient_forest.name',
    descKey: 'arena.ancient_forest.desc',
    imagePath: 'assets/arenas/ancient_forest.png',
    thumbPath: 'assets/arenas/ancient_forest_thumb.png',
    ambientTint: 'rgba(40, 180, 100, 0.07)',
    floorShadowColor: 'rgba(12, 28, 16, 0.48)',
    weather: 'forest_leaves',
    lightingAccent: '#6eff9e',
  },
  frozen_summit: {
    id: 'frozen_summit',
    nameKey: 'arena.frozen_summit.name',
    descKey: 'arena.frozen_summit.desc',
    imagePath: 'assets/arenas/frozen_summit.png',
    thumbPath: 'assets/arenas/frozen_summit_thumb.png',
    ambientTint: 'rgba(80, 210, 255, 0.08)',
    floorShadowColor: 'rgba(10, 26, 46, 0.52)',
    weather: 'summit_snow',
    lightingAccent: '#78f0ff',
  },
};

export function isValidArenaId(id: string): id is ArenaId {
  return (ARENA_IDS as readonly string[]).includes(id);
}
