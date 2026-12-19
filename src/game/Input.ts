// Player input: keyboard (WASD/arrows, Space, Shift, V, R, C, Esc/P), gamepad (standard mapping) and
// on-screen multi-touch controls. Produces an analog CarInput plus edge-triggered actions.
import { approach, clamp } from '../core/math';
import { makeInput, type CarInput } from '../vehicle/CarSim';

export type Action = 'pause' | 'reset' | 'camera' | 'ability' | 'overtake';

const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyV']);

export class Input {
  readonly car: CarInput = makeInput();
  private keys = new Set<string>();
  private actions = new Set<Action>();
  private touch = { left: false, right: false, gas: false, brake: false, ability: false, overtake: false };
  private padPrev: boolean[] = [];
  private kbSteer = 0;
  autoAccelerate = false;
  touchEnabled = false;
  /** True when the last input came from a gamepad. */
  usingPad = false;
  enabled = true;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (GAME_KEYS.has(e.code) && this.enabled) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.usingPad = false;
      switch (e.code) {
        case 'Escape': case 'KeyP': this.actions.add('pause'); break;
        case 'KeyR': this.actions.add('reset'); break;
        case 'KeyC': this.actions.add('camera'); break;
        case 'ShiftLeft': case 'ShiftRight': this.actions.add('ability'); break;
        case 'KeyV': this.actions.add('overtake'); break;
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** Consume an edge-triggered action. */
  take(a: Action): boolean {
    if (this.actions.has(a)) { this.actions.delete(a); return true; }
    return false;
  }

  clearActions(): void {
    this.actions.clear();
  }

  private k(...codes: string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  /** Poll devices and update this.car. dt for steering smoothing. */
  poll(dt: number, speed: number): void {
    const c = this.car;
    let throttle = this.k('KeyW', 'ArrowUp') ? 1 : 0;
    let brake = this.k('KeyS', 'ArrowDown') ? 1 : 0;
    const left = this.k('KeyA', 'ArrowLeft') || this.touch.left;
    const right = this.k('KeyD', 'ArrowRight') || this.touch.right;
    let handbrake = this.k('Space');
    let ability = false;
    if (this.touch.gas) throttle = 1;
    if (this.touch.brake) brake = 1;
    if (this.autoAccelerate && this.touchEnabled && !this.touch.brake) throttle = 1;

    // Digital steering is ramped; return-to-centre is faster. Ramp slows a little at speed.
    const target = (right ? 1 : 0) - (left ? 1 : 0);
    const rate = (target === 0 ? 7 : 3.2 + 2.5 / (1 + speed / 30)) * dt;
    if (target !== 0 && Math.sign(target) !== Math.sign(this.kbSteer) && this.kbSteer !== 0) this.kbSteer = 0;
    this.kbSteer = approach(this.kbSteer, target, rate);
    let steer = this.kbSteer;

    // Gamepad
    const pads = navigator.getGamepads?.() ?? [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const ax = p.axes[0] ?? 0;
      const dead = 0.12;
      const sx = Math.abs(ax) < dead ? 0 : (ax - Math.sign(ax) * dead) / (1 - dead);
      const b = (i: number) => p.buttons[i]?.value ?? 0;
      const pressed = (i: number) => !!p.buttons[i]?.pressed;
      const rt = b(7), lt = b(6);
      if (Math.abs(sx) > 0 || rt > 0.05 || lt > 0.05 || p.buttons.some((x) => x.pressed)) this.usingPad = true;
      if (Math.abs(sx) > 0) steer = clamp(Math.sign(sx) * Math.pow(Math.abs(sx), 1.4), -1, 1);
      if (rt > 0.05) throttle = Math.max(throttle, rt);
      if (lt > 0.05) brake = Math.max(brake, lt);
      if (pressed(1)) handbrake = true;
      const edge = (i: number, a: Action) => {
        const now = pressed(i);
        if (now && !this.padPrev[i]) this.actions.add(a);
        this.padPrev[i] = now;
      };
      edge(0, 'ability');
      edge(5, 'overtake'); // RB
      edge(4, 'overtake'); // LB
      edge(2, 'reset');
      edge(3, 'camera');
      edge(9, 'pause');
      break;
    }
    if (this.touch.ability) { this.actions.add('ability'); this.touch.ability = false; }
    if (this.take('ability')) ability = true;
    if (this.touch.overtake) { this.actions.add('overtake'); this.touch.overtake = false; }
    const overtake = this.take('overtake');

    c.throttle = throttle;
    c.brake = brake;
    c.steer = clamp(steer, -1, 1);
    c.handbrake = handbrake;
    // Sticky until a physics step consumes it (a frame may run zero physics steps at high refresh rates).
    c.ability = c.ability || ability;
    c.overtake = c.overtake || overtake;
  }

  reset(): void {
    this.keys.clear();
    this.actions.clear();
    this.kbSteer = 0;
    this.touch.left = this.touch.right = this.touch.gas = this.touch.brake = false;
    const c = this.car;
    c.throttle = c.brake = c.steer = 0;
    c.handbrake = c.ability = c.overtake = false;
  }

  /** Builds the on-screen touch controls into a container. */
  buildTouchControls(root: HTMLElement): HTMLElement {
    const el = document.createElement('div');
    el.className = 'touch-controls';
    el.innerHTML = `
      <div class="tc-left">
        <button class="tc-btn" data-k="left" aria-label="Steer left">&#9664;</button>
        <button class="tc-btn" data-k="right" aria-label="Steer right">&#9654;</button>
      </div>
      <div class="tc-right">
        <button class="tc-btn tc-ot" data-k="overtake" aria-label="Overtake mode">OT</button>
        <button class="tc-btn tc-ability" data-k="ability" aria-label="Ability">&#9889;</button>
        <button class="tc-btn tc-brake" data-k="brake" aria-label="Brake">BRAKE</button>
        <button class="tc-btn tc-gas" data-k="gas" aria-label="Throttle">GAS</button>
      </div>
      <button class="tc-pause" data-k="pause" aria-label="Pause">II</button>`;
    const set = (k: string, v: boolean) => {
      if (k === 'pause') { if (v) this.actions.add('pause'); return; }
      if (k === 'ability') { if (v) this.touch.ability = true; return; }
      if (k === 'overtake') { if (v) this.touch.overtake = true; return; }
      (this.touch as Record<string, boolean>)[k] = v;
    };
    el.querySelectorAll<HTMLElement>('[data-k]').forEach((b) => {
      const k = b.dataset.k!;
      const down = (e: PointerEvent) => {
        e.preventDefault();
        b.setPointerCapture?.(e.pointerId);
        b.classList.add('on');
        set(k, true);
      };
      const up = (e: PointerEvent) => {
        e.preventDefault();
        b.classList.remove('on');
        if (k !== 'ability' && k !== 'overtake' && k !== 'pause') set(k, false);
      };
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    });
    root.appendChild(el);
    return el;
  }
}
