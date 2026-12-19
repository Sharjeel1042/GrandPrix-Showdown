// Procedural open-wheel car with smooth lofted bodywork. The body is one merged vertex-coloured mesh (1 draw call);
// wheels are a shared geometry drawn with one InstancedMesh for the whole grid.
import {
  AdditiveBlending, BoxGeometry, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, Group,
  LatheGeometry, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry, TorusGeometry, Vector2, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CarDef } from '../data/cars';

const tmp = new Color();

/** Surface finish per part: roughness, metalness (read by carMaterial through the aRM attribute). */
const PAINT: [number, number] = [0.26, 0.35];
const FINISH: Record<number, [number, number]> = {
  0x141518: [0.5, 0.15], // carbon / dark bodywork
  0x141414: [0.92, 0], // tyre rubber
  0x8a8e96: [0.3, 0.9], // wheel rim
  0xd8d8d8: [0.25, 0.95], // hub
  0x2a2a2a: [0.45, 0.6], // spokes
  0xff2020: [0.3, 0], // rain light
};

function col(g: BufferGeometry, hex: number, finish?: [number, number]): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  tmp.setHex(hex);
  const n = ng.attributes.position.count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = tmp.r; c[i * 3 + 1] = tmp.g; c[i * 3 + 2] = tmp.b; }
  ng.setAttribute('color', new Float32BufferAttribute(c, 3));
  const [r, m] = finish ?? FINISH[hex] ?? PAINT;
  const rm = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { rm[i * 2] = r; rm[i * 2 + 1] = m; }
  ng.setAttribute('aRM', new Float32BufferAttribute(rm, 2));
  if (ng.attributes.uv) ng.deleteAttribute('uv');
  return ng;
}

/** One cross-section of a lofted part: centre (x, y) at z, full width w and height h. */
interface Station { z: number; w: number; h: number; y: number; x?: number }

/** Catmull-Rom interpolation of p1..p2 (p0/p3 neighbours). */
function cr(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/**
 * Smooth body part: a closed tube through rounded (superellipse, exponent p: 2 = ellipse, higher = squarer)
 * cross-sections, interpolated with Catmull-Rom between stations, capped at both ends, with smooth normals.
 */
function loft(stations: Station[], p = 2.6, radial = 14, sub = 3): BufferGeometry {
  const st = [...stations].sort((a, b) => a.z - b.z);
  const rings: Station[] = [];
  for (let i = 0; i < st.length - 1; i++) {
    const a = st[Math.max(0, i - 1)], b = st[i], c = st[i + 1], d = st[Math.min(st.length - 1, i + 2)];
    for (let k = 0; k < sub; k++) {
      const t = k / sub;
      rings.push({
        z: b.z + (c.z - b.z) * t,
        w: Math.max(0.005, cr(a.w, b.w, c.w, d.w, t)),
        h: Math.max(0.005, cr(a.h, b.h, c.h, d.h, t)),
        y: cr(a.y, b.y, c.y, d.y, t),
        x: cr(a.x ?? 0, b.x ?? 0, c.x ?? 0, d.x ?? 0, t),
      });
    }
  }
  rings.push(st[st.length - 1]);
  const pos: number[] = [];
  const e = 2 / p;
  for (const r of rings) {
    for (let j = 0; j < radial; j++) {
      const th = (j / radial) * Math.PI * 2;
      const c = Math.cos(th), sn = Math.sin(th);
      pos.push((r.x ?? 0) + (r.w / 2) * Math.sign(c) * Math.pow(Math.abs(c), e), r.y + (r.h / 2) * Math.sign(sn) * Math.pow(Math.abs(sn), e), r.z);
    }
  }
  const idx: number[] = [];
  for (let r = 0; r < rings.length - 1; r++) {
    for (let j = 0; j < radial; j++) {
      const a = r * radial + j, b = r * radial + ((j + 1) % radial), c = a + radial, d = b + radial;
      idx.push(a, b, c, b, d, c);
    }
  }
  // End caps
  const first = rings[0], last = rings[rings.length - 1];
  const c0 = pos.length / 3;
  pos.push(first.x ?? 0, first.y, first.z);
  const c1 = c0 + 1;
  pos.push(last.x ?? 0, last.y, last.z);
  const lr = (rings.length - 1) * radial;
  for (let j = 0; j < radial; j++) {
    const j1 = (j + 1) % radial;
    idx.push(c0, j1, j);
    idx.push(c1, lr + j, lr + j1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Aerofoil-like wing element: elliptical section (chord along z, thickness along y), span along x, pitched by `aoa`. */
function wing(span: number, chord: number, thick: number, aoa = 0): BufferGeometry {
  return new CylinderGeometry(0.5, 0.5, span, 10, 1).rotateZ(Math.PI / 2).scale(1, thick, chord).rotateX(aoa);
}

/** Thin rod between two points (suspension arms, pillars). */
function rod(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number): BufferGeometry {
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  const len = Math.hypot(dx, dy, dz);
  const g = new CylinderGeometry(r, r, len, 4, 1, true);
  const m = new Matrix4().lookAt(new Vector3(0, 0, 0), new Vector3(dx, dy, dz), new Vector3(0, 1, 0));
  g.rotateX(Math.PI / 2).applyMatrix4(m);
  return g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

export const WHEELS = [
  { x: 0.84, z: 1.62, front: true },
  { x: -0.84, z: 1.62, front: true },
  { x: 0.82, z: -1.52, front: false },
  { x: -0.82, z: -1.52, front: false },
];
export const WHEEL_RADIUS = 0.36;

/** Car body; `low` = distant level of detail (coarser lofts, no suspension rods), same silhouette and colours. */
export function buildBodyGeometry(def: CarDef, low = false): BufferGeometry {
  const L = (st: Station[], p?: number, radial = 14, sub = 3): BufferGeometry =>
    loft(st, p, low ? Math.max(6, Math.round(radial * 0.5)) : radial, low ? 1 : sub);
  const { primary, secondary, accent, helmet } = def.colors;
  const s = def.shape;
  const dark = 0x141518;
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, c: number) => parts.push(col(g, c));
  const nl = s.noseLength;
  const tip = 1.35 + nl;
  const ech = s.engineCoverHeight;

  // Floor / plank
  add(new RoundedBoxGeometry(1.45, 0.06, 4.0, 1, 0.025).translate(0, 0.12, -0.25), dark);
  // Survival cell flowing into the nose (one smooth loft, drooping towards the tip)
  const bw = s.bodyWidth;
  add(L([
    { z: -0.45, w: bw * 0.86, h: 0.5, y: 0.46 },
    { z: 0.25, w: bw, h: 0.55, y: 0.45 },
    { z: 0.95, w: bw * 0.78, h: 0.47, y: 0.43 },
    { z: 1.45, w: 0.48, h: 0.34, y: 0.39 },
    { z: 1.35 + nl * 0.6, w: 0.3, h: 0.22, y: 0.31 },
    { z: tip - 0.06, w: 0.17, h: 0.13, y: 0.24 },
    { z: tip, w: 0.06, h: 0.05, y: 0.23 },
  ], 2.8), primary);
  // Accent stripe along the top of the nose
  add(L([
    { z: 1.0, w: 0.16, h: 0.03, y: 0.66 },
    { z: 1.45, w: 0.14, h: 0.03, y: 0.565 },
    { z: 1.35 + nl * 0.6, w: 0.1, h: 0.03, y: 0.42 },
    { z: tip - 0.12, w: 0.05, h: 0.02, y: 0.31 },
  ], 2.2, 8, 2), accent);
  // Front wing: two elements + rounded endplates
  const fwZ = tip - 0.15;
  add(wing(s.frontWingWidth, 0.55, 0.06, 0.05).translate(0, 0.12, fwZ), secondary);
  add(wing(s.frontWingWidth * 0.92, 0.24, 0.045, -0.35).translate(0, 0.21, fwZ - 0.2), accent);
  for (const sx of [-1, 1]) add(new RoundedBoxGeometry(0.04, 0.27, 0.64, 1, 0.018).translate(sx * s.frontWingWidth / 2, 0.2, fwZ - 0.03), secondary);
  // Sidepods: rounded, undercut, tapering to a coke-bottle rear
  const spX = bw / 2 + s.sidepodWidth / 2 - 0.08;
  const sw = s.sidepodWidth;
  for (const sx of [-1, 1]) {
    add(L([
      { z: 0.78, w: sw * 0.8, h: 0.34, y: 0.4, x: sx * spX },
      { z: 0.55, w: sw, h: 0.42, y: 0.39, x: sx * spX },
      { z: -0.2, w: sw * 0.95, h: 0.4, y: 0.37, x: sx * (spX - 0.02) },
      { z: -0.95, w: sw * 0.55, h: 0.28, y: 0.3, x: sx * (spX - 0.12) },
      { z: -1.45, w: sw * 0.2, h: 0.14, y: 0.24, x: sx * (spX - 0.22) },
    ], 3.2), primary);
    // Intake mouth
    add(L([
      { z: 0.74, w: sw * 0.62, h: 0.24, y: 0.41, x: sx * spX },
      { z: 0.8, w: sw * 0.62, h: 0.24, y: 0.41, x: sx * spX },
    ], 3, 10, 1), dark);
    // Accent flash along the flank
    add(L([
      { z: 0.6, w: 0.03, h: 0.05, y: 0.46, x: sx * (spX + sw * 0.5 - 0.01) },
      { z: -0.2, w: 0.03, h: 0.05, y: 0.44, x: sx * (spX + sw * 0.47 - 0.02) },
      { z: -0.85, w: 0.03, h: 0.04, y: 0.36, x: sx * (spX + sw * 0.27 - 0.12) },
    ], 2, 6, 2), accent);
  }
  // Engine cover: teardrop from the roll hoop down to the gearbox, with a shark fin
  const top = 0.42 + ech;
  add(L([
    { z: 0.05, w: 0.36, h: 0.16, y: top - 0.12 },
    { z: -0.25, w: 0.56, h: top - 0.36, y: (top + 0.36) / 2 },
    { z: -0.8, w: 0.64, h: top * 0.92 - 0.36, y: (top * 0.92 + 0.36) / 2 },
    { z: -1.5, w: 0.46, h: 0.42 + ech * 0.5 - 0.36, y: (0.42 + ech * 0.5 + 0.36) / 2 },
    { z: -2.1, w: 0.2, h: 0.14, y: 0.45 },
  ], 2.4), primary);
  add(L([
    { z: -0.35, w: 0.03, h: 0.04, y: top - 0.01 },
    { z: -0.9, w: 0.03, h: 0.18, y: top + 0.03 },
    { z: -1.75, w: 0.03, h: 0.22, y: 0.42 + ech * 0.5 + 0.1 },
    { z: -2.0, w: 0.02, h: 0.08, y: 0.6 },
  ], 2, 6, 2), accent);
  // Airbox intake above the driver
  add(L([
    { z: -0.02, w: 0.24, h: 0.2, y: top - 0.05 },
    { z: 0.04, w: 0.24, h: 0.2, y: top - 0.05 },
  ], 2.4, 10, 1), dark);
  // Cockpit opening, driver helmet with visor
  add(new SphereGeometry(1, 12, 4).scale(0.24, 0.04, 0.42).translate(0, 0.71, 0.45), dark);
  add(new SphereGeometry(0.17, 12, 8).translate(0, 0.8, 0.3), helmet);
  add(new SphereGeometry(0.172, 8, 3, -Math.PI * 0.32, Math.PI * 0.64, Math.PI * 0.36, Math.PI * 0.16).translate(0, 0.8, 0.3), dark);
  // Halo: rounded hoop + centre pillar
  add(new TorusGeometry(0.33, 0.032, 5, 14, Math.PI).rotateX(-Math.PI / 2).translate(0, 0.95, 0.28), secondary);
  add(rod(0, 0.95, 0.61, 0, 0.7, 0.75, 0.03), secondary);
  // Mirrors on stalks
  for (const sx of [-1, 1]) {
    add(new SphereGeometry(1, 6, 4).scale(0.08, 0.04, 0.03).translate(sx * 0.44, 0.79, 0.72), secondary);
    add(rod(sx * 0.3, 0.66, 0.7, sx * 0.4, 0.78, 0.72, 0.012), dark);
  }
  // Rear wing: main plane + flap, rounded endplates, swan-neck pillar
  const rwY = s.rearWingHeight;
  add(wing(s.rearWingWidth, 0.42, 0.065, 0.12).translate(0, rwY, -2.25), secondary);
  add(wing(s.rearWingWidth, 0.22, 0.045, -0.45).translate(0, rwY + 0.15, -2.4), accent);
  for (const sx of [-1, 1]) add(new RoundedBoxGeometry(0.04, 0.58, 0.64, 1, 0.018).translate(sx * s.rearWingWidth / 2, rwY - 0.04, -2.3), primary);
  add(rod(0, 0.45, -2.05, 0, rwY - 0.02, -2.2, 0.035), dark);
  // Diffuser / crash structure / rain light
  add(new RoundedBoxGeometry(1.0, 0.22, 0.4, 1, 0.05).translate(0, 0.22, -2.15), dark);
  add(new RoundedBoxGeometry(0.16, 0.1, 0.05, 1, 0.02).translate(0, 0.42, -2.42), 0xff2020);
  // Suspension wishbones (thin rods from the chassis to the uprights)
  for (const w of low ? [] : WHEELS) {
    const sx = Math.sign(w.x), ux = w.x - sx * 0.2;
    const dz = w.front ? 0.28 : 0.25;
    add(rod(sx * 0.3, 0.42, w.z + dz, ux, 0.4, w.z, 0.018), dark);
    add(rod(sx * 0.3, 0.42, w.z - dz, ux, 0.4, w.z, 0.018), dark);
    add(rod(sx * 0.3, 0.24, w.z + dz, ux, 0.24, w.z, 0.018), dark);
    add(rod(sx * 0.3, 0.24, w.z - dz, ux, 0.24, w.z, 0.018), dark);
  }
  const g = mergeGeometries(parts)!;
  parts.forEach((p) => p.dispose());
  // Normals come from each part (smooth lofts, rounded boxes); recomputing on the merged triangle soup would facet it.
  return g;
}

/** Unit wheel (radius 0.36, width 0.4), axis along X: a lathed tyre with rounded shoulders, rim, hub and spokes. */
export function buildWheelGeometry(): BufferGeometry {
  const R = WHEEL_RADIUS, hw = 0.2, sh = 0.06; // shoulder radius
  const prof: Vector2[] = [new Vector2(0.23, -hw)];
  for (let i = 0; i <= 2; i++) { const a = -Math.PI / 2 + (i / 2) * (Math.PI / 2); prof.push(new Vector2(R - sh + Math.cos(a) * sh, -hw + sh + Math.sin(a) * sh)); }
  for (let i = 0; i <= 2; i++) { const a = (i / 2) * (Math.PI / 2); prof.push(new Vector2(R - sh + Math.cos(a) * sh, hw - sh + Math.sin(a) * sh)); }
  prof.push(new Vector2(0.23, hw));
  const tyre = col(new LatheGeometry(prof, 18).rotateZ(Math.PI / 2), 0x141414);
  const rimO = col(new CylinderGeometry(0.23, 0.23, 0.38, 14, 1).rotateZ(Math.PI / 2), 0x8a8e96);
  const hub = col(new CylinderGeometry(0.07, 0.07, 0.43, 6, 1).rotateZ(Math.PI / 2), 0xd8d8d8);
  const spoke = col(new BoxGeometry(0.42, 0.36, 0.05), 0x2a2a2a);
  const g = mergeGeometries([tyre, rimO, hub, spoke])!;
  [tyre, rimO, hub, spoke].forEach((p) => p.dispose());
  return g;
}

/**
 * Physically based car material: vertex colours, with roughness / metalness per vertex (aRM) so paint is glossy,
 * carbon satin, rims metallic and tyres matte; reflects scene.environment (the track's sky).
 */
export function carMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.9 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aRM;\nvarying vec2 vRM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = aRM;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vRM;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * vRM.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vRM.y;');
  };
  m.customProgramCacheKey = () => 'car-rm';
  return m;
}

export interface CarVisual {
  root: Group;
  body: Mesh;
  material: MeshStandardMaterial;
  flame: Mesh;
  aura: Mesh;
}

const flameGeo = new ConeGeometry(0.16, 1.1, 8).rotateX(-Math.PI / 2).translate(0, 0.44, -2.95);

export function buildCarVisual(def: CarDef, bodyGeo?: BufferGeometry): CarVisual {
  const root = new Group();
  const material = carMaterial();
  const body = new Mesh(bodyGeo ?? buildBodyGeometry(def), material);
  body.castShadow = true;
  root.add(body);
  const flame = new Mesh(flameGeo, new MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.85, blending: AdditiveBlending, depthWrite: false }));
  flame.visible = false;
  root.add(flame);
  // Ability aura: a stretched additive shell, coloured per ability.
  const auraColor: Record<string, number> = { slipstream: 0x40ff80, nitro: 0xff8a20, shove: 0xff3030, phase: 0x9a7aff, downforce: 0x30b0ff };
  const aura = new Mesh(
    new SphereGeometry(1, 10, 6).scale(1.25, 0.55, 2.9).translate(0, 0.5, -0.1),
    new MeshBasicMaterial({ color: auraColor[def.ability.kind] ?? 0xffffff, transparent: true, opacity: 0.22, blending: AdditiveBlending, depthWrite: false }),
  );
  aura.visible = false;
  root.add(aura);
  return { root, body, material, flame, aura };
}

/** Shared flame geometry is module-level; exclude it from per-car disposal by disposing only what we own. */
export function disposeCarVisual(v: CarVisual, disposeBodyGeo: boolean): void {
  if (disposeBodyGeo) v.body.geometry.dispose();
  v.material.dispose();
  (v.flame.material as MeshBasicMaterial).dispose();
  v.aura.geometry.dispose();
  (v.aura.material as MeshBasicMaterial).dispose();
  v.root.removeFromParent();
}
