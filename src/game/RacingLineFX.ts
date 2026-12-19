// Dynamic racing line: one ribbon mesh (one draw call) along the racing line ahead of the player, rebuilt in place
// every frame (no allocations). Colour per sample = player's speed vs the target speed there (car profile, which
// includes the braking zones): green = below target (accelerate), red = above it (brake), smoothed over time.
import { BufferAttribute, BufferGeometry, Mesh, MeshBasicMaterial } from 'three';
import { RACING_LINE as R } from '../data/effects';
import type { RacingLine } from '../track/RacingLine';
import type { TrackPath } from '../track/TrackPath';

export class RacingLineFX {
  readonly object: Mesh;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly heat: Float32Array; // smoothed 0 (green) .. 1 (red) per sample
  private readonly a = { x: 0, y: 0, z: 0 };
  private readonly b = { x: 0, y: 0, z: 0 };
  private fresh = true;

  constructor() {
    const n = R.samples + 1;
    this.pos = new Float32Array(n * 2 * 3);
    this.col = new Float32Array(n * 2 * 4);
    this.heat = new Float32Array(n);
    const idx: number[] = [];
    for (let k = 0; k < R.samples; k++) {
      const i = k * 2;
      idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('color', new BufferAttribute(this.col, 4));
    g.setIndex(idx);
    const m = new MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    });
    this.object = new Mesh(g, m);
    this.object.frustumCulled = false;
    this.object.renderOrder = 2;
    this.object.visible = false;
  }

  hide(): void {
    this.object.visible = false;
    this.fresh = true;
  }

  /**
   * s = player's track position, v = speed (m/s), profile = the player's car speed profile on `line`,
   * speedMul(v) = cornering speed left after damage (CarSim.cornerSpeedMul).
   */
  update(dt: number, path: TrackPath, line: RacingLine, profile: Float32Array, s: number, v: number, speedMul: (v: number) => number): void {
    const n = R.samples;
    const len = Math.min(R.aheadMax, R.aheadBase + Math.max(0, v) * R.aheadPerMs);
    const step = len / n;
    const k = this.fresh ? 1 : Math.min(1, dt * R.smoothing);
    this.fresh = false;
    const hw = R.width / 2;
    for (let i = 0; i <= n; i++) {
      const si = path.wrapS(s + R.startAhead + i * step);
      const lat = line.offsetAt(si);
      path.pointAt(si, lat - hw, this.a);
      path.pointAt(si, lat + hw, this.b);
      const p = i * 6;
      this.pos[p] = this.a.x; this.pos[p + 1] = this.a.y + 0.05; this.pos[p + 2] = this.a.z;
      this.pos[p + 3] = this.b.x; this.pos[p + 4] = this.b.y + 0.05; this.pos[p + 5] = this.b.z;
      // Heat: how far above the target speed the player is here (smoothstep over +-margin).
      const target = line.speedAt(profile, si);
      const tgt = target * speedMul(target);
      const x = Math.min(1, Math.max(0, (v - tgt + R.margin) / (2 * R.margin)));
      const h = x * x * (3 - 2 * x);
      this.heat[i] += (h - this.heat[i]) * k;
      const t = this.heat[i];
      // green -> yellow -> red
      let r: number, g: number, bl: number;
      if (t < 0.5) {
        const u = t * 2;
        r = R.green[0] + (R.yellow[0] - R.green[0]) * u; g = R.green[1] + (R.yellow[1] - R.green[1]) * u; bl = R.green[2] + (R.yellow[2] - R.green[2]) * u;
      } else {
        const u = (t - 0.5) * 2;
        r = R.yellow[0] + (R.red[0] - R.yellow[0]) * u; g = R.yellow[1] + (R.red[1] - R.yellow[1]) * u; bl = R.yellow[2] + (R.red[2] - R.yellow[2]) * u;
      }
      // Fade in near the car and out at the far end.
      const alpha = R.alpha * Math.min(1, i / 6) * Math.min(1, (n - i) / 22);
      const c = i * 8;
      this.col[c] = r; this.col[c + 1] = g; this.col[c + 2] = bl; this.col[c + 3] = alpha;
      this.col[c + 4] = r; this.col[c + 5] = g; this.col[c + 6] = bl; this.col[c + 7] = alpha;
    }
    const geo = this.object.geometry;
    (geo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    (geo.getAttribute('color') as BufferAttribute).needsUpdate = true;
    this.object.visible = true;
  }
}
