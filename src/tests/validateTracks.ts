// npm run validate [-- --preview]
// Validates all tracks and prints a table. With --preview, renders test-output/tracks.png (requires local Chrome).
import { mkdirSync, writeFileSync } from 'node:fs';
import { TRACKS } from '../data/tracks';
import { TrackPath } from '../track/TrackPath';
import { validateTrack } from '../track/validate';

const rows: string[] = [];
let failed = 0;
const paths: TrackPath[] = [];
console.log('Track                    Length   MinR   Grade  Elev  Clearance  Result');
for (const def of TRACKS) {
  const p = new TrackPath(def);
  paths.push(p);
  const r = validateTrack(def, p);
  if (!r.ok) failed++;
  const line = `${def.name.padEnd(24)} ${(r.length / 1000).toFixed(2).padStart(5)}km ${r.minRadius.toFixed(1).padStart(6)} ${(r.maxGrade * 100).toFixed(1).padStart(5)}% ${r.elevationRange.toFixed(0).padStart(4)}m ${r.minClearance.toFixed(1).padStart(8)}m  ${r.ok ? 'OK' : 'FAIL: ' + r.errors.join('; ')}`;
  console.log(line);
  rows.push(line);
}

if (process.argv.includes('--preview')) {
  mkdirSync('test-output', { recursive: true });
  const panels = paths.map((p) => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < p.count; i++) {
      minX = Math.min(minX, p.px[i]); maxX = Math.max(maxX, p.px[i]);
      minZ = Math.min(minZ, p.pz[i]); maxZ = Math.max(maxZ, p.pz[i]);
    }
    const pad = 40;
    const w = maxX - minX + pad * 2, h = maxZ - minZ + pad * 2;
    const line = (off: (i: number) => number) => {
      let d = '';
      for (let i = 0; i <= p.count; i++) {
        const k = i % p.count;
        const o = off(k);
        const x = p.px[k] + -p.tz[k] * o - minX + pad;
        const z = p.pz[k] + p.tx[k] * o - minZ + pad;
        d += (i ? 'L' : 'M') + x.toFixed(1) + ' ' + z.toFixed(1);
      }
      return d;
    };
    const road = line(() => 0);
    const bl = line((k) => -p.barrierL[k]);
    const br = line((k) => p.barrierR[k]);
    const sx = p.px[0] - minX + pad, sz = p.pz[0] - minZ + pad;
    const ex = sx + p.tx[0] * 60, ez = sz + p.tz[0] * 60;
    const cps = p.def.points.map((pt) => `<circle cx="${(pt[0] * (p.def.scale ?? 1) - minX + pad).toFixed(1)}" cy="${(pt[1] * (p.def.scale ?? 1) - minZ + pad).toFixed(1)}" r="5" fill="#f0f"/>`).join('');
    return `<div style="display:inline-block;margin:6px;background:#1b2a1b;color:#fff;font:14px sans-serif">
      <div>${p.def.name} ${(p.length / 1000).toFixed(2)} km</div>
      <svg width="440" height="330" viewBox="0 0 ${w} ${h}">
        <path d="${bl}" stroke="#c33" stroke-width="${w / 300}" fill="none"/>
        <path d="${br}" stroke="#c33" stroke-width="${w / 300}" fill="none"/>
        <path d="${road}" stroke="#ccc" stroke-width="${p.def.width}" fill="none" stroke-linejoin="round"/>
        ${cps}
        <line x1="${sx}" y1="${sz}" x2="${ex}" y2="${ez}" stroke="#ff0" stroke-width="${w / 150}"/>
      </svg></div>`;
  });
  const html = `<html><body style="margin:0;background:#111;width:2300px">${panels.join('')}</body></html>`;
  writeFileSync('test-output/tracks.html', html);
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 2300, height: 800 } });
  await page.setContent(html);
  await page.screenshot({ path: 'test-output/tracks.png', fullPage: true });
  await browser.close();
  console.log('Preview written to test-output/tracks.png');
}

if (failed) {
  console.error(`\n${failed} track(s) FAILED validation`);
  process.exit(1);
}
console.log('\nAll tracks valid.');
