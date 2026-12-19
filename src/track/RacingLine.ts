// Racing line (pure): minimum-curvature path inside the road corridor, found by iterative multi-scale
// Laplacian smoothing of lateral offsets, plus per-car speed profiles derived from the line's curvature
// (corner speed limit) and a backward braking pass (braking points).
import type { CarDef } from '../data/cars';
import { PHYS } from '../vehicle/CarSim';
import type { TrackPath } from './TrackPath';

const STRIDE = 2; // racing line resolution: every 2 samples (4 m)

export class RacingLine {
  readonly path: TrackPath;
  readonly n: number;
  readonly ds: number;
  /** Lateral offset of the line per line-point (positive = right). */
  readonly offset: Float32Array;
  /** Signed curvature of the line. */
  readonly curv: Float32Array;
  private readonly profiles = new Map<string, Float32Array>();

  constructor(path: TrackPath) {
    this.path = path;
    const n = Math.floor(path.count / STRIDE);
    this.n = n;
    this.ds = path.length / n;
    const cx = new Float64Array(n), cz = new Float64Array(n), nx = new Float64Array(n), nz = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = i * STRIDE;
      cx[i] = path.px[k]; cz[i] = path.pz[k];
      nx[i] = -path.tz[k]; nz[i] = path.tx[k];
    }
    const lim = path.halfWidth - PHYS.carHalfWidth - 0.6;
    const o = new Float64Array(n);
    const scales = [24, 12, 6, 3, 1];
    for (const k of scales) {
      const iters = k > 3 ? 120 : 220;
      for (let it = 0; it < iters; it++) {
        for (let i = 0; i < n; i++) {
          const a = (i - k + n) % n, b = (i + k) % n;
          const mx = (cx[a] + nx[a] * o[a] + cx[b] + nx[b] * o[b]) * 0.5;
          const mz = (cz[a] + nz[a] * o[a] + cz[b] + nz[b] * o[b]) * 0.5;
          let v = (mx - cx[i]) * nx[i] + (mz - cz[i]) * nz[i];
          v = o[i] + (v - o[i]) * 0.6;
          o[i] = v < -lim ? -lim : v > lim ? lim : v;
        }
      }
    }
    // Gentle smoothing of the final offsets.
    this.offset = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = -2; j <= 2; j++) s += o[(i + j + n) % n];
      this.offset[i] = s / 5;
    }
    // Curvature of the line.
    const lx = new Float64Array(n), lz = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      lx[i] = cx[i] + nx[i] * this.offset[i];
      lz[i] = cz[i] + nz[i] * this.offset[i];
    }
    const raw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = (i - 2 + n) % n, b = (i + 2) % n, c = i;
      const h1 = Math.atan2(lx[c] - lx[a], lz[c] - lz[a]);
      const h2 = Math.atan2(lx[b] - lx[c], lz[b] - lz[c]);
      let dh = h2 - h1;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      const L = Math.hypot(lx[c] - lx[a], lz[c] - lz[a]) * 0.5 + Math.hypot(lx[b] - lx[c], lz[b] - lz[c]) * 0.5;
      raw[i] = -dh / Math.max(L, 1e-3);
    }
    this.curv = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = -2; j <= 2; j++) s += raw[(i + j + n) % n];
      this.curv[i] = s / 5;
    }
  }

  private idx(s: number): number {
    const f = this.path.wrapS(s) / this.ds;
    const i = Math.floor(f);
    return i >= this.n ? 0 : i;
  }

  offsetAt(s: number): number {
    const f = this.path.wrapS(s) / this.ds;
    const i = Math.floor(f) % this.n;
    const j = (i + 1) % this.n;
    const t = f - Math.floor(f);
    return this.offset[i] + (this.offset[j] - this.offset[i]) * t;
  }

  curvAt(s: number): number {
    return this.curv[this.idx(s)];
  }

  /**
   * Speed profile for a car (m/s per line point). gripMul scales grip (abilities / AI skill),
   * cached per (car, gripMul, brakeMul).
   */
  profile(car: CarDef, gripMul: number, brakeMul = 1): Float32Array {
    const key = `${car.id}:${gripMul.toFixed(3)}:${brakeMul.toFixed(3)}`;
    let p = this.profiles.get(key);
    if (p) return p;
    const st = car.stats;
    const n = this.n;
    p = new Float32Array(n);
    const sg = this.path.def.surfaceGrip * gripMul;
    const g0 = st.grip * sg;
    const df = st.downforce * sg;
    const vmax = st.topSpeed * 1.02;
    for (let i = 0; i < n; i++) {
      const k = Math.abs(this.curv[i]);
      let v = vmax;
      if (k > df + 1e-6) v = Math.min(vmax, Math.sqrt(g0 / (k - df)));
      p[i] = v;
    }
    // Backward braking pass (twice around for the wrap).
    for (let pass = 0; pass < 2; pass++) {
      for (let i = n - 1; i >= 0; i--) {
        const j = (i + 1) % n;
        const vj = p[j];
        const dec = (st.brake + PHYS.aeroBrake * vj * vj) * brakeMul * 0.82;
        const vb = Math.sqrt(vj * vj + 2 * dec * this.ds);
        if (vb < p[i]) p[i] = vb;
      }
    }
    this.profiles.set(key, p);
    return p;
  }

  /** Interpolated profile speed at arc-length s. */
  speedAt(profile: Float32Array, s: number): number {
    const f = this.path.wrapS(s) / this.ds;
    const i = Math.floor(f) % this.n;
    const j = (i + 1) % this.n;
    const t = f - Math.floor(f);
    return profile[i] + (profile[j] - profile[i]) * t;
  }

  /** Max |curvature| over [s, s+dist]. */
  maxCurvAhead(s: number, dist: number): number {
    let m = 0;
    const steps = Math.ceil(dist / this.ds);
    let i = this.idx(s);
    for (let k = 0; k < steps; k++) {
      const c = Math.abs(this.curv[i]);
      if (c > m) m = c;
      i = (i + 1) % this.n;
    }
    return m;
  }

  /** Sum of |heading change| (radians) over [s, s+dist]. A measure of how technical the section is. */
  turningAhead(s: number, dist: number): number {
    let sum = 0;
    const steps = Math.ceil(dist / this.ds);
    let i = this.idx(s);
    for (let k = 0; k < steps; k++) {
      sum += Math.abs(this.curv[i]) * this.ds;
      i = (i + 1) % this.n;
    }
    return sum;
  }
}
