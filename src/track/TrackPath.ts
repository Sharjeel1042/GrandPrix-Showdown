// Pure (DOM-free) track geometry: closed centripetal Catmull-Rom spline sampled at a fixed arc-length
// spacing, with elevation, curvature, per-side barrier offsets and a fast windowed nearest-sample query.
import { CatmullRomCurve3, Vector3 } from 'three';
import { PIT } from '../data/damage';
import type { TrackDef } from '../data/tracks';

export const SAMPLE_SPACING = 2; // metres between samples

export interface QueryResult {
  /** Index of the sample at or before the projection. */
  index: number;
  /** Fraction between sample index and index+1. */
  t: number;
  /** Arc-length position along the lap (0..length). */
  s: number;
  /** Signed lateral offset, positive = right of travel direction. */
  lateral: number;
  /** Road surface height at the projection. */
  y: number;
  /** Unit tangent (XZ). */
  tx: number;
  tz: number;
  /** Signed curvature (1/m), positive = turning right. */
  curvature: number;
  /** Road slope dy/ds. */
  slope: number;
}

export function makeQueryResult(): QueryResult {
  return { index: 0, t: 0, s: 0, lateral: 0, y: 0, tx: 0, tz: 1, curvature: 0, slope: 0 };
}

/**
 * Expand polygon vertices with fillet radii into a dense polyline of control points.
 * Each data vertex is [x, z, radius, y?]. A radius of 0 makes the spline pass through the vertex.
 */
export function expandControlPoints(def: TrackDef): Vector3[] {
  const sc = def.scale ?? 1;
  const v = def.points.map((p) => ({ x: p[0] * sc, z: p[1] * sc, r: p[2] * sc, y: p[3] ?? 0 }));
  const n = v.length;
  const out: Vector3[] = [];
  // Per-vertex fillet tangent points.
  for (let i = 0; i < n; i++) {
    const p = v[(i - 1 + n) % n];
    const c = v[i];
    const q = v[(i + 1) % n];
    let d1x = c.x - p.x, d1z = c.z - p.z;
    let d2x = q.x - c.x, d2z = q.z - c.z;
    const l1 = Math.hypot(d1x, d1z), l2 = Math.hypot(d2x, d2z);
    d1x /= l1; d1z /= l1; d2x /= l2; d2z /= l2;
    const cross = d1x * d2z - d1z * d2x;
    const dot = d1x * d2x + d1z * d2z;
    const phi = Math.atan2(Math.abs(cross), dot); // turning angle
    // Elevation along the incoming / outgoing segment, linear between vertices.
    if (c.r <= 0 || phi < 1e-3) {
      out.push(new Vector3(c.x, c.y, c.z));
      continue;
    }
    let T = c.r * Math.tan(phi / 2);
    const maxT = Math.min(l1, l2) * 0.49;
    let r = c.r;
    if (T > maxT) {
      T = maxT;
      r = T / Math.tan(phi / 2);
    }
    const ax = c.x - d1x * T, az = c.z - d1z * T;
    const ay = c.y + (p.y - c.y) * (T / l1);
    const by = c.y + (q.y - c.y) * (T / l2);
    const bx = c.x + d2x * T, bz = c.z + d2z * T;
    // Inside normal: component of d2 perpendicular to d1.
    let nx = d2x - d1x * dot, nz = d2z - d1z * dot;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    const cx = ax + nx * r, cz = az + nz * r;
    const a0 = Math.atan2(ax - cx, az - cz);
    let da = Math.atan2(bx - cx, bz - cz) - a0;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const steps = Math.max(2, Math.ceil((phi * r) / 10));
    for (let k = 0; k <= steps; k++) {
      const f = k / steps;
      const ang = a0 + da * f;
      out.push(new Vector3(cx + Math.sin(ang) * r, ay + (by - ay) * f, cz + Math.cos(ang) * r));
    }
  }
  // Subdivide long straight gaps so the spline stays straight.
  const dense: Vector3[] = [];
  for (let i = 0; i < out.length; i++) {
    const a = out[i];
    const b = out[(i + 1) % out.length];
    dense.push(a);
    const L = a.distanceTo(b);
    const k = Math.floor(L / 25);
    for (let j = 1; j < k; j++) dense.push(new Vector3().lerpVectors(a, b, j / k));
  }
  // Drop near-duplicate points (breaks centripetal CR).
  const cleaned: Vector3[] = [];
  for (const p of dense) {
    const last = cleaned[cleaned.length - 1];
    if (!last || last.distanceTo(p) > 1.0) cleaned.push(p);
  }
  if (cleaned.length > 2 && cleaned[0].distanceTo(cleaned[cleaned.length - 1]) < 1.0) cleaned.pop();
  return cleaned;
}

export class TrackPath {
  readonly def: TrackDef;
  readonly count: number;
  readonly length: number;
  readonly halfWidth: number;
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly pz: Float32Array;
  readonly tx: Float32Array;
  readonly tz: Float32Array;
  readonly curv: Float32Array;
  readonly slope: Float32Array;
  /** Distance from centreline to the left/right barrier (metres). */
  readonly barrierL: Float32Array;
  readonly barrierR: Float32Array;
  /** Kerb presence per sample per side (0/1). */
  readonly kerbL: Uint8Array;
  readonly kerbR: Uint8Array;
  readonly controlPoints: Vector3[];
  /** Pit lane: side (+1 right / -1 left) and lateral layout (absolute distances from the centreline). */
  readonly pitSide: 1 | -1;
  /** Centre of the fast lane, centre of the team boxes, outer edge of the box row. */
  readonly pitLaneLat: number;
  readonly pitBoxLat: number;
  readonly pitOuter: number;

  constructor(def: TrackDef) {
    this.def = def;
    this.halfWidth = def.width / 2;
    const cps = expandControlPoints(def);
    this.controlPoints = cps;
    const curve = new CatmullRomCurve3(cps, true, 'centripetal');
    // Dense raw sampling, then resample by arc length.
    const raw = cps.length * 24;
    const rx = new Float64Array(raw + 1), ry = new Float64Array(raw + 1), rz = new Float64Array(raw + 1), rl = new Float64Array(raw + 1);
    const tmp = new Vector3();
    for (let i = 0; i <= raw; i++) {
      curve.getPoint(i / raw, tmp);
      rx[i] = tmp.x; ry[i] = tmp.y; rz[i] = tmp.z;
      if (i > 0) rl[i] = rl[i - 1] + Math.hypot(rx[i] - rx[i - 1], rz[i] - rz[i - 1]);
    }
    const total = rl[raw];
    const count = Math.round(total / SAMPLE_SPACING);
    this.count = count;
    this.length = total;
    const step = total / count;
    // Start/finish: a point along the straight from the last vertex into vertex 0.
    const sc = def.scale ?? 1;
    const vLast = def.points[def.points.length - 1], v0 = def.points[0];
    const f0 = def.startAt ?? 0.55;
    const sxw = (vLast[0] + (v0[0] - vLast[0]) * f0) * sc, szw = (vLast[1] + (v0[1] - vLast[1]) * f0) * sc;
    let startL = 0, bestSD = Infinity;
    for (let i = 0; i <= raw; i++) {
      const d = (rx[i] - sxw) ** 2 + (rz[i] - szw) ** 2;
      if (d < bestSD) { bestSD = d; startL = rl[i]; }
    }
    this.px = new Float32Array(count);
    this.py = new Float32Array(count);
    this.pz = new Float32Array(count);
    let j = 0;
    for (let i = 0; i < count; i++) {
      let target = i * step + startL;
      if (target >= total) target -= total;
      if (target < rl[j]) j = 0;
      while (j < raw - 1 && rl[j + 1] < target) j++;
      const seg = rl[j + 1] - rl[j];
      const f = seg > 0 ? (target - rl[j]) / seg : 0;
      this.px[i] = rx[j] + (rx[j + 1] - rx[j]) * f;
      this.py[i] = ry[j] + (ry[j + 1] - ry[j]) * f;
      this.pz[i] = rz[j] + (rz[j + 1] - rz[j]) * f;
    }
    // Tangents (central difference).
    this.tx = new Float32Array(count);
    this.tz = new Float32Array(count);
    this.slope = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i - 1 + count) % count, b = (i + 1) % count;
      const dx = this.px[b] - this.px[a], dz = this.pz[b] - this.pz[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l;
      this.tz[i] = dz / l;
      this.slope[i] = (this.py[b] - this.py[a]) / (2 * step);
    }
    // Curvature from heading change over +-2 samples, lightly smoothed.
    const rawC = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i - 2 + count) % count, b = (i + 2) % count;
      const ha = Math.atan2(this.tx[a], this.tz[a]);
      let dh = Math.atan2(this.tx[b], this.tz[b]) - ha;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      // heading = atan2(x, z); right turn = decreasing heading in this convention (right = (-tz, tx)).
      rawC[i] = -dh / (4 * step);
    }
    this.curv = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      let s = 0;
      for (let k = -1; k <= 1; k++) s += rawC[(i + k + count) % count];
      this.curv[i] = s / 3;
    }
    // Barrier offsets: nominal runoff, pulled in on the inside of tight corners so the barrier never folds.
    const nominal = this.halfWidth + def.runoff;
    const bl = new Float32Array(count).fill(nominal);
    const br = new Float32Array(count).fill(nominal);
    for (let i = 0; i < count; i++) {
      const k = this.curv[i];
      if (Math.abs(k) < 1e-4) continue;
      const R = 1 / Math.abs(k);
      const lim = Math.max(this.halfWidth + 1.5, R * 0.8);
      if (k > 0) br[i] = Math.min(br[i], lim); // right turn: inside is right
      else bl[i] = Math.min(bl[i], lim);
    }
    this.barrierL = smoothMin(bl, 14);
    this.barrierR = smoothMin(br, 14);
    // Pit lane beside the start straight: push that side's barrier out (smooth lead-in/out) to make room.
    this.pitSide = (def.pitSide ?? PIT.side) === 'left' ? -1 : 1;
    this.pitLaneLat = this.halfWidth + PIT.sep + PIT.laneW / 2;
    this.pitBoxLat = this.halfWidth + PIT.sep + PIT.laneW + PIT.boxDepth / 2;
    this.pitOuter = this.halfWidth + PIT.sep + PIT.laneW + PIT.boxDepth;
    const bar = this.pitSide > 0 ? this.barrierR : this.barrierL;
    const need = this.pitOuter + PIT.wallClear;
    for (let i = 0; i < count; i++) {
      const rel = this.deltaS(0, i * this.length / count);
      const d = rel < PIT.entry ? PIT.entry - rel : rel > PIT.exit ? rel - PIT.exit : 0;
      if (d > PIT.taper) continue;
      const w = d <= 0 ? 1 : 0.5 + 0.5 * Math.cos((d / PIT.taper) * Math.PI);
      bar[i] = Math.max(bar[i], bar[i] + (need - bar[i]) * w);
    }
    // Kerbs where the corner is meaningful.
    this.kerbL = new Uint8Array(count);
    this.kerbR = new Uint8Array(count);
    const kerbK = 1 / 350;
    const ext = 6;
    for (let i = 0; i < count; i++) {
      if (Math.abs(this.curv[i]) > kerbK) {
        for (let k = -ext; k <= ext; k++) {
          const idx = (i + k + count) % count;
          this.kerbL[idx] = 1;
          this.kerbR[idx] = 1;
        }
      }
    }
    // Keep the start/finish area clean.
    for (let k = -6; k <= 6; k++) {
      const idx = (k + count) % count;
      this.kerbL[idx] = 0;
      this.kerbR[idx] = 0;
    }
  }

  wrapS(s: number): number {
    const L = this.length;
    s %= L;
    return s < 0 ? s + L : s;
  }

  /** Signed shortest distance along the lap from a to b. */
  deltaS(a: number, b: number): number {
    let d = b - a;
    const L = this.length;
    if (d > L / 2) d -= L;
    else if (d < -L / 2) d += L;
    return d;
  }

  indexAt(s: number): number {
    const i = Math.floor(this.wrapS(s) / (this.length / this.count));
    return i >= this.count ? this.count - 1 : i;
  }

  /**
   * Nearest point on the centreline. `hint` is the previous index (or -1 for a full scan).
   * Searches a small window around the hint and widens if the minimum sits at the window edge.
   */
  query(x: number, z: number, hint: number, out: QueryResult): QueryResult {
    const n = this.count;
    let best = -1;
    let bestD = Infinity;
    if (hint < 0) {
      for (let i = 0; i < n; i++) {
        const dx = this.px[i] - x, dz = this.pz[i] - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
    } else {
      let lo = -12, hi = 12;
      for (let iter = 0; iter < 8; iter++) {
        best = -1; bestD = Infinity;
        let bestK = 0;
        for (let k = lo; k <= hi; k++) {
          const i = (hint + k + n * 4) % n;
          const dx = this.px[i] - x, dz = this.pz[i] - z;
          const d = dx * dx + dz * dz;
          if (d < bestD) { bestD = d; best = i; bestK = k; }
        }
        if (bestK > lo && bestK < hi) break;
        if (bestK <= lo) lo -= 24; else hi += 24;
      }
    }
    // Project onto the segment before or after the nearest sample.
    const i0 = best;
    const ip = (i0 - 1 + n) % n, inx = (i0 + 1) % n;
    let a = i0, b = inx;
    {
      const fx = x - this.px[i0], fz = z - this.pz[i0];
      if (fx * this.tx[i0] + fz * this.tz[i0] < 0) { a = ip; b = i0; }
    }
    const sx = this.px[b] - this.px[a], sz = this.pz[b] - this.pz[a];
    const sl2 = sx * sx + sz * sz || 1;
    let t = ((x - this.px[a]) * sx + (z - this.pz[a]) * sz) / sl2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = this.px[a] + sx * t, cz = this.pz[a] + sz * t;
    const txi = this.tx[a] + (this.tx[b] - this.tx[a]) * t;
    const tzi = this.tz[a] + (this.tz[b] - this.tz[a]) * t;
    const tl = Math.hypot(txi, tzi) || 1;
    out.index = a;
    out.t = t;
    out.tx = txi / tl;
    out.tz = tzi / tl;
    out.s = (a + t) * (this.length / n);
    // right = (-tz, tx)
    out.lateral = (x - cx) * -out.tz + (z - cz) * out.tx;
    out.y = this.py[a] + (this.py[b] - this.py[a]) * t;
    out.curvature = this.curv[a] + (this.curv[b] - this.curv[a]) * t;
    out.slope = this.slope[a] + (this.slope[b] - this.slope[a]) * t;
    return out;
  }

  /** World position of arc-length s at lateral offset (positive = right). Writes into out (x,y,z). */
  pointAt(s: number, lateral: number, out: { x: number; y: number; z: number }): void {
    const n = this.count;
    const f = this.wrapS(s) / (this.length / n);
    const a = Math.floor(f) % n;
    const b = (a + 1) % n;
    const t = f - Math.floor(f);
    const tx = this.tx[a] + (this.tx[b] - this.tx[a]) * t;
    const tz = this.tz[a] + (this.tz[b] - this.tz[a]) * t;
    const l = Math.hypot(tx, tz) || 1;
    out.x = this.px[a] + (this.px[b] - this.px[a]) * t + (-tz / l) * lateral;
    out.z = this.pz[a] + (this.pz[b] - this.pz[a]) * t + (tx / l) * lateral;
    out.y = this.py[a] + (this.py[b] - this.py[a]) * t;
  }

  /** Heading angle (atan2(x, z) convention) of the centreline at s. */
  headingAt(s: number): number {
    const i = this.indexAt(s);
    return Math.atan2(this.tx[i], this.tz[i]);
  }

  /** Distance from the start line (-L/2..L/2], negative before it. Pit positions use this. */
  rel(s: number): number {
    return this.deltaS(0, s);
  }

  /** Paved pit area (lane + boxes + separation strip): drives as road. */
  inPitArea(s: number, lateral: number): boolean {
    const r = this.rel(s);
    if (r < PIT.entry || r > PIT.exit) return false;
    const a = lateral * this.pitSide;
    return a >= this.halfWidth - 0.1 && a <= this.pitOuter + 0.5;
  }

  /** Inside the pit lane proper (past the separation line), between entry and exit. */
  inPitLane(s: number, lateral: number): boolean {
    const r = this.rel(s);
    if (r < PIT.entry || r > PIT.exit) return false;
    return lateral * this.pitSide >= this.halfWidth + PIT.sep;
  }

  /** Track distance (s) of team box `k` centre. */
  pitBoxS(k: number): number {
    return this.wrapS(PIT.boxFirst + k * PIT.boxSpacing);
  }

  barrierAt(index: number, lateral: number): number {
    return lateral >= 0 ? this.barrierR[index] : this.barrierL[index];
  }
}

/** Sliding-window minimum then box blur, circular. Keeps the barrier pulled in smoothly around tight corners. */
function smoothMin(src: Float32Array, win: number): Float32Array {
  const n = src.length;
  const m = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = Infinity;
    for (let k = -win; k <= win; k++) v = Math.min(v, src[(i + k + n) % n]);
    m[i] = v;
  }
  const o = new Float32Array(n);
  const w = Math.max(2, win >> 1);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -w; k <= w; k++) s += m[(i + k + n) % n];
    o[i] = s / (2 * w + 1);
  }
  return o;
}
