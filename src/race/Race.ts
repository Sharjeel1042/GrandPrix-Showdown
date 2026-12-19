// Race simulation (pure): grid, 5-light start, progress/laps/checkpoints, positions, drafting,
// car-to-car collisions and finishing. Used identically by the game and by the headless sim.
import type { CarDef } from '../data/cars';
import { ENERGY } from '../data/cars';
import { DAMAGE } from '../data/damage';
import type { DifficultyDef } from '../data/difficulty';
import { AIDriver, type RaceView } from '../ai/AIDriver';
import { PitLane } from './PitLane';
import { Rng } from '../core/math';
import { RacingLine } from '../track/RacingLine';
import type { TrackPath } from '../track/TrackPath';
import { CarSim, makeInput, type CarInput } from '../vehicle/CarSim';

export type RacePhase = 'grid' | 'countdown' | 'racing' | 'finished';
export type RaceMode = 'quick' | 'championship' | 'timetrial' | 'sim';

export interface RaceConfig {
  mode: RaceMode;
  laps: number;
  /** Cars on the grid, in grid order. */
  cars: CarDef[];
  /** Grid slot of the human player, -1 for none (sim). */
  playerIndex: number;
  difficulty: DifficultyDef;
  seed: number;
  /** Skip the start-light sequence (sim). */
  instantStart?: boolean;
}

export interface RaceEvents {
  onLap?(carIndex: number, lapTime: number, lapNumber: number): void;
  onFinish?(carIndex: number, position: number, time: number): void;
  onLightsOut?(): void;
  onLight?(count: number): void;
  onCollision?(a: number, b: number, impulse: number): void;
  onOvertake?(carIndex: number): void;
  /** Overtake mode switched on. */
  onOvertakeMode?(carIndex: number): void;
  onAbility?(carIndex: number): void;
  /** Pit-box service started (seconds = stop length) or finished (seconds = 0, car repaired and released). */
  onPit?(carIndex: number, seconds: number): void;
  /** Pit limiter switched on (entering the pit lane) or off (end of the pit lane). */
  onPitLimiter?(carIndex: number, on: boolean): void;
}

export const CHECKPOINTS = 8;
const DT = 1 / 120;
const GRID_SPACING = 8;
const LIGHT_INTERVAL = 0.9;

export class Race implements RaceView {
  readonly path: TrackPath;
  readonly line: RacingLine;
  readonly config: RaceConfig;
  readonly cars: CarSim[] = [];
  readonly drivers: (AIDriver | null)[] = [];
  readonly inputs: CarInput[] = [];
  readonly progress: Float64Array;
  readonly lapsDone: Int32Array;
  readonly lapStart: Float64Array;
  readonly lastLap: Float64Array;
  readonly bestLap: Float64Array;
  readonly finishTime: Float64Array;
  readonly checkpoint: Int32Array;
  readonly lapTimes: number[][];
  readonly maxLateral: Float64Array;
  readonly offroadTime: Float64Array;
  readonly topSpeed: Float64Array;
  /** Positions: order[0] = car index in 1st place. */
  readonly order: number[] = [];
  readonly position: Int32Array; // 1-based per car
  readonly wrongWay: Float64Array;
  phase: RacePhase = 'grid';
  time = 0; // race clock (starts at lights out)
  phaseTime = 0;
  lightsOn = 0;
  private lightsOutAt = 0;
  finishedCount = 0;
  events: RaceEvents = {};
  readonly playerIndex: number;
  readonly pit: PitLane;
  private readonly onPitStop = (i: number, secs: number): void => this.events.onPit?.(i, secs);
  private readonly onPitLimiter = (i: number, on: boolean): void => this.events.onPitLimiter?.(i, on);
  private readonly rng: Rng;
  private readonly prevS: Float64Array;

  constructor(path: TrackPath, config: RaceConfig, line?: RacingLine) {
    this.path = path;
    this.config = config;
    this.line = line ?? new RacingLine(path);
    this.playerIndex = config.playerIndex;
    this.rng = new Rng(config.seed);
    const n = config.cars.length;
    this.progress = new Float64Array(n);
    this.lapsDone = new Int32Array(n);
    this.lapStart = new Float64Array(n);
    this.lastLap = new Float64Array(n);
    this.bestLap = new Float64Array(n).fill(Infinity);
    this.finishTime = new Float64Array(n).fill(Infinity);
    this.checkpoint = new Int32Array(n);
    this.maxLateral = new Float64Array(n);
    this.offroadTime = new Float64Array(n);
    this.topSpeed = new Float64Array(n);
    this.position = new Int32Array(n);
    this.wrongWay = new Float64Array(n);
    this.prevS = new Float64Array(n);
    this.lapTimes = [];
    for (let i = 0; i < n; i++) {
      const car = new CarSim(config.cars[i], i);
      this.cars.push(car);
      this.inputs.push(makeInput());
      this.lapTimes.push([]);
      const isPlayer = i === config.playerIndex;
      this.drivers.push(isPlayer ? null : new AIDriver(car, this.line, config.difficulty, config.seed * 31 + i * 7));
      this.order.push(i);
    }
    this.pit = new PitLane(path, this.cars);
    this.placeGrid();
    if (config.instantStart) {
      this.phase = 'racing';
      this.lightsOn = 0;
    }
  }

  get racing(): boolean {
    return this.phase === 'racing';
  }

  private placeGrid(): void {
    const hw = this.path.halfWidth;
    for (let i = 0; i < this.cars.length; i++) {
      const row = Math.floor(i / 2);
      const s = -6 - row * GRID_SPACING * 2 - (i % 2) * GRID_SPACING;
      const lat = (i % 2 === 0 ? -1 : 1) * Math.min(3.2, hw * 0.45);
      const car = this.cars[i];
      car.place(this.path, this.path.wrapS(s), lat);
      this.progress[i] = s;
      this.prevS[i] = car.q.s;
      this.lapStart[i] = 0;
      this.position[i] = i + 1;
    }
  }

  startCountdown(): void {
    if (this.phase !== 'grid') return;
    this.phase = 'countdown';
    this.phaseTime = 0;
    this.lightsOn = 0;
    this.lightsOutAt = 5 * LIGHT_INTERVAL + 0.6 + this.rng.next() * 1.0;
  }

  /** Advance one fixed physics step. Player input must be written into inputs[playerIndex] beforehand. */
  step(): void {
    const dt = DT;
    this.phaseTime += dt;
    if (this.phase === 'countdown') {
      const lights = Math.min(5, Math.floor(this.phaseTime / LIGHT_INTERVAL) + 1);
      if (lights !== this.lightsOn && this.phaseTime < this.lightsOutAt) {
        this.lightsOn = lights;
        this.events.onLight?.(lights);
      }
      if (this.phaseTime >= this.lightsOutAt) {
        this.phase = 'racing';
        this.lightsOn = 0;
        this.time = 0;
        this.events.onLightsOut?.();
      }
    }
    const racing = this.phase === 'racing' || this.phase === 'finished';
    if (racing) this.time += dt;

    const n = this.cars.length;
    // Drafting
    for (let i = 0; i < n; i++) {
      const c = this.cars[i];
      const range = c.def.stats.draftRange * (c.effect.draftRangeMul ?? 1);
      let best = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const gap = this.progress[j] - this.progress[i];
        if (gap < 4 || gap > range) continue;
        const latDiff = Math.abs(this.cars[j].q.lateral - c.q.lateral);
        if (latDiff > 3.2) continue;
        const strength = (1 - gap / range) * (1 - latDiff / 4);
        if (strength > best) best = strength;
      }
      c.draft = racing && c.speed > 25 ? best : 0;
      c.inDraft = c.draft > 0.05;
    }

    // Controls
    for (let i = 0; i < n; i++) {
      const d = this.drivers[i];
      const inp = this.inputs[i];
      if (this.pit.controls(i, i === this.playerIndex)) this.pit.drive(i, this, inp);
      else if (d) d.update(dt, this, inp);
      if (!racing) {
        // Held on the grid: allow revving visuals only.
        inp.ability = false;
        inp.overtake = false;
      }
    }

    // Physics
    for (let i = 0; i < n; i++) {
      const c = this.cars[i];
      if (!racing) {
        c.frozen = Math.max(c.frozen, dt * 2);
      }
      const wasActive = c.abilityActive;
      const wasOt = c.overtakeTime > 0;
      c.step(dt, this.inputs[i], this.path);
      if (!wasActive && c.abilityActive) this.events.onAbility?.(i);
      if (!wasOt && c.overtakeTime > 0) this.events.onOvertakeMode?.(i);
    }

    this.collide();

    // Pit lane: limiter, parking, service, release.
    this.pit.update(dt, this, racing, this.onPitStop, this.onPitLimiter);

    // Progress / laps
    for (let i = 0; i < n; i++) {
      const c = this.cars[i];
      const ds = this.path.deltaS(this.prevS[i], c.q.s);
      this.prevS[i] = c.q.s;
      this.progress[i] += ds;
      if (!racing) continue;
      const v = Math.abs(c.speed);
      if (v > this.topSpeed[i]) this.topSpeed[i] = v;
      const al = Math.abs(c.q.lateral);
      if (al > this.maxLateral[i]) this.maxLateral[i] = al;
      if (c.surface === 2) this.offroadTime[i] += dt;
      const dir = Math.sin(c.heading) * c.q.tx + Math.cos(c.heading) * c.q.tz;
      this.wrongWay[i] = dir < -0.3 && v > 3 ? this.wrongWay[i] + dt : 0;
      if (this.finishTime[i] < Infinity) continue;
      const L = this.path.length;
      const lapProg = this.progress[i] - this.lapsDone[i] * L;
      // Checkpoints in order
      const cp = this.checkpoint[i];
      if (cp < CHECKPOINTS && lapProg >= ((cp + 1) * L) / (CHECKPOINTS + 1)) this.checkpoint[i] = cp + 1;
      if (lapProg >= L && this.checkpoint[i] >= CHECKPOINTS) {
        const lapTime = this.time - this.lapStart[i];
        this.lapsDone[i]++;
        this.checkpoint[i] = 0;
        this.lapStart[i] = this.time;
        this.lastLap[i] = lapTime;
        this.lapTimes[i].push(lapTime);
        if (lapTime < this.bestLap[i]) this.bestLap[i] = lapTime;
        this.events.onLap?.(i, lapTime, this.lapsDone[i]);
        if (this.lapsDone[i] >= this.config.laps) {
          this.finishTime[i] = this.time;
          this.finishedCount++;
          this.events.onFinish?.(i, this.finishedCount, this.time);
        }
      }
    }
    this.updatePositions();
  }

  private updatePositions(): void {
    const o = this.order;
    const n = o.length;
    // Insertion sort (n = 10, no allocation): finished cars by finish time, then by progress.
    for (let a = 1; a < n; a++) {
      const k = o[a];
      let b = a - 1;
      while (b >= 0 && this.ahead(k, o[b])) {
        o[b + 1] = o[b];
        b--;
      }
      o[b + 1] = k;
    }
    for (let p = 0; p < n; p++) {
      const ci = o[p];
      const newPos = p + 1;
      const oldPos = this.position[ci];
      if (this.phase === 'racing' && newPos < oldPos && this.finishTime[ci] === Infinity && this.time > 1) {
        const car = this.cars[ci];
        car.energy = Math.min(1, car.energy + ENERGY.overtakeBonus * (oldPos - newPos));
        this.events.onOvertake?.(ci);
      }
      this.position[ci] = newPos;
    }
  }

  private ahead(a: number, b: number): boolean {
    const fa = this.finishTime[a], fb = this.finishTime[b];
    if (fa !== fb) return fa < fb;
    return this.progress[a] > this.progress[b];
  }

  /** Car-to-car collisions: each car is three circles along its length. Mass-based impulse response. */
  private collide(): void {
    const cars = this.cars;
    const n = cars.length;
    const R = 1.05;
    const offs = [-1.7, 0, 1.7];
    for (let i = 0; i < n; i++) {
      const a = cars[i];
      for (let j = i + 1; j < n; j++) {
        const b = cars[j];
        const dx0 = b.x - a.x, dz0 = b.z - a.z;
        if (dx0 * dx0 + dz0 * dz0 > 36) continue;
        if (a.ghost || b.ghost) continue;
        if (Math.abs(a.y - b.y) > 3) continue;
        const afx = Math.sin(a.heading), afz = Math.cos(a.heading);
        const bfx = Math.sin(b.heading), bfz = Math.cos(b.heading);
        let best = 0, nx = 0, nz = 0;
        for (const oa of offs) {
          const ax = a.x + afx * oa, az = a.z + afz * oa;
          for (const ob of offs) {
            const bx = b.x + bfx * ob, bz = b.z + bfz * ob;
            const dx = bx - ax, dz = bz - az;
            const d2 = dx * dx + dz * dz;
            if (d2 < 4 * R * R) {
              const d = Math.sqrt(d2) || 1e-3;
              const pen = 2 * R - d;
              if (pen > best) { best = pen; nx = dx / d; nz = dz / d; }
            }
          }
        }
        if (best <= 0) continue;
        let ma = a.def.stats.mass, mb = b.def.stats.mass;
        const aShove = a.shove, bShove = b.shove;
        if (aShove && !bShove) ma = 1e6;
        if (bShove && !aShove) mb = 1e6;
        const inv = 1 / ma + 1 / mb;
        // Separate
        const sa = (best * (1 / ma)) / inv, sb = (best * (1 / mb)) / inv;
        a.x -= nx * sa; a.z -= nz * sa;
        b.x += nx * sb; b.z += nz * sb;
        // Impulse along the normal
        const rvx = b.vx - a.vx, rvz = b.vz - a.vz;
        const vn = rvx * nx + rvz * nz;
        if (vn < 0) {
          const e = 0.2;
          const jimp = (-(1 + e) * vn) / inv;
          a.vx -= (jimp / ma) * nx; a.vz -= (jimp / ma) * nz;
          b.vx += (jimp / mb) * nx; b.vz += (jimp / mb) * nz;
          // Minor speed scrub on real impacts only; resting contact costs nothing.
          const hit = -vn;
          if (hit > DAMAGE.carMinImpact) {
            // Damage shared by mass (the heavier car takes less); a shoving car takes none.
            const base = (hit - DAMAGE.carMinImpact) * DAMAGE.carPerMs;
            const ra = a.def.stats.mass, rb = b.def.stats.mass;
            // n points from a to b: a is hit from +n, b from -n (front wing / sidepod / rear wing by direction).
            if (!aShove) a.damage(base * (2 * rb) / (ra + rb), nx, nz);
            if (!bShove) b.damage(base * (2 * ra) / (ra + rb), -nx, -nz);
          }
          if (hit > 1.5) {
            const keep = 1 - Math.min(0.04, hit * 0.005);
            if (!aShove) { a.vx *= keep; a.vz *= keep; }
            if (!bShove) { b.vx *= keep; b.vz *= keep; }
            this.events.onCollision?.(i, j, hit);
          }
        }
        if (aShove && !bShove) b.spinOut(nx * Math.cos(b.heading) - nz * Math.sin(b.heading) > 0 ? 1 : -1);
        if (bShove && !aShove) a.spinOut(-nx * Math.cos(a.heading) + nz * Math.sin(a.heading) > 0 ? 1 : -1);
      }
    }
  }

  /** Player reset (R): back on track, held briefly as the penalty. */
  resetCar(i: number): void {
    const c = this.cars[i];
    if (c.frozen > 0 || this.phase !== 'racing') return;
    this.pit.abort(i, c); // a reset abandons any pit stop
    c.resetToTrack(this.path, RESET_PENALTY);
  }

  /** Estimated finishing time for cars that have not finished (for results once the player finishes). */
  estimatedTime(i: number): number {
    if (this.finishTime[i] < Infinity) return this.finishTime[i];
    const remaining = this.config.laps * this.path.length - this.progress[i];
    const avg = Math.max(20, this.progress[i] / Math.max(1, this.time));
    return this.time + Math.max(0, remaining) / avg;
  }

  /** Remove references that the game holds (for GC friendliness when switching races). */
  dispose(): void {
    this.events = {};
  }
}

export const RESET_PENALTY = 1.5;
export const PHYS_DT = DT;
