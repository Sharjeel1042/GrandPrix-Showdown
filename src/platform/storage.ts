// Versioned, compact save. Uses the CrazyGames Data module when available (it mirrors localStorage and
// syncs to the account), otherwise localStorage, otherwise memory (e.g. Safari private mode).
import type { DifficultyId } from '../data/difficulty';
import { INITIAL_UNLOCKED } from '../data/points';
import { TRACKS } from '../data/tracks';
import { crazy } from './crazy';

export type QualitySetting = 'auto' | 'low' | 'medium' | 'high';
export type CameraMode = 'chase' | 'tcam';

export interface Settings {
  quality: QualitySetting;
  volume: number; // 0..1
  muted: boolean;
  camera: CameraMode;
  showFps: boolean;
  autoAccelerate: boolean; // touch helper
  /** Show the dynamic racing line (green = accelerate, red = brake). */
  racingLine: boolean;
}

export interface ChampState {
  car: string;
  difficulty: DifficultyId;
  round: number; // index of the next track
  /** Race laps per round, and whether each round has a practice + qualifying session first. */
  laps: number;
  weekend: boolean;
  /** Car id per grid slot; slot 0 is the player. */
  grid: string[];
  names: string[];
  points: number[];
}

export interface SaveData {
  v: 2;
  unlocked: number;
  /** Best lap (milliseconds) per track id, per car id. */
  records: Record<string, Record<string, number>>;
  car: string;
  difficulty: DifficultyId;
  laps: number;
  /** Last choice: practice + qualifying before races. */
  weekend: boolean;
  settings: Settings;
  champ: ChampState | null;
  stats: { races: number; wins: number; podiums: number; champWins: number };
}

const KEY = 'gps.save';
const GHOST_PREFIX = 'gps.ghost.';
export const SAVE_VERSION = 2;

export function defaultSave(): SaveData {
  return {
    v: 2,
    unlocked: INITIAL_UNLOCKED,
    records: {},
    car: 'viper',
    difficulty: 'medium',
    laps: 3,
    weekend: false,
    settings: { quality: 'auto', volume: 0.8, muted: false, camera: 'chase', showFps: false, autoAccelerate: false, racingLine: false },
    champ: null,
    stats: { races: 0, wins: 0, podiums: 0, champWins: 0 },
  };
}

const memory = new Map<string, string>();

function rawGet(key: string): string | null {
  const fromSdk = crazy.dataGet(key);
  if (fromSdk !== undefined) return fromSdk;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function rawSet(key: string, value: string): void {
  if (crazy.dataSet(key, value)) return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
}

function rawRemove(key: string): void {
  crazy.dataRemove(key);
  try { window.localStorage.removeItem(key); } catch { memory.delete(key); }
}

/** Upgrade older save versions here. Unknown/corrupt data falls back to defaults. */
function migrate(data: unknown): SaveData {
  const d = defaultSave();
  if (!data || typeof data !== 'object') return d;
  const o = data as Partial<Omit<SaveData, 'v'>> & { v?: number };
  if (o.v !== 1 && o.v !== SAVE_VERSION) return d;
  // v1 -> v2: lap choice / weekend flag on the championship, racingLine setting (defaults fill the gaps).
  const champ = o.champ ? { ...o.champ, laps: o.champ.laps ?? 3, weekend: o.champ.weekend ?? false } : null;
  return {
    ...d,
    ...o,
    v: SAVE_VERSION,
    champ,
    settings: { ...d.settings, ...(o.settings ?? {}) },
    stats: { ...d.stats, ...(o.stats ?? {}) },
    records: o.records ?? {},
    unlocked: Math.max(INITIAL_UNLOCKED, Math.min(TRACKS.length, o.unlocked ?? INITIAL_UNLOCKED)),
  };
}

export class Storage {
  data: SaveData = defaultSave();

  load(): SaveData {
    try {
      const raw = rawGet(KEY);
      this.data = raw ? migrate(JSON.parse(raw)) : defaultSave();
    } catch {
      this.data = defaultSave();
    }
    return this.data;
  }

  save(): void {
    try {
      rawSet(KEY, JSON.stringify(this.data));
    } catch (e) {
      console.warn('save failed', e);
    }
  }

  /** Returns true if this is a new record for (track, car). */
  submitLap(trackId: string, carId: string, seconds: number): boolean {
    const ms = Math.round(seconds * 1000);
    const t = (this.data.records[trackId] ??= {});
    const prev = t[carId];
    if (prev === undefined || ms < prev) {
      t[carId] = ms;
      this.save();
      return true;
    }
    return false;
  }

  record(trackId: string, carId: string): number | undefined {
    const ms = this.data.records[trackId]?.[carId];
    return ms === undefined ? undefined : ms / 1000;
  }

  /** Best lap on a track across all cars. */
  trackRecord(trackId: string): { car: string; time: number } | undefined {
    const t = this.data.records[trackId];
    if (!t) return undefined;
    let best: { car: string; time: number } | undefined;
    for (const [car, ms] of Object.entries(t)) if (!best || ms / 1000 < best.time) best = { car, time: ms / 1000 };
    return best;
  }

  loadGhost(trackId: string): string | null {
    try { return rawGet(GHOST_PREFIX + trackId); } catch { return null; }
  }

  saveGhost(trackId: string, encoded: string): void {
    rawSet(GHOST_PREFIX + trackId, encoded);
  }

  resetAll(): void {
    rawRemove(KEY);
    for (const t of TRACKS) rawRemove(GHOST_PREFIX + t.id);
    this.data = defaultSave();
    this.save();
  }
}

export const storage = new Storage();
