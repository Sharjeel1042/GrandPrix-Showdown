// Game orchestrator: renderer, scenes, fixed-step race simulation with interpolated rendering,
// modes (quick race, championship, time trial), menus/HUD, audio, ads, saves and quality scaling.
import {
  ACESFilmicToneMapping, BufferGeometry, CanvasTexture, Color, DirectionalLight, Euler, Fog, HemisphereLight,
  InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Quaternion, Scene, SRGBColorSpace,
  Mesh, PMREMGenerator, Vector3, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { audio } from '../audio/AudioEngine';
import { voiceUrl } from '../audio/voices';
import { AIDriver } from '../ai/AIDriver';
import { clamp, formatTime, hashString, Rng, wrapAngle } from '../core/math';
import { disposeObject } from '../core/dispose';
import { StateMachine } from '../core/StateMachine';
import { CARS, getCar, OVERTAKE, type CarDef } from '../data/cars';
import { DAMAGE, PART, RADIO, damageExtensive } from '../data/damage';
import { DIFFICULTIES, type DifficultyId } from '../data/difficulty';
import { pointsFor } from '../data/points';
import { WEEKEND } from '../data/weekend';
import { LIGHTING, THEMES } from '../data/themes';
import { getTrack, trackIndex, TRACKS, type TrackDef } from '../data/tracks';
import { crazy } from '../platform/crazy';
import { storage, type ChampState, type Settings } from '../platform/storage';
import { PHYS_DT, Race, RESET_PENALTY, type RaceMode } from '../race/Race';
import { Minimap, trackThumbnail } from '../track/Minimap';
import { RacingLine } from '../track/RacingLine';
import { buildScenery, setSceneryDensity, type SceneryResult } from '../track/Scenery';
import { Sky } from '../track/Sky';
import { buildTrack, type TrackVisual } from '../track/TrackBuilder';
import { makeQueryResult, TrackPath } from '../track/TrackPath';
import { GaragePreview } from '../ui/GaragePreview';
import { HUD, makeHudData } from '../ui/HUD';
import { Menus, type ResultRow } from '../ui/Menus';
import { buildBodyGeometry, buildCarVisual, carMaterial, buildWheelGeometry, WHEEL_RADIUS, WHEELS, type CarVisual } from '../vehicle/CarModel';
import { CameraRig } from './CameraRig';
import { GhostPlayer, GhostRecorder } from './Ghost';
import { Input } from './Input';
import { Level, Quality } from './Quality';
import { Mirrors } from './Mirrors';
import { Sparks } from './Sparks';
import { PitCrew } from './PitCrew';
import { RacingLineFX } from './RacingLineFX';
import { TyreFX, type TyreFXCar } from './TyreFX';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CAR_LOD_DISTANCE, RACING_LINE } from '../data/effects';
import { OPP_SOUND } from '../data/sound';

type GameState = 'menu' | 'loading' | 'race' | 'paused' | 'results' | 'ad';

const MAX_CARS = 10;
const PLAYER_GRID_SLOT = 5;
const DRIVER_NAMES = ['Dax Rourke', 'Mila Kovar', 'Theo Laurent', 'Ines Varga', 'Kai Odums', 'Rhea Castell', 'Jonas Prell', 'Nadia Ferreux', 'Oskar Lind', 'Tavi Mercer', 'Sol Arventi', 'Juno Halberg'];
const css = (n: number) => '#' + n.toString(16).padStart(6, '0');
/** m:ss for the session clock. */
const formatClock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** Kind of session: a race, or a timed practice / qualifying session of a race weekend. */
export type SessionKind = 'race' | 'practice' | 'qualifying';

/** A race weekend in progress: everything needed to run the next session. */
interface WeekendPlan {
  mode: RaceMode;
  trackId: string;
  carId: string;
  laps: number;
  difficulty: DifficultyId;
  /** Grid for practice / qualifying (and the race until qualifying reorders it). */
  grid: string[];
  names: string[];
  playerSlot: number;
  /** Championship slot per grid slot (championship only). */
  champSlots: number[];
}

interface StartOpts {
  mode: RaceMode; trackId: string; carId: string; laps: number; difficulty: DifficultyId;
  grid?: string[]; names?: string[]; playerSlot?: number;
  kind?: SessionKind; weekend?: WeekendPlan;
}

interface Session {
  mode: RaceMode;
  kind: SessionKind;
  weekend: WeekendPlan | null;
  /** Player car's speed profile on the racing line (for the dynamic racing line). */
  lineProfile: Float32Array;
  /** Timed session: chequered flag shown (time is up; the lap in progress may be completed). */
  flag: boolean;
  track: TrackDef;
  path: TrackPath;
  line: RacingLine;
  race: Race;
  names: string[];
  carIds: string[];
  difficulty: DifficultyId;
  playerIndex: number;
  gridWait: number;
  playerFinished: boolean;
  finishDelay: number;
  recordThisRace: boolean;
  ghostRec: GhostRecorder | null;
  ghost: GhostPlayer | null;
  colors: string[];
  wheelSpin: Float32Array;
  hudAcc: number;
  kerbAcc: number;
  lastLapNotified: number;
  /** Engineer lines already given this stint (bits RADIO_*; cleared by a pit-box repair). */
  radioSaid: number;
  /** Lines waiting to be played (RADIO_* ids) and seconds until the radio is free. */
  radioQueue: number[];
  radioBusy: number;
}

/** Engineer radio lines (index = RADIO_* id, also its bit in Session.radioSaid). */
const RADIO_FRONT = 0, RADIO_PODS = 1, RADIO_REAR = 2, RADIO_BOX = 3;
const RADIO_FINISH = {
  win: { text: RADIO.winText, voice: RADIO.winVoice },
  podium: { text: RADIO.podiumText, voice: RADIO.podiumVoice },
  champ: { text: RADIO.champText, voice: RADIO.champVoice },
} as const;
const RADIO_LINES = [
  { text: RADIO.frontText, voice: RADIO.frontVoice },
  { text: RADIO.podText, voice: RADIO.podVoice },
  { text: RADIO.rearText, voice: RADIO.rearVoice },
  { text: RADIO.boxText, voice: RADIO.boxVoice },
] as const;

export interface GameOptions {
  canvas: HTMLCanvasElement;
  uiRoot: HTMLElement;
  /** Test hook: player car is driven by the AI and the sim runs faster. */
  autopilot?: boolean;
}

export class Game {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly rig: CameraRig;
  readonly input = new Input();
  readonly quality = new Quality();
  readonly menus: Menus;
  private readonly sky = new Sky();
  /** Scratch for the opponent engine voices (nearest AI cars). */
  private readonly opp = {
    idx: new Int32Array(OPP_SOUND.voices), dist: new Float32Array(OPP_SOUND.voices), rpm: new Float32Array(OPP_SOUND.voices),
    throttle: new Float32Array(OPP_SOUND.voices), pan: new Float32Array(OPP_SOUND.voices), closing: new Float32Array(OPP_SOUND.voices),
  };
  private pmrem: PMREMGenerator | null = null;
  private envRT: WebGLRenderTarget | null = null;
  private readonly hemi = new HemisphereLight(0xffffff, 0x444444, 1);
  private readonly sun = new DirectionalLight(0xffffff, 2);
  private readonly garage: GaragePreview;
  private readonly uiRoot: HTMLElement;
  private readonly fsm = new StateMachine<GameState>('menu');
  private hud: HUD | null = null;
  private minimap: Minimap | null = null;
  private readonly hudData = makeHudData();
  private readonly pathCache = new Map<string, { path: TrackPath; line: RacingLine }>();
  private readonly thumbCache = new Map<string, string>();
  private trackVisual: TrackVisual | null = null;
  private scenery: SceneryResult | null = null;
  private visualTrackId = '';
  private readonly bodyGeos = new Map<string, BufferGeometry>();
  private readonly bodyGeosLow = new Map<string, BufferGeometry>();
  private readonly wheelGeo: BufferGeometry;
  private readonly carSlots: CarVisual[] = [];
  private readonly slotCar: string[] = [];
  private readonly wheels: InstancedMesh;
  private readonly blobs: InstancedMesh;
  private ghostVisual: CarVisual;
  private readonly tyreFx = new TyreFX(MAX_CARS);
  private readonly sparks = new Sparks(MAX_CARS);
  /** Team pit crews around a car in its box (one InstancedMesh). */
  private readonly pitCrew = new PitCrew(CARS.length);
  /** Dynamic racing line (setting). */
  private readonly lineFx = new RacingLineFX();
  /** Damage-aware corner speed of the player's car (bound once: no per-frame closures). */
  private readonly playerCornerMul = (v: number): number => {
    const s = this.session;
    return s ? s.race.cars[s.playerIndex].cornerSpeedMul(v) : 1;
  };
  private readonly mirrors = new Mirrors();
  private mirrorLayoutT = 0;
  /** Draw calls of the main view only (the per-frame total also includes mirror passes). */
  private mainCalls = 0;
  /** Length (s) of the last team-radio voice line played; 0 = subtitle only (tests). */
  private lastRadioSeconds = 0;
  private fxCars: TyreFXCar[] = [];
  private session: Session | null = null;
  private acc = 0;
  private lastT = 0;
  private time = 0;
  private timeScale = 1;
  private autopilot: boolean;
  private touchUI: HTMLElement | null = null;
  private isMobile = false;
  /** Races completed since boot (tests). */
  racesCompleted = 0;
  // scratch (no per-frame allocations)
  private readonly m4 = new Matrix4();
  private readonly m4b = new Matrix4();
  private readonly q4 = new Quaternion();
  private readonly e3 = new Euler(0, 0, 0, 'YXZ');
  private readonly v3 = new Vector3();
  private readonly s3 = new Vector3();
  private readonly xs = new Float32Array(MAX_CARS);
  private readonly zs = new Float32Array(MAX_CARS);

  constructor(opts: GameOptions) {
    this.uiRoot = opts.uiRoot;
    this.autopilot = !!opts.autopilot;
    this.isMobile = crazy.isMobile();
    const lowEnd = this.isMobile || (navigator.hardwareConcurrency ?? 8) <= 4;
    this.renderer = new WebGLRenderer({ canvas: opts.canvas, antialias: !lowEnd, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.rig = new CameraRig(1);

    const save = storage.data;
    this.applySettings(save.settings, true);

    // World scene
    this.scene.add(this.hemi, this.sun, this.sun.target, this.sky.mesh);
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 300;
    this.sun.shadow.bias = -0.0005;

    // Cars: 10 slots + ghost, wheels and blob shadows instanced for the whole grid.
    this.wheelGeo = buildWheelGeometry();
    for (let i = 0; i < MAX_CARS; i++) {
      const v = buildCarVisual(CARS[i % CARS.length], this.bodyGeo(CARS[i % CARS.length].id));
      v.root.rotation.order = 'YXZ';
      v.root.visible = false;
      this.scene.add(v.root);
      this.carSlots.push(v);
      this.slotCar.push(CARS[i % CARS.length].id);
    }
    this.ghostVisual = buildCarVisual(CARS[0], this.bodyGeo(CARS[0].id));
    this.ghostVisual.material.transparent = true;
    this.ghostVisual.material.opacity = 0.35;
    this.ghostVisual.material.depthWrite = false;
    this.ghostVisual.root.rotation.order = 'YXZ';
    this.ghostVisual.root.visible = false;
    this.scene.add(this.ghostVisual.root);
    this.wheels = new InstancedMesh(this.wheelGeo, carMaterial(), MAX_CARS * 4);
    this.wheels.frustumCulled = false;
    this.wheels.count = 0;
    this.wheels.castShadow = true;
    this.scene.add(this.wheels);
    this.blobs = new InstancedMesh(new PlaneGeometry(2.6, 5.8).rotateX(-Math.PI / 2), new MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.75 }), MAX_CARS + 1);
    this.blobs.frustumCulled = false;
    this.blobs.count = 0;
    this.blobs.renderOrder = 1;
    this.scene.add(this.blobs);
    this.pitCrew.setTeams(CARS.map((c) => c.colors));
    this.scene.add(...this.tyreFx.objects, this.sparks.object, this.pitCrew.object, this.lineFx.object);
    // Several render passes per frame (main view + mirrors): count draw calls per frame, not per pass.
    this.renderer.info.autoReset = false;

    this.garage = new GaragePreview((id) => this.bodyGeo(id), this.wheelGeo);
    // Studio reflections for the garage car.
    this.pmrem ??= new PMREMGenerator(this.renderer);
    this.garage.scene.environment = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.garage.scene.environmentIntensity = 0.45;

    this.menus = new Menus(this.uiRoot, {
      click: () => { audio.unlock(); audio.click(); },
      previewCar: (id) => this.garage.setCar(id),
      startQuick: (car, track, laps, diff, weekend) => {
        storage.data.car = car; storage.data.laps = laps; storage.data.difficulty = diff; storage.data.weekend = weekend; storage.save();
        this.beginQuick(car, track, laps, diff, weekend);
      },
      endSession: () => this.endTimedSession(),
      startTimeTrial: (car, track) => {
        storage.data.car = car; storage.save();
        this.startRace({ mode: 'timetrial', trackId: track, carId: car, laps: 999, difficulty: 'hard' });
      },
      startChampionship: (car, diff, laps, weekend) => {
        storage.data.laps = laps; storage.data.weekend = weekend;
        this.newChampionship(car, diff, laps, weekend);
      },
      continueChampionship: () => this.startChampionshipRound(),
      abandonChampionship: () => { storage.data.champ = null; storage.save(); },
      selectCar: (id) => { storage.data.car = id; storage.save(); },
      settingsChanged: (s) => { storage.data.settings = s; storage.save(); this.applySettings(s, false); },
      resetProgress: () => storage.resetAll(),
      resume: () => this.resume(),
      restart: () => this.restartFromPause(),
      quit: () => this.quitToMenu(),
      next: () => void this.nextFromResults(),
      thumbnail: (id) => this.thumbnail(id),
      trackRecord: (t, c) => storage.record(t, c),
    }, () => storage.data);
    this.menus.touch = this.isMobile;

    if (this.isMobile) document.getElementById('app')!.classList.add('mobile');
    window.addEventListener('pointerdown', (e) => {
      audio.unlock();
      if (e.pointerType === 'touch' && !this.isMobile) {
        this.isMobile = true;
        this.menus.touch = true;
        document.getElementById('app')!.classList.add('mobile');
        if (this.session && !this.touchUI) this.showTouch(true);
      }
    });
    window.addEventListener('keydown', () => audio.unlock());
    window.addEventListener('touchend', () => audio.unlock());
    document.addEventListener('visibilitychange', () => this.onVisibility());
    crazy.onMuteChange((m) => audio.setMuted('platform', m));
    audio.setMuted('platform', crazy.platformMuted);
    const rot = document.createElement('div');
    rot.className = 'rotate-hint';
    rot.textContent = 'Rotate your device to landscape to race';
    document.getElementById('app')!.appendChild(rot);

    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
    this.resize();
  }

  // ------------------------------------------------------------------ helpers
  private bodyGeo(id: string): BufferGeometry {
    let g = this.bodyGeos.get(id);
    if (!g) { g = buildBodyGeometry(getCar(id)); this.bodyGeos.set(id, g); }
    return g;
  }
  /** Low-detail body for distant cars. */
  private bodyGeoLow(id: string): BufferGeometry {
    let g = this.bodyGeosLow.get(id);
    if (!g) { g = buildBodyGeometry(getCar(id), true); this.bodyGeosLow.set(id, g); }
    return g;
  }


  private pathFor(id: string): { path: TrackPath; line: RacingLine } {
    let p = this.pathCache.get(id);
    if (!p) {
      const path = new TrackPath(getTrack(id));
      p = { path, line: new RacingLine(path) };
      this.pathCache.set(id, p);
    }
    return p;
  }

  private thumbnail(id: string): string {
    let t = this.thumbCache.get(id);
    if (!t) { t = trackThumbnail(this.pathFor(id).path, 120); this.thumbCache.set(id, t); }
    return t;
  }

  get state(): GameState {
    return this.fsm.state;
  }

  private resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(this.quality.pixelRatio());
    this.renderer.setSize(w, h, false);
    this.rig.setAspect(w / Math.max(1, h));
    this.layoutMirrors();
  }

  /** Read the HUD mirror frames (DOM) and size the mirror views to them. Not per frame: resize + every 0.5 s. */
  private layoutMirrors(): void {
    this.mirrorLayoutT = 0.5;
    const on = this.quality.preset.mirrorEvery > 0;
    if (!this.hud || !on) { this.hud?.showMirrors(false); this.mirrors.hide(); return; }
    this.hud.showMirrors(true);
    const [l, r] = this.hud.mirrorRects();
    this.hud.placeRadio(r.bottom + 10);
    this.mirrors.setRects(l, r, this.renderer.getPixelRatio(), window.innerWidth, window.innerHeight);
  }

  private applySettings(s: Settings, initial: boolean): void {
    const prevLevel = this.quality.level;
    if (initial || s.quality !== this.quality.setting) this.quality.setSetting(s.quality);
    audio.setVolume(s.volume);
    audio.setMuted('user', s.muted);
    this.rig.mode = s.camera;
    this.input.autoAccelerate = s.autoAccelerate;
    if (!initial && prevLevel !== this.quality.level) this.applyQuality();
    if (!initial) this.resize();
  }

  private applyQuality(): void {
    const p = this.quality.preset;
    this.sun.castShadow = p.shadows;
    for (const v of this.carSlots) v.body.castShadow = p.shadows;
    this.tyreFx.setBudget(p.smoke);
    this.sparks.setBudget(p.sparks);
    if (this.scenery) setSceneryDensity(this.scenery, p.density);
    const fog = this.scene.fog as Fog | null;
    if (fog && this.session) {
      const l = LIGHTING[this.session.track.timeOfDay];
      fog.far = l.fogFar * p.fogScale / (this.session.track.fog ?? 1);
    }
    this.resize();
  }

  // ------------------------------------------------------------------ main loop
  start(): void {
    this.menus.main();
    this.lastT = performance.now();
    const frame = (t: number) => {
      requestAnimationFrame(frame);
      const dt = Math.min(0.1, (t - this.lastT) / 1000);
      this.lastT = t;
      this.frame(dt);
    };
    requestAnimationFrame(frame);
  }

  private frame(dt: number): void {
    this.time += dt;
    this.renderer.info.reset();
    const st = this.fsm.state;
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    if (!this.session || st === 'menu' || st === 'loading') {
      this.garage.render(this.renderer, dt, aspect, aspect > 1.1);
      return;
    }
    const s = this.session;
    if (st === 'race') {
      this.input.poll(dt, Math.abs(s.race.cars[s.playerIndex].speed));
      this.handleActions();
      if (this.fsm.state !== 'race') { this.render(dt, 1); return; }
      this.acc += dt * this.timeScale;
      let steps = 0;
      const maxSteps = this.timeScale > 1 ? 4000 : 24;
      while (this.acc >= PHYS_DT && steps < maxSteps) {
        this.stepSession(s);
        this.acc -= PHYS_DT;
        steps++;
        if (this.session !== s || this.fsm.state !== 'race') break;
      }
      if (steps >= maxSteps) this.acc = 0;
      if (this.quality.sample(dt)) this.applyQuality();
    } else if (st === 'results' && s) {
      // Keep the world alive behind the results (cars cruise on).
      this.acc += dt;
      while (this.acc >= PHYS_DT) { s.race.step(); this.acc -= PHYS_DT; }
    }
    if (this.session) this.render(dt, this.fsm.state === 'race' || this.fsm.state === 'results' ? this.acc / PHYS_DT : 1);
  }

  private handleActions(): void {
    const s = this.session!;
    if (this.input.take('pause')) { this.pause(); return; }
    if (this.input.take('camera')) {
      this.rig.mode = this.rig.mode === 'chase' ? 'tcam' : 'chase';
      storage.data.settings.camera = this.rig.mode;
      storage.save();
    }
    if (this.input.take('reset') && s.race.phase === 'racing' && !s.playerFinished) {
      const c = s.race.cars[s.playerIndex];
      if (c.frozen <= 0) {
        s.race.resetCar(s.playerIndex);
        this.hud?.message(`Reset +${RESET_PENALTY.toFixed(1)}s`, 1.2);
        const st = s.race.cars[s.playerIndex];
        this.rig.snap(st.x, st.y, st.z, st.heading);
      }
    }
  }

  /** One fixed physics step of the session (player input, race, timers). */
  private stepSession(s: Session): void {
    const race = s.race;
    if (race.phase === 'grid') {
      s.gridWait -= PHYS_DT;
      if (s.gridWait <= 0) race.startCountdown();
    }
    race.step();
    if (race.inputs[s.playerIndex] === this.input.car) this.input.car.ability = this.input.car.overtake = false;
    const pc = race.cars[s.playerIndex];
    if (s.ghostRec && race.phase === 'racing') s.ghostRec.sample(PHYS_DT, pc.x, pc.y, pc.z, pc.heading);
    this.engineerRadio(s);
    if (s.kind !== 'race' && race.phase === 'racing') {
      const left = this.sessionLength(s) - race.time;
      if (left <= 0 && !s.flag) {
        s.flag = true;
        this.hud?.message('CHEQUERED FLAG - finish your lap', 3);
      }
      if (s.flag && left < -WEEKEND.overtimeSeconds) this.showSessionResults();
    }
    if (s.playerFinished) {
      s.finishDelay -= PHYS_DT;
      if (s.finishDelay <= 0) this.showResults();
    }
  }

  /**
   * Race engineer: reports each newly damaged part once per stint, then calls the car in when the damage is
   * extensive. Lines queue and play one at a time; a repair in the pit box clears what was said.
   */
  private engineerRadio(s: Session): void {
    const race = s.race;
    const pc = race.cars[s.playerIndex];
    const parts = pc.parts;
    if (parts[0] + parts[1] + parts[2] + parts[3] === 0) s.radioSaid = 0; // repaired (or no damage yet)
    if (race.phase !== 'racing' || s.playerFinished) { s.radioQueue.length = 0; return; }
    const pitting = race.pit.state[s.playerIndex] !== 0;
    const ask = (bit: number, cond: boolean): void => {
      if (!cond || (s.radioSaid & (1 << bit))) return;
      s.radioSaid |= 1 << bit;
      s.radioQueue.push(bit);
    };
    ask(RADIO_FRONT, parts[PART.front] >= DAMAGE.reportAt);
    ask(RADIO_PODS, parts[PART.podL] >= DAMAGE.reportAt || parts[PART.podR] >= DAMAGE.reportAt);
    ask(RADIO_REAR, parts[PART.rear] >= DAMAGE.reportAt);
    ask(RADIO_BOX, !pitting && damageExtensive(parts));
    if (s.radioBusy > 0) { s.radioBusy -= PHYS_DT; return; }
    // Already in the pit lane: no need to tell them to box.
    while (s.radioQueue.length && pitting && s.radioQueue[0] === RADIO_BOX) s.radioQueue.shift();
    const id = s.radioQueue.shift();
    if (id === undefined) return;
    const line = RADIO_LINES[id];
    const len = audio.radio(voiceUrl(line.voice));
    this.lastRadioSeconds = len;
    const secs = len > 0 ? len + 0.8 : RADIO.subtitleSeconds;
    this.hud?.radio(line.text, secs);
    s.radioBusy = secs + RADIO.gap;
  }

  // ------------------------------------------------------------------ rendering
  private render(dt: number, alpha: number): void {
    const s = this.session!;
    const race = s.race;
    const pi = s.playerIndex;
    const a = clamp(alpha, 0, 1);
    let px = 0, py = 0, pz = 0, ph = 0, ppitch = 0;
    for (let i = 0; i < race.cars.length; i++) {
      const c = race.cars[i];
      const v = this.carSlots[i];
      const x = c.px + (c.x - c.px) * a;
      const y = c.py + (c.y - c.py) * a;
      const z = c.pz + (c.z - c.pz) * a;
      const h = c.pheading + wrapAngle(c.heading - c.pheading) * a;
      const roll = clamp(c.yawRate * Math.abs(c.speed) * 0.0022, -0.07, 0.07) + (c.kerbBump > 0 ? Math.sin(this.time * 70 + i) * 0.012 * c.kerbBump : 0);
      v.root.position.set(x, y + (c.kerbBump > 0 ? Math.abs(Math.sin(this.time * 55 + i)) * 0.03 : 0), z);
      v.root.rotation.set(-c.pitch, h, roll);
      v.root.updateMatrixWorld();
      // Level of detail by distance to the camera (last frame's position is close enough).
      const cp = this.rig.camera.position;
      const far = (x - cp.x) * (x - cp.x) + (z - cp.z) * (z - cp.z) > CAR_LOD_DISTANCE * CAR_LOD_DISTANCE;
      const id = this.slotCar[i];
      if (id) {
        const want = far ? this.bodyGeoLow(id) : this.bodyGeo(id);
        if (v.body.geometry !== want) v.body.geometry = want;
      }
      this.xs[i] = x; this.zs[i] = z;
      const fx = this.fxCars[i];
      fx.x = x; fx.y = y; fx.z = z; fx.heading = h;
      fx.throttle = race.inputs[i].throttle; fx.brake = race.inputs[i].brake; fx.handbrake = race.inputs[i].handbrake;
      if (i === pi) { px = x; py = y; pz = z; ph = h; ppitch = c.pitch; }
      // Ability visuals
      const active = c.abilityActive;
      const eff = c.effect;
      v.flame.visible = active && (eff.accelAdd ?? 0) > 3 && race.inputs[i].throttle > 0;
      if (v.flame.visible) v.flame.scale.set(1, 1, 0.7 + Math.random() * 0.6);
      v.aura.visible = active;
      const ghost = c.ghost;
      if (ghost !== v.material.transparent) {
        v.material.transparent = ghost;
        v.material.opacity = ghost ? 0.4 : 1;
        v.material.depthWrite = !ghost;
        v.material.needsUpdate = true;
      }
      // Wheels
      s.wheelSpin[i] += (c.speed * dt) / WHEEL_RADIUS;
      const steerVis = race.inputs[i].steer * 0.3;
      for (let w = 0; w < 4; w++) {
        const wd = WHEELS[w];
        this.e3.set(s.wheelSpin[i], wd.front ? -steerVis : 0, 0, 'YXZ');
        this.q4.setFromEuler(this.e3);
        this.v3.set(wd.x, WHEEL_RADIUS, wd.z);
        this.s3.set(wd.front ? 0.95 : 1.1, 1, 1);
        this.m4.compose(this.v3, this.q4, this.s3);
        this.m4b.multiplyMatrices(v.root.matrixWorld, this.m4);
        this.wheels.setMatrixAt(i * 4 + w, this.m4b);
      }
      // Blob shadow
      this.e3.set(0, h, 0, 'YXZ');
      this.q4.setFromEuler(this.e3);
      this.v3.set(x, y + 0.04, z);
      this.s3.set(1, 1, 1);
      this.m4.compose(this.v3, this.q4, this.s3);
      this.blobs.setMatrixAt(i, this.m4);
    }
    this.wheels.count = race.cars.length * 4;
    this.wheels.instanceMatrix.needsUpdate = true;
    let blobCount = race.cars.length;
    // Ghost
    const gv = this.ghostVisual;
    if (s.ghost && race.phase === 'racing' && !s.playerFinished) {
      const lapT = race.time - race.lapStart[pi];
      if (s.ghost.at(lapT)) {
        gv.root.visible = true;
        gv.root.position.set(s.ghost.x, s.ghost.y, s.ghost.z);
        gv.root.rotation.set(0, s.ghost.heading, 0);
        this.e3.set(0, s.ghost.heading, 0, 'YXZ');
        this.q4.setFromEuler(this.e3);
        this.v3.set(s.ghost.x, s.ghost.y + 0.04, s.ghost.z);
        this.m4.compose(this.v3, this.q4, this.s3.set(1, 1, 1));
        this.blobs.setMatrixAt(blobCount++, this.m4);
      } else gv.root.visible = false;
    } else gv.root.visible = false;
    this.blobs.count = blobCount;
    this.blobs.instanceMatrix.needsUpdate = true;

    // Camera / sun / sky
    const pc = race.cars[pi];
    const boosting = (pc.abilityActive && (pc.effect.accelAdd ?? 0) > 3) || pc.overtakeTime > 0;
    if (pc.kerbBump > 0) {
      this.rig.addShake(pc.kerbBump * 0.35);
      s.kerbAcc += dt;
      if (s.kerbAcc > 0.09) { s.kerbAcc = 0; audio.kerb(); }
    }
    if (boosting) this.rig.addShake(0.25);
    if (pc.wallImpact > 3) this.rig.addShake(Math.min(1, pc.wallImpact / 12));
    this.rig.update(dt, px, py, pz, ph, ppitch, pc.speed, boosting);
    const cam = this.rig.camera;
    const st = this.fsm.state;
    const fxOn = st === 'race' || st === 'results';
    this.tyreFx.update(dt, this.fxCars, race.cars.length, cam.quaternion, cam.position.x, cam.position.z, fxOn);
    this.sparks.update(dt, this.fxCars, race.cars.length, cam.position, fxOn);
    if (fxOn) this.pitCrew.update(dt, s.path, race.pit, this.fxCars, race.cars.length); else this.pitCrew.hide();
    if (st === 'race' && storage.data.settings.racingLine && !s.playerFinished) {
      this.lineFx.update(dt, s.path, s.line, s.lineProfile, pc.q.s, Math.max(0, pc.speed), this.playerCornerMul);
    } else this.lineFx.hide();
    this.sky.update(this.time, cam.position.x, cam.position.y, cam.position.z);
    if (this.sun.castShadow) {
      const l = LIGHTING[s.track.timeOfDay];
      this.sun.position.set(px + l.sunDir[0] * 120, py + l.sunDir[1] * 120, pz + l.sunDir[2] * 120);
      this.sun.target.position.set(px, py, pz);
      this.sun.target.updateMatrixWorld();
    }
    // Start lights on the gantry
    if (this.trackVisual) {
      const lit = race.phase === 'countdown' ? race.lightsOn : 0;
      for (let k = 0; k < 5; k++) {
        const m = k < lit ? this.trackVisual.lightOn : this.trackVisual.lightOff;
        if (this.trackVisual.lights[k].material !== m) this.trackVisual.lights[k].material = m;
      }
    }

    // Audio
    if (this.fsm.state === 'race') {
      audio.updateCar(pc.rpm, race.inputs[pi].throttle, Math.abs(pc.speed), pc.slip, pc.gear, boosting);
      this.opponentAudio(race, pi, ph);
    }

    // HUD (throttled to ~30 Hz to keep DOM work small)
    if (this.hud) {
      s.hudAcc += dt;
      if (s.hudAcc >= 1 / 30) {
        this.updateHud(s, s.hudAcc);
        s.hudAcc = 0;
      }
      this.minimap?.draw(this.xs.subarray(0, race.cars.length), this.zs.subarray(0, race.cars.length), s.colors, pi, gv.root.visible ? s.ghost!.x : undefined, gv.root.visible ? s.ghost!.z : undefined);
    }
    this.renderer.render(this.scene, cam);
    this.mainCalls = this.renderer.info.render.calls;
    if (this.hud) {
      this.mirrorLayoutT -= dt;
      if (this.mirrorLayoutT <= 0) this.layoutMirrors();
      this.mirrors.render(this.renderer, this.scene, px, py, pz, ph, this.quality.preset.mirrorEvery);
    }
  }

  private updateHud(s: Session, dt: number): void {
    const race = s.race;
    const pi = s.playerIndex;
    const c = race.cars[pi];
    const d = this.hudData;
    d.position = race.position[pi];
    d.total = race.cars.length;
    d.lap = Math.max(1, race.lapsDone[pi] + 1);
    d.laps = s.mode === 'timetrial' ? 0 : race.config.laps;
    d.session = '';
    if (s.kind !== 'race') {
      // Timed session: position by best lap, session clock instead of the lap counter.
      d.position = this.sessionOrder(s).indexOf(pi) + 1;
      const left = Math.max(0, this.sessionLength(s) - race.time);
      d.session = `${s.kind === 'practice' ? 'PRACTICE' : 'QUALIFYING'} ${s.flag ? 'FLAG' : formatClock(left)}`;
    }
    d.lapTime = race.phase === 'racing' && !s.playerFinished ? race.time - race.lapStart[pi] : 0;
    d.bestLap = race.bestLap[pi] < Infinity ? race.bestLap[pi] : 0;
    d.lastLap = race.lastLap[pi];
    d.record = storage.record(s.track.id, c.def.id) ?? 0;
    d.speedKmh = c.speedKmh;
    d.gear = c.gear;
    d.rpm = c.rpm;
    d.energy = c.energy;
    d.abilityState = c.abilityActive ? 2 : c.cooldown > 0 ? 3 : c.energy >= 1 ? 1 : 0;
    d.abilityFrac = c.abilityTime / c.def.ability.duration;
    d.otActive = c.overtakeTime > 0 ? c.overtakeTime / OVERTAKE.duration : 0;
    d.otCool = c.overtakeCool;
    d.wrongWay = race.wrongWay[pi] > 1.2;
    d.draft = c.draft > 0.1;
    d.fps = storage.data.settings.showFps ? this.quality.fps : -1;
    d.parts = c.parts;
    const pitSt = race.pit.state[pi];
    d.pitHint = damageExtensive(c.parts) && pitSt === 0 && !s.playerFinished;
    d.limiter = c.limiter;
    if (c.pitTime > 0) this.hud?.message(`PIT STOP  ${c.pitTime.toFixed(1)}`, 0.3);
    else if (pitSt === 3) this.hud?.message('WAIT - BOX OCCUPIED', 0.3);
    d.delta = NaN;
    if (s.ghost && race.phase === 'racing' && d.lapTime > 0.5) {
      // Ghost delta: elapsed lap time minus the ghost's time at the same lap distance.
      const lapProg = race.progress[pi] - race.lapsDone[pi] * s.path.length;
      const gt = s.ghost.timeAtDistance(lapProg);
      if (!Number.isNaN(gt)) d.delta = d.lapTime - gt;
    }
    this.hud!.update(d, dt);
  }

  /** Feed the nearest AI cars (relative to the player) to the opponent engine voices. No allocations. */
  private opponentAudio(race: Race, pi: number, heading: number): void {
    const pc = race.cars[pi];
    const O = this.opp;
    const nv = OPP_SOUND.voices;
    let n = 0;
    for (let k = 0; k < nv; k++) O.dist[k] = Infinity;
    for (let i = 0; i < race.cars.length; i++) {
      if (i === pi) continue;
      const c = race.cars[i];
      const d = Math.hypot(c.x - pc.x, c.z - pc.z);
      if (d >= O.dist[nv - 1]) continue;
      // Insert sorted into the nv nearest.
      let k = nv - 1;
      while (k > 0 && O.dist[k - 1] > d) { O.dist[k] = O.dist[k - 1]; O.idx[k] = O.idx[k - 1]; k--; }
      O.dist[k] = d; O.idx[k] = i;
      n = Math.min(nv, n + 1);
    }
    // Right of the player's heading = (-cos h, sin h); positive pan = right.
    const rx = -Math.cos(heading), rz = Math.sin(heading);
    for (let k = 0; k < n; k++) {
      const c = race.cars[O.idx[k]];
      const d = Math.max(O.dist[k], 0.5);
      const ux = (c.x - pc.x) / d, uz = (c.z - pc.z) / d;
      O.rpm[k] = c.rpm;
      O.throttle[k] = race.inputs[O.idx[k]].throttle;
      O.pan[k] = ux * rx + uz * rz;
      // Closing speed: relative velocity towards the listener (positive = approaching).
      O.closing[k] = -((c.vx - pc.vx) * ux + (c.vz - pc.vz) * uz);
    }
    audio.updateOpponents(n, O.rpm, O.throttle, O.dist, O.pan, O.closing);
  }

  // ------------------------------------------------------------------ sessions
  private async ensureTrackVisual(def: TrackDef): Promise<void> {
    if (this.visualTrackId === def.id && this.trackVisual) return;
    if (this.trackVisual) {
      disposeObject(this.trackVisual.group);
      this.trackVisual = null;
    }
    if (this.scenery) {
      disposeObject(this.scenery.group);
      this.scenery = null;
    }
    const { path } = this.pathFor(def.id);
    const theme = THEMES[def.theme];
    this.trackVisual = buildTrack(path, theme);
    this.scene.add(this.trackVisual.group);
    this.scenery = buildScenery(path, theme, this.trackVisual, this.quality.preset.density);
    this.scene.add(this.scenery.group);
    this.visualTrackId = def.id;
    // Lighting / fog / sky
    const l = LIGHTING[def.timeOfDay];
    this.hemi.color.setHex(l.hemiSky);
    this.hemi.groundColor.setHex(l.hemiGround);
    this.hemi.intensity = l.hemiIntensity;
    this.sun.color.setHex(l.sun);
    this.sun.intensity = l.sunIntensity;
    this.sun.position.set(l.sunDir[0] * 500, l.sunDir[1] * 500, l.sunDir[2] * 500);
    const fogMul = def.fog ?? 1;
    this.scene.fog = new Fog(l.fog, l.fogNear / fogMul, (l.fogFar * this.quality.preset.fogScale) / fogMul);
    this.scene.background = new Color(l.fog);
    this.sky.apply(l, !!theme.aurora);
    this.buildEnvironment();
  }

  /** Reflections: the track's sky captured once into a prefiltered environment map (PBR cars and road use it). */
  private buildEnvironment(): void {
    this.pmrem ??= new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    envScene.add(new Mesh(this.sky.mesh.geometry, this.sky.mesh.material));
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromScene(envScene, 0, 0.1, 2000);
    this.scene.environment = this.envRT.texture;
  }

  private buildGrid(playerCar: string, seed: number): string[] {
    // 9 AI opponents covering all 5 car types.
    const rng = new Rng(seed);
    const ai: string[] = [];
    for (let k = 0; k < MAX_CARS - 1; k++) ai.push(CARS[k % CARS.length].id);
    for (let k = ai.length - 1; k > 0; k--) { const j = rng.int(0, k + 1); [ai[k], ai[j]] = [ai[j], ai[k]]; }
    const grid = ai.slice(0, PLAYER_GRID_SLOT);
    grid.push(playerCar);
    return grid.concat(ai.slice(PLAYER_GRID_SLOT));
  }

  startRace(opts: StartOpts): void {
    this.fsm.set('loading');
    crazy.gameplayStop();
    this.menus.clear();
    const ls = document.getElementById('loading-screen')!;
    ls.classList.remove('hidden');
    (document.getElementById('loading-text') as HTMLElement).textContent = 'Building circuit…';
    (document.getElementById('loading-fill') as HTMLElement).style.width = '60%';
    crazy.loadingStart();
    setTimeout(() => {
      void this.buildSession(opts).then(() => {
        (document.getElementById('loading-fill') as HTMLElement).style.width = '100%';
        ls.classList.add('hidden');
        crazy.loadingStop();
      });
    }, 30);
  }

  private async buildSession(opts: StartOpts): Promise<void> {
    const kind: SessionKind = opts.kind ?? 'race';
    const timed = kind !== 'race';
    this.endSession();
    const def = getTrack(opts.trackId);
    const { path, line } = this.pathFor(def.id);
    await this.ensureTrackVisual(def);
    const seed = (hashString(def.id) ^ (Date.now() & 0xffff)) >>> 0;
    let carIds: string[];
    let playerIndex: number;
    let names: string[];
    if (opts.mode === 'timetrial') {
      carIds = [opts.carId];
      playerIndex = 0;
      names = ['You'];
    } else if (opts.grid) {
      carIds = opts.grid;
      playerIndex = opts.playerSlot ?? 0;
      names = opts.names!;
    } else {
      carIds = this.buildGrid(opts.carId, seed);
      playerIndex = PLAYER_GRID_SLOT;
      names = carIds.map((_, i) => (i === playerIndex ? 'You' : DRIVER_NAMES[(i + seed) % DRIVER_NAMES.length]));
    }
    const race = new Race(path, {
      mode: opts.mode,
      // Timed sessions have no lap limit; they end on time (see stepSession).
      laps: timed ? 9999 : opts.laps,
      instantStart: timed,
      cars: carIds.map((id) => getCar(id)),
      playerIndex: this.autopilot ? -1 : playerIndex,
      difficulty: DIFFICULTIES[opts.difficulty],
      seed,
    }, line);
    // Race was built with playerIndex -1 under autopilot so the player slot gets an AI driver,
    // but the session still treats that slot as the player for HUD/camera/results.
    if (!this.autopilot) race.inputs[playerIndex] = this.input.car;
    (race as { playerIndex: number }).playerIndex = playerIndex;
    if (timed) {
      // Practice / qualifying: no start lights; the AI leaves one by one to spread out around the lap.
      let k = 0;
      for (let i = 0; i < race.cars.length; i++) if (i !== playerIndex) race.cars[i].frozen = WEEKEND.aiStagger * ++k;
    }
    const s: Session = {
      mode: opts.mode, kind, weekend: opts.weekend ?? null, flag: false,
      lineProfile: line.profile(getCar(carIds[playerIndex]), RACING_LINE.cornerScale), track: def, path, line, race, names, carIds, difficulty: opts.difficulty, playerIndex,
      gridWait: 1.4, playerFinished: false, finishDelay: 2.5, recordThisRace: false,
      ghostRec: opts.mode === 'timetrial' ? new GhostRecorder() : null,
      ghost: opts.mode === 'timetrial' ? this.loadGhost(def.id, path) : null,
      colors: carIds.map((id) => css(getCar(id).colors.primary)),
      wheelSpin: new Float32Array(carIds.length),
      hudAcc: 0,
      kerbAcc: 0,
      lastLapNotified: 0,
      radioSaid: 0,
      radioQueue: [],
      radioBusy: 0,
    };
    this.session = s;
    this.fxCars = race.cars.map((sim) => ({ sim, x: sim.x, y: sim.y, z: sim.z, heading: sim.heading, throttle: 0, brake: 0, handbrake: false }));
    this.tyreFx.reset();
    // Car visuals
    for (let i = 0; i < MAX_CARS; i++) {
      const v = this.carSlots[i];
      if (i < carIds.length) {
        if (this.slotCar[i] !== carIds[i]) {
          v.body.geometry = this.bodyGeo(carIds[i]);
          this.slotCar[i] = carIds[i];
          const auraColor: Record<string, number> = { slipstream: 0x40ff80, nitro: 0xff8a20, shove: 0xff3030, phase: 0x9a7aff, downforce: 0x30b0ff };
          (v.aura.material as MeshBasicMaterial).color.setHex(auraColor[getCar(carIds[i]).ability.kind]);
        }
        v.root.visible = true;
      } else v.root.visible = false;
    }
    if (s.ghost) {
      this.ghostVisual.body.geometry = this.bodyGeo(s.ghost.carId);
    }
    this.applyQuality();
    // HUD
    const pdef = getCar(carIds[playerIndex]);
    this.hud = new HUD(this.uiRoot, pdef.ability.name, this.isMobile ? 'Tap &#9889; to activate' : 'SHIFT to activate', pdef.ability.kind, { name: pdef.name, ...pdef.colors, pitSide: path.pitSide > 0 ? 'right' : 'left' });
    this.minimap = new Minimap(path, this.isMobile ? 120 : 160);
    this.hud.attachMinimap(this.minimap);
    this.sparks.reset();
    this.layoutMirrors();
    for (const line of [...RADIO_LINES, ...Object.values(RADIO_FINISH)]) {
      const url = voiceUrl(line.voice);
      if (url) void audio.preloadVoice(url);
    }
    if (this.isMobile) this.showTouch(true);
    // Events
    race.events = {
      onLight: (n) => { this.hud?.lights(n); audio.light(); },
      onLightsOut: () => {
        this.hud?.lightsOut();
        this.hud?.message('GO!', 1);
        audio.go();
        if (this.fsm.state === 'race') crazy.gameplayStart();
        s.ghostRec?.start();
      },
      onLap: (i, t, n) => this.onLap(s, i, t, n),
      onFinish: (i, pos) => { if (i === playerIndex) this.onPlayerFinish(s, pos); },
      onOvertakeMode: (i) => {
        if (i === playerIndex) {
          audio.whoosh();
          this.hud?.message('OVERTAKE', 0.9);
        }
      },
      onAbility: (i) => {
        if (i === playerIndex) {
          audio.whoosh();
          this.hud?.message(race.cars[i].def.ability.name, 1.2);
        }
      },
      onPit: (i, secs) => {
        if (i !== playerIndex) return;
        if (secs > 0) audio.pitStop(secs);
        else { this.hud?.message('REPAIRED - GO GO GO!', 1.6); audio.go(); }
      },
      onPitLimiter: (i, on) => {
        if (i !== playerIndex) return;
        audio.limiter(on);
        if (!on) this.hud?.message('PIT LIMITER OFF', 1);
      },
      onCollision: (a, b, imp) => { if ((a === playerIndex || b === playerIndex) && imp > 2) { audio.impact(imp); this.rig.addShake(Math.min(0.6, imp / 15)); } },
    };
    const pc = race.cars[playerIndex];
    this.rig.mode = storage.data.settings.camera;
    this.rig.snap(pc.x, pc.y, pc.z, pc.heading);
    this.input.reset();
    this.input.enabled = true;
    this.acc = 0;
    this.timeScale = this.autopilot ? 8 : 1;
    this.quality.resetWindow();
    audio.setEngine(true);
    this.fsm.set('race');
    if (timed) {
      // No start lights in practice / qualifying: the session is live at once.
      this.hud?.lightsOut();
      this.hud?.message(kind === 'practice' ? 'PRACTICE' : 'QUALIFYING', 2);
      crazy.gameplayStart();
    }
  }

  /** Seconds a timed session lasts. */
  private sessionLength(s: Session): number {
    return s.kind === 'practice' ? WEEKEND.practiceSeconds : WEEKEND.qualifyingSeconds;
  }

  /** Classification of a timed session: by best lap; cars without a time keep their grid order at the back. */
  private sessionOrder(s: Session): number[] {
    const race = s.race;
    return race.cars.map((_, i) => i).sort((a, b) => {
      const ta = race.bestLap[a], tb = race.bestLap[b];
      if (ta === tb) return a - b;
      return ta - tb;
    });
  }

  /** End of practice / qualifying: classification by best lap and the way on to the next session. */
  private showSessionResults(): void {
    const s = this.session;
    if (!s || this.fsm.state !== 'race' || s.kind === 'race') return;
    this.fsm.set('results');
    crazy.gameplayStop();
    audio.setEngine(false);
    this.showTouch(false);
    const race = s.race;
    const order = this.sessionOrder(s);
    const best = race.bestLap[order[0]];
    const rows: ResultRow[] = order.map((ci, p) => {
      const t = race.bestLap[ci];
      return {
        position: p + 1, name: s.names[ci], carId: s.carIds[ci], time: t,
        gap: t === Infinity ? 'No time' : p === 0 ? formatTime(t) : `+${(t - best).toFixed(3)}`,
        best: t < Infinity ? t : 0, points: 0, isPlayer: ci === s.playerIndex,
      };
    });
    const playerPos = order.indexOf(s.playerIndex) + 1;
    const quali = s.kind === 'qualifying';
    const title = quali ? (playerPos === 1 ? 'Pole position!' : `You qualified P${playerPos}`) : `Practice: P${playerPos}`;
    const extra = quali
      ? '<div style="font-size:12px;color:#9aa6bd;margin-top:6px">The race grid follows the qualifying times (fastest first).</div>'
      : '<div style="font-size:12px;color:#9aa6bd;margin-top:6px">Next: qualifying. Your best lap there sets your grid position.</div>';
    this.menus.results({
      title, subtitle: `${s.track.name} · ${quali ? 'Qualifying' : 'Practice'} classification`, rows,
      nextLabel: quali ? 'Start the race' : 'Go to qualifying', showNext: true, extraHtml: extra, showPoints: false,
    });
    this.hud?.destroy();
    this.hud = null;
    this.minimap = null;
  }

  /** Next session of a weekend: practice -> qualifying (same grid), qualifying -> race (grid by qualifying times). */
  private nextWeekendSession(s: Session): void {
    const w = s.weekend!;
    if (s.kind === 'practice') {
      this.startRace({ mode: w.mode, trackId: w.trackId, carId: w.carId, laps: w.laps, difficulty: w.difficulty, grid: w.grid, names: w.names, playerSlot: w.playerSlot, kind: 'qualifying', weekend: w });
      return;
    }
    // Qualifying -> race: s.carIds / s.names are in w.grid order; reorder everything by the qualifying times.
    const order = this.sessionOrder(s);
    const raceW: WeekendPlan = {
      ...w,
      grid: order.map((i) => s.carIds[i]),
      names: order.map((i) => s.names[i]),
      playerSlot: order.indexOf(s.playerIndex),
      champSlots: w.champSlots.length ? order.map((i) => w.champSlots[i]) : [],
    };
    if (raceW.champSlots.length) this.champSlots = raceW.champSlots;
    this.startRace({ mode: w.mode, trackId: w.trackId, carId: w.carId, laps: w.laps, difficulty: w.difficulty, grid: raceW.grid, names: raceW.names, playerSlot: raceW.playerSlot, kind: 'race', weekend: raceW });
  }

  /** Pause menu: end practice / qualifying now (classification so far). */
  private endTimedSession(): void {
    const s = this.session;
    if (!s || s.kind === 'race' || this.fsm.state !== 'paused') return;
    this.menus.clear();
    this.fsm.set('race');
    this.showSessionResults();
  }

  private onLap(s: Session, i: number, lapTime: number, lapNumber: number): void {
    if (i !== s.playerIndex) return;
    if (s.kind !== 'race' && s.flag) {
      // Lap completed after the flag: it counts, then the session is over.
      storage.submitLap(s.track.id, s.race.cars[i].def.id, lapTime);
      audio.lap();
      this.showSessionResults();
      return;
    }
    const race = s.race;
    const carId = race.cars[i].def.id;
    const prevRecord = storage.record(s.track.id, carId);
    const isRecord = storage.submitLap(s.track.id, carId, lapTime);
    audio.lap();
    if (s.mode === 'timetrial') {
      const ghostBest = s.ghost?.lapTime ?? Infinity;
      if (s.ghostRec && lapTime < ghostBest) {
        storage.saveGhost(s.track.id, s.ghostRec.encode(carId, lapTime));
        s.ghost = this.loadGhost(s.track.id, s.path);
        if (s.ghost) this.ghostVisual.body.geometry = this.bodyGeo(s.ghost.carId);
      }
      s.ghostRec?.start();
    }
    if (isRecord && prevRecord !== undefined) {
      this.hud?.message(`Track record! ${formatTime(lapTime)}`, 2.5);
      if (!s.recordThisRace) { s.recordThisRace = true; crazy.happytime(); }
    } else if (isRecord) {
      this.hud?.message(`Lap ${lapNumber} · ${formatTime(lapTime)}`, 1.8);
    } else if (s.mode !== 'timetrial' && lapNumber === race.config.laps - 1) {
      this.hud?.message('Final lap', 1.6);
    } else {
      this.hud?.message(formatTime(lapTime), 1.4);
    }
  }

  private onPlayerFinish(s: Session, position: number): void {
    s.playerFinished = true;
    s.finishDelay = 2.5;
    // Hand the car to the AI for a cool-down lap.
    const race = s.race;
    const pi = s.playerIndex;
    if (!race.drivers[pi]) {
      race.drivers[pi] = new AIDriver(race.cars[pi], race.line, DIFFICULTIES.easy, 99);
      race.inputs[pi] = { throttle: 0, brake: 0, steer: 0, handbrake: false, ability: false, overtake: false };
    }
    this.hud?.message(position === 1 ? 'Victory!' : `Finished P${position}`, 2.5);
    if (position === 1) { audio.fanfare(); crazy.happytime(); }
    // Race engineer: the championship call on the final round if this result wins the title, else win / podium.
    const line = this.wonChampionshipNow(s) ? RADIO_FINISH.champ : position === 1 ? RADIO_FINISH.win : position <= 3 ? RADIO_FINISH.podium : null;
    if (line) {
      s.radioQueue.length = 0;
      const len = audio.radio(voiceUrl(line.voice));
      this.lastRadioSeconds = len;
      const secs = len > 0 ? len + 0.8 : RADIO.subtitleSeconds;
      this.hud?.radio(line.text, secs);
      // Keep the HUD (and its subtitle) up until the line is over before showing the results.
      s.finishDelay = Math.max(s.finishDelay, secs + 0.3);
    }
    crazy.gameplayStop();
  }

  /** Final championship round: does the current classification make the player champion? (Ties go to the player.) */
  private wonChampionshipNow(s: Session): boolean {
    const champ = storage.data.champ;
    if (s.mode !== 'championship' || !champ || champ.round !== TRACKS.length - 1) return false;
    const pts = champ.points.slice();
    this.classification(s).forEach((ci, p) => { pts[this.champSlots[ci] ?? ci] += pointsFor(p + 1); });
    return pts.indexOf(Math.max(...pts)) === 0;
  }

  private loadGhost(trackId: string, path: TrackPath): GhostPlayer | null {
    const g = GhostPlayer.decode(storage.loadGhost(trackId));
    if (!g) return null;
    const q = makeQueryResult();
    let hint = -1;
    let lastS = NaN;
    g.buildDistance((x, z, prev) => {
      path.query(x, z, hint, q);
      hint = q.index;
      if (Number.isNaN(lastS)) { lastS = q.s; return path.deltaS(0, q.s); }
      const d = path.deltaS(lastS, q.s);
      lastS = q.s;
      return prev + d;
    });
    return g;
  }

  private classification(s: Session): number[] {
    const race = s.race;
    const idx = race.cars.map((_, i) => i);
    idx.sort((a, b) => race.estimatedTime(a) - race.estimatedTime(b));
    return idx;
  }

  private showResults(): void {
    const s = this.session;
    if (!s || this.fsm.state !== 'race') return;
    this.fsm.set('results');
    crazy.gameplayStop();
    audio.setEngine(false);
    this.showTouch(false);
    const race = s.race;
    const order = this.classification(s);
    const pi = s.playerIndex;
    const playerPos = order.indexOf(pi) + 1;
    const winnerTime = race.estimatedTime(order[0]);
    const rows: ResultRow[] = order.map((ci, p) => {
      const t = race.estimatedTime(ci);
      return {
        position: p + 1, name: s.names[ci], carId: s.carIds[ci], time: t,
        gap: p === 0 ? formatTime(t) : `+${(t - winnerTime).toFixed(3)}${race.finishTime[ci] < Infinity ? '' : '*'}`,
        best: race.bestLap[ci] < Infinity ? race.bestLap[ci] : 0, points: pointsFor(p + 1), isPlayer: ci === pi,
      };
    });
    // Stats + unlocks
    const save = storage.data;
    save.stats.races++;
    if (playerPos === 1) save.stats.wins++;
    if (playerPos <= 3) save.stats.podiums++;
    const ti = trackIndex(s.track.id);
    let unlockedMsg = '';
    // Progression: finishing a race (any position) on an unlocked circuit unlocks the next one (Championship /
    // Time Trial), so circuits are always raced in order. Quick Race offers every circuit, but only races on
    // already-unlocked circuits count (no skipping ahead).
    if (ti < save.unlocked && ti + 1 < TRACKS.length && save.unlocked < ti + 2) {
      save.unlocked = ti + 2;
      const where = s.mode === 'quick' ? ' in Championship &amp; Time Trial' : '';
      unlockedMsg = `<div style="margin-top:10px;color:#ffd21f;font-weight:800">&#128275; New circuit unlocked${where}: ${TRACKS[ti + 1].name}</div>`;
    }
    this.racesCompleted++;
    if (s.mode === 'championship' && save.champ) {
      const champ = save.champ;
      // Every finished round counts and moves the championship on (no podium needed).
      const gained = new Array(champ.points.length).fill(0);
      let extra = unlockedMsg;
      let nextLabel = 'Next round';
      // Race slot -> championship slot mapping (grid order changes every round).
      order.forEach((ci, p) => { const k = this.champSlots[ci] ?? ci; gained[k] = pointsFor(p + 1); champ.points[k] += gained[k]; });
      champ.round++;
      if (champ.round >= TRACKS.length) {
        const best = champ.points.indexOf(Math.max(...champ.points));
        const won = best === 0;
        if (won) { save.stats.champWins++; crazy.happytime(); }
        extra += `<div class="title" style="margin-top:12px">${won ? 'Champion!' : 'Championship complete'}</div>` + this.menus.standingsTable(champ, gained);
        save.champ = null;
        nextLabel = '';
      } else {
        extra += `<div class="subtitle" style="margin-top:12px">Standings after round ${champ.round}</div>` + this.menus.standingsTable(champ, gained);
      }
      storage.save();
      this.menus.results({ title: playerPos === 1 ? 'Victory!' : `You finished P${playerPos}`, subtitle: `${s.track.name} · Round ${ti + 1}/${TRACKS.length}`, rows, nextLabel, showNext: !!nextLabel, extraHtml: extra, showPoints: true });
    } else {
      storage.save();
      this.menus.results({ title: playerPos === 1 ? 'Victory!' : `You finished P${playerPos}`, subtitle: `${s.track.name} · Quick Race · ${DIFFICULTIES[s.difficulty].label}`, rows, nextLabel: s.weekend ? 'New race weekend' : 'Race again', showNext: true, extraHtml: unlockedMsg + '<div style="font-size:11px;color:#9aa6bd;margin-top:6px">* estimated finishing time</div>', showPoints: true });
    }
    this.hud?.destroy();
    this.hud = null;
    this.minimap = null;
  }

  /** "Next race" / "Race again" / "Retry": midgame ad between races, then load. */
  private async nextFromResults(): Promise<void> {
    const s = this.session;
    if (!s) return;
    // Weekend: practice -> qualifying -> race, no ads between sessions of the same weekend.
    if (s.kind !== 'race' && s.weekend) { this.nextWeekendSession(s); return; }
    const mode = s.mode;
    const champ = storage.data.champ;
    if (mode === 'championship' && !champ) { this.quitToMenu(); return; }
    await this.showAd();
    if (mode === 'championship') this.startChampionshipRound();
    else if (mode === 'quick') this.beginQuick(s.carIds[s.playerIndex], s.track.id, s.weekend?.laps ?? s.race.config.laps, s.difficulty, !!s.weekend);
    else this.startRace({ mode, trackId: s.track.id, carId: s.carIds[s.playerIndex], laps: s.race.config.laps, difficulty: s.difficulty });
  }

  /** Quick race, with or without a practice + qualifying weekend first. */
  private beginQuick(car: string, track: string, laps: number, diff: DifficultyId, weekend: boolean): void {
    if (!weekend) { this.startRace({ mode: 'quick', trackId: track, carId: car, laps, difficulty: diff }); return; }
    const seed = (hashString(track) ^ (Date.now() & 0xffff)) >>> 0;
    const grid = this.buildGrid(car, seed);
    const names = grid.map((_, i) => (i === PLAYER_GRID_SLOT ? 'You' : DRIVER_NAMES[(i + seed) % DRIVER_NAMES.length]));
    const w: WeekendPlan = { mode: 'quick', trackId: track, carId: car, laps, difficulty: diff, grid, names, playerSlot: PLAYER_GRID_SLOT, champSlots: [] };
    this.startRace({ ...w, kind: 'practice', weekend: w });
  }

  private async showAd(): Promise<void> {
    this.fsm.set('ad');
    crazy.gameplayStop();
    this.menus.clear();
    await crazy.requestMidgameAd({
      onStart: () => { audio.setMuted('ad', true); this.input.enabled = false; },
      onEnd: () => { audio.setMuted('ad', false); this.input.enabled = true; },
    });
    audio.setMuted('ad', false);
  }

  private newChampionship(car: string, diff: DifficultyId, laps: number, weekend: boolean): void {
    const grid = this.buildGrid(car, Date.now() & 0xffff);
    // Player in slot 0 of the championship arrays; race grid order is rebuilt per round.
    const playerSlotCar = grid.splice(PLAYER_GRID_SLOT, 1)[0];
    const champGrid = [playerSlotCar, ...grid];
    const names = ['You', ...grid.map((_, i) => DRIVER_NAMES[(i * 5 + 3) % DRIVER_NAMES.length])];
    const champ: ChampState = { car, difficulty: diff, round: 0, laps, weekend, grid: champGrid, names, points: new Array(champGrid.length).fill(0) };
    storage.data.champ = champ;
    storage.data.car = car;
    storage.data.difficulty = diff;
    storage.save();
    this.startChampionshipRound();
  }

  private startChampionshipRound(): void {
    const champ = storage.data.champ;
    if (!champ) { this.menus.championship(); return; }
    const track = TRACKS[champ.round];
    // Rounds run in order and each one unlocks the next when it is finished; keep older saves consistent.
    if (champ.round >= storage.data.unlocked) { storage.data.unlocked = champ.round + 1; storage.save(); }
    // Grid: reverse championship order after round 1 (leader starts at the back), player at PLAYER_GRID_SLOT at most.
    const slots = champ.grid.map((_, i) => i);
    if (champ.round > 0) slots.sort((a, b) => champ.points[a] - champ.points[b]);
    else { slots.splice(0, 1); slots.splice(PLAYER_GRID_SLOT, 0, 0); }
    const grid = slots.map((i) => champ.grid[i]);
    const names = slots.map((i) => champ.names[i]);
    const playerSlot = slots.indexOf(0);
    this.champSlots = slots;
    const laps = champ.laps ?? 3;
    if (champ.weekend) {
      const w: WeekendPlan = { mode: 'championship', trackId: track.id, carId: champ.car, laps, difficulty: champ.difficulty, grid, names, playerSlot, champSlots: slots };
      this.startRace({ ...w, kind: 'practice', weekend: w });
      return;
    }
    this.startRace({ mode: 'championship', trackId: track.id, carId: champ.car, laps, difficulty: champ.difficulty, grid, names, playerSlot });
  }

  private champSlots: number[] = [];

  // ------------------------------------------------------------------ pause / menus
  pause(): void {
    if (this.fsm.state !== 'race') return;
    this.fsm.set('paused');
    crazy.gameplayStop();
    audio.setEngine(false);
    this.input.reset();
    const sk = this.session?.kind;
    this.menus.pause(sk === 'practice' ? 'Practice' : sk === 'qualifying' ? 'Qualifying' : '');
  }

  private resume(): void {
    if (this.fsm.state !== 'paused' || !this.session) return;
    this.menus.clear();
    this.input.reset();
    this.lastT = performance.now();
    this.acc = 0;
    this.fsm.set('race');
    audio.setEngine(true);
    if (this.session.race.phase === 'racing' && !this.session.playerFinished) crazy.gameplayStart();
  }

  private restartFromPause(): void {
    const s = this.session;
    if (!s) return;
    // Restart the current session of a weekend (practice / qualifying / race with the qualifying grid).
    if (s.weekend) {
      const w = s.weekend;
      this.startRace({ mode: w.mode, trackId: w.trackId, carId: w.carId, laps: w.laps, difficulty: w.difficulty, grid: w.grid, names: w.names, playerSlot: w.playerSlot, kind: s.kind, weekend: w });
      return;
    }
    if (s.mode === 'championship') this.startChampionshipRound();
    else this.startRace({ mode: s.mode, trackId: s.track.id, carId: s.carIds[s.playerIndex], laps: s.race.config.laps, difficulty: s.difficulty });
  }

  quitToMenu(): void {
    this.endSession();
    crazy.gameplayStop();
    audio.setEngine(false);
    this.fsm.set('menu');
    this.menus.main();
  }

  private endSession(): void {
    if (!this.session) return;
    this.session.race.dispose();
    this.session = null;
    this.hud?.destroy();
    this.hud = null;
    this.minimap = null;
    this.showTouch(false);
    for (const v of this.carSlots) v.root.visible = false;
    this.ghostVisual.root.visible = false;
    this.wheels.count = 0;
    this.blobs.count = 0;
    this.tyreFx.reset();
    this.sparks.reset();
    this.mirrors.hide();
    this.fxCars = [];
  }

  private showTouch(on: boolean): void {
    if (on && !this.touchUI) {
      this.touchUI = this.input.buildTouchControls(this.uiRoot);
      this.input.touchEnabled = true;
    } else if (!on && this.touchUI) {
      this.touchUI.remove();
      this.touchUI = null;
      this.input.touchEnabled = false;
    }
  }

  private onVisibility(): void {
    const hidden = document.hidden;
    audio.setMuted('hidden', hidden);
    if (hidden) {
      if (this.fsm.state === 'race') this.pause();
      crazy.gameplayStop();
    }
  }

  // ------------------------------------------------------------------ test hooks
  /** Used by the browser test (?autotest): run a race to completion quickly. */
  testInfo(): Record<string, unknown> {
    const info = this.renderer.info;
    return {
      state: this.fsm.state,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
      calls: info.render.calls,
      mainCalls: this.mainCalls,
      radioSeconds: this.lastRadioSeconds,
      triangles: info.render.triangles,
      heap: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0,
      racesCompleted: this.racesCompleted,
      quality: this.quality.level,
      fps: this.quality.fps,
    };
  }

  setTimeScale(s: number): void {
    this.timeScale = s;
  }

  get qualityLevel(): Level {
    return this.quality.level;
  }

  /** Expose next/quit for tests without clicking. */
  testNext(): Promise<void> {
    return this.nextFromResults();
  }
}

function blobTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(16, 32, 2, 16, 32, 30);
  grad.addColorStop(0, 'rgba(0,0,0,0.75)');
  grad.addColorStop(0.6, 'rgba(0,0,0,0.35)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.save();
  g.scale(1, 2);
  g.fillRect(0, 0, 32, 32);
  g.restore();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export { type CarDef };
