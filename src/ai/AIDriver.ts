// AI driver (pure). Follows the racing line with pure-pursuit steering and the car's speed profile
// (braking points come from the profile's backward pass). Adds overtaking/defending lateral offsets,
// collision avoidance, sensible ability use, difficulty-based mistakes, light rubber-banding and a
// stuck detector that resets the car onto the track.
import type { DifficultyDef } from '../data/difficulty';
import { clamp, Rng } from '../core/math';
import type { RacingLine } from '../track/RacingLine';
import type { TrackPath } from '../track/TrackPath';
import { PHYS, type CarInput, type CarSim } from '../vehicle/CarSim';
import { AI_AVOID as AVOID } from '../data/difficulty';
import { OVERTAKE } from '../data/cars';

/** What the AI needs to know about the race. */
export interface RaceView {
  readonly cars: readonly CarSim[];
  /** Continuous race distance per car (metres). */
  readonly progress: Float64Array;
  readonly racing: boolean;
  /** Index of the human player, -1 if none. */
  readonly playerIndex: number;
  /** Race clock (s since the start). */
  readonly time: number;
}

export class AIDriver {
  readonly car: CarSim;
  private readonly line: RacingLine;
  private readonly path: TrackPath;
  private diff: DifficultyDef;
  private readonly rng: Rng;
  private profile: Float32Array;
  private profileBoost: Float32Array | null = null;
  private tactical = 0; // extra lateral offset (overtake / defend)
  private tacticalTarget = 0;
  /** Car being attacked up the inside under braking (-1 = none), the side (+1 right) and how long it has lasted. */
  lunge = -1;
  private lungeSide = 1;
  private lungeTime = 0;
  private mistakeTime = 0;
  private mistakeKind = 0;
  private stuckTime = 0;
  private wrongWayTime = 0;
  private progressCheckT = 0;
  private progressCheckV = -1e9;
  private fullEnergyTime = 0;
  /** Rubber-band factor currently applied (for debugging/tests). */
  rubber = 0;
  resets = 0;

  constructor(car: CarSim, line: RacingLine, diff: DifficultyDef, seed: number) {
    this.car = car;
    this.line = line;
    this.path = line.path;
    this.diff = diff;
    this.rng = new Rng(seed);
    this.profile = line.profile(car.def, diff.cornerScale, diff.brakeScale);
    const eff = car.def.ability.effect;
    if (eff.gripMul || eff.brakeMul) this.profileBoost = line.profile(car.def, diff.cornerScale * (eff.gripMul ?? 1), diff.brakeScale * (eff.brakeMul ?? 1));
    car.powerScale = diff.powerScale;
  }

  setDifficulty(diff: DifficultyDef): void {
    this.diff = diff;
    this.profile = this.line.profile(this.car.def, diff.cornerScale, diff.brakeScale);
    this.car.powerScale = diff.powerScale;
  }

  update(dt: number, race: RaceView, out: CarInput): void {
    const car = this.car;
    const q = car.q;
    const path = this.path;
    const line = this.line;
    const v = Math.max(0, car.speed);
    const s = q.s;
    const hw = path.halfWidth;
    const myIdx = car.index;
    const myProg = race.progress[myIdx];

    // ---- Next corner: which way it turns (+1 = right) and whether its braking zone is coming up (racecraft).
    const prof = car.abilityActive && this.profileBoost ? this.profileBoost : this.profile;
    let cornerK = 0;
    const cornerLook = 25 + v * 1.4;
    for (let d = 10; d <= cornerLook; d += 10) {
      const k = line.curvAt(s + d);
      if (Math.abs(k) > Math.abs(cornerK)) cornerK = k;
    }
    const cornerSide = Math.abs(cornerK) > AVOID.cornerCurv ? Math.sign(cornerK) : 0;
    const brakingAhead = line.speedAt(prof, s + AVOID.brakeLook + v * AVOID.brakeLookPerMs) < v - AVOID.brakeMargin;

    // ---- Traffic awareness
    let aheadGap = Infinity, aheadIdx = -1;
    let pathGap = Infinity, pathIdx = -1; // nearest car ahead overlapping our path (even nose-to-tail close)
    let aheadCount = 0; // cars ahead within lunge range (a lunge only goes for a lone car)
    let behindGap = Infinity, behindIdx = -1;
    let alongside = false;
    let yielding = false; // alongside and mostly behind the other car
    let holding = false; // alongside on the inside of the corner and keeping the line (Hard)
    let repel = 0; // lateral push away from cars alongside
    // Leave room: never aim closer than AVOID.room to a car overlapping us (no turning in on it).
    let latMin = -Infinity, latMax = Infinity;
    const cars = race.cars;
    for (let j = 0; j < cars.length; j++) {
      if (j === myIdx) continue;
      const o = cars[j];
      const gap = race.progress[j] - myProg;
      const latDiff = o.q.lateral - q.lateral;
      if (gap > -3 && gap < 40 + v * 0.6 && Math.abs(latDiff) < 6 && gap < aheadGap && !o.ghost) {
        if (gap > 4.5) { aheadGap = gap; aheadIdx = j; }
      }
      if (gap > 0.6 && gap < pathGap && Math.abs(latDiff) < AVOID.pathWidth && !o.ghost) { pathGap = gap; pathIdx = j; }
      if (gap > 0 && gap < AVOID.attackGap + 8 && Math.abs(latDiff) < 8 && !o.ghost) aheadCount++;
      if (Math.abs(gap) <= 5.5 && Math.abs(latDiff) < 3.6 && !o.ghost) {
        alongside = true;
        // Give each other room: push away proportionally to the overlap.
        const side = latDiff > 0 ? -1 : latDiff < 0 ? 1 : (myIdx < j ? -1 : 1);
        repel += side * (3.6 - Math.abs(latDiff)) * AVOID.repel;
        if (Math.abs(gap) <= AVOID.roomGap) {
          if (latDiff > 0) latMax = Math.min(latMax, o.q.lateral - AVOID.room);
          else latMin = Math.max(latMin, o.q.lateral + AVOID.room);
        }
        if (gap > AVOID.yieldGap && Math.abs(latDiff) < 2.9) {
          // On the inside of the corner a Hard driver keeps its line; otherwise the car behind lifts.
          const inside = cornerSide !== 0 && -latDiff * cornerSide > 0.5;
          if (this.diff.holdInside && inside) holding = true;
          else yielding = true;
        }
      }
      if (gap < -4.5 && gap > -22 && -gap < behindGap) { behindGap = -gap; behindIdx = j; }
    }

    // ---- Tactical lateral offset
    const lineOff = line.offsetAt(s);
    const lookCurv = line.maxCurvAhead(s, 60 + v * 1.2);
    const straight = lookCurv < 1 / 300;
    const ghost = car.ghost;
    const aheadClosing = aheadIdx >= 0 ? v - Math.max(0, cars[aheadIdx].speed) : 0;
    // Late-braking attack (Hard): commit to the inside of the next corner until the pass is done or we drop back.
    if (this.lunge >= 0) {
      const lead = race.progress[this.lunge] - myProg;
      this.lungeTime += dt;
      if (lead < -AVOID.lungeDone || lead > AVOID.attackGap + 10 || this.lungeTime > AVOID.lungeMax || ghost) this.lunge = -1;
    }
    if (this.lunge < 0 && this.diff.brakeAttack > 1 && aheadIdx >= 0 && !ghost && cornerSide !== 0 && !alongside
        && aheadGap < AVOID.attackGap && aheadClosing > AVOID.lungeClosing && aheadCount === 1
        && race.racing && race.time > AVOID.lungeAfter) {
      this.lunge = aheadIdx;
      this.lungeSide = cornerSide;
      this.lungeTime = 0;
    }
    if (this.lunge >= 0) {
      const o = cars[this.lunge];
      this.tacticalTarget = clamp(o.q.lateral + this.lungeSide * AVOID.attackLat - lineOff, -hw * 1.6, hw * 1.6);
    } else if (aheadIdx >= 0 && !ghost && aheadGap < 14 + this.diff.aggression * 14 + Math.max(0, aheadClosing) * AVOID.passLead) {
      const closing = aheadClosing;
      const o = cars[aheadIdx];
      if (closing > -1.5) {
        // Pick the side with more room relative to the car ahead.
        const oLat = o.q.lateral;
        const roomRight = hw - oLat, roomLeft = hw + oLat;
        const side = roomRight > roomLeft ? 1 : -1;
        const want = oLat + side * 3.4 - lineOff;
        this.tacticalTarget = clamp(want, -hw * 1.6, hw * 1.6);
      }
    } else if (this.diff.coverInside && behindIdx >= 0 && !alongside && cornerSide !== 0 && brakingAhead
        && behindGap > AVOID.defendMin && behindGap < AVOID.coverMax) {
      // Cover the inside before the braking zone while the attacker is still far enough back to react.
      this.tacticalTarget = cornerSide * AVOID.coverLat;
    } else if (behindIdx >= 0 && !alongside && straight && this.diff.aggression > 0.4 && behindGap > AVOID.defendMin && behindGap < AVOID.defendMax) {
      // Defend: cover the attacker's side a little, only while it is far enough back to react (no chopping).
      const att = cars[behindIdx];
      const d = clamp(att.q.lateral - q.lateral, -1, 1) * 1.6 * this.diff.aggression;
      this.tacticalTarget = d;
    } else {
      this.tacticalTarget = 0;
    }
    if (alongside && !ghost) this.tacticalTarget += repel;
    this.tactical += (this.tacticalTarget - this.tactical) * Math.min(1, dt * (alongside || this.lunge >= 0 ? 3 : 1.6));
    const lim = hw - PHYS.carHalfWidth - 0.4;

    // ---- Mistakes (late braking / running wide)
    if (this.mistakeTime > 0) this.mistakeTime -= dt;
    else if (race.racing && this.diff.mistakesPerMinute > 0 && this.rng.next() < (this.diff.mistakesPerMinute / 60) * dt) {
      this.mistakeTime = 0.9 + this.rng.next() * 0.8;
      this.mistakeKind = this.rng.next() < 0.5 ? 0 : 1;
    }
    let mistakeOff = 0;
    let mistakeSpeed = 1;
    if (this.mistakeTime > 0) {
      if (this.mistakeKind === 0) mistakeSpeed = 1.07;
      else mistakeOff = (line.curvAt(s) > 0 ? -1 : 1) * 2.5;
    }

    // ---- Steering: pure pursuit on the line
    const look = 7 + v * 0.3;
    const ts = s + look;
    let tOff = clamp(line.offsetAt(ts) + this.tactical + mistakeOff, -lim, lim);
    if (latMin <= latMax) tOff = clamp(tOff, latMin, latMax);
    const n = path.count;
    const f = path.wrapS(ts) / (path.length / n);
    const ia = Math.floor(f) % n;
    const ib = (ia + 1) % n;
    const tt = f - Math.floor(f);
    const ptx = path.px[ia] + (path.px[ib] - path.px[ia]) * tt;
    const ptz = path.pz[ia] + (path.pz[ib] - path.pz[ia]) * tt;
    const ttx = path.tx[ia], ttz = path.tz[ia];
    const gx = ptx + -ttz * tOff - car.x;
    const gz = ptz + ttx * tOff - car.z;
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const localX = gx * -fz + gz * fx; // right
    const localZ = gx * fx + gz * fz;
    const L2 = Math.max(localX * localX + localZ * localZ, 1);
    let steer: number;
    if (localZ < 0 && v > 2) {
      steer = localX > 0 ? 1 : -1; // target behind (spun) -> full lock toward it
    } else {
      const k = (2 * localX) / L2;
      const angle = Math.atan(PHYS.wheelbase * k);
      const maxA = PHYS.maxSteer / (1 + v / PHYS.steerSpeedFalloff);
      steer = clamp(angle / maxA, -1, 1);
    }
    // Yaw damping against oscillation
    steer -= car.yawRate * 0.02 * Math.min(1, v / 30);

    // ---- Speed target
    let target = line.speedAt(prof, s + v * 0.1 + 2) * mistakeSpeed;
    // A damaged car has less cornering grip (front / rear wing): slow down to what it can still carry.
    target *= car.cornerSpeedMul(target);
    // Running off-line in a corner costs speed.
    const offLine = Math.abs(this.tactical) / Math.max(hw, 1);
    target *= 1 - Math.min(0.12, offLine * Math.abs(line.curvAt(s)) * 25);
    if (car.surface === 2) target = Math.min(target, 40);
    // Collision avoidance (contact damages both cars): never close on a car in our path faster than we could still
    // brake to its speed before reaching a safety gap behind it.
    if (pathIdx >= 0 && !ghost) {
      const o = cars[pathIdx];
      const ov = Math.max(0, o.speed);
      const room = pathGap - AVOID.gap - v * AVOID.gapPerMs;
      target = Math.min(target, ov + Math.sqrt(Math.max(0, 2 * AVOID.decel * room)));
    }
    // Lunging up the inside: brake later once out of the other car's path (the path cap below still applies).
    if (this.lunge >= 0 && Math.abs(cars[this.lunge].q.lateral - q.lateral) >= AVOID.lungeClear) target *= this.diff.brakeAttack;
    // Side by side in a corner: the car that is behind yields rather than leaning on the other one, unless it is a
    // Hard driver holding the inside line.
    if (alongside && !straight && !holding) target *= yielding ? AVOID.yieldMul : 0.985;

    let throttle = 0, brake = 0;
    const err = target - v;
    if (err > 0.5) throttle = 1;
    else if (err > -0.5) throttle = 0.35;
    else brake = clamp(-err / 6, 0.2, 1);
    if (v < 3 && race.racing) { throttle = 1; brake = 0; }

    out.throttle = throttle;
    out.brake = brake;
    out.steer = clamp(steer, -1, 1);
    out.handbrake = false;
    out.ability = race.racing && this.wantsAbility(race, straight, aheadIdx, aheadGap, alongside, dt);
    // Overtake mode: attacking a car close ahead on a straight (and not stuck right behind it in our path).
    out.overtake = race.racing && !ghost && car.overtakeCool <= 0 && aheadIdx >= 0 && aheadGap < OVERTAKE.aiGap
      && straight && this.diff.aggression > 0.3 && v > 30 && (pathIdx < 0 || pathGap > 12);

    // ---- Rubber banding (only against a human player), capped by difficulty (<= 5%).
    if (race.playerIndex >= 0 && race.playerIndex !== myIdx && race.racing) {
      const gap = myProg - race.progress[race.playerIndex];
      const rb = clamp(-gap / 1200, -1, 1) * Math.min(0.05, this.diff.rubberBand);
      this.rubber += (rb - this.rubber) * Math.min(1, dt * 0.5);
      car.powerScale = this.diff.powerScale * (1 + this.rubber);
      car.gripScale = 1 + this.rubber * 0.5;
    }

    // ---- Stuck / wrong-way detector
    if (race.racing && car.frozen <= 0) {
      if (v < 3 && car.spinTimer <= 0) this.stuckTime += dt; else this.stuckTime = 0;
      const dir = fx * q.tx + fz * q.tz;
      if (dir < -0.2 && v > 1) this.wrongWayTime += dt; else this.wrongWayTime = Math.max(0, this.wrongWayTime - dt);
      this.progressCheckT += dt;
      if (this.progressCheckT > 6) {
        if (myProg - this.progressCheckV < 15) this.stuckTime = 99;
        this.progressCheckT = 0;
        this.progressCheckV = myProg;
      }
      if (this.stuckTime > 3 || this.wrongWayTime > 2.5) {
        car.resetToTrack(path, 0.4);
        this.stuckTime = 0;
        this.wrongWayTime = 0;
        this.progressCheckT = 0;
        this.progressCheckV = myProg;
        this.resets++;
      }
    }
  }

  private wantsAbility(race: RaceView, straight: boolean, aheadIdx: number, aheadGap: number, alongside: boolean, dt: number): boolean {
    const car = this.car;
    if (car.energy < 1 || car.abilityActive || car.cooldown > 0) { this.fullEnergyTime = 0; return false; }
    this.fullEnergyTime += dt;
    const skill = this.diff.abilitySkill;
    // Sloppy drivers hesitate.
    if (this.fullEnergyTime < (1 - skill) * 6) return false;
    const line = this.line;
    const s = car.q.s;
    const v = Math.max(0, car.speed);
    const top = car.def.stats.topSpeed;
    const fallback = this.fullEnergyTime > 12;
    switch (car.def.ability.kind) {
      case 'nitro': {
        // On a straight coming out of a slow corner.
        const clear = line.maxCurvAhead(s, 140 + v * 1.5) < 1 / 260;
        return clear && v < top * 0.8;
      }
      case 'slipstream': {
        const clear = line.maxCurvAhead(s, 150 + v * 1.5) < 1 / 300;
        if (car.draft > 0.25 && clear) return true;
        return (fallback || race.playerIndex < 0) && clear && v < top * 0.9;
      }
      case 'downforce': {
        // Technical section ahead.
        const turning = line.turningAhead(s, 250);
        return turning > 1.6 || (fallback && turning > 0.9);
      }
      case 'shove': {
        // Contact damages the AI too, so it never uses the shove to ram: only for its power bump on a clear straight.
        if (alongside || (aheadIdx >= 0 && aheadGap < 35)) return false;
        return straight && (v < top * 0.85 || fallback);
      }
      case 'phase': {
        if (aheadIdx >= 0 && aheadGap < 10) return true;
        return fallback && straight && v < top * 0.85;
      }
    }
    return false;
  }
}
