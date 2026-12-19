// npm run size: checks dist/ against the CrazyGames limits.
// Initial download <= 20 MB (target < 5 MB), total <= 50 MB, < 1500 files, relative paths only.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = 'dist';
const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p); else files.push(p);
  }
};
walk(DIST);
let total = 0, totalGz = 0;
const rows: [string, number, number][] = [];
for (const f of files) {
  const buf = readFileSync(f);
  const gz = gzipSync(buf, { level: 9 }).length;
  total += buf.length;
  totalGz += gz;
  rows.push([relative(DIST, f), buf.length, gz]);
}
rows.sort((a, b) => b[1] - a[1]);
const kb = (n: number) => (n / 1024).toFixed(1).padStart(8) + ' KB';
console.log('File'.padEnd(36) + 'Raw'.padStart(11) + 'Gzip'.padStart(11));
for (const [f, r, g] of rows) console.log(f.padEnd(36) + kb(r) + kb(g));
const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const absolute = /(src|href)="\/(?!\/)/.test(html);
// Everything in dist is loaded at startup (single bundle, no lazy assets), so initial = total.
console.log(`\nFiles: ${files.length} (limit < 1500)`);
console.log(`Total: ${(total / 1048576).toFixed(2)} MB raw, ${(totalGz / 1048576).toFixed(2)} MB gzip (limit 50 MB)`);
console.log(`Initial download: ${(totalGz / 1048576).toFixed(2)} MB gzip (limit 20 MB, target < 5 MB)`);
console.log(`Relative paths only: ${absolute ? 'NO - absolute path found in index.html' : 'yes'}`);
const ok = files.length < 1500 && total < 50 * 1048576 && totalGz < 20 * 1048576 && !absolute;
console.log(ok ? '\nWithin CrazyGames limits.' : '\nLIMITS EXCEEDED');
if (!ok) process.exit(1);
