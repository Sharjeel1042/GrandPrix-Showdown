// Visual themes (scenery) and time-of-day lighting presets, referenced by tracks.ts.
import type { ThemeId, TimeOfDay } from './tracks';

export type SceneryKind =
  | 'pine' | 'tree' | 'palm' | 'cactus' | 'rock' | 'bush' | 'building' | 'tower' | 'container'
  | 'crane' | 'lamp' | 'neonPost' | 'grandstand' | 'tyreStack' | 'dune' | 'mesa' | 'mountain' | 'hill' | 'billboard';

export interface ScatterDef {
  kind: SceneryKind;
  /** 'area' = random in the infield/outfield, 'roadside' = along the barrier, 'backdrop' = far ring. */
  mode: 'area' | 'roadside' | 'backdrop';
  count: number;
  scale: [number, number];
  /** roadside: distance beyond the barrier; area: min distance from the barrier. */
  offset?: number;
  /** Per-instance colour palette (random pick, multiplied with vertex colours). */
  palette?: number[];
}

export interface ThemeDef {
  ground: number;
  verge: number;
  roadTint: number;
  barrierColors: [number, number];
  scenery: ScatterDef[];
  water?: boolean;
  aurora?: boolean;
}

export interface LightingDef {
  skyTop: number;
  skyHorizon: number;
  skyBottom: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  sun: number;
  sunIntensity: number;
  sunDir: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  stars: boolean;
  sunDisk: boolean;
}

export const LIGHTING: Record<TimeOfDay, LightingDef> = {
  day: { skyTop: 0x2f6fd6, skyHorizon: 0xbfdcf5, skyBottom: 0xd9e6ef, fog: 0xc6dcef, fogNear: 250, fogFar: 1900, sun: 0xfff3dd, sunIntensity: 2.2, sunDir: [0.4, 0.8, 0.3], hemiSky: 0xcfe6ff, hemiGround: 0x5d6b4a, hemiIntensity: 1.3, stars: false, sunDisk: true },
  evening: { skyTop: 0x27306b, skyHorizon: 0xf0a060, skyBottom: 0x6a4a50, fog: 0xc08a70, fogNear: 200, fogFar: 1600, sun: 0xffb070, sunIntensity: 1.8, sunDir: [-0.6, 0.35, 0.5], hemiSky: 0xffc4a0, hemiGround: 0x403a40, hemiIntensity: 1.0, stars: false, sunDisk: true },
  night: { skyTop: 0x02040e, skyHorizon: 0x14224a, skyBottom: 0x050812, fog: 0x101a38, fogNear: 150, fogFar: 1500, sun: 0xb0c4ff, sunIntensity: 1.5, sunDir: [0.3, 0.7, -0.4], hemiSky: 0x8090d0, hemiGround: 0x2a2a44, hemiIntensity: 1.7, stars: true, sunDisk: false },
  sunset: { skyTop: 0x3a2a6a, skyHorizon: 0xff7a3a, skyBottom: 0x7a3a3a, fog: 0xe08a5a, fogNear: 220, fogFar: 1700, sun: 0xff9a5a, sunIntensity: 2.0, sunDir: [0.7, 0.22, -0.5], hemiSky: 0xffb090, hemiGround: 0x4a3a30, hemiIntensity: 1.0, stars: false, sunDisk: true },
  overcast: { skyTop: 0x6c7880, skyHorizon: 0xa8b4b8, skyBottom: 0x8a9598, fog: 0x9aa6aa, fogNear: 60, fogFar: 750, sun: 0xe8eef0, sunIntensity: 1.1, sunDir: [0.2, 0.9, 0.3], hemiSky: 0xdfe8ec, hemiGround: 0x4a5a48, hemiIntensity: 1.5, stars: false, sunDisk: false },
};

const GREENS = [0x2f6b2a, 0x3c7d33, 0x285a24, 0x4a8a3a];
const CROWD = [0xffffff];

export const THEMES: Record<ThemeId, ThemeDef> = {
  desert: {
    ground: 0xd8b27a, verge: 0xc9a066, roadTint: 0xffffff, barrierColors: [0xd0d4d8, 0x9aa0a8],
    scenery: [
      { kind: 'cactus', mode: 'area', count: 220, scale: [0.8, 1.6], offset: 10 },
      { kind: 'rock', mode: 'area', count: 160, scale: [0.6, 2.5], offset: 8, palette: [0xc08a5a, 0xa8744a, 0xd09a6a] },
      { kind: 'mesa', mode: 'backdrop', count: 26, scale: [0.8, 1.8] },
      { kind: 'tower', mode: 'backdrop', count: 30, scale: [0.6, 1.4], palette: [0x9ab0c8, 0xb8c8d8, 0x7088a8] },
      { kind: 'grandstand', mode: 'roadside', count: 4, scale: [1, 1], offset: 4, palette: CROWD },
      { kind: 'billboard', mode: 'roadside', count: 12, scale: [1, 1], offset: 2 },
    ],
  },
  mountain: {
    ground: 0x55693f, verge: 0x5f7a44, roadTint: 0xf2f2f2, barrierColors: [0xc8ccd0, 0x8a9098],
    scenery: [
      { kind: 'pine', mode: 'area', count: 520, scale: [0.8, 1.6], offset: 10, palette: GREENS },
      { kind: 'rock', mode: 'area', count: 120, scale: [0.6, 2.2], offset: 8, palette: [0x8a8478, 0x6e6a62] },
      { kind: 'mountain', mode: 'backdrop', count: 22, scale: [1.0, 2.0], palette: [0x6a6a78, 0x5a6068, 0x7a7480] },
      { kind: 'grandstand', mode: 'roadside', count: 3, scale: [1, 1], offset: 4, palette: CROWD },
      { kind: 'billboard', mode: 'roadside', count: 10, scale: [1, 1], offset: 2 },
    ],
  },
  neon: {
    ground: 0x2a3450, verge: 0x36405e, roadTint: 0xe0e6ff, barrierColors: [0x2a2f45, 0xff2d9a],
    aurora: true,
    scenery: [
      { kind: 'neonPost', mode: 'roadside', count: 90, scale: [1, 1], offset: 2, palette: [0x00f0ff, 0xff2d9a, 0x9a5bff, 0x3dff8a] },
      { kind: 'tower', mode: 'backdrop', count: 40, scale: [0.8, 1.8], palette: [0x2a3050, 0x343a60, 0x202640] },
      { kind: 'mountain', mode: 'backdrop', count: 14, scale: [1.0, 1.8], palette: [0x1c2236, 0x242a40] },
      { kind: 'grandstand', mode: 'roadside', count: 4, scale: [1, 1], offset: 4, palette: CROWD },
      { kind: 'rock', mode: 'area', count: 60, scale: [0.6, 1.8], offset: 10, palette: [0x2a3044, 0x343a50] },
    ],
  },
  sunset: {
    ground: 0x5f7a3c, verge: 0x6a8a44, roadTint: 0xffffff, barrierColors: [0xe8e8e8, 0xd02a2a],
    scenery: [
      { kind: 'tree', mode: 'area', count: 260, scale: [0.8, 1.5], offset: 12, palette: [0x4a7a30, 0x6a8a30, 0x8a7a30] },
      { kind: 'hill', mode: 'backdrop', count: 26, scale: [1, 2], palette: [0x6a7a40, 0x5a6a3a] },
      { kind: 'grandstand', mode: 'roadside', count: 6, scale: [1, 1], offset: 4, palette: CROWD },
      { kind: 'tyreStack', mode: 'roadside', count: 40, scale: [1, 1], offset: 0.5 },
      { kind: 'billboard', mode: 'roadside', count: 14, scale: [1, 1], offset: 2 },
    ],
  },
  harbor: {
    ground: 0x7d7f80, verge: 0x8a8c8e, roadTint: 0xf0f0f0, barrierColors: [0xe0e0e0, 0x2a6ad0],
    water: true,
    scenery: [
      { kind: 'building', mode: 'area', count: 160, scale: [0.8, 1.6], offset: 6, palette: [0xd8c8a8, 0xc0a080, 0xe8e0d0, 0xa8b0b8, 0xc8a8a0] },
      { kind: 'container', mode: 'area', count: 120, scale: [1, 1], offset: 6, palette: [0xc0392b, 0x2980b9, 0x27ae60, 0xf39c12, 0x8e44ad] },
      { kind: 'crane', mode: 'area', count: 8, scale: [1, 1.3], offset: 20, palette: [0xf0b020, 0xd03020] },
      { kind: 'lamp', mode: 'roadside', count: 60, scale: [1, 1], offset: 1.5, palette: [0xfff0c0] },
      { kind: 'palm', mode: 'roadside', count: 40, scale: [0.9, 1.3], offset: 3 },
      { kind: 'grandstand', mode: 'roadside', count: 3, scale: [1, 1], offset: 3, palette: CROWD },
    ],
  },
  dunes: {
    ground: 0xe0c08a, verge: 0xd4b07a, roadTint: 0xfff4e8, barrierColors: [0xf0e0c0, 0xd05a2a],
    scenery: [
      { kind: 'dune', mode: 'area', count: 110, scale: [1, 2.6], offset: 20, palette: [0xe8c890, 0xd8b480, 0xf0d0a0] },
      { kind: 'palm', mode: 'area', count: 70, scale: [0.9, 1.4], offset: 10 },
      { kind: 'rock', mode: 'area', count: 70, scale: [0.6, 2.0], offset: 8, palette: [0xb08050, 0xc89060] },
      { kind: 'dune', mode: 'backdrop', count: 40, scale: [3, 6], palette: [0xe8c890, 0xd8b480] },
      { kind: 'grandstand', mode: 'roadside', count: 3, scale: [1, 1], offset: 4, palette: CROWD },
      { kind: 'billboard', mode: 'roadside', count: 10, scale: [1, 1], offset: 2 },
    ],
  },
  forest: {
    ground: 0x3a5530, verge: 0x46663a, roadTint: 0xd8dcd8, barrierColors: [0xb8bcc0, 0x7a8088],
    scenery: [
      { kind: 'pine', mode: 'area', count: 700, scale: [0.9, 1.8], offset: 6, palette: GREENS },
      { kind: 'tree', mode: 'area', count: 260, scale: [0.9, 1.6], offset: 6, palette: GREENS },
      { kind: 'bush', mode: 'roadside', count: 120, scale: [0.7, 1.4], offset: 1.5, palette: GREENS },
      { kind: 'hill', mode: 'backdrop', count: 20, scale: [1, 2], palette: [0x2f4a2a, 0x3a5530] },
      { kind: 'grandstand', mode: 'roadside', count: 2, scale: [1, 1], offset: 4, palette: CROWD },
    ],
  },
  city: {
    ground: 0x6a6460, verge: 0x7a746e, roadTint: 0xe8e4e0, barrierColors: [0xd8d0c8, 0xc0392b],
    scenery: [
      { kind: 'building', mode: 'roadside', count: 220, scale: [0.9, 1.5], offset: 2.5, palette: [0xc8a080, 0xb08868, 0xd8c0a0, 0xa07860, 0xe0d0b8, 0x9a8a80] },
      { kind: 'building', mode: 'area', count: 120, scale: [0.9, 1.8], offset: 6, palette: [0xc8a080, 0xb08868, 0xd8c0a0, 0xa07860] },
      { kind: 'lamp', mode: 'roadside', count: 70, scale: [1, 1], offset: 0.6, palette: [0xffd890] },
      { kind: 'tower', mode: 'backdrop', count: 20, scale: [0.6, 1.2], palette: [0x8a7a70, 0x9a8a80] },
    ],
  },
  alpine: {
    ground: 0x6a7a5a, verge: 0x7a8a62, roadTint: 0xf0f0f0, barrierColors: [0xd0d4d8, 0x9aa0a8],
    scenery: [
      { kind: 'pine', mode: 'area', count: 380, scale: [0.8, 1.5], offset: 8, palette: GREENS },
      { kind: 'rock', mode: 'area', count: 200, scale: [0.8, 3.0], offset: 6, palette: [0x8a8a8a, 0x9a948a, 0x7a7a80] },
      { kind: 'mountain', mode: 'backdrop', count: 26, scale: [1.2, 2.4], palette: [0x8a90a0, 0x9aa0b0, 0x7a8090] },
      { kind: 'grandstand', mode: 'roadside', count: 2, scale: [1, 1], offset: 4, palette: CROWD },
    ],
  },
  park: {
    ground: 0x4f8a3a, verge: 0x5a9a42, roadTint: 0xffffff, barrierColors: [0xf0f0f0, 0x2a2a2a],
    scenery: [
      { kind: 'tree', mode: 'area', count: 280, scale: [0.8, 1.5], offset: 8, palette: GREENS },
      { kind: 'bush', mode: 'area', count: 120, scale: [0.7, 1.4], offset: 6, palette: GREENS },
      { kind: 'grandstand', mode: 'roadside', count: 6, scale: [1, 1], offset: 4, palette: CROWD },
      { kind: 'tyreStack', mode: 'roadside', count: 50, scale: [1, 1], offset: 0.5 },
      { kind: 'tower', mode: 'backdrop', count: 24, scale: [0.6, 1.2], palette: [0x9ab0c8, 0xb8c8d8] },
      { kind: 'billboard', mode: 'roadside', count: 12, scale: [1, 1], offset: 2 },
    ],
  },
};
