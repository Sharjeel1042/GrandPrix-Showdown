// Pit lane logic (pure: no DOM / renderer). Per-car state machine plus an auto-driver that takes over a car while it
// is in the pit lane: limiter on at the entry line, drive to the team box, park, service (repair), release, limiter
// off at the exit line. AI cars also decide when to pit and drive themselves into the lane; the player enters the
// lane manually and the auto-driver takes over from there.
import { CARS } from '../data/cars';
import { damageExtensive, damageTotal, PIT } from '../data/damage';
import { clamp, wrapAngle } from '../core/math';
import type { TrackPath } from '../track/TrackPath';
import type { CarInput, CarSim } from '../vehicle/CarSim';

export const enum PitState {
  None = 0,
  /** AI committed to pitting: steering into the lane and slowing for the limiter line. */
  Approach = 1,
  /** Limiter on, driving down the lane to the team box. */
  ToBox = 2,
  /** Team-mate is in the box: queue in the lane behind it. */
  Wait = 3,
  /** Parked in the box, crew working (car held). */
  Service = 4,
  /** Released: limiter on, driving to the end of the pit lane. */
  Release = 5,
  /** AI only: limiter off, merging back onto the track. */
  Merge = 6,
}

/** What the race needs to know about each car for the pit logic. */
export interface PitView {
  readonly cars: readonly CarSim[];
  readonly lapsDone: Int32Array;
  readonly finishTime: Float64Array;
  readonly playerIndex: number;
  readonly config: { readonly laps: number };
}

const pt = { x: 0, y: 0, z: 0 };

export class PitLane {
  readonly state: Int8Array;
  /** Team box index per car (CARS order). */
  readonly box: Int8Array;
  /** Car index occupying each team box (-1 = free). */
  readonly boxBusy: Int16Array;
  /** Completed pit stops per car. */
  readonly stops: Int16Array;
  private readonly decided: Int32Array; // lap number on which the AI last made its pit decision
  private readonly path: TrackPath;

  constructor(path: TrackPath, cars: readonly CarSim[]) {
    const n = cars.length;
    this.path = path;
    this.state = new Int8Array(n);
    this.box = new Int8Array(n);
    this.stops = new Int16Array(n);
    this.decided = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) this.box[i] = Math.max(0, CARS.findIndex((c) => c.id === cars[i].def.id));
    this.boxBusy = new Int16Array(CARS.length).fill(-1);
  }

  /** True while the pit logic drives car i (its normal driver/AI must not). */
  controls(i: number, isPlayer: boolean): boolean {
    const st = this.state[i];
    if (st === PitState.None) return false;
    if (isPlayer) return st >= PitState.ToBox && st <= PitState.Release;
    return true;
  }

  /** Lateral target (signed) along the pit route at distance `rel` from the start line, for state `st`. */
  private routeLat(rel: number, st: number, boxRel: number): number {
    const p = this.path, side = p.pitSide;
    const road = p.halfWidth * 0.55, lane = p.pitLaneLat, boxL = p.pitBoxLat;
    let a: number;
    if (st === PitState.Approach) {
      a = road + (lane - road) * smooth((rel - (PIT.entry - 90)) / 110);
    } else if (st === PitState.ToBox || st === PitState.Wait) {
      a = st === PitState.Wait ? lane : lane + (boxL - lane) * smooth((rel - (boxRel - 16)) / 12);
    } else if (st === PitState.Release) {
      a = boxL + (lane - boxL) * smooth((rel - boxRel) / 14);
    } else {
      a = lane + (road - lane) * smooth((rel - (PIT.limiterOut - 4)) / (PIT.exit - PIT.limiterOut + 30));
    }
    return a * side;
  }

  /** Write auto-driver inputs for car i. */
  drive(i: number, view: PitView, out: CarInput): void {
    const p = this.path;
    const c = view.cars[i];
    const st = this.state[i];
    out.ability = false;
    out.handbrake = false;
    if (st === PitState.Service) { out.throttle = 0; out.brake = 1; out.steer = 0; return; }
    const v = c.speed;
    const rel = p.rel(c.q.s);
    const boxRel = PIT.boxFirst + this.box[i] * PIT.boxSpacing;
    // Steering: aim at a point ahead on the pit route.
    const look = Math.max(7, Math.abs(v) * 0.55);
    const tRel = rel + look;
    p.pointAt(p.wrapS(tRel), this.routeLat(tRel, st, boxRel), pt);
    const want = Math.atan2(pt.x - c.x, pt.z - c.z);
    const err = wrapAngle(want - c.heading);
    out.steer = clamp(-err * 2.6, -1, 1);
    // Speed: limiter / stopping at the box / following the car ahead in the lane.
    let vt = 90;
    if (st === PitState.Approach) {
      const d = PIT.limiterIn - 2 - rel;
      vt = Math.sqrt(PIT.limit * PIT.limit + 2 * 16 * Math.max(0, d));
    } else if (st === PitState.ToBox) {
      vt = Math.min(PIT.limit, Math.sqrt(2 * 5 * Math.max(0, boxRel - rel)));
      if (boxRel - rel < 0.4) vt = 0;
    } else if (st === PitState.Wait) {
      const d = boxRel - 13 - rel;
      vt = d > 0.5 ? Math.min(PIT.limit, Math.sqrt(2 * 5 * d)) : 0;
    } else if (st === PitState.Release) {
      vt = PIT.limit;
    }
    // Don't drive into a car ahead in the pit lane.
    for (let j = 0; j < view.cars.length; j++) {
      if (j === i) continue;
      const o = view.cars[j];
      if (!p.inPitLane(o.q.s, o.q.lateral) && this.state[j] === PitState.None) continue;
      const gap = p.deltaS(c.q.s, o.q.s);
      if (gap <= 0 || gap > 30) continue;
      if (Math.abs(o.q.lateral - c.q.lateral) > 2.6) continue;
      vt = Math.min(vt, Math.max(0, (gap - 7) * 0.9));
    }
    out.throttle = vt > v + 0.5 ? clamp((vt - v) * 0.35, 0.15, 1) : 0;
    out.brake = v > vt + 0.3 ? clamp((v - vt) * 0.4, 0.1, 1) : vt === 0 ? 1 : 0;
  }

  /**
   * Advance the state machine after physics. Returns nothing; reports through the callbacks:
   * onStop(i, seconds) when service starts, onStop(i, 0) when the car is repaired and released.
   */
  update(dt: number, view: PitView, racing: boolean, onStop: (i: number, seconds: number) => void, onLimiter: (i: number, on: boolean) => void): void {
    const p = this.path;
    for (let i = 0; i < view.cars.length; i++) {
      const c = view.cars[i];
      const rel = p.rel(c.q.s);
      const st = this.state[i];
      const k = this.box[i];
      const boxRel = PIT.boxFirst + k * PIT.boxSpacing;
      const isPlayer = i === view.playerIndex;
      const finished = view.finishTime[i] < Infinity;
      switch (st) {
        case PitState.None: {
          if (!racing || finished) break;
          if (isPlayer) {
            // The player drives into the lane: the auto-driver takes over at once.
            if (p.inPitLane(c.q.s, c.q.lateral) && rel < boxRel - 6 && c.frozen <= 0) this.enter(i, c, onLimiter);
          } else {
            // AI decision point, once per lap.
            const lap = view.lapsDone[i];
            const before = PIT.entry - rel;
            if (before > PIT.aiDecision - 60 && before < PIT.aiDecision && this.decided[i] !== lap) {
              this.decided[i] = lap;
              const lapsLeftAfter = view.config.laps - lap - 1;
              if (damageExtensive(c.parts) && lapsLeftAfter >= 1) this.state[i] = PitState.Approach;
            }
          }
          break;
        }
        case PitState.Approach:
          if (rel >= PIT.limiterIn && rel < PIT.limiterIn + 40) {
            if (p.inPitLane(c.q.s, c.q.lateral)) this.enter(i, c, onLimiter);
            else this.state[i] = PitState.None; // missed the entry (traffic): try again next lap
          } else if (rel > PIT.limiterIn + 40 || rel < PIT.entry - PIT.aiDecision - 100) {
            this.state[i] = PitState.None;
          }
          break;
        case PitState.ToBox: {
          const busy = this.boxBusy[k];
          if (busy >= 0 && busy !== i) { this.state[i] = PitState.Wait; break; }
          const d = boxRel - rel;
          if (Math.abs(d) < 2.2 && Math.abs(c.speed) < 1.2) {
            const t = PIT.baseTime + damageTotal(c.parts) * PIT.perDamage;
            c.pitTime = t;
            c.frozen = t;
            this.boxBusy[k] = i;
            this.state[i] = PitState.Service;
            onStop(i, t);
          } else if (d < -6) {
            // Overshot the box: let it go (no repair) rather than reversing.
            this.state[i] = PitState.Release;
          }
          break;
        }
        case PitState.Wait:
          if (this.boxBusy[k] < 0) this.state[i] = PitState.ToBox;
          break;
        case PitState.Service:
          c.pitTime -= dt;
          if (c.pitTime <= 0) {
            c.pitTime = 0;
            c.repair();
            this.stops[i]++;
            this.state[i] = PitState.Release;
            onStop(i, 0);
          }
          break;
        case PitState.Release:
          // Free the box once the car has pulled out of it.
          if (this.boxBusy[k] === i && rel > boxRel + PIT.boxLength) this.boxBusy[k] = -1;
          if (rel >= PIT.limiterOut) {
            if (this.boxBusy[k] === i) this.boxBusy[k] = -1;
            c.limiter = false;
            onLimiter(i, false);
            this.state[i] = isPlayer ? PitState.None : PitState.Merge;
          }
          break;
        case PitState.Merge:
          if (rel > PIT.exit + 25 || rel < PIT.entry) this.state[i] = PitState.None;
          break;
      }
    }
  }

  private enter(i: number, c: CarSim, onLimiter: (i: number, on: boolean) => void): void {
    this.state[i] = PitState.ToBox;
    c.limiter = true;
    onLimiter(i, true);
  }

  /** A car was reset onto the track (R / stuck detector): abandon any pit stop. */
  abort(i: number, c: CarSim): void {
    const k = this.box[i];
    if (this.boxBusy[k] === i) this.boxBusy[k] = -1;
    this.state[i] = PitState.None;
    c.limiter = false;
    c.pitTime = 0;
  }
}

function smooth(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}
