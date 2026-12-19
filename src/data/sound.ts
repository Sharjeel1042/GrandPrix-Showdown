// Engine sound tuning (synthesized in src/audio/AudioEngine.ts): a deep, aggressive V8.
// The sound is built from one 720-degree engine cycle (8 exhaust pulses of uneven strength and timing, like two
// cylinder banks with different pipe lengths), looped and pitched by rpm. The unevenness repeats once per cycle and
// once per crank turn, which gives the deep, rough undertone; combustion noise is switched on by each pulse.
// Firing rate = rpm / 15 Hz (a V8 fires 4 times per crank revolution).

export const ENGINE_SOUND = {
  /** Engine rpm at the bottom / top of the car's per-gear 0..1 rpm value (CarSim.rpm), at idle and with boost. */
  rpmLow: 7200,
  rpmHigh: 15000,
  rpmIdle: 3400,
  boostRpm: 500,
  /** Strength and timing offset (fraction of the firing interval) of the 8 pulses of one engine cycle. */
  pulseAmp: [1, 0.72, 0.9, 0.64, 0.96, 0.7, 0.86, 0.6],
  pulseShift: [0, 0.06, -0.03, 0.08, 0.01, 0.05, -0.04, 0.09],
  /** Pulse shape, in firing intervals: attack, decay and the ring of the exhaust pipe (cycles per interval). */
  pulseAttack: 0.04,
  pulseDecay: 0.32,
  pulseRing: 1.6,
  pulseRingMix: 0.55,
  /** Sub-octave body: a soft square at the crank rate (firing / 4) mixed under the pulses. */
  sub: 0.16,
  /** Combustion noise gated by the pulses (grit), and its band. */
  grit: 1.4,
  gritHz: 1400,
  /** Waveshaper drive (aggression) and asymmetry. */
  drive: 5,
  asym: 0.25,
  /** Bass boost (low shelf) and a mid bark (peaking) after the drive. */
  bassHz: 160,
  bassDb: 7,
  barkHz: 1100,
  barkDb: 5,
  /** Lowpass cut-off on and off the throttle (Hz) at full rpm. */
  brightOn: 7500,
  brightOff: 1500,
  /** Overall level: base, plus throttle, plus rpm. */
  gainBase: 0.11,
  gainThrottle: 0.18,
  gainRpm: 0.1,
  /** Upshift: level dip (fraction) and its length (s). */
  shiftDip: 0.8,
  shiftTime: 0.06,
  /** Overrun crackles when lifting at rpm above popRpm (0..1): count range and spread (s). */
  popRpm: 0.5,
  popMin: 4,
  popMax: 9,
  popSpread: 0.6,
  popVolume: 0.4,
} as const;

/** AI car engines: the nearest AI cars each get a lighter copy of the engine voice. */
export const OPP_SOUND = {
  voices: 3,
  /** Level of the opponent bus relative to the player's engine. */
  level: 0.55,
  /** Distance (m) at which a car is at half its close level; falloff exponent; beyond maxDist it is silent. */
  refDist: 12,
  falloff: 1.5,
  maxDist: 160,
  /** Doppler: speed of sound (m/s) and the closing-speed clamp. */
  soundSpeed: 343,
  maxClosing: 90,
  /** Stereo width of the panning (0..1). */
  panWidth: 0.85,
} as const;
