// npm run sim [-- --full] [-- --track=id]
// Headless balance simulation. For each track and each car, the AI driver drives 3 solo laps.
// Reports completion, lap times, max lateral offset, seconds off-road, top speed and resets,
// then balance: lap-time spread per track (target <= ~4%) and the winning car per track
// (no car may win every track). With --full it also runs a 10-car race per track (traffic,
// collisions, drafting, stuck detection).
import { CARS } from '../data/cars';
import { damageExtensive, damageTotal } from '../data/damage';
import { DIFFICULTIES, SIM_DIFFICULTY } from '../data/difficulty';
import { TRACKS } from '../data/tracks';
import { formatTime, hashString, Rng } from '../core/math';
import { PHYS_DT, Race } from '../race/Race';
import { RacingLine } from '../track/RacingLine';
import { TrackPath } from '../track/TrackPath';
import { CarSim, makeInput } from '../vehicle/CarSim';

const args = process.argv.slice(2);
const onlyTrack = args.find((a) => a.startsWith('--track='))?.split('=')[1];
const full = args.includes('--full');
const LAPS = 3;
const MAX_TIME = 900;

interface Row { track: string; car: string; done: boolean; laps: number[]; best: number; total: number; maxLat: number; offroad: number; top: number; resets: number; halfWidth: number }
const rows: Row[] = [];
let problems = 0;

const t0 = Date.now();
for (const tdef of TRACKS) {
  if (onlyTrack && tdef.id !== onlyTrack) continue;
  const path = new TrackPath(tdef);
  const line = new RacingLine(path);
  for (const cdef of CARS) {
    const race = new Race(path, { mode: 'sim', laps: LAPS, cars: [cdef], playerIndex: -1, difficulty: SIM_DIFFICULTY, seed: 1, instantStart: true }, line);
    let steps = 0;
    while (race.finishedCount < 1 && race.time < MAX_TIME) { race.step(); steps++; }
    const done = race.finishedCount >= 1;
    const resets = race.drivers[0]?.resets ?? 0;
    const row: Row = {
      track: tdef.name, car: cdef.name, done, laps: race.lapTimes[0].slice(), best: race.bestLap[0], total: race.finishTime[0],
      maxLat: race.maxLateral[0], offroad: race.offroadTime[0], top: race.topSpeed[0] * 3.6, resets, halfWidth: path.halfWidth,
    };
    rows.push(row);
    if (!done || resets > 0) problems++;
  }
}

console.log('\n=== Solo bot: 3 laps per track per car ===');
console.log('Track                  Car             Done  Lap1      Lap2      Lap3      MaxLat  OffRd  TopKmh Resets');
for (const r of rows) {
  const l = (i: number) => formatTime(r.laps[i] ?? 0).padEnd(9);
  console.log(`${r.track.padEnd(22)} ${r.car.padEnd(15)} ${r.done ? 'yes ' : 'NO  '}  ${l(0)} ${l(1)} ${l(2)} ${r.maxLat.toFixed(1).padStart(5)}/${r.halfWidth.toFixed(1)} ${r.offroad.toFixed(1).padStart(5)}s ${r.top.toFixed(0).padStart(6)} ${String(r.resets).padStart(5)}`);
}

// Balance table: best lap per car per track.
console.log('\n=== Balance: best lap per car (s); spread = (slowest - fastest) / fastest ===');
const header = 'Track'.padEnd(22) + CARS.map((c) => c.name.split(' ')[1].padStart(9)).join('') + '   Spread  AvgKmh  Winner';
console.log(header);
const wins = new Map<string, number>();
let worstSpread = 0;
const trackNames = [...new Set(rows.map((r) => r.track))];
for (const tn of trackNames) {
  const tr = rows.filter((r) => r.track === tn);
  const bests = tr.map((r) => r.best);
  const min = Math.min(...bests), max = Math.max(...bests);
  const spread = (max - min) / min;
  worstSpread = Math.max(worstSpread, spread);
  const winner = tr[bests.indexOf(min)].car;
  wins.set(winner, (wins.get(winner) ?? 0) + 1);
  const len = new TrackPath(TRACKS.find((t) => t.name === tn)!).length;
  const avg = (len / min) * 3.6;
  console.log(tn.padEnd(22) + bests.map((b) => b.toFixed(2).padStart(9)).join('') + `   ${(spread * 100).toFixed(1).padStart(5)}%  ${avg.toFixed(0).padStart(6)}  ${winner}`);
}
console.log('\nWins per car: ' + CARS.map((c) => `${c.name} ${wins.get(c.name) ?? 0}`).join(', '));
const dominant = [...wins.values()].some((w) => w === trackNames.length) && trackNames.length > 1;
console.log(`Worst spread: ${(worstSpread * 100).toFixed(1)}% (target <= 4%)  Dominant car: ${dominant ? 'YES (bad)' : 'none'}`);

// ---- Damage handling: each destroyed part must cost real lap time (AI also slows for it), and a broken front wing
// must reduce how hard the car can turn at a fixed speed (understeer).
{
  console.log('\n=== Damage effects (solo AI lap, Nova; 1 lap so no pit stop) ===');
  const cases: [string, number[]][] = [['none', [0, 0, 0, 0]], ['front wing', [1, 0, 0, 0]], ['sidepods', [0, 0.5, 0.5, 0]], ['rear wing', [0, 0, 0, 1]]];
  for (const tid of ['aurora', 'skyline']) {
    const tdef = TRACKS.find((t) => t.id === tid)!;
    const path = new TrackPath(tdef);
    const line = new RacingLine(path);
    const times: string[] = [];
    let base = 0;
    for (const [name, parts] of cases) {
      const race = new Race(path, { mode: 'sim', laps: 1, cars: [CARS[1]], playerIndex: -1, difficulty: SIM_DIFFICULTY, seed: 3, instantStart: true }, line);
      race.cars[0].parts.set(parts);
      while (race.finishedCount < 1 && race.time < 300) race.step();
      const t = race.finishTime[0];
      if (name === 'none') base = t;
      if (name !== 'none' && !(t > base + 0.3)) problems++;
      times.push(`${name} ${formatTime(t)}${name === 'none' ? '' : ` (+${(t - base).toFixed(2)} s)`}`);
    }
    console.log(`${tdef.name.padEnd(22)} ${times.join('   ')}`);
  }
  // Fixed-speed full-lock turn on a straight-ish spot: yaw rate after 1 s.
  const tdef = TRACKS.find((t) => t.id === 'skyline')!;
  const path = new TrackPath(tdef);
  const yaw = (parts: number[]): number => {
    const c = new CarSim(CARS[1], 0);
    c.place(path, 10, 0);
    c.parts.set(parts);
    const inp = makeInput();
    inp.steer = 1;
    let peak = 0;
    for (let k = 0; k < 120; k++) {
      // hold 55 m/s
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
      c.vx = fx * 55; c.vz = fz * 55;
      c.step(PHYS_DT, inp, path);
      peak = Math.max(peak, Math.abs(c.yawRate));
    }
    return peak;
  };
  const y0 = yaw([0, 0, 0, 0]), yf = yaw([1, 0, 0, 0]), yr = yaw([0, 0, 0, 1]);
  console.log(`Full lock at 55 m/s, yaw rate: intact ${y0.toFixed(3)} rad/s, front wing gone ${yf.toFixed(3)} (${((yf / y0 - 1) * 100).toFixed(0)}%), rear wing gone ${yr.toFixed(3)} (${((yr / y0 - 1) * 100).toFixed(0)}%)`);
  if (!(yf < y0 * 0.9) || !(yr < y0 * 0.95)) problems++;
}

// ---- Slipstream and overtake mode must give a real speed gain on a straight (car held on the centre line so only the
// longitudinal physics is measured), starting at 180 km/h on full throttle for 6 s.
{
  console.log('\n=== Slipstream / overtake mode (Nova, 180 km/h, full throttle, 6 s) ===');
  const path = new TrackPath(TRACKS.find((t) => t.id === 'skyline')!);
  const run = (draft: number, overtake: boolean): { v: number; d: number; v25: number } => {
    const c = new CarSim(CARS[1], 0);
    c.place(path, path.wrapS(-400), 0);
    c.frozen = 0;
    const inp = makeInput();
    inp.throttle = 1;
    let sp = 50, dist = 0, v25 = 0;
    for (let k = 0; k < 720; k++) {
      c.draft = draft; c.inDraft = draft > 0.05;
      const h = path.headingAt(c.q.s);
      c.heading = h; c.yawRate = 0; c.vx = Math.sin(h) * sp; c.vz = Math.cos(h) * sp;
      inp.overtake = overtake && k === 0;
      c.step(PHYS_DT, inp, path);
      sp = Math.hypot(c.vx, c.vz);
      dist += sp * PHYS_DT;
      if (k === 299) v25 = sp * 3.6;
    }
    return { v: sp * 3.6, d: dist, v25 };
  };
  const base = run(0, false);
  for (const [name, dr, ot] of [['tow 0.5', 0.5, false], ['tow 0.8', 0.8, false], ['overtake mode', 0, true]] as [string, number, boolean][]) {
    const r = run(dr, ot);
    const ahead = r.d - base.d;
    if (!(ahead > 10)) problems++;
    console.log(`${name.padEnd(14)} after 2.5 s +${(r.v25 - base.v25).toFixed(1)} km/h, after 6 s +${(r.v - base.v).toFixed(1)} km/h and ${ahead.toFixed(1)} m ahead of the same car in clean air`);
  }
}

if (full) {
  console.log('\n=== Full 10-car races (Hard AI, 3 laps, 2 of each car, shuffled grid) ===');
  const fullWins = new Map<string, number>();
  console.log('Track                  Finished  Winner          WinTime    Resets  Impacts  Slowest');
  for (const tdef of TRACKS) {
    if (onlyTrack && tdef.id !== onlyTrack) continue;
    const path = new TrackPath(tdef);
    const line = new RacingLine(path);
    // Two of each car, grid order shuffled per track (no fixed pole advantage).
    const grid = Array.from({ length: 10 }, (_, i) => CARS[i % CARS.length]);
    const rng = new Rng(hashString(tdef.id));
    for (let k = grid.length - 1; k > 0; k--) { const j = rng.int(0, k + 1); [grid[k], grid[j]] = [grid[j], grid[k]]; }
    const race = new Race(path, { mode: 'sim', laps: LAPS, cars: grid, playerIndex: -1, difficulty: DIFFICULTIES.hard, seed: 7, instantStart: true }, line);
    let collisions = 0, carHits = 0, wallHits = 0;
    race.events.onCollision = () => collisions++;
    let otUses = 0, draftSecs = 0;
    race.events.onOvertakeMode = () => otUses++;
    // Count damaging hits (car-car hits come in from Race.collide, wall hits from CarSim) by part.
    const byPart = [0, 0, 0, 0];
    for (const c of race.cars) {
      const orig = c.damage.bind(c);
      c.damage = (amount: number, dx: number, dz: number): number => {
        const k = orig(amount, dx, dz);
        if (k >= 0) { byPart[k]++; if (new Error().stack?.includes('collide')) carHits++; else wallHits++; }
        return k;
      };
    }
    let extensiveSeen = 0;
    const wasExt = new Uint8Array(10);
    while (race.finishedCount < 10 && race.time < MAX_TIME) {
      race.step();
      for (let i = 0; i < 10; i++) if (race.cars[i].draft > 0.1) draftSecs += PHYS_DT;
      for (let i = 0; i < 10; i++) {
        const e = damageExtensive(race.cars[i].parts);
        if (e && !wasExt[i]) extensiveSeen++;
        wasExt[i] = e ? 1 : 0;
      }
    }
    const resets = race.drivers.reduce((a, d) => a + (d?.resets ?? 0), 0);
    const w = race.order[0];
    const slowest = Math.max(...Array.from(race.finishTime).filter((t) => t < Infinity));
    if (race.finishedCount < 10) problems++;
    fullWins.set(race.cars[w].def.name, (fullWins.get(race.cars[w].def.name) ?? 0) + 1);
    const tot = race.cars.map((c) => damageTotal(c.parts));
    const maxT = Math.max(...tot), avgT = tot.reduce((a, b) => a + b, 0) / tot.length;
    console.log(`${tdef.name.padEnd(22)} ${String(race.finishedCount).padStart(5)}/10  ${race.cars[w].def.name.padEnd(15)} ${formatTime(race.finishTime[w]).padEnd(10)} ${String(resets).padStart(6)} ${String(collisions).padStart(8)}  ${formatTime(slowest)}   dmg hits car ${carHits} wall ${wallHits} (F/L/R/Rr ${byPart.join('/')}), end dmg avg ${avgT.toFixed(2)} max ${maxT.toFixed(2)}, extensive ${extensiveSeen}, pit stops ${Array.from(race.pit.stops).reduce((a, b) => a + b, 0)}, AI overtake mode x${otUses}, AI time in a tow ${draftSecs.toFixed(0)} s`);
    if (otUses === 0 || draftSecs < 5) problems++;
  }
  console.log('Race wins per car: ' + CARS.map((c) => `${c.name} ${fullWins.get(c.name) ?? 0}`).join(', '));
}

console.log(`\nSim wall time ${((Date.now() - t0) / 1000).toFixed(1)} s. Problems: ${problems}`);
if (problems) process.exitCode = 1;
