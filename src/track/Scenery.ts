// Themed scenery: one InstancedMesh per kind (low-poly merged geometry with vertex colours plus a
// per-instance tint). Placement is seeded per track and keeps clear of the racing corridor.
import {
  BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DodecahedronGeometry, Float32BufferAttribute,
  Group, IcosahedronGeometry, InstancedMesh, Matrix4, MeshBasicMaterial, MeshLambertMaterial, Object3D, SphereGeometry,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hashString, Rng } from '../core/math';
import { PIT } from '../data/damage';
import type { SceneryKind, ThemeDef } from '../data/themes';
import type { TrackPath } from './TrackPath';
import type { TrackVisual } from './TrackBuilder';

const tmpC = new Color();

function paint(g: BufferGeometry, hex: number): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  tmpC.setHex(hex);
  const n = ng.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = tmpC.r; c[i * 3 + 1] = tmpC.g; c[i * 3 + 2] = tmpC.b; }
  ng.setAttribute('color', new Float32BufferAttribute(c, 3));
  if (ng.attributes.uv) ng.deleteAttribute('uv');
  return ng;
}

/** Gradient paint along Y (bottom colour -> top colour). */
function paintY(g: BufferGeometry, bottom: number, top: number, y0: number, y1: number): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  const a = new Color(bottom), b = new Color(top);
  const p = ng.attributes.position;
  const c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = Math.min(1, Math.max(0, (p.getY(i) - y0) / (y1 - y0)));
    tmpC.copy(a).lerp(b, t);
    c[i * 3] = tmpC.r; c[i * 3 + 1] = tmpC.g; c[i * 3 + 2] = tmpC.b;
  }
  ng.setAttribute('color', new Float32BufferAttribute(c, 3));
  if (ng.attributes.uv) ng.deleteAttribute('uv');
  return ng;
}

function merge(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  g.computeVertexNormals();
  return g;
}

interface KindInfo {
  geo: () => BufferGeometry;
  /** Footprint radius (m) at scale 1, for clearance checks. */
  radius: number;
  unlit?: boolean;
  /** Random non-uniform size per instance (w, h, d ranges). */
  box?: [[number, number], [number, number], [number, number]];
}

const KINDS: Record<SceneryKind, KindInfo> = {
  pine: {
    radius: 2.5,
    geo: () => merge([
      paint(new CylinderGeometry(0.25, 0.35, 2.2, 5).translate(0, 1.1, 0), 0x5a3a22),
      paintY(new ConeGeometry(2.4, 5.5, 7).translate(0, 4.4, 0), 0xffffff, 0xd8e8d0, 2, 7),
      paintY(new ConeGeometry(1.7, 4, 7).translate(0, 7.2, 0), 0xe8f0e0, 0xffffff, 5, 9),
    ]),
  },
  tree: {
    radius: 3,
    geo: () => merge([
      paint(new CylinderGeometry(0.3, 0.45, 3.4, 5).translate(0, 1.7, 0), 0x5a3a22),
      paint(new IcosahedronGeometry(2.8, 0).translate(0, 5, 0), 0xffffff),
      paint(new IcosahedronGeometry(2.0, 0).translate(1.2, 6.2, 0.6), 0xe0f0d8),
    ]),
  },
  palm: {
    radius: 2,
    geo: () => {
      const parts: BufferGeometry[] = [paint(new CylinderGeometry(0.22, 0.35, 9, 5).translate(0, 4.5, 0).rotateZ(0.08), 0x8a6a4a)];
      for (let k = 0; k < 6; k++) {
        const leaf = new BoxGeometry(4.2, 0.12, 0.9).translate(2.1, 0, 0).rotateZ(-0.35).rotateY((k / 6) * Math.PI * 2).translate(0.7, 9, 0);
        parts.push(paint(leaf, 0x3f8a32));
      }
      return merge(parts);
    },
  },
  cactus: {
    radius: 1.2,
    geo: () => merge([
      paint(new CylinderGeometry(0.4, 0.45, 4.5, 6).translate(0, 2.25, 0), 0x4a7a3a),
      paint(new CylinderGeometry(0.28, 0.28, 1.6, 6).translate(0, 0.8, 0).rotateZ(Math.PI / 2).translate(0.8, 2, 0), 0x4a7a3a),
      paint(new CylinderGeometry(0.28, 0.28, 1.6, 6).translate(0.85, 2.8, 0), 0x4a7a3a),
      paint(new CylinderGeometry(0.25, 0.25, 1.2, 6).translate(-0.7, 3.0, 0), 0x4a7a3a),
      paint(new CylinderGeometry(0.25, 0.25, 0.8, 6).rotateZ(Math.PI / 2).translate(-0.4, 2.5, 0), 0x4a7a3a),
    ]),
  },
  rock: { radius: 2, geo: () => merge([paint(new DodecahedronGeometry(1.6, 0).scale(1.2, 0.7, 1).translate(0, 0.5, 0), 0xffffff)]) },
  bush: { radius: 1.5, geo: () => merge([paint(new IcosahedronGeometry(1.3, 0).scale(1.2, 0.8, 1.2).translate(0, 0.8, 0), 0xffffff)]) },
  building: {
    radius: 10,
    box: [[10, 22], [8, 30], [10, 22]],
    geo: () => merge([
      paintY(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), 0xb0b0b0, 0xffffff, 0, 1),
      paint(new BoxGeometry(1.04, 0.04, 1.04).translate(0, 1.0, 0), 0x707070),
      paint(new BoxGeometry(1.02, 0.08, 1.02).translate(0, 0.35, 0), 0x3a4048),
      paint(new BoxGeometry(1.02, 0.08, 1.02).translate(0, 0.6, 0), 0x3a4048),
      paint(new BoxGeometry(1.02, 0.08, 1.02).translate(0, 0.85, 0), 0x3a4048),
    ]),
  },
  tower: {
    radius: 25,
    box: [[25, 45], [60, 170], [25, 45]],
    geo: () => merge([
      paintY(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), 0x909090, 0xffffff, 0, 1),
      paint(new BoxGeometry(0.6, 0.06, 0.6).translate(0, 1.03, 0), 0x606060),
    ]),
  },
  container: {
    radius: 7,
    geo: () => merge([paint(new BoxGeometry(12, 2.6, 2.5).translate(0, 1.3, 0), 0xffffff), paint(new BoxGeometry(12.05, 0.1, 2.55).translate(0, 2.6, 0), 0xcccccc)]),
  },
  crane: {
    radius: 16,
    geo: () => merge([
      paint(new BoxGeometry(2, 40, 2).translate(0, 20, 0), 0xffffff),
      paint(new BoxGeometry(36, 1.6, 1.6).translate(10, 40, 0), 0xffffff),
      paint(new BoxGeometry(4, 3, 3).translate(-6, 38.5, 0), 0x4a4a4a),
      paint(new BoxGeometry(0.15, 18, 0.15).translate(24, 31, 0), 0x333333),
      paint(new BoxGeometry(6, 1, 6).translate(0, 0.5, 0), 0x555555),
    ]),
  },
  lamp: {
    radius: 1,
    geo: () => merge([
      paint(new CylinderGeometry(0.1, 0.14, 8, 5).translate(0, 4, 0), 0x50555c),
      paint(new BoxGeometry(2.2, 0.15, 0.2).translate(-1.0, 8, 0), 0x50555c),
      paint(new BoxGeometry(0.8, 0.25, 0.45).translate(-1.9, 7.85, 0), 0xffffff),
    ]),
  },
  neonPost: {
    radius: 1,
    unlit: true,
    geo: () => merge([
      paint(new BoxGeometry(0.5, 0.6, 0.5).translate(0, 0.3, 0), 0x202030),
      paint(new BoxGeometry(0.22, 6, 0.22).translate(0, 3.6, 0), 0xffffff),
      paint(new BoxGeometry(0.9, 0.22, 0.22).translate(0, 6.6, 0), 0xffffff),
    ]),
  },
  grandstand: {
    radius: 18,
    geo: () => {
      const parts: BufferGeometry[] = [];
      const crowd = [0xd04040, 0x4060d0, 0xf0d040, 0xf0f0f0, 0x40a060, 0xe07030, 0x8050c0];
      for (let k = 0; k < 6; k++) {
        for (let seg = 0; seg < 6; seg++) {
          parts.push(paint(new BoxGeometry(5, 0.9, 1.6).translate(-12.5 + seg * 5, 0.45 + k * 0.9, -k * 1.6), crowd[(k * 3 + seg * 5) % crowd.length]));
        }
      }
      parts.push(paint(new BoxGeometry(30, 5.4, 1).translate(0, 2.7, -9.6), 0x8a8a90));
      parts.push(paint(new BoxGeometry(31, 0.4, 11).translate(0, 9.5, -4.5), 0xe8e8ec));
      for (const x of [-14.5, 0, 14.5]) parts.push(paint(new BoxGeometry(0.4, 9.5, 0.4).translate(x, 4.75, -9.6), 0x8a8a90));
      return merge(parts);
    },
  },
  tyreStack: {
    radius: 0.8,
    geo: () => merge([
      paint(new CylinderGeometry(0.45, 0.45, 0.3, 8).translate(0, 0.15, 0), 0x181818),
      paint(new CylinderGeometry(0.45, 0.45, 0.3, 8).translate(0, 0.45, 0), 0xf0f0f0),
      paint(new CylinderGeometry(0.45, 0.45, 0.3, 8).translate(0, 0.75, 0), 0x181818),
    ]),
  },
  dune: { radius: 14, geo: () => merge([paint(new SphereGeometry(12, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.4, 0.3, 1), 0xffffff)]) },
  mesa: {
    radius: 90,
    geo: () => merge([
      paintY(new CylinderGeometry(70, 95, 60, 7).translate(0, 30, 0), 0xa05a32, 0xc87a48, 0, 60),
      paint(new CylinderGeometry(70.5, 70.5, 2, 7).translate(0, 60, 0), 0xd8a070),
    ]),
  },
  mountain: {
    radius: 300,
    geo: () => merge([paintY(new ConeGeometry(320, 340, 7).translate(0, 170, 0), 0xffffff, 0xffffff, 0, 340), paint(new ConeGeometry(110, 118, 7).translate(0, 281, 0), 0xf4f6fa)]),
  },
  hill: { radius: 220, geo: () => merge([paint(new SphereGeometry(220, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.32, 1), 0xffffff)]) },
  billboard: {
    radius: 5,
    geo: () => merge([
      paint(new BoxGeometry(0.25, 3.2, 0.25).translate(-3.2, 1.6, 0), 0x40444a),
      paint(new BoxGeometry(0.25, 3.2, 0.25).translate(3.2, 1.6, 0), 0x40444a),
      paint(new BoxGeometry(8, 2.6, 0.2).translate(0, 3.6, 0), 0xffffff),
      paint(new BoxGeometry(5, 0.8, 0.22).translate(-0.8, 3.8, 0.02), 0x1a1a2a),
      paint(new BoxGeometry(1.4, 1.4, 0.22).translate(2.6, 3.6, 0.03), 0xffd020),
    ]),
  },
};

const BILLBOARD_COLORS = [0xe8402a, 0x2a7ae8, 0x30c060, 0xf0a020, 0x9a40e0, 0x20c0c0];

export interface SceneryResult {
  group: Group;
  meshes: InstancedMesh[];
  /** Full instance counts, so quality scaling can reduce/restore density. */
  fullCounts: number[];
}

/** Spatial hash of centreline samples for fast clearance tests. */
class TrackGrid {
  private readonly cell = 50;
  private readonly map = new Map<number, number[]>();
  constructor(private readonly path: TrackPath) {
    for (let i = 0; i < path.count; i += 2) {
      const k = this.key(Math.floor(path.px[i] / this.cell), Math.floor(path.pz[i] / this.cell));
      let a = this.map.get(k);
      if (!a) this.map.set(k, (a = []));
      a.push(i);
    }
  }
  private key(x: number, z: number): number { return (x + 2000) * 4001 + (z + 2000); }
  /** Nearest sample within ~2 cells: returns [index, distance] or [-1, Infinity]. */
  nearest(x: number, z: number): [number, number] {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = -1, bd = Infinity;
    for (let gx = -2; gx <= 2; gx++) for (let gz = -2; gz <= 2; gz++) {
      const a = this.map.get(this.key(cx + gx, cz + gz));
      if (!a) continue;
      for (const i of a) {
        const d = (this.path.px[i] - x) ** 2 + (this.path.pz[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    }
    return [best, Math.sqrt(bd)];
  }
}

export function buildScenery(path: TrackPath, theme: ThemeDef, visual: TrackVisual, density: number): SceneryResult {
  const group = new Group();
  group.name = 'scenery';
  const rng = new Rng(hashString(path.def.id) ^ 0x9e3779b9);
  const grid = new TrackGrid(path);
  const { minX, maxX, minZ, maxZ } = visual.bounds;
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const ext = Math.max(maxX - minX, maxZ - minZ) / 2;
  const groundY = visual.groundY;
  const meshes: InstancedMesh[] = [];
  const fullCounts: number[] = [];
  const dummy = new Object3D();
  const m4 = new Matrix4();
  const color = new Color();
  const geoCache = new Map<SceneryKind, BufferGeometry>();
  const litMat = new MeshLambertMaterial({ vertexColors: true });
  const unlitMat = new MeshBasicMaterial({ vertexColors: true });
  const tunnel = visual.tunnel;
  const inTunnel = (i: number) => {
    if (!tunnel) return false;
    const s = (i * path.length) / path.count;
    return (s >= tunnel[0] && s <= tunnel[1]) || (s + path.length >= tunnel[0] && s + path.length <= tunnel[1]);
  };

  /** Height of the ground/embankment at (x,z). */
  const heightAt = (x: number, z: number): number => {
    const [i, d] = grid.nearest(x, z);
    if (i < 0) return groundY;
    const b = Math.max(path.barrierL[i], path.barrierR[i]) + 0.6;
    const skirt = Math.max(3, Math.min(18, (path.py[i] - groundY) * 2.5));
    if (d <= b) return path.py[i] - 0.02;
    const t = Math.min(1, (d - b) / skirt);
    return path.py[i] + (groundY - path.py[i]) * t;
  };
  const clear = (x: number, z: number, r: number): boolean => {
    const [i, d] = grid.nearest(x, z);
    if (i < 0) return true;
    return d > Math.max(path.barrierL[i], path.barrierR[i]) + r;
  };

  // Track the placed footprints of big things to avoid overlaps between scenery.
  const placed: number[] = [];
  const overlaps = (x: number, z: number, r: number) => {
    for (let k = 0; k < placed.length; k += 3) {
      const dx = placed[k] - x, dz = placed[k + 1] - z, rr = placed[k + 2] + r;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  };

  for (const sd of theme.scenery) {
    const info = KINDS[sd.kind];
    let geo = geoCache.get(sd.kind);
    if (!geo) { geo = info.geo(); geoCache.set(sd.kind, geo); }
    const count = sd.kind === 'grandstand' || sd.mode === 'backdrop' ? sd.count : Math.max(1, Math.round(sd.count * 1));
    const mesh = new InstancedMesh(geo, info.unlit ? unlitMat : litMat, count);
    mesh.name = `scenery-${sd.kind}`;
    let placedCount = 0;
    const tries = count * 12;
    for (let t = 0; t < tries && placedCount < count; t++) {
      const sc = rng.range(sd.scale[0], sd.scale[1]);
      let x = 0, z = 0, rotY = rng.range(0, Math.PI * 2), y = groundY;
      const r = info.radius * sc;
      if (sd.mode === 'roadside') {
        // Grandstands prefer the start straight.
        let i: number;
        if (sd.kind === 'grandstand' && placedCount < 2) i = (Math.round(rng.range(-60, 120) / (path.length / path.count)) + path.count) % path.count;
        else i = rng.int(0, path.count);
        if (inTunnel(i)) continue;
        if (sd.kind === 'tyreStack' && Math.abs(path.curv[i]) < 1 / 200) continue;
        let side = rng.next() < 0.5 ? -1 : 1;
        // The pit side of the start straight is taken by the garages.
        const rel = path.rel(i * (path.length / path.count));
        if (rel > PIT.entry - PIT.taper - 10 && rel < PIT.exit + PIT.taper + 10 && side === path.pitSide) {
          if (sd.kind !== 'grandstand') continue;
          side = -side;
        }
        const b = side > 0 ? path.barrierR[i] : path.barrierL[i];
        const lat = side * (b + (sd.offset ?? 2) + r * (sd.kind === 'lamp' || sd.kind === 'neonPost' || sd.kind === 'tyreStack' ? 0.3 : 1));
        x = path.px[i] + -path.tz[i] * lat;
        z = path.pz[i] + path.tx[i] * lat;
        // Face the road
        const h = Math.atan2(path.tx[i], path.tz[i]);
        rotY = h + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
        if (sd.kind === 'lamp' || sd.kind === 'neonPost') rotY = h + (side > 0 ? 0 : Math.PI);
        if (!clear(x, z, r * 0.6 + 0.5)) continue;
        y = heightAt(x, z);
      } else if (sd.mode === 'area') {
        x = rng.range(minX - 300, maxX + 300);
        z = rng.range(minZ - 300, maxZ + 300);
        if (!clear(x, z, r + (sd.offset ?? 8))) continue;
        y = heightAt(x, z);
      } else {
        const ang = rng.range(0, Math.PI * 2);
        const dist = ext + rng.range(550, 1300);
        x = cx + Math.sin(ang) * dist;
        z = cz + Math.cos(ang) * dist;
        y = groundY - 1;
      }
      if (visual.blocked(x, z)) continue;
      if (r > 3 && overlaps(x, z, r * 0.8)) continue;
      if (r > 3) placed.push(x, z, r * 0.8);
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, rotY, 0);
      if (info.box) {
        dummy.scale.set(rng.range(info.box[0][0], info.box[0][1]) * sc, rng.range(info.box[1][0], info.box[1][1]) * sc, rng.range(info.box[2][0], info.box[2][1]) * sc);
      } else {
        dummy.scale.setScalar(sc);
      }
      dummy.updateMatrix();
      m4.copy(dummy.matrix);
      mesh.setMatrixAt(placedCount, m4);
      const pal = sd.kind === 'billboard' ? BILLBOARD_COLORS : sd.palette;
      color.setHex(pal ? pal[rng.int(0, pal.length)] : 0xffffff);
      if (!pal) color.multiplyScalar(rng.range(0.85, 1.05));
      mesh.setColorAt(placedCount, color);
      placedCount++;
    }
    mesh.count = Math.max(0, Math.round(placedCount * (sd.mode === 'backdrop' || sd.kind === 'grandstand' ? 1 : density)));
    fullCounts.push(placedCount);
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false; // instances span the whole map
    meshes.push(mesh);
    group.add(mesh);
  }
  return { group, meshes, fullCounts };
}

/** Apply a density factor (0..1) to non-essential scenery. */
export function setSceneryDensity(s: SceneryResult, density: number): void {
  s.meshes.forEach((m, k) => {
    const essential = m.name === 'scenery-grandstand' || m.name.includes('mountain') || m.name.includes('mesa') || m.name.includes('hill') || m.name.includes('tower');
    m.count = essential ? s.fullCounts[k] : Math.round(s.fullCounts[k] * density);
  });
}

