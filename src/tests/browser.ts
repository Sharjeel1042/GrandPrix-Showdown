// npm run browser-test [-- shots|memory|fx|flow|all]
// Serves dist/ locally and drives the built game in headless Chrome (playwright-core, local Chrome).
//  shots : screenshots of the menu, every car in the garage and every track in a race -> test-output/
//  memory: 20 consecutive races (autopilot, fast-forward) checking GPU resources and JS heap stay flat
//  fx    : tyre smoke, skid marks, grass dust, underbody sparks and side mirrors -> test-output/fx-*.png
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { CARS } from '../data/cars';
import { TRACKS } from '../data/tracks';
import { INITIAL_UNLOCKED } from '../data/points';

const mode = process.argv[2] ?? 'all';
const DIST = 'dist';
const OUT = 'test-output';
mkdirSync(OUT, { recursive: true });
if (!existsSync(join(DIST, 'index.html'))) {
  console.error('dist/ missing: run npm run build first');
  process.exit(1);
}

const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  // Block the CrazyGames SDK in tests (simulates "SDK missing"; the game must cope).
  let p = normalize(join(DIST, decodeURIComponent(url.pathname)));
  if (!p.startsWith(normalize(DIST))) { res.statusCode = 403; res.end(); return; }
  if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!existsSync(p)) { res.statusCode = 404; res.end(); return; }
  res.setHeader('Content-Type', types[extname(p)] ?? 'application/octet-stream');
  res.end(readFileSync(p));
});
await new Promise<void>((r) => server.listen(4319, r));
const base = 'http://localhost:4319/';

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('crazygames') && !m.text().includes('ERR_FAILED')) errors.push(m.text()); });
// Block the external SDK script so tests are deterministic (exercises the "SDK missing" path).
await page.route('https://sdk.crazygames.com/**', (r) => r.abort());

async function boot(query: string): Promise<void> {
  await page.goto(base + '?' + query);
  await page.waitForFunction(() => !!(window as unknown as { __gp?: unknown }).__gp, null, { timeout: 30000 });
  await page.waitForTimeout(500);
}

const gp = <T>(fn: string): Promise<T> => page.evaluate(`(() => { const g = window.__gp; return ${fn}; })()`) as Promise<T>;

async function waitState(state: string, timeout = 60000): Promise<void> {
  await page.waitForFunction((s) => (window as unknown as { __gp: { state: string } }).__gp.state === s, state, { timeout });
}

async function shots(p: Page): Promise<void> {
  await boot('autotest&autopilot');
  await p.waitForTimeout(1200);
  await p.screenshot({ path: `${OUT}/menu.png` });
  // Garage: every car
  await gp('g.menus.garage()');
  for (const c of CARS) {
    await p.click(`[data-car="${c.id}"]`);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${OUT}/garage-${c.id}.png` });
  }
  // Every track: start a race, wait until racing for a few seconds.
  for (const t of TRACKS) {
    await gp(`g.startRace({ mode: 'quick', trackId: '${t.id}', carId: 'viper', laps: 3, difficulty: 'hard' })`);
    await waitState('race');
    await gp('g.setTimeScale(1)');
    // Grid shot during the countdown
    await p.waitForTimeout(2500);
    await p.screenshot({ path: `${OUT}/track-${t.id}-grid.png` });
    await gp('g.setTimeScale(4)');
    await p.waitForTimeout(4000);
    await gp('g.setTimeScale(1)');
    await p.waitForTimeout(300);
    await p.screenshot({ path: `${OUT}/track-${t.id}.png` });
    const info = await gp<Record<string, number>>('g.testInfo()');
    console.log(`${t.name.padEnd(22)} draw calls ${info.mainCalls} (+mirrors ${info.calls})  triangles ${info.triangles}  geometries ${info.geometries}  textures ${info.textures}`);
    await gp('g.quitToMenu()');
  }
  // High quality (real-time shadows) + T-cam.
  await gp(`g.applySettings({ quality: 'high', volume: 0.8, muted: false, camera: 'chase', showFps: true, autoAccelerate: false }, false)`);
  await gp(`g.startRace({ mode: 'quick', trackId: 'harbor', carId: 'falcon', laps: 3, difficulty: 'hard' })`);
  await waitState('race');
  await p.waitForFunction(() => (window as unknown as { __gp: { session: { race: { phase: string } } } }).__gp.session?.race.phase === 'racing', null, { timeout: 60000 });
  await gp('g.setTimeScale(3)');
  await p.waitForTimeout(2500);
  await gp('g.setTimeScale(1)');
  await p.screenshot({ path: `${OUT}/quality-high.png` });
  await gp(`(g.rig.mode = 'tcam')`);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/tcam.png` });
  await gp(`(g.rig.mode = 'chase')`);
  await gp('g.quitToMenu()');
  await gp(`g.applySettings({ quality: 'auto', volume: 0.8, muted: false, camera: 'chase', showFps: false, autoAccelerate: false }, false)`);
  // Time trial: record a lap, then the ghost appears on the next lap.
  await gp(`g.startRace({ mode: 'timetrial', trackId: 'labyrinth', carId: 'nova', laps: 999, difficulty: 'hard' })`);
  await waitState('race');
  await gp('g.setTimeScale(30)');
  await p.waitForFunction(() => (window as unknown as { __gp: { session: { race: { lapsDone: Int32Array } } } }).__gp.session.race.lapsDone[0] >= 1, null, { timeout: 120000 });
  await gp('g.setTimeScale(1)');
  await p.waitForTimeout(3000);
  await p.screenshot({ path: `${OUT}/timetrial-ghost.png` });
  const ghostVisible = await gp<boolean>('g.ghostVisual.root.visible');
  console.log(`time trial ghost visible on lap 2: ${ghostVisible ? 'yes (good)' : 'NO'}`);
  await gp('g.quitToMenu()');
}

async function fx(): Promise<void> {
  // Tyre effects: launch wheelspin smoke, handbrake slide marks + smoke, grass dust.
  await boot('autotest');
  await gp(`g.startRace({ mode: 'quick', trackId: 'skyline', carId: 'nova', laps: 3, difficulty: 'easy' })`);
  await waitState('race');
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => (window as unknown as { __gp: { session: { race: { phase: string } } } }).__gp.session?.race.phase === 'racing', null, { timeout: 60000 });
  const simT = (): Promise<number> => gp<number>('g.session.race.time');
  const waitSim = async (dt: number): Promise<void> => {
    const t0 = await simT();
    await page.waitForFunction((t) => (window as unknown as { __gp: { session: { race: { time: number } } } }).__gp.session.race.time > t, t0 + dt, { timeout: 60000 });
  };
  await waitSim(0.5);
  await page.screenshot({ path: `${OUT}/fx-launch.png` });
  const launch = await gp<number>('g.tyreFx.live');
  await waitSim(3);
  // Hard braking (light lock-up marks), then a handbrake flick at speed (slide marks + smoke).
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyS');
  await waitSim(0.8);
  await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyW');
  await waitSim(1.5);
  await page.keyboard.down('Space');
  await page.keyboard.down('KeyD');
  await waitSim(0.35);
  await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyA');
  await waitSim(0.25);
  await page.screenshot({ path: `${OUT}/fx-slide.png` });
  const slideSmoke = await gp<number>('g.tyreFx.live');
  await page.keyboard.up('KeyA');
  await page.keyboard.up('Space');
  await page.keyboard.up('KeyW');
  const marks = await gp<number>('g.tyreFx.skidFilled');
  // Freeze the sim and look back down the track from above the car to see the marks.
  await gp('g.setTimeScale(0)');
  // Camera above the first mark laid, looking along the car's direction of travel.
  await gp(`(() => { const p = g.tyreFx.skidPos; const c = g.session.race.cars[g.session.playerIndex]; const s = Math.sin(c.heading), k = Math.cos(c.heading);
    g.rig.update = () => {}; g.rig.camera.position.set(p[0] - s * 8, p[1] + 6, p[2] - k * 8); g.rig.camera.lookAt(p[0] + s * 12, p[1], p[2] + k * 12); })()`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/fx-marks.png` });
  await gp('delete g.rig.update');
  await gp('g.setTimeScale(1)');
  // Let the chase camera take over again before counting (the overhead shot sees far more of the circuit).
  await page.waitForTimeout(1500);
  const info = await gp<Record<string, number>>('g.testInfo()');
  console.log(`smoke particles after launch: ${launch} ${launch > 0 ? '(good)' : '(NONE)'}`);
  console.log(`smoke particles during slide: ${slideSmoke} ${slideSmoke > 0 ? '(good)' : '(NONE)'}`);
  console.log(`skid mark segments laid: ${marks} ${marks > 0 ? '(good)' : '(NONE)'}`);
  await gp('g.tyreFx.objects.forEach((o) => (o.visible = false))');
  await page.waitForTimeout(300);
  const without = await gp<number>('g.testInfo().mainCalls');
  await gp('g.tyreFx.objects.forEach((o) => (o.visible = true))');
  console.log(`main-view draw calls: ${info.mainCalls} with effects, ${without} without (budget ~30)`);
  await gp('g.quitToMenu()');
  // Underbody sparks + side mirrors: AI-driven player car at night, wait for a shower of sparks.
  await gp('(g.autopilot = true)');
  await gp(`g.startRace({ mode: 'quick', trackId: 'aurora', carId: 'viper', laps: 3, difficulty: 'hard' })`);
  await waitState('race');
  await page.waitForFunction(() => (window as unknown as { __gp: { session: { race: { phase: string } } } }).__gp.session?.race.phase === 'racing', null, { timeout: 60000 });
  await gp('g.setTimeScale(1)');
  let peakSparks = 0;
  for (let k = 0; k < 120 && peakSparks < 25; k++) {
    await page.waitForTimeout(150);
    peakSparks = Math.max(peakSparks, await gp<number>('g.sparks.count'));
  }
  await page.screenshot({ path: `${OUT}/fx-sparks.png` });
  console.log(`underbody sparks seen: ${peakSparks} ${peakSparks > 0 ? '(good)' : '(NONE)'}`);
  const dc = await gp<Record<string, number>>('g.testInfo()');
  const mirrorQuads = await gp<number>('g.mirrors.quads.filter((q) => q.visible).length');
  console.log(`side mirrors visible: ${mirrorQuads}/2 ${mirrorQuads === 2 ? '(good)' : '(BAD)'}; draw calls: main view ${dc.mainCalls}, whole frame incl. mirrors ${dc.calls}`);
  await gp('(g.rig.mode = "tcam")');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/fx-mirrors-tcam.png` });
  await gp('(g.rig.mode = "chase")');
  // Part damage: hits on the nose, the right flank and the tail -> the diagram colours those parts and the race
  // engineer reports each one in turn (queued), then calls the car in once the damage is extensive.
  const PC = 'g.session.race.cars[g.session.playerIndex]';
  const hitFrom = (fwd: number, right: number): string => `(() => { const c = ${PC}, h = c.heading, fx = Math.sin(h), fz = Math.cos(h);
    return c.damage(22, fx * ${fwd} - fz * ${right}, fz * ${fwd} + fx * ${right}); })()`;
  const radioText = (): Promise<string> => page.evaluate(() => document.querySelector('.hud .radio.on .txt')?.textContent ?? '');
  const waitRadio = async (needle: string): Promise<boolean> => page.waitForFunction((n) => (document.querySelector('.hud .radio.on .txt')?.textContent ?? '').toLowerCase().includes(n), needle.toLowerCase(), { timeout: 60000 }).then(() => true, () => false);
  // Separate hits must be further apart (game time) than DAMAGE.hitWindow, or they count as one crash.
  const cool = (): Promise<unknown> => page.waitForFunction(() => { const g = (window as unknown as { __gp: { session: { playerIndex: number; race: { cars: { hitCool: number }[] } } } }).__gp; return g.session.race.cars[g.session.playerIndex].hitCool <= 0; }, null, { timeout: 15000 });
  const partCls = (): Promise<string[]> => page.evaluate(() => Array.from(document.querySelectorAll('.hud .dmg [data-p]')).map((e) => e.getAttribute('class') ?? ''));
  console.log(`damage diagram before: ${(await partCls()).join(' | ')}; health bar present: ${await page.evaluate(() => !!document.querySelector('.hud .health')) ? 'YES (bad)' : 'no (good)'}`);
  const kFront = await gp<number>(hitFrom(1, 0));
  const saidFront = await waitRadio('front wing damage');
  await page.screenshot({ path: `${OUT}/fx-radio.png` });
  await cool();
  const kPod = await gp<number>(hitFrom(0.1, 1));
  const saidPod = await waitRadio('side pods');
  await cool();
  await gp(hitFrom(-1, 0));
  await cool(); // past the one-crash window (game time) so the second rear hit adds
  const kRear = await gp<number>(hitFrom(-1, 0.1));
  const saidRear = await waitRadio('rear wing damage');
  const saidBox = await waitRadio('box, box');
  await page.screenshot({ path: `${OUT}/fx-radio-box.png` });
  const parts = await gp<number[]>(`Array.from(${PC}.parts).map((v) => +v.toFixed(2))`);
  console.log(`hit parts ${kFront}/${kPod}/${kRear} (expect 0/2/3), parts now ${parts.join(', ')}; diagram ${(await partCls()).join(' | ')}`);
  console.log(`engineer: front wing ${saidFront ? 'yes' : 'NO'}, side pods ${saidPod ? 'yes' : 'NO'}, rear wing ${saidRear ? 'yes' : 'NO'}, box call ${saidBox ? 'yes' : 'NO'} ('${(await radioText()).trim()}'); voice ${(await gp<number>('g.testInfo().radioSeconds')).toFixed(2)} s`);
  console.log(`pit hint shown: ${await page.evaluate(() => document.querySelector('.hud .pithint')?.classList.contains('on')) ? 'yes (good)' : 'NO'}`);
  // Pit lane: drop the damaged player car into the lane -> limiter on, auto-park in the team box, service,
  // release, limiter off at the end of the lane.
  await gp('(g.autopilot = false)');
  await gp(`g.startRace({ mode: 'quick', trackId: 'skyline', carId: 'falcon', laps: 3, difficulty: 'easy' })`);
  await waitState('race');
  await page.waitForFunction(() => (window as unknown as { __gp: { session: { race: { phase: string } } } }).__gp.session?.race.phase === 'racing', null, { timeout: 60000 });
  // Overtake mode: V switches it on (HUD badge ACTIVE), then it goes into cooldown.
  const PCo = 'g.session.race.cars[g.session.playerIndex]';
  await page.keyboard.press('KeyV');
  await page.waitForFunction((pc) => (new Function('g', `return ${pc}.overtakeTime > 0`))((window as unknown as { __gp: unknown }).__gp), PCo, { timeout: 15000 }).catch(() => undefined);
  const otOn = await gp<number>(`${PCo}.overtakeTime`);
  await page.waitForTimeout(300);
  const otBadge = await page.evaluate(() => document.querySelector('.hud .ot')?.className ?? '');
  await page.screenshot({ path: `${OUT}/fx-overtake.png` });
  await page.waitForFunction((pc) => (new Function('g', `return ${pc}.overtakeCool > 0`))((window as unknown as { __gp: unknown }).__gp), PCo, { timeout: 30000 }).catch(() => undefined);
  const otCool = await gp<number>(`${PCo}.overtakeCool`);
  console.log(`overtake mode on V: ${otOn > 0 ? 'active (good)' : 'NO'}; HUD badge '${otBadge}'; cooldown after: ${otCool > 0 ? otCool.toFixed(1) + ' s (good)' : 'NO'}`);
  await gp(`(() => { const s = g.session, p = s.path, c = s.race.cars[s.playerIndex];
    c.place(p, p.wrapS(-120), p.pitSide * p.pitLaneLat); c.parts.set([0.5, 0, 0.3, 0.4]); c.frozen = 0; })()`);
  type G = { __gp: { session: { playerIndex: number; race: { pit: { state: Int8Array }; cars: { limiter: boolean; pitTime: number }[] } } } };
  await page.waitForFunction(() => { const g = (window as unknown as G).__gp; return g.session.race.cars[g.session.playerIndex].limiter; }, null, { timeout: 15000 }).catch(() => undefined);
  const limOn = await gp<boolean>('g.session.race.cars[g.session.playerIndex].limiter');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/fx-pitlane.png` });
  await page.waitForFunction(() => { const g = (window as unknown as G).__gp; return g.session.race.cars[g.session.playerIndex].pitTime > 0; }, null, { timeout: 60000 }).catch(() => undefined);
  const serviced = await gp<number>('g.session.race.cars[g.session.playerIndex].pitTime');
  await page.waitForTimeout(400);
  const crew = await gp<number>('g.pitCrew.object.count');
  console.log(`pit crew figures around the car: ${crew} ${crew >= 13 ? '(good)' : '(BAD)'}`);
  await page.screenshot({ path: `${OUT}/fx-pit.png` });
  // Overview of the pit lane from above while the car is in its box.
  await gp('g.setTimeScale(0)');
  await gp(`(() => { const s = g.session, p = s.path, o = { x: 0, y: 0, z: 0 }, t = { x: 0, y: 0, z: 0 };
    p.pointAt(p.wrapS(-110), p.pitSide * (p.halfWidth - 6), o); p.pointAt(p.wrapS(-40), p.pitSide * p.pitBoxLat, t);
    g.rig.update = () => {}; g.rig.camera.position.set(o.x, o.y + 14, o.z); g.rig.camera.lookAt(t.x, t.y, t.z); })()`);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/fx-pitbox.png` });
  await gp('delete g.rig.update');
  await gp('g.setTimeScale(1)');
  await page.waitForFunction(() => { const g = (window as unknown as G).__gp; const s = g.session; return s.race.pit.state[s.playerIndex] === 0 && !s.race.cars[s.playerIndex].limiter; }, null, { timeout: 60000 }).catch(() => undefined);
  const after = await gp<Record<string, number | boolean>>('(() => { const s = g.session, c = s.race.cars[s.playerIndex]; return { damage: Array.from(c.parts).reduce((a, b) => a + b, 0), limiter: c.limiter, state: s.race.pit.state[s.playerIndex] }; })()');
  console.log(`pit lane: limiter on entering ${limOn ? 'yes (good)' : 'NO'}; parked + serviced ${serviced > 0 ? 'yes, ' + serviced.toFixed(1) + ' s (good)' : 'NO'}; after release damage ${after.damage}, limiter ${after.limiter ? 'ON (bad)' : 'off (good)'}, control returned ${after.state === 0 ? 'yes (good)' : 'NO'}`);
  await gp('(g.autopilot = false)');
  await gp('g.quitToMenu()');
  const cleared = await gp<number>('g.tyreFx.skidFilled + g.tyreFx.live + g.sparks.count');
  console.log(`effects cleared after quitting: ${cleared === 0 ? 'yes (good)' : 'NO (' + cleared + ')'}`);
}

async function memory(): Promise<void> {
  await boot('autotest&autopilot');
  const samples: Record<string, number>[] = [];
  for (let i = 0; i < 20; i++) {
    const t = TRACKS[i % TRACKS.length];
    await gp(`g.startRace({ mode: 'quick', trackId: '${t.id}', carId: '${CARS[i % CARS.length].id}', laps: 1, difficulty: 'hard' })`);
    await waitState('race');
    await gp('g.setTimeScale(60)');
    await waitState('results', 120000);
    // Force GC if exposed; otherwise rely on heap trend.
    await page.evaluate(() => (window as unknown as { gc?: () => void }).gc?.());
    const info = await gp<Record<string, number>>('g.testInfo()');
    samples.push(info);
    console.log(`race ${String(i + 1).padStart(2)} ${t.name.padEnd(22)} geometries ${info.geometries}  textures ${info.textures}  programs ${info.programs}  heap ${(info.heap / 1048576).toFixed(1)} MB`);
  }
  // Compare same track at races 1-10 vs 11-20 (same visuals) for leaks.
  const first = samples[9], last = samples[19];
  const geoGrowth = last.geometries - first.geometries;
  const texGrowth = last.textures - first.textures;
  const heapGrowth = (last.heap - first.heap) / 1048576;
  console.log(`\nGrowth race 10 -> 20: geometries ${geoGrowth}, textures ${texGrowth}, heap ${heapGrowth.toFixed(1)} MB`);
  if (geoGrowth > 2 || texGrowth > 2) { console.error('LEAK: GPU resources grow across races'); process.exitCode = 1; }
  if (heapGrowth > 25) { console.error('Possible JS heap leak'); process.exitCode = 1; }
}

// ---------------------------------------------------------------- SDK flow tests with fake SDKs
function fakeSdk(env: 'local' | 'disabled'): string {
  return `
  window.__sdkCalls = [];
  (function () {
    const env = '${env}';
    const guard = (name, fn) => (...a) => { if (env === 'disabled') throw new Error('CrazySDK disabled: ' + name); window.__sdkCalls.push(name); return fn ? fn(...a) : undefined; };
    const store = {};
    window.CrazyGames = { SDK: {
      environment: 'uninitialized',
      init: async () => { window.CrazyGames.SDK.environment = env; },
      game: {
        loadingStart: guard('loadingStart'), loadingStop: guard('loadingStop'),
        gameplayStart: guard('gameplayStart'), gameplayStop: guard('gameplayStop'), happytime: guard('happytime'),
        settings: { muteAudio: false, disableChat: false },
        addSettingsChangeListener: guard('addSettingsChangeListener'),
      },
      ad: { requestAd: guard('requestAd', (type, cb) => { window.__sdkCalls.push('ad:' + type); setTimeout(() => { cb.adStarted(); window.__sdkCalls.push('adStarted'); setTimeout(() => { cb.adFinished(); window.__sdkCalls.push('adFinished'); }, 400); }, 100); }) },
      data: { getItem: guard('data.getItem', (k) => store[k] ?? null), setItem: guard('data.setItem', (k, v) => { store[k] = String(v); }), removeItem: guard('data.removeItem', (k) => { delete store[k]; }), clear: guard('data.clear') },
      user: { systemInfo: { device: { type: 'desktop' } } },
    } };
  })();`;
}

async function flow(): Promise<void> {
  const calls = () => page.evaluate(() => (window as unknown as { __sdkCalls: string[] }).__sdkCalls.slice());
  // 1) local SDK: menu -> quick race via real clicks, keyboard driving, pause/resume.
  await page.unroute('https://sdk.crazygames.com/**');
  await page.route('https://sdk.crazygames.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: fakeSdk('local') }));
  await boot('autotest');
  await page.waitForTimeout(800);
  // Fresh save: Time Trial shows only the unlocked circuits, Quick Race offers all of them.
  await page.click('[data-a="tt"]');
  const ttLocked = await page.locator('.track-card.locked').count();
  await page.click('[data-a="back"]');
  await page.click('[data-a="quick"]');
  const qrLocked = await page.locator('.track-card.locked').count();
  console.log(`locked circuits on a fresh save: time trial ${ttLocked}, quick race ${qrLocked} ${ttLocked === TRACKS.length - INITIAL_UNLOCKED && qrLocked === 0 ? '(good)' : '(UNEXPECTED)'}`);
  await page.click('[data-track="labyrinth"]');
  await page.click('[data-car="nova"]');
  await page.click('[data-a="go"]');
  await waitState('race');
  await page.waitForTimeout(1500);
  let c = await calls();
  const startedEarly = c.includes('gameplayStart');
  console.log(`gameplayStart during countdown: ${startedEarly ? 'YES (bad)' : 'no (good)'}`);
  await page.waitForFunction(() => (window as unknown as { __gp: { session: { race: { phase: string } } } }).__gp.session?.race.phase === 'racing', null, { timeout: 60000 });
  await page.waitForTimeout(200);
  c = await calls();
  console.log(`gameplayStart after lights out: ${c.includes('gameplayStart') ? 'yes (good)' : 'NO (bad)'}`);
  await page.keyboard.down('KeyW');
  const t0 = await gp<number>('g.session.race.time');
  await page.waitForFunction((t) => (window as unknown as { __gp: { session: { race: { time: number } } } }).__gp.session.race.time > t + 3, t0, { timeout: 60000 });
  const speed = await gp<number>('g.session.race.cars[g.session.playerIndex].speedKmh');
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');
  console.log(`player speed after 3 s (sim time) of W: ${speed.toFixed(0)} km/h ${speed > 60 ? '(good)' : '(BAD)'}`);
  await page.screenshot({ path: `${OUT}/flow-racing.png` });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  console.log(`after Esc: state=${await gp<string>('g.state')}, last SDK call=${(await calls()).slice(-1)[0]}`);
  await page.screenshot({ path: `${OUT}/flow-pause.png` });
  await page.click('[data-a="resume"]');
  await page.waitForTimeout(300);
  console.log(`after Resume: state=${await gp<string>('g.state')}, last SDK call=${(await calls()).slice(-1)[0]}`);
  await gp('g.quitToMenu()');

  // 2) Results -> "Race again": midgame ad between races, audio muted during the ad.
  await boot('autotest&autopilot');
  await gp(`g.startRace({ mode: 'quick', trackId: 'redline', carId: 'falcon', laps: 1, difficulty: 'easy' })`);
  await waitState('race');
  await gp('g.setTimeScale(40)');
  await waitState('results', 120000);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/flow-results.png` });
  const before = (await calls()).length;
  await page.click('[data-a="next"]');
  await page.waitForTimeout(250);
  console.log(`during ad: state=${await gp<string>('g.state')}`);
  await waitState('race', 20000);
  const adCalls = (await calls()).slice(before);
  console.log(`SDK calls around the ad: ${adCalls.join(', ')}`);
  await gp('g.quitToMenu()');

  // 3) Championship round + standings via autopilot.
  await gp(`g.menus.championship()`);
  await page.click('[data-a="go"]');
  await waitState('race');
  await gp('g.setTimeScale(60)');
  await waitState('results', 180000);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/flow-champ-results.png` });
  const champ = await page.evaluate(() => localStorage.getItem('gps.save'));
  console.log(`save (localStorage fallback present: ${champ ? 'yes' : 'no'}); SDK data.setItem calls: ${(await calls()).filter((x) => x === 'data.setItem').length}`);
  await gp('g.quitToMenu()');

  // 4) SDK in "disabled" environment (every call throws): game must boot and race.
  await page.unroute('https://sdk.crazygames.com/**');
  await page.route('https://sdk.crazygames.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: fakeSdk('disabled') }));
  await boot('autotest&autopilot');
  await gp(`g.startRace({ mode: 'quick', trackId: 'labyrinth', carId: 'titan', laps: 1, difficulty: 'medium' })`);
  await waitState('race');
  await gp('g.setTimeScale(40)');
  await waitState('results', 120000);
  console.log('disabled-SDK environment: booted, raced and reached results (good)');
  await page.click('[data-a="next"]');
  await waitState('race', 20000);
  console.log('disabled-SDK: next race started without an ad (good)');
  await gp('g.quitToMenu()');

  // 5) Mobile landscape + portrait.
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
  const mp = await ctx.newPage();
  await mp.route('https://sdk.crazygames.com/**', (r) => r.abort());
  await mp.goto(base + '?autotest&autopilot');
  await mp.waitForFunction(() => !!(window as unknown as { __gp?: unknown }).__gp);
  await mp.waitForTimeout(1200);
  await mp.screenshot({ path: `${OUT}/mobile-menu.png` });
  await mp.evaluate(`window.__gp.startRace({ mode: 'quick', trackId: 'harbor', carId: 'specter', laps: 3, difficulty: 'easy' })`);
  await mp.waitForFunction(() => (window as unknown as { __gp: { state: string } }).__gp.state === 'race');
  await mp.waitForTimeout(9000);
  await mp.screenshot({ path: `${OUT}/mobile-race.png` });
  const dpr = await mp.evaluate(`window.__gp.renderer.getPixelRatio()`);
  console.log(`mobile renderer pixel ratio (device 3.0): ${dpr}`);
  await mp.setViewportSize({ width: 390, height: 844 });
  await mp.waitForTimeout(500);
  await mp.screenshot({ path: `${OUT}/mobile-portrait.png` });
  await ctx.close();
}

/** Race weekend (practice -> qualifying -> race, grid by qualifying), lap choices, racing line, engineer finish lines. */
async function weekend(): Promise<void> {
  await boot('autotest&autopilot');
  // Setup screen: lap chips + checkboxes.
  await gp("g.menus.setup('quick')");
  await page.waitForTimeout(400);
  const laps = await page.evaluate(() => Array.from(document.querySelectorAll('[data-laps]')).map((e) => e.textContent?.trim()).join(','));
  const boxes = await page.evaluate(() => document.querySelectorAll('input[type=checkbox][data-weekend], input[type=checkbox][data-line]').length);
  await page.screenshot({ path: `${OUT}/setup-options.png` });
  console.log(`lap choices: ${laps} ${laps === '3,5,7,10,15' ? '(good)' : '(BAD)'}; weekend + racing line checkboxes: ${boxes === 2 ? 'yes (good)' : 'NO'}`);
  await gp("g.menus.setup('quick')");
  await page.check('input[data-line]');
  console.log(`racing line setting saved: ${await gp<boolean>('g.constructor && window.__gp && JSON.parse(localStorage.getItem("gps.save") || "{}").settings?.racingLine') ? 'yes (good)' : 'NO'}`);
  type W = { __gp: { state: string; session: { kind: string } | null } };
  const waitResults = (kind: string) => page.waitForFunction((k) => { const g = (window as unknown as W).__gp; return g.state === 'results' && g.session?.kind === k; }, kind, { timeout: 240000 });
  // Practice (timed, 5 min sim time; autopilot runs it fast).
  await gp("g.beginQuick('viper', 'grunwald', 3, 'easy', true)");
  await waitState('race');
  await page.waitForTimeout(1500);
  const label = await page.evaluate(() => document.querySelector('.hud .lap')?.textContent ?? '');
  const lineOn = await gp<boolean>('g.lineFx.object.visible');
  await page.screenshot({ path: `${OUT}/weekend-practice.png` });
  console.log(`practice HUD: '${label}' ${label.startsWith('PRACTICE') ? '(good)' : '(BAD)'}; dynamic racing line visible: ${lineOn ? 'yes (good)' : 'NO'}`);
  await gp('g.setTimeScale(40)');
  await waitResults('practice');
  const pTitle = await page.evaluate(() => document.querySelector('.screen .title')?.textContent ?? '');
  console.log(`practice ended on time -> classification: '${pTitle}'`);
  await gp('g.nextFromResults()');
  await waitState('race');
  console.log(`next session: ${await gp<string>('g.session.kind')}`);
  await gp('g.setTimeScale(40)');
  await waitResults('qualifying');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/weekend-quali-results.png` });
  const quali = await gp<{ order: string[]; times: number[] }>(`(() => { const s = g.session, o = g.sessionOrder(s); return { order: o.map((i) => s.names[i]), times: o.map((i) => s.race.bestLap[i]) }; })()`);
  const sorted = quali.times.every((t, i) => i === 0 || t >= quali.times[i - 1]);
  console.log(`qualifying order by best lap: ${sorted ? 'yes (good)' : 'NO'} (${quali.order.slice(0, 3).join(', ')}...)`);
  await gp('g.nextFromResults()');
  await waitState('race');
  const grid = await gp<{ kind: string; names: string[]; laps: number }>('({ kind: g.session.kind, names: g.session.names, laps: g.session.race.config.laps })');
  const same = grid.names.join('|') === quali.order.join('|');
  console.log(`race starts (${grid.kind}, ${grid.laps} laps) with the qualifying grid: ${same ? 'yes (good)' : 'NO'}`);
  // Engineer finish line: P1 call.
  await gp('g.onPlayerFinish(g.session, 1)');
  await page.waitForTimeout(500);
  const radio = await page.evaluate(() => document.querySelector('.hud .radio.on .txt')?.textContent ?? '');
  console.log(`P1 engineer line: '${radio}' ${radio.toLowerCase().includes('race win') ? '(good)' : '(BAD)'}; voice ${(await gp<number>('g.testInfo().radioSeconds')).toFixed(2)} s`);
  await page.screenshot({ path: `${OUT}/weekend-p1-radio.png` });
  await gp('g.quitToMenu()');
  // Leave the racing line off so the other tests measure the default view.
  await gp('(g.storage ?? null)');
  await page.evaluate(() => { const g = (window as unknown as { __gp: { menus: { a: { settingsChanged(s: unknown): void }; getSave(): { settings: object } } } }).__gp; g.menus.a.settingsChanged({ ...g.menus.getSave().settings, racingLine: false }); });
}

try {
  if (mode === 'weekend' || mode === 'all') await weekend();
  if (mode === 'shots' || mode === 'all') await shots(page);
  if (mode === 'memory' || mode === 'all') await memory();
  if (mode === 'fx' || mode === 'all') await fx();
  if (mode === 'flow' || mode === 'all') await flow();
} finally {
  if (errors.length) { console.error('\nPage errors:\n' + [...new Set(errors)].slice(0, 20).join('\n')); process.exitCode = 1; }
  await browser.close();
  server.close();
}
