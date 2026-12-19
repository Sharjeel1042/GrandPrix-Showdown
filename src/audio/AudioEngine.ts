// Synthesized audio (Web Audio API): engine note tied to rpm/speed, tyre squeal, wind, boost whoosh, impacts,
// start-light beeps and UI clicks. The only files are optional voice lines (team radio), loaded on demand and
// played through a band-limited 'radio' chain; when a file is missing only the radio squelch plays. The AudioContext is created/resumed
// from a user gesture (required on iOS/Safari).

import { ENGINE_SOUND, OPP_SOUND } from '../data/sound';

/** rpm at which the engine-cycle buffer plays at its natural rate. */
const ENGINE_REF_RPM = 6000;

interface OpponentVoice { src: AudioBufferSourceNode; sub: OscillatorNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode }

type MuteReason = 'user' | 'platform' | 'ad' | 'hidden';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noiseBuf!: AudioBuffer;
  // Engine (V8): a looped engine cycle of uneven exhaust pulses pitched by rpm, a crank-rate sub, pulse-gated
  // combustion noise, hard drive, bass shelf and a throttle lowpass (see ENGINE_SOUND).
  private engSrc!: AudioBufferSourceNode;
  private engSub!: OscillatorNode;
  private engGritDepth!: GainNode;
  private engShift!: GainNode;
  private engFilter!: BiquadFilterNode;
  private engGain!: GainNode;
  private lastGear = 0;
  private cycleBuf!: AudioBuffer;
  private engCurve!: Float32Array<ArrayBuffer>;
  private oppBus!: GainNode;
  private readonly opp: OpponentVoice[] = [];
  private lastThrottle = 0;
  private squealGain!: GainNode;
  private squealFilter!: BiquadFilterNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private mutes = new Set<MuteReason>();
  private volume = 0.8;
  private engineOn = false;
  /** Engine/tyre/wind level multiplier, lowered while the race engineer talks. */
  private duck = 1;
  private duckUntil = 0;
  private radioIn!: AudioNode;
  private voiceSrc: AudioBufferSourceNode | null = null;
  /** Decoded voice lines by URL; null = missing or failed (don't retry). */
  private readonly voices = new Map<string, AudioBuffer | null>();
  private readonly voiceLoads = new Map<string, Promise<void>>();

  /** Call from any user gesture: creates or resumes the context. */
  unlock(): void {
    try {
      if (!this.ctx) this.create();
      if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume();
    } catch (e) {
      console.warn('audio unavailable', e);
    }
  }

  get ready(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  private create(): void {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    // Glue + safety: the engine is loud, so a gentle compressor keeps everything (radio included) from clipping.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.005;
    comp.release.value = 0.15;
    this.master.connect(comp).connect(ctx.destination);
    this.applyGain();

    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Engine: one 720-degree cycle of 8 uneven exhaust pulses at ENGINE_REF_RPM, looped; playbackRate follows rpm.
    const E = ENGINE_SOUND;
    const cyc = ctx.sampleRate / (ENGINE_REF_RPM / 120);
    const n = Math.round(cyc);
    const cycleBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const cd = cycleBuf.getChannelData(0);
    const fi = n / 8; // samples per firing interval
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let k = 0; k < 8; k++) {
        let u = (i - (k + E.pulseShift[k]) * fi) / fi;
        u = ((u % 8) + 8) % 8;
        if (u > 3) continue;
        const env = (1 - Math.exp(-u / E.pulseAttack)) * Math.exp(-u / E.pulseDecay);
        v += E.pulseAmp[k] * env * (1 - E.pulseRingMix + E.pulseRingMix * Math.sin(2 * Math.PI * E.pulseRing * u));
      }
      cd[i] = v;
    }
    let mean = 0;
    for (let i = 0; i < n; i++) mean += cd[i];
    mean /= n;
    let pk = 0;
    for (let i = 0; i < n; i++) { cd[i] -= mean; pk = Math.max(pk, Math.abs(cd[i])); }
    for (let i = 0; i < n; i++) cd[i] /= pk || 1;
    this.cycleBuf = cycleBuf;
    this.engSrc = ctx.createBufferSource();
    this.engSrc.buffer = cycleBuf;
    this.engSrc.loop = true;
    const mix = ctx.createGain();
    this.engSrc.connect(mix);
    // Crank-rate sub (soft square) for body.
    this.engSub = ctx.createOscillator();
    this.engSub.type = 'square';
    const subLp = ctx.createBiquadFilter();
    subLp.type = 'lowpass';
    subLp.frequency.value = 400;
    const subG = ctx.createGain();
    subG.gain.value = E.sub;
    this.engSub.connect(subLp).connect(subG).connect(mix);
    // Combustion grit: band-passed noise whose level is driven by the pulse signal itself.
    const gn = ctx.createBufferSource();
    gn.buffer = this.noiseBuf;
    gn.loop = true;
    const gbp = ctx.createBiquadFilter();
    gbp.type = 'bandpass';
    gbp.frequency.value = E.gritHz;
    gbp.Q.value = 0.7;
    const gate = ctx.createGain();
    gate.gain.value = 0;
    this.engGritDepth = ctx.createGain();
    this.engGritDepth.gain.value = 0;
    this.engSrc.connect(this.engGritDepth).connect(gate.gain);
    gn.connect(gbp).connect(gate).connect(mix);
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) {
      const x = (i / 2047) * 2 - 1;
      curve[i] = Math.tanh((x + E.asym * x * x) * E.drive) / Math.tanh(E.drive);
    }
    shaper.curve = curve;
    shaper.oversample = '2x';
    this.engCurve = curve;
    const engHp = ctx.createBiquadFilter();
    engHp.type = 'highpass';
    engHp.frequency.value = 35;
    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = E.bassHz;
    bass.gain.value = E.bassDb;
    const bark = ctx.createBiquadFilter();
    bark.type = 'peaking';
    bark.frequency.value = E.barkHz;
    bark.Q.value = 0.9;
    bark.gain.value = E.barkDb;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.Q.value = 0.8;
    this.engShift = ctx.createGain();
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    mix.connect(this.engShift).connect(shaper).connect(engHp).connect(bass).connect(bark).connect(this.engFilter).connect(this.engGain).connect(this.master);
    this.engSrc.start();
    this.engSub.start();
    gn.start();
    // Opponent engines: a few lighter voices (same engine cycle) assigned to the nearest AI cars.
    this.oppBus = ctx.createGain();
    this.oppBus.gain.value = 0;
    this.oppBus.connect(this.master);
    for (let k = 0; k < OPP_SOUND.voices; k++) this.opp.push(this.makeOpponentVoice(ctx));

    // Tyre squeal: band-passed noise.
    const sq = ctx.createBufferSource();
    sq.buffer = this.noiseBuf;
    sq.loop = true;
    this.squealFilter = ctx.createBiquadFilter();
    this.squealFilter.type = 'bandpass';
    this.squealFilter.frequency.value = 2200;
    this.squealFilter.Q.value = 8;
    this.squealGain = ctx.createGain();
    this.squealGain.gain.value = 0;
    sq.connect(this.squealFilter).connect(this.squealGain).connect(this.master);
    sq.start();

    // Wind: low-passed noise rising with speed.
    const wn = ctx.createBufferSource();
    wn.buffer = this.noiseBuf;
    wn.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 400;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wn.connect(this.windFilter).connect(this.windGain).connect(this.master);
    wn.start();

    // Team radio: band-limited, slightly driven, so a clean recording sounds like an in-car radio.
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 380;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3400;
    const drive = ctx.createWaveShaper();
    const dc = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = (i / 255) * 2 - 1; dc[i] = Math.tanh(x * 2.2) / Math.tanh(2.2); }
    drive.curve = dc;
    const rg = ctx.createGain();
    rg.gain.value = 0.95;
    hp.connect(lp).connect(drive).connect(rg).connect(this.master);
    this.radioIn = hp;
  }

  /** Fetch + decode a voice line ahead of time (safe to call repeatedly; a missing file is remembered). */
  preloadVoice(url: string): Promise<void> {
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve();
    let p = this.voiceLoads.get(url);
    if (!p) {
      p = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .then((b) => (b ? ctx.decodeAudioData(b) : null))
        .then((buf) => { this.voices.set(url, buf); })
        .catch(() => { this.voices.set(url, null); });
      this.voiceLoads.set(url, p);
    }
    return p;
  }

  /**
   * Team-radio call: squelch, the voice line (if its file loaded), squelch; the car sound is ducked meanwhile.
   * Returns the seconds the message lasts (0 when only the squelch plays).
   */
  radio(url: string | null): number {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return 0;
    const buf = url ? this.voices.get(url) ?? null : null;
    if (url && !this.voices.has(url)) void this.preloadVoice(url);
    const t = ctx.currentTime;
    this.noise(0.14, 0.22, 2600, 1500);
    const len = buf ? buf.duration : 0;
    // A new line cuts off the one still playing (e.g. the finish call over a damage report).
    try { this.voiceSrc?.stop(); } catch { /* already ended */ }
    this.voiceSrc = null;
    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.radioIn);
      src.start(t + 0.16);
      this.voiceSrc = src;
    } else {
      this.tone(1400, 0.09, 'square', 0.05);
      setTimeout(() => this.tone(1400, 0.09, 'square', 0.05), 140);
    }
    setTimeout(() => this.noise(0.12, 0.18, 2200, 1200), (0.2 + len) * 1000);
    this.duck = 0.35;
    this.duckUntil = t + 0.35 + len;
    return len;
  }

  setVolume(v: number): void {
    this.volume = v;
    this.applyGain();
  }

  setMuted(reason: MuteReason, muted: boolean): void {
    if (muted) this.mutes.add(reason); else this.mutes.delete(reason);
    this.applyGain();
  }

  private applyGain(): void {
    if (!this.ctx) return;
    const g = this.mutes.size ? 0 : this.volume * 0.7;
    this.master.gain.setTargetAtTime(g, this.ctx.currentTime, 0.03);
  }

  /** Per-frame engine/tyre/wind update. rpm 0..1, speed m/s. */
  updateCar(rpm: number, throttle: number, speed: number, slip: number, gear: number, boost: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.engineOn) return;
    const t = ctx.currentTime;
    if (this.duck < 1 && t > this.duckUntil) this.duck = 1;
    const dk = this.duck;
    const E = ENGINE_SOUND;
    // Engine rpm: per-gear rpm value 0.3..1 mapped onto the rev range, falling to idle when stopped off the throttle.
    const r = Math.min(1, Math.max(0, (rpm - 0.3) / 0.7));
    let erpm = E.rpmLow + r * (E.rpmHigh - E.rpmLow) + (boost ? E.boostRpm : 0);
    const moving = Math.min(1, speed / 4 + throttle);
    erpm = E.rpmIdle + (erpm - E.rpmIdle) * moving;
    this.engSrc.playbackRate.setTargetAtTime(erpm / ENGINE_REF_RPM, t, 0.02);
    this.engSub.frequency.setTargetAtTime(erpm / 60, t, 0.02);
    this.engGritDepth.gain.setTargetAtTime(E.grit * (0.3 + 0.7 * throttle), t, 0.04);
    const rr = erpm / E.rpmHigh;
    this.engFilter.frequency.setTargetAtTime((E.brightOff + (E.brightOn - E.brightOff) * throttle) * (0.45 + 0.55 * rr), t, 0.04);
    this.engGain.gain.setTargetAtTime((E.gainBase + throttle * E.gainThrottle + rr * E.gainRpm) * dk, t, 0.04);
    // Upshift: a sharp momentary cut.
    if (gear > this.lastGear && this.lastGear >= 1 && throttle > 0.3) {
      const sg = this.engShift.gain;
      sg.cancelScheduledValues(t);
      sg.setValueAtTime(1 - E.shiftDip, t);
      sg.linearRampToValueAtTime(1, t + E.shiftTime);
    }
    // Lifting off at high rpm: overrun crackles from the exhaust.
    if (this.lastThrottle > 0.5 && throttle < 0.1 && rpm > E.popRpm) this.overrunPops(dk);
    this.lastGear = gear;
    this.lastThrottle = throttle;
    this.squealGain.gain.setTargetAtTime(Math.min(0.16, slip * 0.18) * dk, t, 0.05);
    this.squealFilter.frequency.setTargetAtTime(1800 + slip * 900, t, 0.1);
    const w = Math.min(1, speed / 90);
    this.windGain.gain.setTargetAtTime(w * w * 0.11 * dk, t, 0.1);
    this.windFilter.frequency.setTargetAtTime(300 + w * 1400, t, 0.1);
  }

  /** A burst of exhaust pops (short band-passed noise cracks at random times). */
  private overrunPops(dk: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const E = ENGINE_SOUND;
    const n = E.popMin + Math.floor(Math.random() * (E.popMax - E.popMin + 1));
    const t0 = ctx.currentTime + 0.03;
    for (let i = 0; i < n; i++) {
      const t = t0 + Math.random() * E.popSpread;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 500 + Math.random() * 1200;
      bp.Q.value = 0.9;
      const g = ctx.createGain();
      const v = E.popVolume * (0.5 + Math.random() * 0.5) * dk;
      const len = 0.018 + Math.random() * 0.035;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.001, t + len);
      src.connect(bp).connect(g).connect(this.master);
      src.start(t, Math.random() * 1.5, len + 0.02);
    }
  }

  private makeOpponentVoice(ctx: AudioContext): OpponentVoice {
    const E = ENGINE_SOUND;
    const src = ctx.createBufferSource();
    src.buffer = this.cycleBuf;
    src.loop = true;
    // Different start points so two voices never phase-lock.
    src.start(0, Math.random() * this.cycleBuf.duration);
    const sub = ctx.createOscillator();
    sub.type = 'square';
    const subG = ctx.createGain();
    subG.gain.value = E.sub * 0.8;
    sub.connect(subG);
    sub.start();
    const mix = ctx.createGain();
    src.connect(mix);
    subG.connect(mix);
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.engCurve;
    const bass = ctx.createBiquadFilter();
    bass.type = 'lowshelf';
    bass.frequency.value = E.bassHz;
    bass.gain.value = E.bassDb;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner();
    mix.connect(shaper).connect(bass).connect(filter).connect(gain).connect(pan).connect(this.oppBus);
    return { src, sub, filter, gain, pan };
  }

  /**
   * Opponent engines, per frame: up to OPP_SOUND.voices nearest AI cars (n entries of the arrays): rpm 0..1, throttle,
   * distance (m), pan -1..1 and closing speed (m/s, + = approaching) for the Doppler shift.
   */
  updateOpponents(n: number, rpm: ArrayLike<number>, throttle: ArrayLike<number>, dist: ArrayLike<number>, pan: ArrayLike<number>, closing: ArrayLike<number>): void {
    const ctx = this.ctx;
    if (!ctx || !this.engineOn || !this.opp.length) return;
    const t = ctx.currentTime;
    const E = ENGINE_SOUND, O = OPP_SOUND;
    this.oppBus.gain.setTargetAtTime(O.level * this.duck, t, 0.1);
    for (let k = 0; k < this.opp.length; k++) {
      const v = this.opp[k];
      if (k >= n || dist[k] > O.maxDist) { v.gain.gain.setTargetAtTime(0, t, 0.08); continue; }
      const r = Math.min(1, Math.max(0, (rpm[k] - 0.3) / 0.7));
      const erpm = E.rpmLow + r * (E.rpmHigh - E.rpmLow);
      const dop = O.soundSpeed / (O.soundSpeed - Math.max(-O.maxClosing, Math.min(O.maxClosing, closing[k])));
      v.src.playbackRate.setTargetAtTime((erpm / ENGINE_REF_RPM) * dop, t, 0.03);
      v.sub.frequency.setTargetAtTime((erpm / 60) * dop, t, 0.03);
      const near = O.refDist / (O.refDist + dist[k]);
      v.gain.gain.setTargetAtTime(Math.pow(near, O.falloff) * (0.55 + 0.45 * throttle[k]), t, 0.05);
      // Air absorption: distant cars lose their top end.
      v.filter.frequency.setTargetAtTime(700 + 6500 * near * (0.6 + 0.4 * throttle[k]), t, 0.05);
      v.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan[k])) * O.panWidth, t, 0.05);
    }
  }

  setEngine(on: boolean): void {
    this.engineOn = on;
    if (!this.ctx) return;
    if (!on) {
      const t = this.ctx.currentTime;
      this.engGain.gain.setTargetAtTime(0, t, 0.08);
      this.oppBus?.gain.setTargetAtTime(0, t, 0.08);
      this.squealGain.gain.setTargetAtTime(0, t, 0.05);
      this.windGain.gain.setTargetAtTime(0, t, 0.08);
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noise(dur: number, vol: number, f0: number, f1: number, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.08, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur + 0.05);
  }

  click(): void { this.tone(880, 0.06, 'square', 0.06, 660); }
  hover(): void { this.tone(1200, 0.03, 'sine', 0.03); }
  light(): void { this.tone(520, 0.22, 'sine', 0.18); }
  go(): void { this.tone(1040, 0.5, 'sine', 0.22); }
  whoosh(): void { this.noise(1.0, 0.35, 300, 3500); this.tone(160, 0.6, 'sawtooth', 0.05, 420); }
  impact(intensity: number): void { this.noise(0.25, Math.min(0.5, 0.08 + intensity * 0.03), 900, 120, 'lowpass'); }
  kerb(): void { this.tone(90, 0.06, 'square', 0.05); }
  lap(): void { this.tone(784, 0.12, 'triangle', 0.12); setTimeout(() => this.tone(1046, 0.18, 'triangle', 0.12), 110); }
  /** Pit limiter on (two rising beeps) / off (falling). */
  limiter(on: boolean): void {
    this.tone(on ? 700 : 1100, 0.09, 'square', 0.06);
    setTimeout(() => this.tone(on ? 1100 : 700, 0.12, 'square', 0.06), 110);
  }

  /** Pit stop: wheel-gun bursts spread over the stop. */
  pitStop(seconds: number): void {
    const n = 4;
    for (let k = 0; k < n; k++) {
      const at = (0.15 + (k / n) * Math.max(0.6, seconds - 0.8)) * 1000;
      setTimeout(() => { this.noise(0.22, 0.32, 5200, 2400); this.noise(0.16, 0.2, 1800, 900); }, at);
    }
  }

  fanfare(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => setTimeout(() => this.tone(n, 0.3, 'triangle', 0.14), i * 140));
  }
}

export const audio = new AudioEngine();
