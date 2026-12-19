// Side mirrors: two rear-facing cameras rendered into small render targets, then drawn (mirrored left-right via the
// texture transform, so face culling stays correct) into screen rectangles that the HUD lays out with CSS.
// Cost control: mirrors are refreshed on alternate frames / every Nth frame by quality, the shadow map is not
// re-rendered for them, and their render targets are sized to the on-screen rectangles.
import {
  Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, WebGLRenderTarget,
} from 'three';
import type { WebGLRenderer } from 'three';
import { MIRRORS } from '../data/effects';

export class Mirrors {
  private readonly rts: WebGLRenderTarget[] = [];
  private readonly cams: PerspectiveCamera[] = [];
  private readonly quads: Mesh[] = [];
  private readonly overlay = new Scene();
  private readonly ortho = new OrthographicCamera(0, 1, 0, -1, -1, 1);
  /** CSS-pixel rectangles (x, y, w, h) for left and right mirror; w = 0 hides one. */
  private readonly rect = new Float32Array(8);
  private frame = 0;
  private fresh = [false, false];

  constructor() {
    const quad = new PlaneGeometry(1, 1);
    for (let k = 0; k < 2; k++) {
      const rt = new WebGLRenderTarget(256, 96, { depthBuffer: true });
      // Mirror image: flip U.
      rt.texture.repeat.set(-1, 1);
      rt.texture.offset.set(1, 0);
      this.rts.push(rt);
      const cam = new PerspectiveCamera(MIRRORS.fov, 2.6, 0.3, MIRRORS.far);
      cam.rotation.order = 'YXZ';
      this.cams.push(cam);
      const m = new Mesh(quad, new MeshBasicMaterial({ map: rt.texture, depthTest: false, depthWrite: false }));
      m.visible = false;
      m.frustumCulled = false;
      this.quads.push(m);
      this.overlay.add(m);
    }
  }

  /** Screen layout from the HUD (CSS pixels); null hides that mirror. */
  setRects(l: DOMRect | null, r: DOMRect | null, pixelRatio: number, viewW: number, viewH: number): void {
    const rs = [l, r];
    for (let k = 0; k < 2; k++) {
      const d = rs[k];
      const ok = !!d && d.width > 4 && d.height > 4;
      const o = k * 4;
      this.rect[o] = ok ? d!.left : 0;
      this.rect[o + 1] = ok ? d!.top : 0;
      this.rect[o + 2] = ok ? d!.width : 0;
      this.rect[o + 3] = ok ? d!.height : 0;
      const q = this.quads[k];
      q.visible = ok;
      if (!ok) continue;
      q.position.set(d!.left + d!.width / 2, -(d!.top + d!.height / 2), 0);
      q.scale.set(d!.width, d!.height, 1);
      const w = Math.max(16, Math.round(d!.width * Math.min(pixelRatio, MIRRORS.maxPixelRatio)));
      const h = Math.max(8, Math.round(d!.height * Math.min(pixelRatio, MIRRORS.maxPixelRatio)));
      if (this.rts[k].width !== w || this.rts[k].height !== h) {
        this.rts[k].setSize(w, h);
        this.fresh[k] = false;
      }
      this.cams[k].aspect = d!.width / d!.height;
      this.cams[k].updateProjectionMatrix();
    }
    this.ortho.left = 0; this.ortho.right = viewW; this.ortho.top = 0; this.ortho.bottom = -viewH;
    this.ortho.updateProjectionMatrix();
  }

  hide(): void {
    this.quads[0].visible = false;
    this.quads[1].visible = false;
    this.rect.fill(0);
    this.fresh[0] = this.fresh[1] = false;
  }

  /**
   * Refresh the mirrors and draw them over the frame just rendered. `every` = each mirror is re-rendered every
   * Nth frame (mirrors alternate, so every = 2 costs one extra scene pass per frame); 0 disables mirrors.
   */
  render(renderer: WebGLRenderer, scene: Scene, x: number, y: number, z: number, heading: number, every: number): void {
    if (every <= 0 || (this.rect[2] === 0 && this.rect[6] === 0)) return;
    this.frame++;
    const M = MIRRORS;
    const sinH = Math.sin(heading), cosH = Math.cos(heading);
    const shadowAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    for (let k = 0; k < 2; k++) {
      if (this.rect[k * 4 + 2] === 0) continue;
      // Left mirror (k = 0) sits on the car's left (local +x), right mirror on local -x.
      const due = !this.fresh[k] || every === 1 || (this.frame + k * Math.max(1, every >> 1)) % every === 0;
      if (!due) continue;
      const side = k === 0 ? 1 : -1;
      const lx = side * M.offsetX, lz = M.offsetZ;
      const cam = this.cams[k];
      cam.position.set(x + lx * cosH + lz * sinH, y + M.height, z - lx * sinH + lz * cosH);
      // A camera looks down its local -z, so yaw = heading faces backwards; toe out a little and look slightly down.
      cam.rotation.set(-M.down, heading - side * M.toeOut, 0);
      cam.updateMatrixWorld();
      renderer.setRenderTarget(this.rts[k]);
      renderer.render(scene, cam);
      this.fresh[k] = true;
    }
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = shadowAuto;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.overlay, this.ortho);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    for (const rt of this.rts) rt.dispose();
    for (const q of this.quads) (q.material as MeshBasicMaterial).dispose();
    this.quads[0].geometry.dispose();
  }
}
