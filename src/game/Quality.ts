// Quality presets + automatic scaling. DPR is capped at 1.5. Real-time shadows only on High.
// Auto mode starts at Medium and drops a level whenever the average FPS stays below 45.
import type { QualitySetting } from '../platform/storage';

export const enum Level { Low = 0, Medium = 1, High = 2 }

export interface QualityPreset {
  pixelRatio: number; // cap applied on top of devicePixelRatio
  shadows: boolean;
  density: number; // scenery density
  fogScale: number; // multiplies fog far (lower = less overdraw far away)
  smoke: number; // tyre smoke/dust particle budget (see TYRE_FX.smokeMax)
  sparks: number; // underbody spark budget (see SPARKS.max)
  mirrorEvery: number; // each side mirror re-renders every Nth frame (mirrors alternate); 0 = off
}

export const PRESETS: Record<Level, QualityPreset> = {
  [Level.Low]: { pixelRatio: 0.85, shadows: false, density: 0.4, fogScale: 0.75, smoke: 80, sparks: 140, mirrorEvery: 4 },
  [Level.Medium]: { pixelRatio: 1.25, shadows: false, density: 0.75, fogScale: 1, smoke: 200, sparks: 300, mirrorEvery: 2 },
  [Level.High]: { pixelRatio: 1.5, shadows: true, density: 1, fogScale: 1, smoke: 320, sparks: 480, mirrorEvery: 1 },
};

export const MAX_DPR = 1.5;
const LOW_FPS = 45;

export class Quality {
  setting: QualitySetting = 'auto';
  level: Level = Level.Medium;
  private acc = 0;
  private frames = 0;
  private lowStreak = 0;
  private warmup = 3;
  fps = 60;
  /** Number of automatic downgrades (for tests/telemetry). */
  downgrades = 0;

  setSetting(s: QualitySetting): void {
    this.setting = s;
    this.level = s === 'low' ? Level.Low : s === 'high' ? Level.High : Level.Medium;
    this.resetWindow();
  }

  resetWindow(): void {
    this.acc = 0;
    this.frames = 0;
    this.lowStreak = 0;
    this.warmup = 3;
  }

  get preset(): QualityPreset {
    return PRESETS[this.level];
  }

  pixelRatio(): number {
    const dpr = window.devicePixelRatio || 1;
    if (this.level === Level.High) return Math.min(dpr, MAX_DPR);
    if (this.level === Level.Medium) return Math.min(dpr, 1.25);
    return Math.min(dpr, 1) * PRESETS[Level.Low].pixelRatio;
  }

  /**
   * Feed real frame times (seconds). Returns true when auto mode changed the level.
   * Only call while a race is being rendered.
   */
  sample(dt: number): boolean {
    if (dt <= 0 || dt > 0.5) return false;
    if (this.warmup > 0) { this.warmup -= dt; return false; }
    this.acc += dt;
    this.frames++;
    if (this.acc < 1) return false;
    this.fps = this.frames / this.acc;
    this.acc = 0;
    this.frames = 0;
    if (this.setting !== 'auto') return false;
    if (this.fps < LOW_FPS) this.lowStreak++; else this.lowStreak = 0;
    if (this.lowStreak >= 3 && this.level > Level.Low) {
      this.level = (this.level - 1) as Level;
      this.downgrades++;
      this.lowStreak = 0;
      this.warmup = 2;
      return true;
    }
    return false;
  }
}
