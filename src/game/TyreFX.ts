// Tyre effects: skid marks (one ring-buffered mesh) and tyre smoke / grass dust (one instanced mesh of
// camera-facing quads with per-instance alpha). Two draw calls for the whole grid, everything preallocated.
// Render-side only: driven from interpolated car poses and CarSim.slip, never feeds back into the simulation.
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh,
  Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3,
} from 'three';
import type { Object3D } from 'three';
import { Surface } from '../vehicle/CarSim';
import type { CarSim } from '../vehicle/CarSim';
import { WHEELS } from '../vehicle/CarModel';
import { TYRE_FX } from '../data/effects';

const REAR = [WHEELS[2], WHEELS[3]];

/** Per-frame input for one car (interpolated pose + what the tyres are doing). */
export interface TyreFXCar {
  sim: CarSim;
  x: number; y: number; z: number; heading: number;
  throttle: number;
  brake: number;
  handbrake: boolean;
}

export class TyreFX {
  readonly objects: Object3D[];
  // ---- skid marks
  private readonly skidGeo = new BufferGeometry();
  private readonly skidPos: Float32Array;
  private readonly skidCol: Float32Array;
  private readonly skidMesh: Mesh;
  private skidHead = 0;
  private skidFilled = 0;
  private readonly lastX: Float32Array;
  private readonly lastY: Float32Array;
  private readonly lastZ: Float32Array;
  private readonly lastOn: Uint8Array;
  private readonly lastLx: Float32Array; // left edge of the previous segment end (to join quads)
  private readonly lastLz: Float32Array;
  private readonly lastRx: Float32Array;
  private readonly lastRz: Float32Array;
  // ---- smoke
  private readonly smoke: InstancedMesh;
  private readonly alpha: InstancedBufferAttribute;
  private readonly px: Float32Array; private readonly py: Float32Array; private readonly pz: Float32Array;
  private readonly vx: Float32Array; private readonly vy: Float32Array; private readonly vz: Float32Array;
  private readonly age: Float32Array; private readonly life: Float32Array;
  private readonly size: Float32Array; private readonly peak: Float32Array;
  private live = 0;
  private budget: number;
  private readonly emitAcc: Float32Array;
  private seed = 12345;
  private readonly m4 = new Matrix4();
  private readonly v3 = new Vector3();
  private readonly s3 = new Vector3();
  private readonly col = new Color();
  private readonly smokeCol = new Color(TYRE_FX.smokeColor);
  private readonly dustCol = new Color(TYRE_FX.dustColor);

  constructor(maxCars: number) {
    const segs = TYRE_FX.skidSegments;
    this.skidPos = new Float32Array(segs * 4 * 3);
    this.skidCol = new Float32Array(segs * 4 * 4);
    const idx = new Uint16Array(segs * 6);
    for (let i = 0; i < segs; i++) {
      const v = i * 4;
      idx.set([v, v + 1, v + 2, v + 2, v + 1, v + 3], i * 6);
    }
    const posAttr = new BufferAttribute(this.skidPos, 3).setUsage(DynamicDrawUsage);
    const colAttr = new BufferAttribute(this.skidCol, 4).setUsage(DynamicDrawUsage);
    this.skidGeo.setAttribute('position', posAttr);
    this.skidGeo.setAttribute('color', colAttr);
    this.skidGeo.setIndex(new BufferAttribute(idx, 1));
    this.skidGeo.setDrawRange(0, 0);
    this.skidMesh = new Mesh(this.skidGeo, new MeshBasicMaterial({
      color: 0xffffff, vertexColors: true, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 1;
    const wheels = maxCars * 2;
    this.lastX = new Float32Array(wheels); this.lastY = new Float32Array(wheels); this.lastZ = new Float32Array(wheels);
    this.lastOn = new Uint8Array(wheels);
    this.lastLx = new Float32Array(wheels); this.lastLz = new Float32Array(wheels);
    this.lastRx = new Float32Array(wheels); this.lastRz = new Float32Array(wheels);

    const max = TYRE_FX.smokeMax;
    this.budget = max;
    const quad = new PlaneGeometry(1, 1);
    this.alpha = new InstancedBufferAttribute(new Float32Array(max), 1).setUsage(DynamicDrawUsage);
    quad.setAttribute('aAlpha', this.alpha);
    // Double-sided: the quads face the main camera, the rear-facing mirror cameras see their back.
    const mat = new MeshBasicMaterial({ map: smokeTexture(), transparent: true, depthWrite: false, side: DoubleSide });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = 'attribute float aAlpha;\nvarying float vAlpha;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlpha = aAlpha;');
      sh.fragmentShader = 'varying float vAlpha;\n' + sh.fragmentShader.replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= vAlpha;');
    };
    this.smoke = new InstancedMesh(quad, mat, max);
    this.smoke.instanceMatrix.setUsage(DynamicDrawUsage);
    this.smoke.setColorAt(0, this.col.set(0xffffff));
    this.smoke.instanceColor!.setUsage(DynamicDrawUsage);
    this.smoke.frustumCulled = false;
    this.smoke.count = 0;
    this.smoke.renderOrder = 3;
    this.px = new Float32Array(max); this.py = new Float32Array(max); this.pz = new Float32Array(max);
    this.vx = new Float32Array(max); this.vy = new Float32Array(max); this.vz = new Float32Array(max);
    this.age = new Float32Array(max); this.life = new Float32Array(max);
    this.size = new Float32Array(max); this.peak = new Float32Array(max);
    this.emitAcc = new Float32Array(wheels);
    this.objects = [this.skidMesh, this.smoke];
  }

  /** Particle budget from the quality preset (0..smokeMax). */
  setBudget(n: number): void {
    this.budget = Math.max(0, Math.min(TYRE_FX.smokeMax, n | 0));
    if (this.live > this.budget) this.live = this.budget;
  }

  /** Forget all marks and particles (new session / track). */
  reset(): void {
    this.skidHead = 0;
    this.skidFilled = 0;
    this.skidGeo.setDrawRange(0, 0);
    this.lastOn.fill(0);
    this.emitAcc.fill(0);
    this.live = 0;
    this.smoke.count = 0;
  }

  /** Break the skid trail of a car (e.g. after a reset teleport). */
  breakTrail(car: number): void {
    this.lastOn[car * 2] = 0;
    this.lastOn[car * 2 + 1] = 0;
  }

  /**
   * Advance particles and lay marks. `emit` false (paused) freezes everything.
   * `camQ` orients the smoke quads; `camX/Z` limits emission to nearby cars.
   */
  update(dt: number, cars: readonly TyreFXCar[], count: number, camQ: Quaternion, camX: number, camZ: number, emit: boolean): void {
    if (!emit || dt <= 0) return;
    const F = TYRE_FX;
    const emitR2 = F.emitRadius * F.emitRadius;
    for (let i = 0; i < count; i++) {
      const c = cars[i];
      const sim = c.sim;
      const speed = Math.abs(sim.speed);
      // Launch wheelspin is visual only (the sim has no wheelspin): full throttle at low speed in low gears.
      const spin = c.throttle > 0.9 && speed < F.launchSpeed && sim.gear <= 2 && !sim.frozen ? (1 - speed / F.launchSpeed) * F.launchIntensity : 0;
      const lock = c.brake > 0.8 && speed > F.lockSpeed ? F.lockIntensity : 0;
      const hb = c.handbrake && speed > F.handbrakeSpeed ? F.handbrakeIntensity : 0;
      const intensity = Math.max(sim.slip, spin, lock, hb);
      const onGrass = sim.surface === Surface.Grass;
      const sinH = Math.sin(c.heading), cosH = Math.cos(c.heading);
      const dx = c.x - camX, dz = c.z - camZ;
      const near = dx * dx + dz * dz < emitR2;
      for (let w = 0; w < 2; w++) {
        const k = i * 2 + w;
        const wd = REAR[w];
        // Local (x = left, z = forward) to world, matching the car model's rotation.y = heading.
        const wx = c.x + wd.x * cosH + wd.z * sinH;
        const wz = c.z - wd.x * sinH + wd.z * cosH;
        const wy = c.y + F.skidLift;
        this.mark(k, wx, wy, wz, cosH, sinH, onGrass ? 0 : intensity);
        // Smoke on tarmac when sliding; dust whenever moving on grass.
        if (!near) { this.emitAcc[k] = 0; continue; }
        let rate = 0;
        let dust = false;
        if (onGrass && speed > F.dustSpeed) { rate = F.dustRate * Math.min(1, speed / 40); dust = true; }
        else if (!onGrass && intensity > F.smokeThreshold) rate = F.smokeRate * intensity;
        if (rate <= 0) { this.emitAcc[k] = 0; continue; }
        this.emitAcc[k] += rate * dt;
        while (this.emitAcc[k] >= 1) {
          this.emitAcc[k] -= 1;
          this.spawn(wx, c.y + 0.25, wz, sinH * sim.speed * 0.35, cosH * sim.speed * 0.35, dust, intensity);
        }
      }
    }
    this.stepSmoke(dt, camQ);
  }

  private mark(k: number, x: number, y: number, z: number, cosH: number, sinH: number, intensity: number): void {
    const F = TYRE_FX;
    const on = intensity > F.skidThreshold;
    if (!on) { this.lastOn[k] = 0; return; }
    const hw = F.skidWidth / 2;
    // Edge offsets across the tyre (local x axis in world space).
    const ox = cosH * hw, oz = -sinH * hw;
    if (!this.lastOn[k]) {
      this.startTrail(k, x, y, z, ox, oz);
      return;
    }
    const ddx = x - this.lastX[k], ddz = z - this.lastZ[k];
    const d2 = ddx * ddx + ddz * ddz;
    if (d2 > F.skidBreak * F.skidBreak) { this.startTrail(k, x, y, z, ox, oz); return; }
    if (d2 < F.skidStep * F.skidStep) return;
    const a = F.skidAlpha * Math.min(1, 0.3 + (intensity - F.skidThreshold) * 2.5);
    const s = this.skidHead;
    const p = s * 12;
    const P = this.skidPos;
    P[p] = this.lastLx[k]; P[p + 1] = this.lastY[k]; P[p + 2] = this.lastLz[k];
    P[p + 3] = this.lastRx[k]; P[p + 4] = this.lastY[k]; P[p + 5] = this.lastRz[k];
    P[p + 6] = x + ox; P[p + 7] = y; P[p + 8] = z + oz;
    P[p + 9] = x - ox; P[p + 10] = y; P[p + 11] = z - oz;
    const C = this.skidCol;
    const q = s * 16;
    for (let v = 0; v < 4; v++) {
      C[q + v * 4] = F.skidShade; C[q + v * 4 + 1] = F.skidShade; C[q + v * 4 + 2] = F.skidShade;
      C[q + v * 4 + 3] = a;
    }
    const pa = this.skidGeo.attributes.position as BufferAttribute;
    const ca = this.skidGeo.attributes.color as BufferAttribute;
    pa.addUpdateRange(p, 12);
    ca.addUpdateRange(q, 16);
    pa.needsUpdate = true;
    ca.needsUpdate = true;
    this.skidHead = (s + 1) % F.skidSegments;
    if (this.skidFilled < F.skidSegments) {
      this.skidFilled++;
      this.skidGeo.setDrawRange(0, this.skidFilled * 6);
    }
    this.startTrail(k, x, y, z, ox, oz);
  }

  private startTrail(k: number, x: number, y: number, z: number, ox: number, oz: number): void {
    this.lastOn[k] = 1;
    this.lastX[k] = x; this.lastY[k] = y; this.lastZ[k] = z;
    this.lastLx[k] = x + ox; this.lastLz[k] = z + oz;
    this.lastRx[k] = x - ox; this.lastRz[k] = z - oz;
  }

  private rand(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private spawn(x: number, y: number, z: number, vx: number, vz: number, dust: boolean, intensity: number): void {
    if (this.live >= this.budget) return;
    const F = TYRE_FX;
    const i = this.live++;
    this.px[i] = x + (this.rand() - 0.5) * 0.4;
    this.py[i] = y;
    this.pz[i] = z + (this.rand() - 0.5) * 0.4;
    this.vx[i] = vx + (this.rand() - 0.5) * 2.5;
    this.vy[i] = 0.6 + this.rand() * 1.4;
    this.vz[i] = vz + (this.rand() - 0.5) * 2.5;
    this.age[i] = 0;
    this.life[i] = (dust ? F.dustLife : F.smokeLife) * (0.7 + this.rand() * 0.6);
    this.size[i] = (dust ? 0.9 : 1.0) + this.rand() * 0.5;
    this.peak[i] = dust ? F.dustAlpha : F.smokeAlpha * Math.min(1, 0.45 + intensity);
    const base = dust ? this.dustCol : this.smokeCol;
    const shade = 0.9 + this.rand() * 0.2;
    this.col.setRGB(base.r * shade, base.g * shade, base.b * shade);
    this.smoke.setColorAt(i, this.col);
  }

  private stepSmoke(dt: number, camQ: Quaternion): void {
    const F = TYRE_FX;
    const drag = Math.exp(-F.smokeDrag * dt);
    let i = 0;
    while (i < this.live) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        // Swap-remove with the last live particle.
        const j = --this.live;
        if (i !== j) {
          this.px[i] = this.px[j]; this.py[i] = this.py[j]; this.pz[i] = this.pz[j];
          this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j]; this.vz[i] = this.vz[j];
          this.age[i] = this.age[j]; this.life[i] = this.life[j];
          this.size[i] = this.size[j]; this.peak[i] = this.peak[j];
          this.smoke.getColorAt(j, this.col);
          this.smoke.setColorAt(i, this.col);
        }
        continue;
      }
      this.vx[i] *= drag; this.vz[i] *= drag; this.vy[i] *= drag;
      this.px[i] += this.vx[i] * dt;
      this.py[i] += this.vy[i] * dt;
      this.pz[i] += this.vz[i] * dt;
      const t = this.age[i] / this.life[i];
      const sc = this.size[i] * (1 + t * F.smokeGrow);
      this.v3.set(this.px[i], this.py[i], this.pz[i]);
      this.s3.set(sc, sc, sc);
      this.m4.compose(this.v3, camQ, this.s3);
      this.smoke.setMatrixAt(i, this.m4);
      // Quick fade-in, long fade-out.
      this.alpha.array[i] = this.peak[i] * Math.min(1, t * 8) * (1 - t);
      i++;
    }
    this.smoke.count = this.live;
    if (this.live > 0) {
      this.smoke.instanceMatrix.needsUpdate = true;
      this.smoke.instanceColor!.needsUpdate = true;
      this.alpha.needsUpdate = true;
    }
  }

  dispose(): void {
    this.skidGeo.dispose();
    (this.skidMesh.material as MeshBasicMaterial).dispose();
    this.smoke.geometry.dispose();
    const m = this.smoke.material as MeshBasicMaterial;
    m.map?.dispose();
    m.dispose();
  }
}

/** Soft round puff, white so the instance colour tints it. */
function smokeTexture(): CanvasTexture {
  const n = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, n, n);
  return new CanvasTexture(cv);
}
