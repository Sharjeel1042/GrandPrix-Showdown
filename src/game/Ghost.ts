// Time-trial ghost: records the player's lap at 15 Hz (x, y, z, heading quantised to Int16) and plays
// back the best lap with interpolation. Encoded as "carId|lapTime|base64" (~10 KB per track).

export const GHOST_HZ = 15;
const POS_Q = 0.25; // metres per unit
const Y_Q = 0.05;
const H_Q = 32767 / Math.PI;

export class GhostRecorder {
  // Preallocated: 10 minutes at 15 Hz. No allocation while recording.
  private readonly data = new Int16Array(4 * GHOST_HZ * 600);
  private len = 0;
  private acc = 0;

  start(): void {
    this.len = 0;
    this.acc = 0;
  }

  /** Call every physics step with the car state. */
  sample(dt: number, x: number, y: number, z: number, heading: number): void {
    this.acc -= dt;
    if (this.acc > 0) return;
    this.acc += 1 / GHOST_HZ;
    let h = heading % (Math.PI * 2);
    if (h > Math.PI) h -= Math.PI * 2;
    if (h < -Math.PI) h += Math.PI * 2;
    if (this.len + 4 > this.data.length) return;
    const d = this.data;
    d[this.len++] = Math.round(x / POS_Q);
    d[this.len++] = Math.round(y / Y_Q);
    d[this.len++] = Math.round(z / POS_Q);
    d[this.len++] = Math.round(h * H_Q);
  }

  encode(carId: string, lapTime: number): string {
    const arr = this.data.slice(0, this.len);
    const bytes = new Uint8Array(arr.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return `${carId}|${lapTime.toFixed(3)}|${btoa(bin)}`;
  }
}

export class GhostPlayer {
  readonly carId: string;
  readonly lapTime: number;
  private readonly d: Int16Array;
  private readonly frames: number;
  x = 0; y = 0; z = 0; heading = 0;

  private constructor(carId: string, lapTime: number, d: Int16Array) {
    this.carId = carId;
    this.lapTime = lapTime;
    this.d = d;
    this.frames = Math.floor(d.length / 4);
  }

  static decode(s: string | null): GhostPlayer | null {
    if (!s) return null;
    try {
      const [carId, t, b64] = s.split('|');
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const d = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2));
      if (d.length < 8) return null;
      return new GhostPlayer(carId, parseFloat(t), d);
    } catch {
      return null;
    }
  }

  /** Lap distance per frame (filled by buildDistance), monotonic. */
  private dist: Float32Array | null = null;

  /**
   * Precompute the lap distance of every frame so the HUD delta compares like with like.
   * project(x, z) must return the unwrapped lap distance for a world position given the previous one.
   */
  buildDistance(project: (x: number, z: number, prev: number) => number): void {
    const n = this.frames;
    const d = new Float32Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      prev = project(this.d[o] * POS_Q, this.d[o + 2] * POS_Q, prev);
      d[i] = i > 0 ? Math.max(d[i - 1], prev) : prev;
    }
    this.dist = d;
  }

  /** Ghost time (s) at the given lap distance, or NaN if unknown. */
  timeAtDistance(lapDist: number): number {
    const d = this.dist;
    if (!d || lapDist < d[0] || lapDist > d[d.length - 1]) return NaN;
    let lo = 0, hi = d.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (d[mid] < lapDist) lo = mid; else hi = mid;
    }
    const span = d[hi] - d[lo];
    const f = span > 0 ? (lapDist - d[lo]) / span : 0;
    return (lo + f) / GHOST_HZ;
  }

  /** Set pose for time t (seconds since the lap started). Returns false past the end. */
  at(t: number): boolean {
    const f = t * GHOST_HZ;
    if (f >= this.frames - 1) return false;
    const i = Math.max(0, Math.floor(f));
    const a = f - i;
    const d = this.d;
    const o = i * 4, p = o + 4;
    this.x = (d[o] + (d[p] - d[o]) * a) * POS_Q;
    this.y = (d[o + 1] + (d[p + 1] - d[o + 1]) * a) * Y_Q;
    this.z = (d[o + 2] + (d[p + 2] - d[o + 2]) * a) * POS_Q;
    const h0 = d[o + 3] / H_Q, h1 = d[p + 3] / H_Q;
    let dh = h1 - h0;
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    this.heading = h0 + dh * a;
    return true;
  }
}
