// Builds the track meshes from a TrackPath: road, verges/embankments, kerbs, barriers, start line,
// grid boxes, start-light gantry, optional tunnel, ground and water. Few draw calls: every part is
// one merged mesh.
import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group, Mesh,
  MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, PlaneGeometry, RepeatWrapping, SRGBColorSpace, type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CARS } from '../data/cars';
import { PIT } from '../data/damage';
import type { ThemeDef } from '../data/themes';
import type { TrackPath } from './TrackPath';

export interface TrackVisual {
  group: Group;
  lights: Mesh[];
  lightOn: Material;
  lightOff: Material;
  groundY: number;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Returns true where scenery must not be placed (e.g. water). */
  blocked: (x: number, z: number) => boolean;
  /** s-range of the tunnel, if any. */
  tunnel: [number, number] | null;
}

interface Row {
  lat: (i: number) => number;
  y: (i: number) => number;
}

type ColorFn = (i: number, row: number) => number;

const tmpColor = new Color();

/**
 * Upward-facing ribbon between consecutive rows (rows ordered by increasing lateral offset).
 * Non-indexed so every quad can carry its own colour.
 */
function ribbon(path: TrackPath, rows: Row[], opts: { mask?: (i: number) => boolean; color?: ColorFn; uv?: (i: number, row: number) => [number, number]; from?: number; to?: number } = {}): BufferGeometry {
  const n = path.count;
  const pos: number[] = [];
  const col: number[] = [];
  const uvs: number[] = [];
  const from = opts.from ?? 0;
  const to = opts.to ?? n;
  const vert = (i: number, r: number, colorIdx: number) => {
    const k = ((i % n) + n) % n;
    const lat = rows[r].lat(k);
    const tx = path.tx[k], tz = path.tz[k];
    pos.push(path.px[k] + -tz * lat, rows[r].y(k), path.pz[k] + tx * lat);
    if (opts.color) {
      tmpColor.setHex(opts.color(colorIdx, r));
      col.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
    if (opts.uv) {
      const [u, v] = opts.uv(i, r);
      uvs.push(u, v);
    }
  };
  for (let i = from; i < to; i++) {
    if (opts.mask && !opts.mask(((i % n) + n) % n)) continue;
    for (let r = 0; r < rows.length - 1; r++) {
      // (A_i, B_i, A_i+1), (B_i, B_i+1, A_i+1)  -> faces up
      vert(i, r, i); vert(i, r + 1, i); vert(i + 1, r, i);
      vert(i, r + 1, i); vert(i + 1, r + 1, i); vert(i + 1, r, i);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  if (opts.color) g.setAttribute('color', new Float32BufferAttribute(col, 3));
  if (opts.uv) g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

const qa = { x: 0, y: 0, z: 0 }, qb = { x: 0, y: 0, z: 0 }, qc = { x: 0, y: 0, z: 0 }, qd = { x: 0, y: 0, z: 0 };
/** Flat coloured quad on the track surface between s0..s1 (along) and l0..l1 (signed lateral), dy above the road. */
function patch(path: TrackPath, s0: number, s1: number, l0: number, l1: number, dy: number, color: number): BufferGeometry {
  const lo = Math.min(l0, l1), hi = Math.max(l0, l1);
  path.pointAt(s0, lo, qa); path.pointAt(s0, hi, qb); path.pointAt(s1, lo, qc); path.pointAt(s1, hi, qd);
  // Same winding as ribbon(): (A_i, B_i, A_i+1), (B_i, B_i+1, A_i+1) faces up.
  const p = [qa, qb, qc, qb, qd, qc];
  const pos: number[] = [];
  const col: number[] = [];
  tmpColor.setHex(color);
  for (const v of p) { pos.push(v.x, v.y + dy, v.z); col.push(tmpColor.r, tmpColor.g, tmpColor.b); }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Coloured box (along x lateral, y up, z along the track) centred at track (s, lateral), sitting on the road. */
function block(path: TrackPath, s: number, lateral: number, along: number, across: number, height: number, y0: number, color: number): BufferGeometry {
  path.pointAt(path.wrapS(s), lateral, qa);
  const i = path.indexAt(path.wrapS(s));
  const g = new BoxGeometry(across, height, along).toNonIndexed();
  g.deleteAttribute('uv');
  g.rotateY(Math.atan2(path.tx[i], path.tz[i]));
  g.translate(qa.x, qa.y + y0 + height / 2, qa.z);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  tmpColor.setHex(color);
  for (let k = 0; k < n; k++) { col[k * 3] = tmpColor.r; col[k * 3 + 1] = tmpColor.g; col[k * 3 + 2] = tmpColor.b; }
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  return g;
}

/**
 * Pit lane beside the start straight: paved lane with entry/exit mouths, separation line, limiter lines,
 * one team-coloured box per team and garages behind them. Positions are relative to the start line (PIT).
 */
function pitLaneParts(path: TrackPath, teamColors: number[]): BufferGeometry[] {
  const side = path.pitSide;
  const hw = path.halfWidth;
  const laneIn = hw + PIT.sep, laneOut = laneIn + PIT.laneW;
  const boxFrom = PIT.boxFirst - PIT.boxLength / 2 - 5;
  const boxTo = PIT.boxFirst + (teamColors.length - 1) * PIT.boxSpacing + PIT.boxLength / 2 + 5;
  const out: BufferGeometry[] = [];
  const asphalt = 0x4b4e55;
  // Paved surface from the road edge to the pit wall, one smooth ribbon over the whole lane.
  const ds = path.length / path.count;
  const i0 = Math.floor(path.wrapS(PIT.entry) / ds);
  const i1 = i0 + Math.ceil((PIT.exit - PIT.entry) / ds);
  const wallAt = (k: number) => (side > 0 ? path.barrierR[k] : path.barrierL[k]) - 0.05;
  const rows = side > 0
    ? [{ lat: () => hw, y: (k: number) => path.py[k] + 0.015 }, { lat: (k: number) => wallAt(k), y: (k: number) => path.py[k] + 0.015 }]
    : [{ lat: (k: number) => -wallAt(k), y: (k: number) => path.py[k] + 0.015 }, { lat: () => -hw, y: (k: number) => path.py[k] + 0.015 }];
  out.push(ribbon(path, rows, { from: i0, to: i1, color: () => asphalt }));
  const W = 0xf2f2f2;
  const line = (r0: number, r1: number, lat: number, w: number, c: number, dy = 0.03) => out.push(patch(path, r0, r1, (lat - w / 2) * side, (lat + w / 2) * side, dy, c));
  // Separation line between track and pit lane (open at the mouths), and the lane/box boundary.
  line(PIT.entry + PIT.mouth, PIT.exit - PIT.mouth, hw + PIT.sep / 2, 0.25, W);
  line(boxFrom, boxTo, laneOut, 0.18, W);
  // Limiter lines across the lane (white with a blue band).
  for (const r of [PIT.limiterIn, PIT.limiterOut]) {
    out.push(patch(path, r - 0.3, r + 0.3, laneIn * side, laneOut * side, 0.03, W));
    out.push(patch(path, r + (r < 0 ? -1.4 : 0.8), r + (r < 0 ? -0.8 : 1.4), laneIn * side, laneOut * side, 0.03, 0x2d6cff));
  }
  // Team boxes: tinted floor, team-coloured outline, white stop bar; garage behind with a team-coloured door.
  const tint = new Color();
  for (let k = 0; k < teamColors.length; k++) {
    const c = PIT.boxFirst + k * PIT.boxSpacing;
    const h = PIT.boxLength / 2;
    const a0 = laneOut + 0.25, a1 = path.pitOuter - 0.25;
    const tc = teamColors[k];
    tint.setHex(asphalt).lerp(tmpColor.setHex(tc), 0.28);
    out.push(patch(path, c - h, c + h, a0 * side, a1 * side, 0.025, tint.getHex()));
    out.push(patch(path, c - h, c - h + 0.3, a0 * side, a1 * side, 0.035, tc));
    out.push(patch(path, c + h - 0.3, c + h, a0 * side, a1 * side, 0.035, tc));
    out.push(patch(path, c - h, c + h, (a1 - 0.3) * side, a1 * side, 0.035, tc));
    out.push(patch(path, c + 1.6, c + 2.0, (a0 + 0.8) * side, (a1 - 0.8) * side, 0.04, W));
    const g0 = path.pitOuter + PIT.wallClear + 0.4;
    out.push(block(path, c, (g0 + 3.2) * side, PIT.boxSpacing - 0.4, 6.4, 4.8, 0, 0xb4b8c0));
    out.push(block(path, c, (g0 + 0.02) * side, PIT.boxLength, 0.12, 3.4, 0, tc));
    out.push(block(path, c, (g0 + 0.02) * side, PIT.boxSpacing - 0.4, 0.14, 0.7, 4.1, tc));
  }
  return out;
}

/** Vertical wall strip at lateral offset lat(i), from y(i)+y0 to y(i)+y1. */
function wall(path: TrackPath, lat: (i: number) => number, y0: number, y1: number, color: ColorFn, from = 0, to = path.count, mask?: (i: number) => boolean): BufferGeometry {
  const n = path.count;
  const pos: number[] = [];
  const col: number[] = [];
  const v = (i: number, top: boolean, ci: number) => {
    const k = ((i % n) + n) % n;
    const l = lat(k);
    pos.push(path.px[k] + -path.tz[k] * l, path.py[k] + (top ? y1 : y0), path.pz[k] + path.tx[k] * l);
    tmpColor.setHex(color(ci, top ? 1 : 0));
    col.push(tmpColor.r, tmpColor.g, tmpColor.b);
  };
  for (let i = from; i < to; i++) {
    if (mask && !mask(((i % n) + n) % n)) continue;
    v(i, false, i); v(i + 1, false, i); v(i, true, i);
    v(i + 1, false, i); v(i + 1, true, i); v(i, true, i);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Soft value noise: random cells of `cell` px, bilinearly upscaled (smoothing on), drawn at alpha. */
function noiseLayer(g: CanvasRenderingContext2D, size: number, cell: number, alpha: number, dark: string, light: string): void {
  const n = Math.max(2, Math.round(size / cell));
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const cg = c.getContext('2d')!;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    cg.fillStyle = Math.random() < 0.5 ? dark : light;
    cg.globalAlpha = Math.random();
    cg.fillRect(x, y, 1, 1);
  }
  g.save();
  g.globalAlpha = alpha;
  g.imageSmoothingEnabled = true;
  // Draw 3x3 so the smoothing wraps across the tile edges.
  for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) g.drawImage(c, ox * size, oy * size, size, size);
  g.restore();
}

/** Asphalt: grey base, layered grain, aggregate specks, a rubbered racing line, worn white edge lines. u = across. */
function asphaltTexture(): CanvasTexture {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#56595e';
  g.fillRect(0, 0, S, S);
  noiseLayer(g, S, 128, 0.12, '#3a3c40', '#6c6f74'); // big patches (repairs, wear)
  noiseLayer(g, S, 24, 0.14, '#404246', '#6a6d72');
  noiseLayer(g, S, 5, 0.12, '#45474b', '#66696e');
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let n = (Math.random() - 0.5) * 18;
    const r = Math.random();
    if (r < 0.025) n += 34; // light aggregate stones
    else if (r < 0.05) n -= 28; // dark pits
    d[i] += n; d[i + 1] += n; d[i + 2] += n * 1.02;
  }
  g.putImageData(img, 0, 0);
  // Rubbered racing groove and the two wheel tracks either side of it.
  const band = (u0: number, u1: number, a: number) => {
    const gr = g.createLinearGradient(u0 * S, 0, u1 * S, 0);
    gr.addColorStop(0, 'rgba(18,18,20,0)');
    gr.addColorStop(0.5, `rgba(18,18,20,${a})`);
    gr.addColorStop(1, 'rgba(18,18,20,0)');
    g.fillStyle = gr;
    g.fillRect(u0 * S, 0, (u1 - u0) * S, S);
  };
  band(0.22, 0.78, 0.18);
  band(0.3, 0.42, 0.14);
  band(0.58, 0.7, 0.14);
  // Faint longitudinal streaks (oil / tyre wear).
  for (let k = 0; k < 40; k++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '20,20,22' : '120,122,126'},${0.03 + Math.random() * 0.05})`;
    g.fillRect(Math.random() * S, Math.random() * S, 1 + Math.random() * 2, 40 + Math.random() * 200);
  }
  // Edge lines, slightly worn.
  for (const x0 of [10, S - 20]) {
    g.fillStyle = '#ecece8';
    g.fillRect(x0, 0, 10, S);
    for (let k = 0; k < 220; k++) {
      g.fillStyle = `rgba(80,82,86,${0.2 + Math.random() * 0.5})`;
      g.fillRect(x0 + Math.random() * 10, Math.random() * S, 1 + Math.random() * 2, 1 + Math.random() * 3);
    }
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function checkerTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 16;
  const g = c.getContext('2d')!;
  for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) {
    g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4';
    g.fillRect(x * 4, y * 4, 4, 4);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Ground (grass, sand...): the theme colour with large and fine variation and a slight hue drift. */
function groundTexture(base: number): CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S; c.height = S;
  const g = c.getContext('2d')!;
  // sRGB bytes straight from the hex value (Color.r/g/b are linear).
  const r = (base >> 16) & 255, gg = (base >> 8) & 255, b = base & 255;
  g.fillStyle = `rgb(${r},${gg},${b})`;
  g.fillRect(0, 0, S, S);
  const shade = (k: number) => `rgb(${Math.min(255, r * k)},${Math.min(255, gg * k)},${Math.min(255, b * k)})`;
  noiseLayer(g, S, 64, 0.35, shade(0.78), shade(1.18));
  noiseLayer(g, S, 16, 0.25, shade(0.85), shade(1.12));
  noiseLayer(g, S, 64, 0.12, `rgb(${Math.min(255, r * 1.25)},${Math.min(255, gg * 1.05)},${b * 0.7})`, shade(1));
  const img = g.getImageData(0, 0, S, S);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = 1 + (Math.random() - 0.5) * 0.18;
    d[i] = Math.min(255, d[i] * n);
    d[i + 1] = Math.min(255, d[i + 1] * n);
    d[i + 2] = Math.min(255, d[i + 2] * n);
  }
  g.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Arc-length position of a data vertex (nearest centreline sample). */
export function vertexS(path: TrackPath, vertex: number): number {
  const sc = path.def.scale ?? 1;
  const p = path.def.points[vertex];
  let best = 0, bd = Infinity;
  for (let i = 0; i < path.count; i++) {
    const d = (path.px[i] - p[0] * sc) ** 2 + (path.pz[i] - p[1] * sc) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return (best * path.length) / path.count;
}

export function buildTrack(path: TrackPath, theme: ThemeDef): TrackVisual {
  const group = new Group();
  group.name = 'track';
  const n = path.count;
  const hw = path.halfWidth;
  const ds = path.length / n;
  const def = path.def;

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, path.px[i]); maxX = Math.max(maxX, path.px[i]);
    minZ = Math.min(minZ, path.pz[i]); maxZ = Math.max(maxZ, path.pz[i]);
    minY = Math.min(minY, path.py[i]);
  }
  const groundY = minY - 0.25;
  const y = (i: number) => path.py[i];

  // ---- Road
  const roadTex = asphaltTexture();
  // PBR asphalt: matte, but the sky glints off it at grazing angles (scene.environment).
  const roadMat = new MeshStandardMaterial({ map: roadTex, color: theme.roadTint, roughness: 0.86, metalness: 0, envMapIntensity: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const road = new Mesh(
    ribbon(path, [{ lat: () => -hw, y }, { lat: () => hw, y }], { uv: (i, r) => [r, (i * ds) / 10] }),
    roadMat,
  );
  road.name = 'road';
  road.receiveShadow = true;
  group.add(road);

  // ---- Verges + embankment skirt down to the ground (both sides in one mesh)
  const vergeCol = new Color(theme.verge);
  // Grass verges get mowing stripes (every ~7 m); sand / gravel verges just a gentle variation.
  const grassy = vergeCol.g > vergeCol.r * 1.1 && vergeCol.g > vergeCol.b;
  const vergeHex = (i: number) => {
    let f = 0.92 + 0.08 * Math.sin(i * 0.37) * Math.sin(i * 0.11);
    if (grassy) f *= Math.floor((i * ds) / 7) % 2 ? 1.07 : 0.93;
    return tmpColor.copy(vergeCol).multiplyScalar(f).getHex();
  };
  const skirt = (i: number) => Math.max(3, Math.min(18, (path.py[i] - groundY) * 2.5));
  const vergeL = ribbon(path, [
    { lat: (i) => -path.barrierL[i] - skirt(i), y: () => groundY },
    { lat: (i) => -path.barrierL[i] - 0.6, y: (i) => y(i) - 0.02 },
    { lat: () => -hw, y: (i) => y(i) - 0.02 },
  ], { color: (i) => vergeHex(i) });
  const vergeR = ribbon(path, [
    { lat: () => hw, y: (i) => y(i) - 0.02 },
    { lat: (i) => path.barrierR[i] + 0.6, y: (i) => y(i) - 0.02 },
    { lat: (i) => path.barrierR[i] + skirt(i), y: () => groundY },
  ], { color: (i) => vergeHex(i) });
  const verge = new Mesh(mergeGeometries([vergeL, vergeR])!, new MeshLambertMaterial({ vertexColors: true }));
  vergeL.dispose(); vergeR.dispose();
  verge.name = 'verge';
  verge.receiveShadow = true;
  group.add(verge);

  // ---- Kerbs (red/white blocks every 4 m), slightly raised
  const kerbColor: ColorFn = (i) => (Math.floor(i / 2) % 2 ? 0xd42a2a : 0xf2f2f2);
  const kerbL = ribbon(path, [
    { lat: () => -hw - 1.2, y: (i) => y(i) + 0.03 },
    { lat: () => -hw + 0.05, y: (i) => y(i) + 0.07 },
  ], { mask: (i) => path.kerbL[i] === 1 && path.kerbL[(i + 1) % n] === 1, color: kerbColor });
  const kerbR = ribbon(path, [
    { lat: () => hw - 0.05, y: (i) => y(i) + 0.07 },
    { lat: () => hw + 1.2, y: (i) => y(i) + 0.03 },
  ], { mask: (i) => path.kerbR[i] === 1 && path.kerbR[(i + 1) % n] === 1, color: kerbColor });
  const kerbGeo = mergeGeometries([kerbL, kerbR]);
  kerbL.dispose(); kerbR.dispose();
  if (kerbGeo) {
    const kerbs = new Mesh(kerbGeo, new MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    kerbs.name = 'kerbs';
    group.add(kerbs);
  }

  // ---- Barriers
  const [c0, c1] = theme.barrierColors;
  let bh = 1.0;
  let barrierColor: ColorFn;
  if (def.barrier === 'wall') {
    bh = 1.2;
    barrierColor = (i, top) => (top ? c0 : Math.floor(i / 5) % 2 ? c0 : c1);
  } else if (def.barrier === 'tyres') {
    bh = 0.95;
    barrierColor = (i) => (Math.floor(i / 2) % 3 === 0 ? c1 : Math.floor(i / 2) % 3 === 1 ? 0x1c1c1c : c0);
  } else {
    bh = 0.8;
    barrierColor = (_i, top) => (top ? c0 : c1);
  }
  const wl = wall(path, (i) => -path.barrierL[i], 0, bh, barrierColor);
  const wr = wall(path, (i) => path.barrierR[i], 0, bh, barrierColor);
  const barrier = new Mesh(mergeGeometries([wl, wr])!, new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
  wl.dispose(); wr.dispose();
  barrier.name = 'barriers';
  group.add(barrier);

  // ---- Start line + grid boxes
  const startGeo = ribbon(path, [{ lat: () => -hw, y: (i) => y(i) + 0.03 }, { lat: () => hw, y: (i) => y(i) + 0.03 }], {
    from: 0, to: 1, uv: (i, r) => [r, i],
  });
  const start = new Mesh(startGeo, new MeshBasicMaterial({ map: checkerTexture(), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  start.name = 'startline';
  group.add(start);
  const gridParts: BufferGeometry[] = [];
  for (let slot = 0; slot < 10; slot++) {
    const row = Math.floor(slot / 2);
    const s = -6 - row * 16 - (slot % 2) * 8 + 2.8;
    const i0 = Math.floor(path.wrapS(s) / ds);
    const lat = (slot % 2 === 0 ? -1 : 1) * Math.min(3.2, hw * 0.45);
    gridParts.push(ribbon(path, [{ lat: () => lat - 1.3, y: (i) => y(i) + 0.03 }, { lat: () => lat + 1.3, y: (i) => y(i) + 0.03 }], { from: i0, to: i0 + 1, color: () => 0xf0f0f0 }));
  }
  gridParts.push(...pitLaneParts(path, CARS.map((c) => c.colors.primary)));
  const gridGeo = mergeGeometries(gridParts)!;
  gridParts.forEach((g) => g.dispose());
  group.add(new Mesh(gridGeo, new MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));

  // ---- Start gantry with 5 lights
  const gIdx = Math.round(3 / ds) % n;
  const gx = path.px[gIdx], gz = path.pz[gIdx], gy = path.py[gIdx];
  const heading = Math.atan2(path.tx[gIdx], path.tz[gIdx]);
  const gantry = new Group();
  gantry.position.set(gx, gy, gz);
  gantry.rotation.y = heading;
  const span = hw + 1.6;
  const postGeo = new BoxGeometry(0.6, 7.5, 0.6);
  const beamGeo = new BoxGeometry(span * 2 + 0.6, 1.1, 0.8);
  const panelGeo = new BoxGeometry(5.6, 1.6, 0.5);
  const pL = postGeo.clone().translate(span, 3.75, 0);
  const pR = postGeo.clone().translate(-span, 3.75, 0);
  const beam = beamGeo.clone().translate(0, 7.3, 0);
  const panel = panelGeo.clone().translate(0, 6.1, -0.2);
  const gantryGeo = mergeGeometries([pL, pR, beam, panel])!;
  [postGeo, beamGeo, panelGeo, pL, pR, beam, panel].forEach((g) => g.dispose());
  gantry.add(new Mesh(gantryGeo, new MeshLambertMaterial({ color: 0x2a2d33 })));
  const lightOff = new MeshBasicMaterial({ color: 0x220606 });
  const lightOn = new MeshBasicMaterial({ color: 0xff1a1a });
  const lightGeo = new BoxGeometry(0.75, 0.75, 0.2);
  const lights: Mesh[] = [];
  for (let k = 0; k < 5; k++) {
    const m = new Mesh(lightGeo, lightOff);
    m.position.set((k - 2) * 1.05, 6.1, -0.5);
    gantry.add(m);
    lights.push(m);
  }
  group.add(gantry);

  // ---- Tunnel
  let tunnel: [number, number] | null = null;
  if (def.tunnel) {
    const sa = vertexS(path, def.tunnel[0]) - 45;
    let sb = vertexS(path, def.tunnel[1]) + 45;
    if (sb < sa) sb += path.length;
    tunnel = [path.wrapS(sa), path.wrapS(sa) + (sb - sa)];
    const ia = Math.floor(sa / ds), ib = Math.ceil(sb / ds);
    const H = 6.5;
    const roof = ribbon(path, [{ lat: (i) => -path.barrierL[i] - 0.3, y: (i) => y(i) + H }, { lat: (i) => path.barrierR[i] + 0.3, y: (i) => y(i) + H }], { from: ia, to: ib, color: (i) => (i % 10 < 1 ? 0xfff2c0 : 0x4a4440) });
    const twl = wall(path, (i) => -path.barrierL[i], bh, H, () => 0x6a625a, ia, ib);
    const twr = wall(path, (i) => path.barrierR[i], bh, H, () => 0x6a625a, ia, ib);
    // Portal facades
    const portals: BufferGeometry[] = [];
    for (const idx of [ia, ib]) {
      const k = ((idx % n) + n) % n;
      const w = path.barrierL[k] + path.barrierR[k] + 4;
      const b = new BoxGeometry(w, 3, 1.2);
      b.rotateY(Math.atan2(path.tx[k], path.tz[k]));
      const c = (path.barrierR[k] - path.barrierL[k]) / 2;
      b.translate(path.px[k] + -path.tz[k] * c, path.py[k] + H + 1.5, path.pz[k] + path.tx[k] * c);
      const colors = new Float32Array(b.attributes.position.count * 3);
      tmpColor.setHex(0x8a7a6a);
      for (let q = 0; q < colors.length; q += 3) { colors[q] = tmpColor.r; colors[q + 1] = tmpColor.g; colors[q + 2] = tmpColor.b; }
      b.setAttribute('color', new Float32BufferAttribute(colors, 3));
      b.deleteAttribute('uv');
      portals.push(b.toNonIndexed());
      b.dispose();
    }
    const tg = mergeGeometries([roof, twl, twr, ...portals])!;
    [roof, twl, twr, ...portals].forEach((g) => g.dispose());
    const tm = new Mesh(tg, new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
    tm.name = 'tunnel';
    group.add(tm);
  }

  // ---- Ground
  const size = Math.max(maxX - minX, maxZ - minZ) + 5000;
  const gtex = groundTexture(theme.ground);
  gtex.repeat.set(size / 40, size / 40);
  const ground = new Mesh(new PlaneGeometry(size, size), new MeshLambertMaterial({ map: gtex }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((minX + maxX) / 2, groundY - 0.02, (minZ + maxZ) / 2);
  ground.receiveShadow = true;
  ground.name = 'ground';
  group.add(ground);

  // ---- Water (harbour): everything beyond the south edge of the circuit
  let waterZ = Infinity;
  if (theme.water) {
    let maxB = 0;
    for (let i = 0; i < n; i++) maxB = Math.max(maxB, path.barrierL[i], path.barrierR[i]);
    waterZ = maxZ + maxB + 14;
    const wsize = size;
    const water = new Mesh(new PlaneGeometry(wsize, wsize / 2), new MeshLambertMaterial({ color: 0x1d5f8a, emissive: 0x08243a }));
    water.rotation.x = -Math.PI / 2;
    water.position.set((minX + maxX) / 2, groundY + 0.15, waterZ + wsize / 4);
    water.name = 'water';
    group.add(water);
    // Quay wall
    const quay = new Mesh(new BoxGeometry(wsize, 1.2, 1.5), new MeshLambertMaterial({ color: 0x6a6a6a }));
    quay.position.set((minX + maxX) / 2, groundY + 0.4, waterZ);
    group.add(quay);
  }

  return {
    group, lights, lightOn, lightOff, groundY,
    bounds: { minX, maxX, minZ, maxZ },
    blocked: (_x, z) => z > waterZ - 6,
    tunnel,
  };
}
