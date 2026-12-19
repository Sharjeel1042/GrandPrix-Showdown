// DOM menus: main, race setup (quick race / time trial), garage, championship hub, settings, pause,
// results (podium + table). Pure view code: all decisions go through the MenuActions callbacks.
import { CARS, getCar, statBars, type CarDef } from '../data/cars';
import { DIFFICULTIES, type DifficultyId } from '../data/difficulty';
import { TRACKS, type TrackDef } from '../data/tracks';
import { formatTime } from '../core/math';
import { LAP_OPTIONS, WEEKEND } from '../data/weekend';
import type { ChampState, SaveData, Settings } from '../platform/storage';

export interface ResultRow {
  position: number;
  name: string;
  carId: string;
  time: number; // finish or estimated
  gap: string;
  best: number;
  points: number;
  isPlayer: boolean;
}

export interface MenuActions {
  click(): void;
  previewCar(id: string): void;
  startQuick(car: string, track: string, laps: number, diff: DifficultyId, weekend: boolean): void;
  startTimeTrial(car: string, track: string): void;
  startChampionship(car: string, diff: DifficultyId, laps: number, weekend: boolean): void;
  /** End the current practice / qualifying session (pause menu). */
  endSession(): void;
  continueChampionship(): void;
  abandonChampionship(): void;
  selectCar(id: string): void;
  settingsChanged(s: Settings): void;
  resetProgress(): void;
  resume(): void;
  restart(): void;
  quit(): void;
  next(): void; // results -> next race / restart (with midgame ad)
  thumbnail(trackId: string): string;
  trackRecord(trackId: string, carId: string): number | undefined;
}

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export class Menus {
  private readonly root: HTMLElement;
  private current: HTMLElement | null = null;
  private readonly a: MenuActions;
  private readonly getSave: () => SaveData;
  touch = false;

  constructor(root: HTMLElement, actions: MenuActions, getSave: () => SaveData) {
    this.root = root;
    this.a = actions;
    this.getSave = getSave;
  }

  clear(): void {
    this.current?.remove();
    this.current = null;
  }

  private mount(html: string, cls = 'screen'): HTMLElement {
    this.clear();
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = html;
    this.root.appendChild(el);
    this.current = el;
    el.querySelectorAll('button, .chip, .car-item, .track-card').forEach((b) => b.addEventListener('click', () => this.a.click()));
    const first = el.querySelector<HTMLElement>('.btn.primary, .btn');
    if (first && !this.touch) first.focus({ preventScroll: true });
    return el;
  }

  private on(el: HTMLElement, sel: string, fn: (t: HTMLElement) => void): void {
    el.querySelectorAll<HTMLElement>(sel).forEach((n) => n.addEventListener('click', () => fn(n)));
  }

  /** Race options shared by Quick Race and Championship: laps, practice + qualifying, racing line. */
  private raceOptions(laps: number, weekend: boolean, line: boolean): string {
    const mins = (s: number) => Math.round(s / 60);
    return `
      <div class="subtitle" style="margin-top:12px">Race laps</div>
      <div class="chips">${LAP_OPTIONS.map((l) => `<button class="chip ${l === laps ? 'on' : ''}" data-laps="${l}">${l}</button>`).join('')}</div>
      <label class="check"><input type="checkbox" data-weekend ${weekend ? 'checked' : ''}><span>Practice (${mins(WEEKEND.practiceSeconds)} min) + qualifying (${mins(WEEKEND.qualifyingSeconds)} min) before the race &middot; qualifying sets the grid</span></label>
      ${this.lineOption(line)}`;
  }

  private lineOption(line: boolean): string {
    return `<label class="check"><input type="checkbox" data-line ${line ? 'checked' : ''}><span>Dynamic racing line (green = accelerate, red = brake)</span></label>`;
  }

  /** Checkbox change handler (the input element). */
  private onCheck(el: HTMLElement, sel: string, fn: (checked: boolean) => void): void {
    el.querySelectorAll<HTMLInputElement>(sel).forEach((n) => n.addEventListener('change', () => fn(n.checked)));
  }

  private setRacingLine(on: boolean): void {
    this.a.settingsChanged({ ...this.getSave().settings, racingLine: on });
  }

  // ------------------------------------------------------------------ main
  main(): void {
    const save = this.getSave();
    const champ = save.champ;
    const el = this.mount(`
      <div class="menu-main">
        <div class="logo">GRAND PRIX<br><span>SHOWDOWN</span></div>
        <div class="tag">Open-wheel Grand Prix racing &middot; 5 cars &middot; ${TRACKS.length} circuits</div>
        <button class="btn primary" data-a="quick">Quick Race</button>
        <button class="btn" data-a="champ">Championship${champ ? ` <small style="opacity:.7">(Round ${champ.round + 1}/${TRACKS.length})</small>` : ''}</button>
        <button class="btn" data-a="tt">Time Trial</button>
        <button class="btn" data-a="garage">Garage</button>
        <button class="btn" data-a="settings">Settings</button>
      </div>
      <div class="menu-footer">${save.stats.wins} wins &middot; ${save.stats.podiums} podiums &middot; ${save.unlocked}/${TRACKS.length} tracks unlocked<br>
      ${this.touch ? 'Touch controls on screen' : 'WASD / Arrows drive &middot; Shift ability &middot; V overtake &middot; Space handbrake &middot; C camera &middot; R reset &middot; Esc pause'}</div>`);
    this.a.previewCar(save.car);
    this.on(el, '[data-a]', (b) => {
      const a = b.dataset.a;
      if (a === 'quick') this.setup('quick');
      else if (a === 'tt') this.setup('timetrial');
      else if (a === 'champ') this.championship();
      else if (a === 'garage') this.garage();
      else if (a === 'settings') this.settings(() => this.main());
    });
  }

  // ------------------------------------------------------------------ shared pieces
  private carList(selected: string): string {
    return `<div class="car-list">${CARS.map((c) => `
      <div class="car-item ${c.id === selected ? 'on' : ''}" data-car="${c.id}">
        <span class="swatch" style="background:linear-gradient(90deg, ${hex(c.colors.primary)} 60%, ${hex(c.colors.accent)} 60%)"></span>
        <span class="nm">${esc(c.name)}</span><span class="ab">${esc(c.ability.name)}</span>
      </div>`).join('')}</div>`;
  }

  private carInfo(c: CarDef, trackId?: string): string {
    const rec = trackId ? this.a.trackRecord(trackId, c.id) : undefined;
    return `
      <div class="subtitle">${esc(c.team)}</div>
      <div class="title" style="margin-bottom:4px">${esc(c.name)}</div>
      <div style="font-size:13px;color:#d6deec">${esc(c.tagline)}</div>
      <div class="statbar">${statBars(c).map((s) => `<span>${s.label}</span><span class="bar"><i style="width:${(s.value * 10).toFixed(0)}%"></i></span>`).join('')}</div>
      <div class="ability-box"><b>&#9889; ${esc(c.ability.name)}</b> <small style="color:#9aa6bd">${c.ability.duration}s &middot; recharge ~${c.ability.chargeTime}s</small><p>${esc(c.ability.description)}</p></div>
      <div class="weak">Weakness: ${esc(c.weakness)}</div>
      ${trackId ? `<div style="font-size:12px;color:#9aa6bd;margin-top:6px">Your record here: <b style="color:#fff">${rec ? formatTime(rec) : '—'}</b></div>` : ''}`;
  }

  private trackGrid(selected: string, unlocked: number): string {
    return `<div class="track-grid">${TRACKS.map((t, i) => {
      const locked = i >= unlocked;
      return `<div class="track-card ${t.id === selected ? 'on' : ''} ${locked ? 'locked' : ''}" data-track="${t.id}" data-locked="${locked ? 1 : 0}" title="${esc(t.description)}">
        <img src="${this.a.thumbnail(t.id)}" alt="">
        <div class="tn">${esc(t.name)}</div><div class="tc">${t.category}</div></div>`;
    }).join('')}</div>`;
  }

  // ------------------------------------------------------------------ setup
  setup(mode: 'quick' | 'timetrial'): void {
    const save = this.getSave();
    let car = save.car;
    let track = TRACKS[Math.min(save.unlocked - 1, 0)].id;
    let laps = (LAP_OPTIONS as readonly number[]).includes(save.laps) ? save.laps : 3;
    let diff: DifficultyId = save.difficulty;
    let weekend = save.weekend;
    const render = () => {
      const c = getCar(car);
      const t = TRACKS.find((x) => x.id === track)!;
      const el = this.mount(`
        <div class="split">
          <div class="left panel">
            <div class="title">${mode === 'quick' ? 'Quick Race' : 'Time Trial'}</div>
            <div class="subtitle">Car</div>
            ${this.carList(car)}
            <div class="subtitle" style="margin-top:12px">Circuit &middot; <span style="text-transform:none;color:#fff">${esc(t.name)}</span></div>
            <div style="font-size:12px;color:#9aa6bd;margin-bottom:6px">${esc(t.description)}</div>
            ${this.trackGrid(track, mode === 'quick' ? TRACKS.length : save.unlocked)}
            ${mode === 'quick' ? `
            ${this.raceOptions(laps, weekend, save.settings.racingLine)}
            <div class="subtitle" style="margin-top:10px">Difficulty</div>
            <div class="chips">${(['easy', 'medium', 'hard'] as DifficultyId[]).map((d) => `<button class="chip ${d === diff ? 'on' : ''}" data-diff="${d}">${DIFFICULTIES[d].label}</button>`).join('')}</div>` : `
            <div style="font-size:12px;color:#9aa6bd;margin-top:10px">Solo laps against the ghost of your best lap on this circuit.</div>
            ${this.lineOption(save.settings.racingLine)}`}
            <div class="row" style="margin-top:12px">
              <button class="btn" data-a="back" style="width:auto">Back</button>
              <button class="btn primary" data-a="go" style="width:auto;flex:1">Start</button>
            </div>
          </div>
          <div class="right"><div class="panel" style="max-width:380px">${this.carInfo(c, track)}</div></div>
        </div>`);
      this.a.previewCar(car);
      this.on(el, '[data-car]', (n) => { car = n.dataset.car!; render(); });
      this.on(el, '[data-track]', (n) => { if (n.dataset.locked === '0') { track = n.dataset.track!; render(); } });
      this.on(el, '[data-laps]', (n) => { laps = +n.dataset.laps!; render(); });
      this.on(el, '[data-diff]', (n) => { diff = n.dataset.diff as DifficultyId; render(); });
      this.onCheck(el, '[data-weekend]', (v) => { weekend = v; });
      this.onCheck(el, '[data-line]', (v) => this.setRacingLine(v));
      this.on(el, '[data-a="back"]', () => this.main());
      this.on(el, '[data-a="go"]', () => {
        if (mode === 'quick') this.a.startQuick(car, track, laps, diff, weekend);
        else this.a.startTimeTrial(car, track);
      });
    };
    render();
  }

  // ------------------------------------------------------------------ garage
  garage(): void {
    const save = this.getSave();
    let car = save.car;
    const render = () => {
      const c = getCar(car);
      const el = this.mount(`
        <div class="split">
          <div class="left panel">
            <div class="title">Garage</div>
            ${this.carList(car)}
            <div style="margin-top:10px">${this.carInfo(c)}</div>
            <div class="row" style="margin-top:12px">
              <button class="btn" data-a="back" style="width:auto">Back</button>
              <button class="btn primary" data-a="select" style="width:auto;flex:1">${save.car === car ? 'Selected' : 'Select car'}</button>
            </div>
          </div>
          <div class="right"></div>
        </div>`);
      this.a.previewCar(car);
      this.on(el, '[data-car]', (n) => { car = n.dataset.car!; render(); });
      this.on(el, '[data-a="back"]', () => this.main());
      this.on(el, '[data-a="select"]', () => { this.a.selectCar(car); render(); });
    };
    render();
  }

  // ------------------------------------------------------------------ championship
  championship(): void {
    const save = this.getSave();
    const champ = save.champ;
    if (!champ) {
      let car = save.car;
      let diff: DifficultyId = save.difficulty;
      let laps = (LAP_OPTIONS as readonly number[]).includes(save.laps) ? save.laps : 3;
      let weekend = save.weekend;
      const render = () => {
        const el = this.mount(`
          <div class="split">
            <div class="left panel">
              <div class="title">Championship</div>
              <div style="font-size:13px;color:#d6deec;margin-bottom:8px">All ${TRACKS.length} circuits in sequence. Points 25-18-15-12-10-8-6-4-2-1. Finish each round to move on to the next circuit (any position counts). Progress is saved after every round.</div>
              <div class="subtitle">Car</div>
              ${this.carList(car)}
              <div class="subtitle" style="margin-top:10px">Difficulty</div>
              <div class="chips">${(['easy', 'medium', 'hard'] as DifficultyId[]).map((d) => `<button class="chip ${d === diff ? 'on' : ''}" data-diff="${d}">${DIFFICULTIES[d].label}</button>`).join('')}</div>
              ${this.raceOptions(laps, weekend, save.settings.racingLine)}
              <div class="row" style="margin-top:12px">
                <button class="btn" data-a="back" style="width:auto">Back</button>
                <button class="btn primary" data-a="go" style="width:auto;flex:1">Start championship</button>
              </div>
            </div>
            <div class="right"><div class="panel" style="max-width:380px">${this.carInfo(getCar(car))}</div></div>
          </div>`);
        this.a.previewCar(car);
        this.on(el, '[data-car]', (n) => { car = n.dataset.car!; render(); });
        this.on(el, '[data-diff]', (n) => { diff = n.dataset.diff as DifficultyId; render(); });
        this.on(el, '[data-laps]', (n) => { laps = +n.dataset.laps!; render(); });
        this.onCheck(el, '[data-weekend]', (v) => { weekend = v; });
        this.onCheck(el, '[data-line]', (v) => this.setRacingLine(v));
        this.on(el, '[data-a="back"]', () => this.main());
        this.on(el, '[data-a="go"]', () => this.a.startChampionship(car, diff, laps, weekend));
      };
      render();
      return;
    }
    const t = TRACKS[champ.round];
    const el = this.mount(`
      <div class="split">
        <div class="left panel">
          <div class="title">Championship &middot; Round ${champ.round + 1}/${TRACKS.length}</div>
          <div class="subtitle">Standings</div>
          ${this.standingsTable(champ)}
        </div>
        <div class="right">
          <div class="panel" style="width:min(340px,40vw)">
            <div class="subtitle">Next circuit</div>
            <div class="title" style="margin-bottom:4px">${esc(t.name)}</div>
            <img src="${this.a.thumbnail(t.id)}" style="width:120px;display:block;margin:4px 0">
            <div style="font-size:12px;color:#9aa6bd">${t.category} &middot; ${esc(t.description)}</div>
            <button class="btn primary" data-a="go">Start round ${champ.round + 1}</button>
            <button class="btn" data-a="back">Main menu</button>
            <button class="btn" data-a="abandon" style="font-size:12px">Abandon championship</button>
          </div>
        </div>
      </div>`);
    this.a.previewCar(champ.car);
    this.on(el, '[data-a="go"]', () => this.a.continueChampionship());
    this.on(el, '[data-a="back"]', () => this.main());
    this.on(el, '[data-a="abandon"]', (b) => {
      if (b.dataset.confirm) { this.a.abandonChampionship(); this.championship(); }
      else { b.dataset.confirm = '1'; b.textContent = 'Tap again to abandon'; }
    });
  }

  standingsTable(champ: ChampState, highlightChange?: number[]): string {
    const idx = champ.points.map((_p, i) => i).sort((a, b) => champ.points[b] - champ.points[a] || a - b);
    return `<table class="tbl"><tr><th>#</th><th>Driver</th><th>Car</th><th class="num">Pts</th></tr>
      ${idx.map((i, p) => {
        const c = getCar(champ.grid[i]);
        const gained = highlightChange ? highlightChange[i] : 0;
        return `<tr class="${i === 0 ? 'me' : ''}"><td>${p + 1}</td><td>${esc(champ.names[i])}</td>
          <td><span class="swatch" style="display:inline-block;vertical-align:middle;background:${hex(c.colors.primary)}"></span> ${esc(c.name)}</td>
          <td class="num">${champ.points[i]}${gained ? ` <small style="color:#4dff88">+${gained}</small>` : ''}</td></tr>`;
      }).join('')}</table>`;
  }

  // ------------------------------------------------------------------ settings
  settings(back: () => void, inRace = false): void {
    const save = this.getSave();
    const s: Settings = { ...save.settings };
    const render = () => {
      const el = this.mount(`
        <div class="panel" style="width:min(520px,92vw);max-height:100%;overflow-y:auto">
          <div class="title">Settings</div>
          <div class="subtitle">Graphics quality</div>
          <div class="chips">${(['auto', 'low', 'medium', 'high'] as const).map((q) => `<button class="chip ${s.quality === q ? 'on' : ''}" data-q="${q}">${q[0].toUpperCase() + q.slice(1)}</button>`).join('')}</div>
          <div style="font-size:11px;color:#9aa6bd;margin:4px 0 10px">Auto lowers quality if the frame rate drops. High enables real-time shadows.</div>
          <div class="subtitle">Sound</div>
          <div class="row"><input type="range" min="0" max="100" value="${Math.round(s.volume * 100)}" data-vol style="flex:1">
            <button class="chip ${s.muted ? 'on' : ''}" data-mute>${s.muted ? 'Muted' : 'Mute'}</button></div>
          <div class="subtitle" style="margin-top:10px">Camera</div>
          <div class="chips">
            <button class="chip ${s.camera === 'chase' ? 'on' : ''}" data-cam="chase">Chase</button>
            <button class="chip ${s.camera === 'tcam' ? 'on' : ''}" data-cam="tcam">T-cam</button></div>
          <div class="subtitle" style="margin-top:10px">Options</div>
          <div class="chips">
            <button class="chip ${s.showFps ? 'on' : ''}" data-fps>Show FPS</button>
            <button class="chip ${s.autoAccelerate ? 'on' : ''}" data-auto>Auto-accelerate (touch)</button>
            <button class="chip ${s.racingLine ? 'on' : ''}" data-rline>Dynamic racing line</button></div>
          <div class="subtitle" style="margin-top:12px">Controls</div>
          <table class="tbl" style="font-size:12px">
            <tr><td>Accelerate / Brake</td><td>W / S &nbsp;or&nbsp; &uarr; / &darr; &nbsp;&middot;&nbsp; RT / LT</td></tr>
            <tr><td>Steer</td><td>A / D &nbsp;or&nbsp; &larr; / &rarr; &nbsp;&middot;&nbsp; Left stick</td></tr>
            <tr><td>Handbrake</td><td>Space &nbsp;&middot;&nbsp; B</td></tr>
            <tr><td>Special ability</td><td>Shift &nbsp;&middot;&nbsp; A</td></tr>
            <tr><td>Overtake mode</td><td>V &nbsp;&middot;&nbsp; LB / RB</td></tr>
            <tr><td>Reset to track</td><td>R &nbsp;&middot;&nbsp; X</td></tr>
            <tr><td>Camera</td><td>C &nbsp;&middot;&nbsp; Y</td></tr>
            <tr><td>Pause</td><td>Esc / P &nbsp;&middot;&nbsp; Start</td></tr>
          </table>
          ${inRace ? '' : '<button class="btn" data-reset style="margin-top:12px;font-size:12px">Reset all progress</button>'}
          <button class="btn primary" data-back style="margin-top:8px">Done</button>
        </div>`, 'screen center dim');
      const apply = () => this.a.settingsChanged({ ...s });
      this.on(el, '[data-q]', (n) => { s.quality = n.dataset.q as Settings['quality']; apply(); render(); });
      this.on(el, '[data-cam]', (n) => { s.camera = n.dataset.cam as Settings['camera']; apply(); render(); });
      this.on(el, '[data-mute]', () => { s.muted = !s.muted; apply(); render(); });
      this.on(el, '[data-fps]', () => { s.showFps = !s.showFps; apply(); render(); });
      this.on(el, '[data-auto]', () => { s.autoAccelerate = !s.autoAccelerate; apply(); render(); });
      this.on(el, '[data-rline]', () => { s.racingLine = !s.racingLine; apply(); render(); });
      el.querySelector<HTMLInputElement>('[data-vol]')!.addEventListener('input', (e) => { s.volume = +(e.target as HTMLInputElement).value / 100; apply(); });
      this.on(el, '[data-reset]', (b) => {
        if (b.dataset.confirm) { this.a.resetProgress(); back(); }
        else { b.dataset.confirm = '1'; b.textContent = 'Tap again to erase all progress'; }
      });
      this.on(el, '[data-back]', () => back());
    };
    render();
  }

  // ------------------------------------------------------------------ in-race overlays
  /** Pause menu; `session` = 'Practice' / 'Qualifying' adds an "End session" button. */
  pause(session = ''): void {
    const el = this.mount(`
      <div class="panel" style="width:min(340px,90vw)">
        <div class="title">Paused</div>
        <button class="btn primary" data-a="resume">Resume</button>
        ${session ? `<button class="btn" data-a="end">End ${session.toLowerCase()} (see results)</button>` : ''}
        <button class="btn" data-a="restart">Restart ${session ? 'session' : 'race'}</button>
        <button class="btn" data-a="settings">Settings</button>
        <button class="btn" data-a="quit">Quit to menu</button>
      </div>`, 'screen center dim');
    this.on(el, '[data-a="resume"]', () => this.a.resume());
    this.on(el, '[data-a="end"]', () => this.a.endSession());
    this.on(el, '[data-a="restart"]', () => this.a.restart());
    this.on(el, '[data-a="quit"]', () => this.a.quit());
    this.on(el, '[data-a="settings"]', () => this.settings(() => this.pause(session), true));
  }

  results(opts: { title: string; subtitle: string; rows: ResultRow[]; nextLabel: string; showNext: boolean; extraHtml?: string; showPoints: boolean }): void {
    const top = opts.rows.slice(0, 3);
    const podium = top.length >= 3 ? `
      <div class="podium">
        ${[1, 0, 2].map((i) => `<div class="step p${i + 1}"><div class="who">${esc(top[i].name)}</div><div class="big">${i + 1}</div></div>`).join('')}
      </div>` : '';
    const el = this.mount(`
      <div class="panel" style="width:min(720px,96vw);max-height:100%;overflow-y:auto">
        <div class="subtitle">${esc(opts.subtitle)}</div>
        <div class="title">${esc(opts.title)}</div>
        ${podium}
        <table class="tbl"><tr><th>Pos</th><th>Driver</th><th>Car</th><th class="num">Time</th><th class="num">Best lap</th>${opts.showPoints ? '<th class="num">Pts</th>' : ''}</tr>
        ${opts.rows.map((r) => {
          const c = getCar(r.carId);
          return `<tr class="${r.isPlayer ? 'me' : ''}"><td>${r.position}</td><td>${esc(r.name)}</td>
            <td><span class="swatch" style="display:inline-block;vertical-align:middle;background:${hex(c.colors.primary)}"></span> ${esc(c.name)}</td>
            <td class="num">${r.gap}</td><td class="num">${formatTime(r.best)}</td>${opts.showPoints ? `<td class="num">${r.points}</td>` : ''}</tr>`;
        }).join('')}</table>
        ${opts.extraHtml ?? ''}
        <div class="row" style="margin-top:12px">
          <button class="btn" data-a="quit" style="width:auto">Menu</button>
          <span class="spacer"></span>
          ${opts.showNext ? `<button class="btn primary" data-a="next" style="width:auto">${esc(opts.nextLabel)}</button>` : ''}
        </div>
      </div>`, 'screen center dim');
    this.on(el, '[data-a="quit"]', () => this.a.quit());
    this.on(el, '[data-a="next"]', () => this.a.next());
  }

  toast(text: string, ms = 2200): void {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    this.root.appendChild(t);
    setTimeout(() => t.remove(), ms);
  }
}

export type { TrackDef };
