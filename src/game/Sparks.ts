// Underbody sparks: camera-facing streak quads in one dynamic mesh (one draw call for the whole grid), additive
// and unfogged so they glow at night. Render-side only; driven by interpolated car poses, CarSim velocity and
// surface. Random bursts on the road at speed, continuous while a car rides a kerb. Everything preallocated.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, MeshBasicMaterial,
} from 'three';
import type { Vector3 } from 'three';
import { Surface } from '../vehicle/CarSim';
import { SPARKS } from '../data/effects';
import type { TyreFXCar } from './TyreFX';

export class Sparks {
  readonly object: Mesh;
  private readonly geo = new BufferGeometry();
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly px: Float32Array; private readonly py: Float32Array; private readonly pz: Float32Array;
  private readonly vx: Float32Array; private readonly vy: Float32Array; private readonly vz: Float32Array;
  private readonly ground: Float32Array;
  private readonly age: Float32Array; private readonly life: Float32Array;
  private live = 0;
  private budget: number = SPARKS.max;
  private readonly burst: Float32Array; // remaining burst time per car
  private readonly acc: Float32Array; // fractional spawn accumulator per car
  private seed = 987654321;

  constructor(maxCars: number) {
    const n = SPARKS.max;
    this.pos = new Float32Array(n * 12);
    this.col = new Float32Array(n * 12);
    const idx = new Uint16Array(n * 6);
    for (let i = 0; i < n; i++) {
      const v = i * 4, o = i * 6;
      idx[o] = v; idx[o + 1] = v + 1; idx[o + 2] = v + 2;
      idx[o + 3] = v + 2; idx[o + 4] = v + 1; idx[o + 5] = v + 3;
    }
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('color', new BufferAttribute(this.col, 3).setUsage(DynamicDrawUsage));
    this.geo.setIndex(new BufferAttribute(idx, 1));
    this.geo.setDrawRange(0, 0);
    this.object = new Mesh(this.geo, new MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending,
      side: DoubleSide, fog: false, toneMapped: false,
    }));
    this.object.frustumCulled = false;
    this.object.renderOrder = 4;
    this.px = new Float32Array(n); this.py = new Float32Array(n); this.pz = new Float32Array(n);
    this.vx = new Float32Array(n); this.vy = new Float32Array(n); this.vz = new Float32Array(n);
    this.ground = new Float32Array(n);
    this.age = new Float32Array(n); this.life = new Float32Array(n);
    this.burst = new Float32Array(maxCars);
    this.acc = new Float32Array(maxCars);
  }

  /** Particle budget from the quality preset (0..SPARKS.max). */
  setBudget(n: number): void {
    this.budget = Math.max(0, Math.min(SPARKS.max, n | 0));
    if (this.live > this.budget) this.live = this.budget;
  }

  reset(): void {
    this.live = 0;
    this.burst.fill(0);
    this.acc.fill(0);
    this.geo.setDrawRange(0, 0);
  }

  get count(): number {
    return this.live;
  }

  private rand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** `emit` false (paused) freezes everything. `cam` orients the streaks and limits emission to nearby cars. */
  update(dt: number, cars: readonly TyreFXCar[], count: number, cam: Vector3, emit: boolean): void {
    if (!emit || dt <= 0) return;
    const S = SPARKS;
    const r2 = S.emitRadius * S.emitRadius;
    for (let i = 0; i < count; i++) {
      const c = cars[i];
      const sim = c.sim;
      const speed = Math.abs(sim.speed);
      const dx = c.x - cam.x, dz = c.z - cam.z;
      if (dx * dx + dz * dz > r2 || sim.frozen > 0) { this.burst[i] = 0; this.acc[i] = 0; continue; }
      let rate = 0;
      if (sim.surface === Surface.Kerb && speed > S.kerbMinSpeed) {
        // Underside on the kerb: always sparks.
        rate = S.kerbRate * Math.max(0.35, sim.kerbBump);
      } else if (sim.surface === Surface.Road && speed > S.roadMinSpeed) {
        // Random plank strikes, more often the faster the car goes.
        if (this.burst[i] <= 0) {
          const f = Math.min(1, (speed - S.roadMinSpeed) / (S.roadFullSpeed - S.roadMinSpeed));
          if (this.rand() < S.roadChance * f * dt) this.burst[i] = S.burstMin + this.rand() * (S.burstMax - S.burstMin);
        }
        if (this.burst[i] > 0) { this.burst[i] -= dt; rate = S.roadRate; }
      } else this.burst[i] = 0;
      if (rate <= 0) { this.acc[i] = 0; continue; }
      this.acc[i] += rate * dt;
      if (this.acc[i] < 1) continue;
      const sinH = Math.sin(c.heading), cosH = Math.cos(c.heading);
      while (this.acc[i] >= 1) {
        this.acc[i] -= 1;
        if (this.live >= this.budget) { this.acc[i] = 0; break; }
        // Local (x = left, z = forward) point on the plank -> world.
        const lx = (this.rand() * 2 - 1) * S.plankHalfWidth;
        const lz = S.plankZMin + this.rand() * (S.plankZMax - S.plankZMin);
        const k = this.live++;
        this.px[k] = c.x + lx * cosH + lz * sinH;
        this.pz[k] = c.z - lx * sinH + lz * cosH;
        this.py[k] = c.y + 0.05;
        this.ground[k] = c.y + 0.02;
        const inherit = S.inheritMin + this.rand() * (S.inheritMax - S.inheritMin);
        const side = (this.rand() * 2 - 1) * S.spread;
        this.vx[k] = sim.vx * inherit + side * cosH;
        this.vz[k] = sim.vz * inherit - side * sinH;
        this.vy[k] = S.upMin + this.rand() * (S.upMax - S.upMin);
        this.age[k] = 0;
        this.life[k] = S.lifeMin + this.rand() * (S.lifeMax - S.lifeMin);
      }
    }
    this.step(dt, cam);
  }

  private step(dt: number, cam: Vector3): void {
    const S = SPARKS;
    const P = this.pos, C = this.col;
    let i = 0;
    while (i < this.live) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        const j = --this.live;
        if (i !== j) {
          this.px[i] = this.px[j]; this.py[i] = this.py[j]; this.pz[i] = this.pz[j];
          this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j]; this.vz[i] = this.vz[j];
          this.ground[i] = this.ground[j]; this.age[i] = this.age[j]; this.life[i] = this.life[j];
        }
        continue;
      }
      this.vy[i] -= S.gravity * dt;
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;
      if (this.py[i] < this.ground[i]) {
        this.py[i] = this.ground[i];
        this.vy[i] = -this.vy[i] * S.bounce;
        this.vx[i] *= S.bounceFriction;
        this.vz[i] *= S.bounceFriction;
      }
      // Streak from head (current position) back along the velocity.
      const hx = this.px[i], hy = this.py[i], hz = this.pz[i];
      const sp = Math.sqrt(this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i] + this.vz[i] * this.vz[i]);
      const len = Math.min(S.maxTail, sp * S.tail) + 0.05;
      const inv = sp > 1e-3 ? 1 / sp : 0;
      const dxn = this.vx[i] * inv, dyn = this.vy[i] * inv, dzn = this.vz[i] * inv;
      const tx = hx - dxn * len, ty = hy - dyn * len, tz = hz - dzn * len;
      // Side = streak dir x view dir, so the quad faces the camera.
      const ex = hx - cam.x, ey = hy - cam.y, ez = hz - cam.z;
      let sx = dyn * ez - dzn * ey, sy = dzn * ex - dxn * ez, sz = dxn * ey - dyn * ex;
      const sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
      const w = sl > 1e-6 ? (S.width * 0.5) / sl : 0;
      sx *= w; sy *= w; sz *= w;
      const p = i * 12;
      P[p] = hx + sx; P[p + 1] = hy + sy; P[p + 2] = hz + sz;
      P[p + 3] = hx - sx; P[p + 4] = hy - sy; P[p + 5] = hz - sz;
      P[p + 6] = tx + sx; P[p + 7] = ty + sy; P[p + 8] = tz + sz;
      P[p + 9] = tx - sx; P[p + 10] = ty - sy; P[p + 11] = tz - sz;
      // Golden head cooling to orange/red; tail dimmer.
      const t = this.age[i] / this.life[i];
      const b = 1 - t * t;
      const r = 1.5 * b, g = (0.9 - 0.55 * t) * b, bl = Math.max(0, 0.28 - 0.6 * t) * b;
      C[p] = r; C[p + 1] = g; C[p + 2] = bl;
      C[p + 3] = r; C[p + 4] = g; C[p + 5] = bl;
      C[p + 6] = r * 0.35; C[p + 7] = g * 0.25; C[p + 8] = 0;
      C[p + 9] = r * 0.35; C[p + 10] = g * 0.25; C[p + 11] = 0;
      i++;
    }
    // Moved particles keep their own slot data via swap-remove, so rewrite the whole live range.
    this.geo.setDrawRange(0, this.live * 6);
    if (this.live > 0) {
      const pa = this.geo.attributes.position as BufferAttribute;
      const ca = this.geo.attributes.color as BufferAttribute;
      pa.clearUpdateRanges(); ca.clearUpdateRanges();
      pa.addUpdateRange(0, this.live * 12);
      ca.addUpdateRange(0, this.live * 12);
      pa.needsUpdate = true;
      ca.needsUpdate = true;
    }
  }

  dispose(): void {
    this.geo.dispose();
    (this.object.material as MeshBasicMaterial).dispose();
  }
}
