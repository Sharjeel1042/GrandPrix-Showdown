// Chase camera (default) and T-cam (roll-hoop view). Speed-based FOV, subtle shake on boost / kerbs /
// impacts, and smooth height following on elevation changes. No per-frame allocations.
import { PerspectiveCamera, Vector3 } from 'three';
import type { CameraMode } from '../platform/storage';
import { clamp, damp, wrapAngle } from '../core/math';

export class CameraRig {
  readonly camera: PerspectiveCamera;
  mode: CameraMode = 'chase';
  private readonly pos = new Vector3();
  private readonly look = new Vector3();
  private camHeading = 0;
  private camY = 0;
  private shake = 0;
  private t = 0;
  private fov = 65;

  constructor(aspect: number) {
    this.camera = new PerspectiveCamera(65, aspect, 0.5, 3200);
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, Math.max(this.shake, amount));
  }

  /** Jump straight to the target (new race / reset). */
  snap(x: number, y: number, z: number, heading: number): void {
    this.camHeading = heading;
    this.camY = y;
    this.update(1, x, y, z, heading, 0, 0, false, true);
  }

  update(dt: number, x: number, y: number, z: number, heading: number, pitch: number, speed: number, boost: boolean, instant = false): void {
    this.t += dt;
    const cam = this.camera;
    const v = Math.abs(speed);
    this.camHeading += wrapAngle(heading - this.camHeading) * (instant ? 1 : damp(this.mode === 'chase' ? 5.5 : 14, dt));
    this.camY += (y - this.camY) * (instant ? 1 : damp(5, dt));
    const fx = Math.sin(this.camHeading), fz = Math.cos(this.camHeading);
    let targetFov: number;
    if (this.mode === 'chase') {
      // Position comes from the car and a smoothed heading (no positional lag, so the camera never
      // falls behind at speed); only the height is smoothed for crests/dips.
      const dist = 8.4 + v * 0.012;
      const h = 2.9 + v * 0.004;
      this.pos.set(x - fx * dist, this.camY + h, z - fz * dist);
      if (this.pos.y < y + 1.4) this.pos.y = y + 1.4;
      const hx = Math.sin(heading), hz = Math.cos(heading);
      this.look.set(x + hx * 5, this.camY + 1.1 + Math.sin(pitch) * 3, z + hz * 5);
      targetFov = 62 + clamp(v / 90, 0, 1.2) * 15 + (boost ? 7 : 0);
      cam.position.copy(this.pos);
    } else {
      const hx = Math.sin(heading), hz = Math.cos(heading);
      // Just above and ahead of the cockpit hoop: nose and front wheels in view, helmet out of view.
      this.pos.set(x + hx * 0.55, y + 1.12, z + hz * 0.55);
      this.look.set(x + hx * 20, y + 1.0 + Math.sin(pitch) * 20, z + hz * 20);
      targetFov = 70 + clamp(v / 90, 0, 1.2) * 12 + (boost ? 6 : 0);
      cam.position.copy(this.pos);
    }
    // Shake
    if (this.shake > 0.001) {
      const a = this.shake * (this.mode === 'chase' ? 0.12 : 0.06);
      cam.position.x += Math.sin(this.t * 61) * a;
      cam.position.y += Math.sin(this.t * 47 + 1.3) * a;
      cam.position.z += Math.sin(this.t * 53 + 2.1) * a;
      this.shake *= Math.exp(-dt * 6);
    }
    cam.lookAt(this.look);
    this.fov += (targetFov - this.fov) * (instant ? 1 : damp(3, dt));
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
