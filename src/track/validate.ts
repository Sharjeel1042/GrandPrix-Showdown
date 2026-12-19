// Track validator. Runs at startup in dev (fails loudly) and from `npm run validate`.
import { PIT } from '../data/damage';
import type { TrackDef } from '../data/tracks';
import { TrackPath } from './TrackPath';

export interface TrackReport {
  id: string;
  ok: boolean;
  errors: string[];
  length: number;
  minRadius: number;
  maxGrade: number;
  /** Smallest clearance (m) between barriers of non-adjacent parts of the circuit. */
  minClearance: number;
  elevationRange: number;
}

export const LIMITS = {
  minLength: 1500,
  maxLength: 5000,
  radiusMargin: 4,
  minWidth: 10,
  maxWidth: 18,
  maxGrade: 0.08,
  startStraight: 70,
  startMaxCurv: 1 / 400,
};

export function validateTrack(def: TrackDef, path?: TrackPath): TrackReport {
  const errors: string[] = [];
  const p = path ?? new TrackPath(def);
  const n = p.count;
  const hw = p.halfWidth;

  if (def.points.length < 4) errors.push('needs at least 4 control points');
  for (const pt of def.points) if (!pt.every((v) => v === undefined || Number.isFinite(v))) errors.push('non-finite control point');

  if (p.length < LIMITS.minLength || p.length > LIMITS.maxLength)
    errors.push(`lap length ${p.length.toFixed(0)} m outside ${LIMITS.minLength}-${LIMITS.maxLength} m`);

  if (def.width < LIMITS.minWidth || def.width > LIMITS.maxWidth) errors.push(`width ${def.width} outside ${LIMITS.minWidth}-${LIMITS.maxWidth}`);

  // Minimum corner radius.
  let maxK = 0, maxKi = 0;
  for (let i = 0; i < n; i++) {
    const k = Math.abs(p.curv[i]);
    if (k > maxK) { maxK = k; maxKi = i; }
  }
  const minRadius = maxK > 0 ? 1 / maxK : Infinity;
  if (minRadius < hw + LIMITS.radiusMargin)
    errors.push(`min corner radius ${minRadius.toFixed(1)} m at s=${(maxKi * p.length / n).toFixed(0)} < half-width+margin ${(hw + LIMITS.radiusMargin).toFixed(1)}`);

  // The pit lane runs parallel to the start straight: it needs a (nearly) straight stretch there.
  for (let r = PIT.entry; r <= PIT.exit; r += 2) {
    const k = Math.abs(p.curv[p.indexAt(p.wrapS(r))]);
    if (k > 1 / 120) { errors.push(`pit lane: corner (R=${(1 / k).toFixed(0)} m) ${r.toFixed(0)} m from the start line; needs R >= 120 m from ${PIT.entry} to +${PIT.exit} m`); break; }
  }

  // Barrier must never fold over on the inside of a corner, and never intrude on the road.
  for (let i = 0; i < n; i++) {
    const k = p.curv[i];
    if (p.barrierL[i] < hw + 1 || p.barrierR[i] < hw + 1) { errors.push(`barrier intrudes on road at s=${(i * p.length / n).toFixed(0)}`); break; }
    if (Math.abs(k) > 1e-4) {
      const R = 1 / Math.abs(k);
      const inside = k > 0 ? p.barrierR[i] : p.barrierL[i];
      if (inside >= R * 0.98) { errors.push(`inner barrier folds at s=${(i * p.length / n).toFixed(0)} (R=${R.toFixed(1)}, barrier=${inside.toFixed(1)})`); break; }
    }
  }

  // Grade.
  let maxGrade = 0;
  let ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < n; i++) {
    maxGrade = Math.max(maxGrade, Math.abs(p.slope[i]));
    ymin = Math.min(ymin, p.py[i]);
    ymax = Math.max(ymax, p.py[i]);
  }
  if (maxGrade > LIMITS.maxGrade) errors.push(`grade ${(maxGrade * 100).toFixed(1)}% > ${LIMITS.maxGrade * 100}%`);

  // Start straight.
  const ss = Math.ceil(LIMITS.startStraight / (p.length / n));
  for (let k = -ss; k <= ss; k++) {
    const i = (k + n) % n;
    if (Math.abs(p.curv[i]) > LIMITS.startMaxCurv) { errors.push('start/finish is not on a straight'); break; }
  }

  // Self-intersection / barrier separation using a spatial hash.
  const cell = 40;
  const grid = new Map<number, number[]>();
  const key = (cx: number, cz: number) => ((cx + 5000) * 10007 + (cz + 5000)) | 0;
  for (let i = 0; i < n; i++) {
    const k = key(Math.floor(p.px[i] / cell), Math.floor(p.pz[i] / cell));
    let arr = grid.get(k);
    if (!arr) grid.set(k, (arr = []));
    arr.push(i);
  }
  const ds = p.length / n;
  let minClearance = Infinity;
  let reported = false;
  for (let i = 0; i < n; i += 2) {
    const cx = Math.floor(p.px[i] / cell), cz = Math.floor(p.pz[i] / cell);
    const maxB = Math.max(p.barrierL[i], p.barrierR[i]);
    const arcSep = Math.PI * maxB + 10;
    for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) {
      const arr = grid.get(key(cx + gx, cz + gz));
      if (!arr) continue;
      for (const j of arr) {
        let d = Math.abs(i - j);
        d = Math.min(d, n - d) * ds;
        if (d < arcSep) continue;
        const dx = p.px[j] - p.px[i], dz = p.pz[j] - p.pz[i];
        const dist = Math.hypot(dx, dz);
        // side of j as seen from i, and of i as seen from j (right = (-tz, tx))
        const latJ = dx * -p.tz[i] + dz * p.tx[i];
        const latI = -dx * -p.tz[j] + -dz * p.tx[j];
        const bi = latJ >= 0 ? p.barrierR[i] : p.barrierL[i];
        const bj = latI >= 0 ? p.barrierR[j] : p.barrierL[j];
        const clearance = dist - bi - bj;
        if (clearance < minClearance) minClearance = clearance;
        if (clearance < 1 && !reported) {
          reported = true;
          errors.push(`track overlaps itself near (${p.px[i].toFixed(0)}, ${p.pz[i].toFixed(0)}) and (${p.px[j].toFixed(0)}, ${p.pz[j].toFixed(0)}); clearance ${clearance.toFixed(1)} m`);
        }
      }
    }
  }

  return {
    id: def.id,
    ok: errors.length === 0,
    errors,
    length: p.length,
    minRadius,
    maxGrade,
    minClearance,
    elevationRange: ymax - ymin,
  };
}

/** Validate all tracks; throws with every error listed if any is invalid. */
export function assertTracksValid(defs: readonly TrackDef[]): TrackReport[] {
  const reports = defs.map((d) => validateTrack(d));
  const bad = reports.filter((r) => !r.ok);
  if (bad.length) {
    throw new Error('Invalid track data:\n' + bad.map((r) => `  ${r.id}: ${r.errors.join('; ')}`).join('\n'));
  }
  return reports;
}
