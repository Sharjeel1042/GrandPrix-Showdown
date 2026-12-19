// Diagnostic: per-car breakdown of a full 10-car race on one track.
import { CARS } from '../data/cars';
import { DIFFICULTIES } from '../data/difficulty';
import { getTrack } from '../data/tracks';
import { formatTime } from '../core/math';
import { Race } from '../race/Race';
import { TrackPath } from '../track/TrackPath';

const id = process.argv[2] ?? 'thunder';
const diff = (process.argv[3] ?? 'hard') as 'easy' | 'medium' | 'hard';
const path = new TrackPath(getTrack(id));
const grid = Array.from({ length: 10 }, (_, i) => CARS[i % CARS.length]);
const race = new Race(path, { mode: 'sim', laps: 3, cars: grid, playerIndex: -1, difficulty: DIFFICULTIES[diff], seed: 7, instantStart: true });
const contacts = new Array(10).fill(0);
const spins = new Array(10).fill(0);
race.events.onCollision = (a, b) => { contacts[a]++; contacts[b]++; };
const wasSpin = new Array(10).fill(false);
while (race.finishedCount < 10 && race.time < 900) {
  race.step();
  race.cars.forEach((c, i) => { const s = c.spinTimer > 0; if (s && !wasSpin[i]) spins[i]++; wasSpin[i] = s; });
}
for (const i of race.order) {
  const c = race.cars[i];
  console.log(`${c.def.name.padEnd(14)} fin ${formatTime(race.finishTime[i])} best ${formatTime(race.bestLap[i])} laps ${race.lapTimes[i].map((t) => t.toFixed(1)).join(' ')} contacts ${contacts[i]} spins ${spins[i]} offroad ${race.offroadTime[i].toFixed(1)} resets ${race.drivers[i]?.resets} abil ${c.abilityUses}`);
}
