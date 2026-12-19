// Arcade open-wheel vehicle model (pure, no DOM). Stepped at a fixed 120 Hz.
// World velocity is kept in (vx, vz); every step it is split into forward/lateral components relative to the
// heading. Lateral grip follows a simple tyre curve (linear up to a peak slip angle, then falling off), steering
// is a bicycle model capped by available grip (understeer), and braking/handbrake shifts grip off the rear
// (brake-to-rotate / oversteer).
import type { AbilityEffect, CarDef } from '../data/cars';
import { ENERGY, OVERTAKE } from '../data/cars';
import { DAMAGE, DAMAGE_EFFECT, PART, PART_COUNT, PIT } from '../data/damage';
import { clamp } from '../core/math';
import { makeQueryResult, type QueryResult, type TrackPath } from '../track/TrackPath';

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. 1 (right)
  handbrake: boolean;
  ability: boolean;
  /** Overtake mode (edge: consumed by the step that sees it). */
  overtake: boolean;
}

export function makeInput(): CarInput {
  return { throttle: 0, brake: 0, steer: 0, handbrake: false, ability: false, overtake: false };
}

export const enum Surface { Road = 0, Kerb = 1, Grass = 2 }

/** Global handling constants (shared by every car). Per-car numbers live in src/data/cars.ts. */
export const PHYS = {
  wheelbase: 3.4,
  maxSteer: 0.42,
  steerSpeedFalloff: 24,
  aeroBrake: 0.0017,
  coastDrag: 0.0009,
  rolling: 0.35,
  peakSlip: 0.12,
  grassGrip: 0.55,
  grassDrag: 0.75,
  grassTopMul: 0.55,
  kerbGrip: 0.93,
  carHalfWidth: 1.0,
  carHalfLength: 2.6,
  wallRestitution: 0.25,
  wallSpeedLoss: 0.35,
  wallScrapePerSec: 0.25,
  gravity: 9.81,
  slopeFactor: 0.7,
  /** Slipstream (draft 0..1 x car draftStrength): top speed bonus, and extra acceleration from the lower air drag,
   *  growing with (speed / top speed)^2 like the drag it removes (m/s^2 at full tow at top speed). */
  draftTopBonus: 0.065,
  draftAccel: 2.2,
  maxReverse: 10,
  spinYawRate: 5.4,
  spinTime: 1.15,
};

const NO_EFFECT: AbilityEffect = {};

export class CarSim {
  readonly def: CarDef;
  readonly index: number;
  // Kinematic state
  x = 0; y = 0; z = 0;
  heading = 0; // atan2(x, z) convention: forward = (sin h, cos h)
  vx = 0; vz = 0;
  yawRate = 0;
  // Previous state for render interpolation
  px = 0; py = 0; pz = 0; pheading = 0;
  // Derived
  speed = 0; // forward speed (m/s, signed)
  latSpeed = 0;
  slip = 0; // 0..1 tyre slip intensity (for audio/smoke)
  surface: Surface = Surface.Road;
  pitch = 0;
  gear = 1;
  rpm = 0; // 0..1
  // Track tracking
  readonly q: QueryResult = makeQueryResult();
  hint = -1;
  // Ability
  energy = 0;
  abilityTime = 0; // >0 while active
  cooldown = 0;
  inDraft = false;
  draft = 0; // 0..1 current drafting strength, set by the race
  // Status
  spinTimer = 0;
  spinDir = 1;
  sinceWallHit = 99;
  sinceOffroad = 99;
  wallImpact = 0; // impact speed of the last wall hit this step (for effects)
  kerbBump = 0;
  frozen = 0; // seconds the car is held (reset penalty / start)
  /** Damage per part (PART indices: front wing, left/right sidepod, rear wing), 0 intact .. 1 destroyed. */
  readonly parts = new Float32Array(PART_COUNT);
  /** One crash = one hit: for DAMAGE.hitWindow s after a hit only a harder impact adds (the difference). */
  private hitCool = 0;
  private hitLast = 0;
  /** Overtake mode: seconds of boost left, and seconds until it can be used again. */
  overtakeTime = 0;
  overtakeCool = 0;
  /** Pit limiter: caps speed at PIT.limit (set by the pit lane logic in Race). */
  limiter = false;
  /** Seconds left of a pit-box service (the car is held meanwhile); 0 = not being serviced. */
  pitTime = 0;
  /** Speed multiplier applied by AI difficulty / rubber banding (1 for player). */
  powerScale = 1;
  gripScale = 1;
  /** Count of times the ability was used (stats). */
  abilityUses = 0;

  constructor(def: CarDef, index: number) {
    this.def = def;
    this.index = index;
  }

  get abilityActive(): boolean {
    return this.abilityTime > 0;
  }

  get effect(): AbilityEffect {
    if (this.abilityTime <= 0) return NO_EFFECT;
    const a = this.def.ability;
    return this.inDraft && a.draftEffect ? a.draftEffect : a.effect;
  }

  get ghost(): boolean {
    return this.abilityTime > 0 && !!this.def.ability.effect.ghost;
  }

  get shove(): boolean {
    return this.abilityTime > 0 && !!this.def.ability.effect.shove;
  }

  get speedKmh(): number {
    return Math.abs(this.speed) * 3.6;
  }

  /** Place on the track at arc-length s and lateral offset. */
  place(path: TrackPath, s: number, lateral: number): void {
    const p = { x: 0, y: 0, z: 0 };
    path.pointAt(s, lateral, p);
    this.x = this.px = p.x;
    this.y = this.py = p.y;
    this.z = this.pz = p.z;
    this.heading = this.pheading = path.headingAt(s);
    this.vx = this.vz = this.yawRate = 0;
    this.speed = this.latSpeed = 0;
    this.spinTimer = 0;
    this.hint = -1;
    path.query(this.x, this.z, -1, this.q);
    this.hint = this.q.index;
  }

  tryActivateAbility(): boolean {
    if (this.abilityTime > 0 || this.cooldown > 0 || this.energy < 1 || this.frozen > 0) return false;
    this.energy = 0;
    this.abilityTime = this.def.ability.duration;
    this.abilityUses++;
    return true;
  }

  step(dt: number, input: CarInput, path: TrackPath): void {
    this.px = this.x; this.py = this.y; this.pz = this.z; this.pheading = this.heading;
    const st = this.def.stats;
    this.wallImpact = 0;

    // ---- Ability timers / charging
    if (input.ability) this.tryActivateAbility();
    if (this.abilityTime > 0) {
      this.abilityTime -= dt;
      if (this.abilityTime <= 0) { this.abilityTime = 0; this.cooldown = this.def.ability.cooldown; }
    } else if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - dt);
    } else if (this.frozen <= 0) {
      const clean = this.sinceWallHit > ENERGY.cleanDelay && this.sinceOffroad > ENERGY.cleanDelay;
      let rate = 1 / this.def.ability.chargeTime;
      if (clean) rate *= ENERGY.cleanMul;
      if (this.draft > 0.1) rate *= ENERGY.draftMul;
      this.energy = Math.min(1, this.energy + rate * dt);
    }
    // Overtake mode
    if (input.overtake && this.overtakeTime <= 0 && this.overtakeCool <= 0 && this.frozen <= 0 && !this.limiter) this.overtakeTime = OVERTAKE.duration;
    if (this.overtakeTime > 0) {
      this.overtakeTime -= dt;
      if (this.overtakeTime <= 0 || this.limiter) { this.overtakeTime = 0; this.overtakeCool = OVERTAKE.cooldown; }
    } else if (this.overtakeCool > 0) this.overtakeCool = Math.max(0, this.overtakeCool - dt);
    this.sinceWallHit += dt;
    if (this.hitCool > 0) this.hitCool -= dt;
    this.sinceOffroad += dt;

    if (this.frozen > 0) {
      this.frozen -= dt;
      this.vx = this.vz = this.yawRate = 0;
      this.speed = this.latSpeed = 0;
      this.updateDerived(path, dt);
      return;
    }

    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rx = -fz, rz = fx; // right vector
    let vf = this.vx * fx + this.vz * fz;
    let vr = this.vx * rx + this.vz * rz;
    const absV = Math.abs(vf);

    const eff = this.effect;
    const q = this.q;

    // ---- Surface
    const hw = path.halfWidth;
    const absLat = Math.abs(q.lateral);
    if (absLat <= hw || path.inPitArea(q.s, q.lateral)) this.surface = Surface.Road;
    else if (absLat <= hw + 1.2 && (q.lateral > 0 ? path.kerbR[q.index] : path.kerbL[q.index])) this.surface = Surface.Kerb;
    else this.surface = Surface.Grass;
    if (this.surface === Surface.Grass) this.sinceOffroad = 0;
    const surfGrip = this.surface === Surface.Grass ? PHYS.grassGrip : this.surface === Surface.Kerb ? PHYS.kerbGrip : 1;
    this.kerbBump = this.surface === Surface.Kerb ? Math.min(1, absV / 40) : 0;

    // ---- Grip budget
    const gripMul = (eff.gripMul ?? 1) * path.def.surfaceGrip * surfGrip * this.gripScale;
    // Damage (repaired in the pit box): a broken rear wing loses downforce, the front wing turn-in grip, sidepods add drag.
    const parts = this.parts;
    const rearD = parts[PART.rear], frontD = parts[PART.front];
    const podD = Math.min(1, parts[PART.podL] + parts[PART.podR]);
    const gripA = (st.grip * (1 - DAMAGE_EFFECT.rearGrip * rearD) + st.downforce * (1 - DAMAGE_EFFECT.rearDownforce * rearD) * absV * absV) * gripMul;

    // ---- Longitudinal
    let vtop = st.topSpeed * (eff.topSpeedMul ?? 1) * this.powerScale * (1 - DAMAGE_EFFECT.podTopSpeed * podD);
    vtop *= 1 + PHYS.draftTopBonus * this.draft * st.draftStrength;
    const ot = this.overtakeTime > 0;
    if (ot) vtop *= OVERTAKE.topSpeedMul;
    if (this.surface === Surface.Grass) vtop *= PHYS.grassTopMul;
    if (this.limiter) vtop = Math.min(vtop, PIT.limit);
    const spinning = this.spinTimer > 0;
    const throttle = spinning ? 0 : input.throttle;
    const brake = spinning ? 0.5 : input.brake;
    let a = 0;
    if (throttle > 0 && vf > -0.5) {
      const accel = (st.accel + (eff.accelAdd ?? 0) + (ot ? OVERTAKE.accelAdd : 0)) * this.powerScale * (1 - DAMAGE_EFFECT.podAccel * podD);
      const r = clamp(vf / vtop, 0, 1.2);
      a += accel * throttle * Math.max(0, 1 - r * r * r);
      // Slipstream: less air resistance behind another car, so the follower keeps pulling where it would stall.
      if (this.draft > 0) a += PHYS.draftAccel * this.draft * st.draftStrength * Math.min(1.2, r * r) * throttle;
    }
    if (brake > 0) {
      if (vf > 0.5) {
        const dec = (st.brake + PHYS.aeroBrake * absV * absV) * (eff.brakeMul ?? 1) * (0.55 + 0.45 * surfGrip);
        a -= dec * brake;
      } else if (throttle <= 0) {
        // reverse
        if (vf > -PHYS.maxReverse) a -= 6 * brake;
      }
    }
    if (input.handbrake && vf > 0) a -= 6;
    // Drag above top speed, coast drag, rolling resistance, grass drag
    if (vf > vtop) a -= (vf - vtop) * 1.5;
    if (this.limiter && vf > PIT.limit + 0.3) a = Math.min(a, -PIT.limiterDecel);
    if (throttle <= 0) a -= PHYS.coastDrag * vf * Math.abs(vf);
    a -= PHYS.rolling * Math.sign(vf);
    if (this.surface === Surface.Grass) a -= PHYS.grassDrag * vf;
    // Slope: gravity along the road in the car's travel direction
    const along = fx * q.tx + fz * q.tz;
    a -= PHYS.gravity * q.slope * along * PHYS.slopeFactor;
    const prevVf = vf;
    vf += a * dt;
    // Do not flip direction through braking/drag alone
    if (prevVf > 0 && vf < 0 && !(brake > 0 && throttle <= 0)) vf = 0;
    if (prevVf > 0 && vf < 0 && brake > 0 && Math.abs(prevVf) > 0.6) vf = 0;

    // ---- Steering / yaw
    let targetYaw: number;
    if (spinning) {
      targetYaw = this.spinDir * PHYS.spinYawRate;
      this.spinTimer -= dt;
    } else {
      const steerAngle = input.steer * PHYS.maxSteer / (1 + absV / PHYS.steerSpeedFalloff);
      const desired = (vf * Math.tan(steerAngle)) / PHYS.wheelbase;
      // brake-to-rotate: weight transfer to the front gives more front bite when braking/handbraking
      const rotateBonus = 1 + 0.25 * brake * (0.5 + st.spinTendency) + (input.handbrake ? 0.6 : 0);
      // A damaged front wing gives less front bite: the car runs wide (understeer).
      const maxYaw = (gripA * (1 - DAMAGE_EFFECT.frontTurnGrip * frontD) * 1.05 * rotateBonus) / Math.max(absV, 4);
      targetYaw = clamp(desired, -maxYaw, maxYaw);
      // Understeer scrub when asking for more than the tyres give
      const excess = Math.abs(desired) - maxYaw;
      if (excess > 0 && absV > 8) vf -= Math.min(excess / (maxYaw + 1e-3), 1) * 2.5 * dt * Math.sign(vf);
    }
    const resp = spinning ? 12 : st.steerResponse * (1 - DAMAGE_EFFECT.frontSteerResponse * frontD);
    this.yawRate += (targetYaw - this.yawRate) * Math.min(1, resp * dt);
    // yawRate > 0 = turning right; heading = atan2(x, z) decreases when turning right.
    this.heading -= this.yawRate * dt;

    // ---- Lateral grip (tyre curve)
    const slipAngle = Math.atan2(Math.abs(vr), Math.max(Math.abs(vf), 1));
    let curve: number;
    if (slipAngle < PHYS.peakSlip) curve = slipAngle / PHYS.peakSlip;
    else curve = Math.max(0.72, 1 - (slipAngle - PHYS.peakSlip) * 0.6);
    // Rear grip falls when braking hard (light cars more) or on the handbrake -> oversteer
    let rearMul = 1 - 0.18 * brake * st.spinTendency * Math.min(1, absV / 30) - (input.handbrake ? 0.45 : 0);
    if (spinning) rearMul = 0.35;
    const latCorr = Math.max(gripA * curve * rearMul, Math.abs(vr) < 0.5 ? 20 : 0) * dt;
    if (Math.abs(vr) <= latCorr) vr = 0;
    else vr -= Math.sign(vr) * latCorr;
    // Slipping costs speed
    if (slipAngle > PHYS.peakSlip) vf -= Math.sign(vf) * (slipAngle - PHYS.peakSlip) * 4 * dt;
    this.slip = clamp((slipAngle - PHYS.peakSlip * 0.8) * 4, 0, 1) * Math.min(1, absV / 15);
    if (input.brake > 0.8 && absV > 25 && this.surface !== Surface.Grass) this.slip = Math.max(this.slip, 0.25);

    // Re-compose world velocity with the new heading
    const nfx = Math.sin(this.heading), nfz = Math.cos(this.heading);
    const nrx = -nfz, nrz = nfx;
    this.vx = nfx * vf + nrx * vr;
    this.vz = nfz * vf + nrz * vr;

    // ---- Integrate
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // ---- Track / barrier
    path.query(this.x, this.z, this.hint, q);
    this.hint = q.index;
    const barrier = path.barrierAt(q.index, q.lateral) - PHYS.carHalfWidth;
    if (Math.abs(q.lateral) > barrier) {
      const side = q.lateral > 0 ? 1 : -1;
      const pen = Math.abs(q.lateral) - barrier;
      const nx = -q.tz * side, nz = q.tx * side; // outward normal
      this.x -= nx * pen;
      this.z -= nz * pen;
      q.lateral -= side * pen;
      const vn = this.vx * nx + this.vz * nz;
      if (vn > 0) {
        this.vx -= nx * vn * (1 + PHYS.wallRestitution);
        this.vz -= nz * vn * (1 + PHYS.wallRestitution);
        const vtot = Math.hypot(this.vx, this.vz) + 1e-3;
        if (!eff.wallNoLoss) {
          const impact = Math.min(1, vn / (vtot + 1));
          const keep = 1 - PHYS.wallSpeedLoss * impact - PHYS.wallScrapePerSec * dt;
          this.vx *= keep;
          this.vz *= keep;
        }
        this.wallImpact = vn;
        if (!eff.wallNoLoss && vn > DAMAGE.wallMinImpact) this.damage((vn - DAMAGE.wallMinImpact) * DAMAGE.wallPerMs, nx, nz);
        if (vn > 1.5) this.sinceWallHit = 0;
        // Steer the nose away from the wall a bit so cars don't stick nose-first
        const th = Math.atan2(q.tx, q.tz);
        let dh = th - this.heading;
        while (dh > Math.PI) dh -= Math.PI * 2;
        while (dh < -Math.PI) dh += Math.PI * 2;
        if (Math.abs(dh) < Math.PI / 2) this.heading += dh * Math.min(1, 6 * dt);
      }
    }
    this.updateDerived(path, dt);
  }

  private updateDerived(path: TrackPath, dt: number): void {
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    this.speed = this.vx * fx + this.vz * fz;
    this.latSpeed = this.vx * -fz + this.vz * fx;
    this.y = this.q.y;
    const along = fx * this.q.tx + fz * this.q.tz;
    const targetPitch = Math.atan(this.q.slope * along);
    this.pitch += (targetPitch - this.pitch) * Math.min(1, 10 * dt);
    // Simple 8-speed gearbox for HUD/audio.
    const top = this.def.stats.topSpeed * 1.05;
    const r = clamp(Math.abs(this.speed) / top, 0, 1);
    const g = Math.min(8, 1 + Math.floor(Math.pow(r, 0.85) * 8));
    this.gear = this.speed < -0.5 ? 0 : g;
    const lo = Math.pow((g - 1) / 8, 1 / 0.85), hi = Math.pow(g / 8, 1 / 0.85);
    this.rpm = clamp(0.35 + 0.65 * ((r - lo) / Math.max(1e-3, hi - lo)), 0.3, 1);
    void path;
  }

  /** Put the car back on the racing surface (player R / AI stuck detector). */
  resetToTrack(path: TrackPath, holdSeconds: number): void {
    const s = this.q.s;
    const lat = clamp(this.q.lateral, -path.halfWidth + 2, path.halfWidth - 2) * 0.5;
    const energy = this.energy;
    this.place(path, s, lat);
    this.energy = energy;
    this.frozen = holdSeconds;
    this.pitTime = 0; // a reset abandons a pit stop (no repair)
    this.limiter = false;
  }

  /**
   * Apply an impact of `amount` damage points from world direction (dx, dz) (car -> contact, any length): it lands on
   * the part facing it. Returns the part index hit, or -1.
   */
  damage(amount: number, dx: number, dz: number): number {
    amount = Math.min(DAMAGE.maxPerHit, amount);
    if (this.hitCool > 0) {
      if (amount <= this.hitLast) return -1;
      const extra = amount - this.hitLast;
      this.hitLast = amount;
      amount = extra;
    } else this.hitLast = amount;
    this.hitCool = DAMAGE.hitWindow;
    if (amount <= 0) return -1;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const len = Math.hypot(dx, dz) || 1;
    const fwd = (dx * fx + dz * fz) / len;
    const right = (dx * -fz + dz * fx) / len;
    const k = fwd > DAMAGE.endArc ? PART.front : fwd < -DAMAGE.endArc ? PART.rear : right > 0 ? PART.podR : PART.podL;
    this.parts[k] = Math.min(1, this.parts[k] + amount / DAMAGE.partPoints);
    return k;
  }

  /** Pit-box repair: every part as new. */
  repair(): void {
    this.parts.fill(0);
  }

  /**
   * Cornering speed available relative to an undamaged car at speed v (<= 1): sqrt of the turning-grip ratio.
   * The AI scales its target speeds by it.
   */
  cornerSpeedMul(v: number): number {
    const st = this.def.stats, parts = this.parts;
    const rearD = parts[PART.rear], frontD = parts[PART.front];
    if (rearD === 0 && frontD === 0) return 1;
    const v2 = v * v;
    const ok = st.grip + st.downforce * v2;
    const dmg = (st.grip * (1 - DAMAGE_EFFECT.rearGrip * rearD) + st.downforce * (1 - DAMAGE_EFFECT.rearDownforce * rearD) * v2)
      * (1 - DAMAGE_EFFECT.frontTurnGrip * frontD);
    return Math.sqrt(dmg / ok);
  }

  spinOut(dir: number): void {
    if (this.spinTimer > 0) return;
    this.spinTimer = PHYS.spinTime;
    this.spinDir = dir >= 0 ? 1 : -1;
  }
}
