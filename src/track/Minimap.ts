// 2D minimap: track outline pre-rendered once to an offscreen canvas, car dots drawn per frame.
import { PIT } from '../data/damage';
import type { TrackPath } from './TrackPath';

export interface MapTransform { scale: number; ox: number; oz: number; size: number }

export function mapTransform(path: TrackPath, size: number, pad = 10): MapTransform {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < path.count; i++) {
    minX = Math.min(minX, path.px[i]); maxX = Math.max(maxX, path.px[i]);
    minZ = Math.min(minZ, path.pz[i]); maxZ = Math.max(maxZ, path.pz[i]);
  }
  const scale = (size - pad * 2) / Math.max(maxX - minX, maxZ - minZ);
  const ox = pad + ((size - pad * 2) - (maxX - minX) * scale) / 2 - minX * scale;
  const oz = pad + ((size - pad * 2) - (maxZ - minZ) * scale) / 2 - minZ * scale;
  return { scale, ox, oz, size };
}

/** Draw the outline of a track into a 2D context. */
export function drawOutline(g: CanvasRenderingContext2D, path: TrackPath, t: MapTransform, width: number, color: string, startColor = '#fff'): void {
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.beginPath();
  for (let i = 0; i <= path.count; i += 2) {
    const k = i % path.count;
    const x = path.px[k] * t.scale + t.ox, y = path.pz[k] * t.scale + t.oz;
    if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.closePath();
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  g.lineWidth = width + 3;
  g.stroke();
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
  // Start line marker
  const sx = path.px[0] * t.scale + t.ox, sy = path.pz[0] * t.scale + t.oz;
  const nx = -path.tz[0], ny = path.tx[0];
  g.strokeStyle = startColor;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(sx - nx * width * 1.6, sy - ny * width * 1.6);
  g.lineTo(sx + nx * width * 1.6, sy + ny * width * 1.6);
  g.stroke();
  // Pit lane
  const off = path.pitSide * path.pitLaneLat * 1.6;
  g.strokeStyle = '#ffc400';
  g.lineWidth = Math.max(1.5, width * 0.5);
  g.beginPath();
  for (let r = PIT.entry; r <= PIT.exit; r += 10) {
    const k = path.indexAt(path.wrapS(r));
    const x = (path.px[k] - path.tz[k] * off) * t.scale + t.ox, y = (path.pz[k] + path.tx[k] * off) * t.scale + t.oz;
    if (r === PIT.entry) g.moveTo(x, y); else g.lineTo(x, y);
  }
  g.stroke();
}

export function trackThumbnail(path: TrackPath, size: number): string {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  drawOutline(g, path, mapTransform(path, size, 8), Math.max(2, size / 40), '#e8ecf4', '#ff3b3b');
  return c.toDataURL();
}

export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bg: HTMLCanvasElement;
  private readonly t: MapTransform;

  constructor(path: TrackPath, size: number) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = Math.round(size * dpr);
    this.canvas.style.width = this.canvas.style.height = `${size}px`;
    this.canvas.className = 'minimap';
    this.ctx = this.canvas.getContext('2d')!;
    this.t = mapTransform(path, this.canvas.width, 10 * dpr);
    this.bg = document.createElement('canvas');
    this.bg.width = this.bg.height = this.canvas.width;
    drawOutline(this.bg.getContext('2d')!, path, this.t, 4 * dpr, 'rgba(235,240,250,0.9)', '#ff3b3b');
  }

  /** xs/zs: car positions; colors: css colours; player index drawn on top and bigger. */
  draw(xs: ArrayLike<number>, zs: ArrayLike<number>, colors: readonly string[], player: number, ghostX?: number, ghostZ?: number): void {
    const g = this.ctx;
    const t = this.t;
    const dpr = this.canvas.width / parseFloat(this.canvas.style.width);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.bg, 0, 0);
    if (ghostX !== undefined && ghostZ !== undefined) {
      g.fillStyle = 'rgba(160,220,255,0.7)';
      g.beginPath();
      g.arc(ghostX * t.scale + t.ox, ghostZ * t.scale + t.oz, 3.5 * dpr, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < xs.length; i++) {
      if (i === player) continue;
      g.fillStyle = colors[i];
      g.beginPath();
      g.arc(xs[i] * t.scale + t.ox, zs[i] * t.scale + t.oz, 3.2 * dpr, 0, Math.PI * 2);
      g.fill();
    }
    if (player >= 0) {
      const x = xs[player] * t.scale + t.ox, y = zs[player] * t.scale + t.oz;
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(x, y, 5.5 * dpr, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = colors[player];
      g.beginPath();
      g.arc(x, y, 3.8 * dpr, 0, Math.PI * 2);
      g.fill();
    }
  }
}
