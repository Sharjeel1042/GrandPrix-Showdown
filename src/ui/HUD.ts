// Race HUD. DOM is built once; per-frame updates only touch text/styles whose value changed.
import { formatTime } from '../core/math';
import { DAMAGE } from '../data/damage';
import type { Minimap } from '../track/Minimap';

export interface HudData {
  position: number;
  total: number;
  lap: number;
  laps: number; // 0 = unlimited (time trial)
  lapTime: number;
  bestLap: number;
  lastLap: number;
  record: number; // track record for this car (0 = none)
  speedKmh: number;
  gear: number;
  rpm: number;
  energy: number;
  abilityState: 0 | 1 | 2 | 3; // charging, ready, active, cooldown
  abilityFrac: number; // remaining fraction while active
  /** Overtake mode: remaining fraction while active (0 = off), and cooldown seconds left. */
  otActive: number;
  otCool: number;
  /** Timed session label + clock (e.g. 'QUALIFYING 3:12'); '' in a race. */
  session: string;
  wrongWay: boolean;
  draft: boolean;
  delta: number; // ghost delta (NaN = hidden)
  fps: number; // <0 hidden
  /** Player car damage per part (PART order: front wing, left pod, right pod, rear wing), 0..1. */
  parts: ArrayLike<number>;
  pitHint: boolean;
  limiter: boolean;
}

export function makeHudData(): HudData {
  return { position: 1, total: 1, lap: 1, laps: 3, lapTime: 0, bestLap: 0, lastLap: 0, record: 0, speedKmh: 0, gear: 1, rpm: 0, energy: 0, abilityState: 0, abilityFrac: 0, otActive: 0, otCool: 0, session: '', wrongWay: false, draft: false, delta: NaN, fps: -1, parts: [0, 0, 0, 0], pitHint: false, limiter: false };
}

/** Player team livery, used to colour the team-radio box. */
export interface HudTeam { name: string; primary: number; secondary: number; accent: number; pitSide: 'left' | 'right' }

const cssHex = (c: number): string => '#' + c.toString(16).padStart(6, '0');
/** Dark or light text, whichever reads better on colour `c` (sRGB relative luminance). */
function luminance(c: number): number {
  const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin((c >> 16) & 255) + 0.7152 * lin((c >> 8) & 255) + 0.0722 * lin(c & 255);
}
function inkFor(c: number): string {
  return luminance(c) > 0.3 ? '#0c0d10' : '#ffffff';
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
}

/** Top view of the car (nose up) for the damage indicator; data-p = PART index. */
const DAMAGE_SVG = `<svg viewBox="0 0 60 100" aria-hidden="true">
  <rect class="w" x="2" y="15" width="10" height="15" rx="2"/><rect class="w" x="48" y="15" width="10" height="15" rx="2"/>
  <rect class="w" x="2" y="69" width="11" height="17" rx="2"/><rect class="w" x="47" y="69" width="11" height="17" rx="2"/>
  <path class="b" d="M27 9 H33 L35 38 L37 44 V84 L34 90 H26 L23 84 V44 L25 38 Z"/>
  <rect class="p l0" data-p="0" x="5" y="3" width="50" height="7" rx="2"/>
  <rect class="p l0" data-p="1" x="13" y="42" width="9" height="26" rx="3"/>
  <rect class="p l0" data-p="2" x="38" y="42" width="9" height="26" rx="3"/>
  <rect class="p l0" data-p="3" x="11" y="89" width="38" height="8" rx="2"/>
</svg>`;

/** Static 'skyline' of audio bars along the bottom of the radio box (heights vary, animated while talking). */
const WAVE = Array.from({ length: 26 }, (_, i) => `<i style="height:${Math.round(22 + 78 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.45)))}%;animation-delay:${(-((i * 37) % 9) / 10).toFixed(1)}s"></i>`).join('');

export class HUD {
  readonly root: HTMLElement;
  private readonly el: Record<string, HTMLElement> = {};
  private readonly last = new Map<string, string>();
  private msgTimer = 0;
  private radioTimer = 0;
  private readonly partLevel = [-1, -1, -1, -1];
  private otCls = '';
  private readonly partEls: SVGElement[] = [];
  private readonly lightsEl: HTMLElement;
  private readonly lightDots: HTMLElement[];
  private readonly fx: HTMLElement;
  private readonly abilityEl: HTMLElement;
  private abilityCls = '';

  constructor(parent: HTMLElement, abilityName: string, abilityKey: string, abilityKind: string, team: HudTeam) {
    const otKey = abilityKey.startsWith('Tap') ? 'TAP OT' : 'V';
    const r = document.createElement('div');
    r.className = 'hud';
    r.innerHTML = `
      <div class="speedfx" data-e="fx"></div>
      <div class="tl">
        <div class="pos" data-e="pos">P1<small>/10</small></div>
        <div class="lap" data-e="lap">LAP 1/3</div>
        <div class="mirror" data-e="mirrorL"></div>
      </div>
      <div class="tr">
        <div class="times">
          <div><b>TIME</b><span data-e="time">0:00.000</span></div>
          <div><b>LAST</b><span data-e="lastl">--:--.---</span></div>
          <div><b>BEST</b><span data-e="best">--:--.---</span></div>
          <div><b>REC</b><span data-e="rec">--:--.---</span></div>
          <div data-e="deltaRow" style="display:none"><b>GHOST</b><span class="delta" data-e="delta"></span></div>
        </div>
        <div class="mirror" data-e="mirrorR"></div>
      </div>
      <div class="bl">
        <div data-e="map"></div>
        <div class="ability" data-e="ability">
          <div class="nm"><span>${abilityName}</span><span data-e="abst">CHARGING</span></div>
          <div class="meter"><i data-e="meter"></i></div>
          <div class="hint">${abilityKey}</div>
        </div>
        <div class="ot" data-e="ot"><b>OVERTAKE</b><span class="key">${otKey}</span><span class="st" data-e="otst">READY</span><i data-e="otbar"></i></div>
        <div class="draft" data-e="draft">&#10148; DRAFTING</div>
      </div>
      <div class="br">
        <div class="spdrow"><div class="dmg" data-e="dmg" title="Car damage">${DAMAGE_SVG}</div><span class="speed" data-e="speed">0</span> <span class="unit">KM/H</span><span class="gear" data-e="gear">N</span></div>
        <div class="rpm"><i data-e="rpm"></i></div>
        <div class="pithint" data-e="pithint">&#9656; BOX THIS LAP: pit entry on the ${team.pitSide} before the start line</div>
        <div class="limiter" data-e="limiter">PIT LIMITER</div>
      </div>
      <div class="center-msg" data-e="msg"></div>
      <div class="radio" data-e="radio">
        <div class="top"><div class="nm">${esc(team.name)}</div><div class="rl">TEAM RADIO</div></div>
        <div class="who">RACE ENGINEER</div>
        <div class="txt" data-e="radioText"></div>
        <div class="wave">${WAVE}</div>
        <div class="chip"><i style="background:${cssHex(team.primary)}"></i><i style="background:${cssHex(team.secondary)}"></i><i style="background:${cssHex(team.accent)}"></i></div>
      </div>
      <div class="wrongway" data-e="wrong">WRONG WAY</div>
      <div class="fps" data-e="fps"></div>
      <div class="lights" data-e="lights"><i></i><i></i><i></i><i></i><i></i></div>`;
    r.style.setProperty('--team', cssHex(team.primary));
    r.style.setProperty('--team-ink', inkFor(team.primary));
    r.style.setProperty('--team-2', cssHex(team.secondary));
    r.style.setProperty('--team-accent', cssHex(team.accent));
    // Team colour used for text/graphics on the dark radio box: the main livery colour unless it is too dark to read.
    r.style.setProperty('--team-text', luminance(team.primary) < 0.07 ? cssHex(team.accent) : cssHex(team.primary));
    r.querySelectorAll<HTMLElement>('[data-e]').forEach((e) => (this.el[e.dataset.e!] = e));
    r.querySelectorAll<SVGElement>('.dmg [data-p]').forEach((e) => (this.partEls[Number(e.getAttribute('data-p'))] = e));
    this.lightsEl = this.el.lights;
    this.lightDots = Array.from(this.lightsEl.querySelectorAll('i'));
    this.fx = this.el.fx;
    this.abilityEl = this.el.ability;
    this.fx.classList.add(abilityKind === 'nitro' ? 'nitro' : abilityKind === 'phase' ? 'phase' : abilityKind === 'slipstream' ? 'surge' : abilityKind === 'shove' ? 'shove' : 'downforce');
    parent.appendChild(r);
    this.root = r;
  }

  attachMinimap(m: Minimap): void {
    this.el.map.appendChild(m.canvas);
  }

  private text(key: string, v: string): void {
    if (this.last.get(key) === v) return;
    this.last.set(key, v);
    this.el[key].textContent = v;
  }

  private html(key: string, v: string): void {
    if (this.last.get(key) === v) return;
    this.last.set(key, v);
    this.el[key].innerHTML = v;
  }

  private style(key: string, prop: 'width', v: string): void {
    const k = key + ':' + prop;
    if (this.last.get(k) === v) return;
    this.last.set(k, v);
    this.el[key].style[prop] = v;
  }

  update(d: HudData, dt: number): void {
    this.html('pos', `P${d.position}<small>/${d.total}</small>`);
    this.text('lap', d.session ? d.session : d.laps > 0 ? `LAP ${Math.min(d.lap, d.laps)}/${d.laps}` : `LAP ${d.lap}`);
    this.text('time', formatTime(d.lapTime));
    this.text('lastl', formatTime(d.lastLap));
    this.text('best', formatTime(d.bestLap));
    this.text('rec', formatTime(d.record));
    this.text('speed', String(Math.round(d.speedKmh)));
    this.text('gear', d.gear <= 0 ? 'R' : String(d.gear));
    this.style('rpm', 'width', `${Math.round(d.rpm * 100)}%`);
    const meter = d.abilityState === 2 ? d.abilityFrac : d.abilityState === 3 ? 0 : d.energy;
    this.style('meter', 'width', `${Math.round(meter * 100)}%`);
    const st = ['CHARGING', 'READY', 'ACTIVE', 'COOLDOWN'][d.abilityState];
    this.text('abst', d.abilityState === 0 ? `${Math.floor(d.energy * 100)}%` : st);
    const cls = d.abilityState === 1 ? 'ready' : d.abilityState === 2 ? 'active' : '';
    if (cls !== this.abilityCls) {
      this.abilityEl.classList.remove('ready', 'active');
      if (cls) this.abilityEl.classList.add(cls);
      this.abilityCls = cls;
    }
    this.fx.classList.toggle('on', d.abilityState === 2);
    this.el.wrong.classList.toggle('on', d.wrongWay);
    this.el.draft.classList.toggle('on', d.draft);
    if (!Number.isNaN(d.delta)) {
      this.el.deltaRow.style.display = '';
      const s = (d.delta >= 0 ? '+' : '-') + Math.abs(d.delta).toFixed(2);
      this.text('delta', s);
      this.el.delta.className = 'delta ' + (d.delta <= 0 ? 'neg' : 'pos');
    } else if (this.el.deltaRow.style.display !== 'none') {
      this.el.deltaRow.style.display = 'none';
    }
    this.text('fps', d.fps >= 0 ? `${Math.round(d.fps)} FPS` : '');
    for (let k = 0; k < 4; k++) {
      const v = d.parts[k];
      const lv = v < DAMAGE.reportAt ? 0 : v < 0.35 ? 1 : v < DAMAGE.partBox ? 2 : 3;
      if (lv !== this.partLevel[k]) {
        this.partLevel[k] = lv;
        this.partEls[k]?.setAttribute('class', 'p l' + lv);
      }
    }
    // Overtake mode: READY / active bar draining / cooldown seconds.
    const otState = d.otActive > 0 ? 'on' : d.otCool > 0 ? 'cool' : 'ready';
    if (this.otCls !== otState) {
      this.el.ot.classList.remove('on', 'cool', 'ready');
      this.el.ot.classList.add(otState);
      this.otCls = otState;
    }
    this.text('otst', d.otActive > 0 ? 'ACTIVE' : d.otCool > 0 ? `${Math.ceil(d.otCool)}s` : 'READY');
    this.style('otbar', 'width', `${Math.round((d.otActive > 0 ? d.otActive : d.otCool > 0 ? 0 : 1) * 100)}%`);
    this.el.pithint.classList.toggle('on', d.pitHint);
    this.el.limiter.classList.toggle('on', d.limiter);
    if (this.radioTimer > 0) {
      this.radioTimer -= dt;
      if (this.radioTimer <= 0) this.el.radio.classList.remove('on');
    }
    if (this.msgTimer > 0) {
      this.msgTimer -= dt;
      if (this.msgTimer <= 0) this.el.msg.classList.remove('on');
    }
  }

  lights(n: number): void {
    this.lightsEl.classList.toggle('on', n > 0);
    for (let i = 0; i < 5; i++) this.lightDots[i].classList.toggle('lit', i < n);
  }

  /** Show the 5 lit lights then fade (used at lights-out). */
  lightsOut(): void {
    for (const d of this.lightDots) d.classList.remove('lit');
    setTimeout(() => this.lightsEl.classList.remove('on'), 600);
  }

  /** Keep the radio box below the right mirror (px from the top of the viewport). */
  placeRadio(minTop: number): void {
    this.el.radio.style.top = `max(44%, ${Math.round(minTop)}px)`;
  }

  /** Team-radio subtitle. */
  radio(text: string, seconds: number): void {
    this.el.radioText.textContent = text;
    this.el.radio.classList.add('on');
    this.radioTimer = seconds;
  }

  message(text: string, seconds = 2): void {
    this.el.msg.textContent = text;
    this.el.msg.classList.add('on');
    this.msgTimer = seconds;
  }

  /** Screen rectangles of the two mirror frames (the game draws the mirror images there). */
  mirrorRects(): [DOMRect, DOMRect] {
    return [this.el.mirrorL.getBoundingClientRect(), this.el.mirrorR.getBoundingClientRect()];
  }

  showMirrors(on: boolean): void {
    this.el.mirrorL.style.display = on ? '' : 'none';
    this.el.mirrorR.style.display = on ? '' : 'none';
  }

  destroy(): void {
    this.root.remove();
  }
}
