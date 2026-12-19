// All car tuning lives here. Units: metres, seconds, m/s, m/s^2, kg.
// Balance is verified with `npm run sim` (see src/tests/sim.ts).

export type AbilityKind = 'slipstream' | 'nitro' | 'shove' | 'phase' | 'downforce';

export interface AbilityEffect {
  /** Extra forward acceleration (m/s^2) while active and on throttle. */
  accelAdd?: number;
  /** Multiplier on top speed. */
  topSpeedMul?: number;
  /** Multiplier on lateral grip. */
  gripMul?: number;
  /** Multiplier on braking deceleration. */
  brakeMul?: number;
  /** Multiplier on drafting range (Viper). */
  draftRangeMul?: number;
  /** Pass through other cars (Specter). */
  ghost?: boolean;
  /** Immune to collision slowdown and spins out cars it touches (Titan). */
  shove?: boolean;
  /** No speed loss when scraping barriers (Specter). */
  wallNoLoss?: boolean;
}

export interface AbilityDef {
  kind: AbilityKind;
  name: string;
  description: string;
  /** Seconds the ability stays active. */
  duration: number;
  /** Seconds to fill the energy meter from empty while driving normally. */
  chargeTime: number;
  /** Seconds after the ability ends before energy starts charging again. */
  cooldown: number;
  effect: AbilityEffect;
  /** Replaces `effect` while the car is in a draft (Viper's Slipstream Surge). */
  draftEffect?: AbilityEffect;
}

export interface CarStats {
  /** Top speed on the flat, no draft (m/s). */
  topSpeed: number;
  /** Engine acceleration at low speed (m/s^2). */
  accel: number;
  /** Mechanical lateral grip (m/s^2). */
  grip: number;
  /** Aero grip coefficient: extra lateral grip = downforce * v^2. */
  downforce: number;
  /** Braking deceleration (m/s^2) before aero. */
  brake: number;
  /** Mass in kg; affects collisions and how easily the car spins. */
  mass: number;
  /** Steering response (yaw rate approach rate, 1/s). Lower = lazier turn-in. */
  steerResponse: number;
  /** Drafting strength multiplier (1 = normal). */
  draftStrength: number;
  /** Drafting range in metres. */
  draftRange: number;
  /** 0..1 how easily the rear steps out when braking/turning (light cars spin easier). */
  spinTendency: number;
}

export interface CarShape {
  noseLength: number;
  bodyWidth: number;
  sidepodWidth: number;
  frontWingWidth: number;
  rearWingHeight: number;
  rearWingWidth: number;
  engineCoverHeight: number;
}

export interface CarDef {
  id: string;
  name: string;
  team: string;
  tagline: string;
  weakness: string;
  colors: { primary: number; secondary: number; accent: number; helmet: number };
  shape: CarShape;
  stats: CarStats;
  ability: AbilityDef;
}

export const CARS: readonly CarDef[] = [
  {
    id: 'viper',
    name: 'Apex Viper',
    team: 'Apex Motorsport Collective',
    tagline: 'Long-straight specialist. Lives in the tow.',
    weakness: 'Average corner grip.',
    colors: { primary: 0x00665e, secondary: 0x0b0f0e, accent: 0xcedc00, helmet: 0xffffff }, // Aston Martin-style green / lime,
    shape: { noseLength: 1.55, bodyWidth: 0.78, sidepodWidth: 0.62, frontWingWidth: 1.9, rearWingHeight: 0.92, rearWingWidth: 0.95, engineCoverHeight: 0.62 },
    stats: { topSpeed: 96.0, accel: 12.4, grip: 15.9, downforce: 0.00120, brake: 30.0, mass: 745, steerResponse: 9.0, draftStrength: 1.6, draftRange: 42, spinTendency: 0.45 },
    ability: {
      kind: 'slipstream',
      name: 'Slipstream Surge',
      description: 'Fire it while in a tow for a huge speed burst and a longer draft. Works weaker in clean air.',
      duration: 4.0,
      chargeTime: 20,
      cooldown: 2,
      effect: { accelAdd: 5.0, topSpeedMul: 1.05, draftRangeMul: 1.8 },
      draftEffect: { accelAdd: 9.0, topSpeedMul: 1.12, draftRangeMul: 1.8 },
    },
  },
  {
    id: 'nova',
    name: 'Nova Comet',
    team: 'Nova Racing Lab',
    tagline: 'Explosive launch and the quickest acceleration on the grid.',
    weakness: 'Lower top speed; light and easy to spin.',
    colors: { primary: 0xff8000, secondary: 0x1c1c22, accent: 0x47c7fc, helmet: 0xffe14d }, // McLaren-style papaya / blue,
    shape: { noseLength: 1.35, bodyWidth: 0.72, sidepodWidth: 0.55, frontWingWidth: 1.8, rearWingHeight: 0.98, rearWingWidth: 0.9, engineCoverHeight: 0.58 },
    stats: { topSpeed: 88.5, accel: 13.6, grip: 15.9, downforce: 0.00122, brake: 30.5, mass: 690, steerResponse: 10.5, draftStrength: 1.0, draftRange: 30, spinTendency: 0.8 },
    ability: {
      kind: 'nitro',
      name: 'Nitro Burst',
      description: 'A short, violent 2.5 s acceleration boost. Best fired out of slow corners.',
      duration: 2.5,
      chargeTime: 20,
      cooldown: 2,
      effect: { accelAdd: 11.0, topSpeedMul: 1.06 },
    },
  },
  {
    id: 'titan',
    name: 'Titan Bulwark',
    team: 'Bulwark Heavy Industries Racing',
    tagline: 'A rolling fortress. Nothing moves it off its line.',
    weakness: 'Slowest to turn and to accelerate.',
    colors: { primary: 0xa7adb4, secondary: 0x111214, accent: 0x00d2be, helmet: 0xffffff }, // Mercedes-style silver / black / teal,
    shape: { noseLength: 1.45, bodyWidth: 0.88, sidepodWidth: 0.72, frontWingWidth: 2.0, rearWingHeight: 0.9, rearWingWidth: 1.0, engineCoverHeight: 0.7 },
    stats: { topSpeed: 94.5, accel: 12.3, grip: 16.4, downforce: 0.00128, brake: 30.5, mass: 830, steerResponse: 7.0, draftStrength: 1.0, draftRange: 30, spinTendency: 0.2 },
    ability: {
      kind: 'shove',
      name: 'Iron Shove',
      description: 'For 4 s you ignore collision slowdown and spin out any rival you touch. Also a small power bump.',
      duration: 4.0,
      chargeTime: 20,
      cooldown: 2,
      effect: { shove: true, accelAdd: 2.5, topSpeedMul: 1.03 },
    },
  },
  {
    id: 'specter',
    name: 'Specter Ghost',
    team: 'Specter Phantom Works',
    tagline: 'Perfectly balanced. Slips through traffic like smoke.',
    weakness: 'Long recharge time.',
    colors: { primary: 0xdc0000, secondary: 0x1a1a1a, accent: 0xffeb00, helmet: 0xffeb00 }, // Ferrari-style red / yellow,
    shape: { noseLength: 1.5, bodyWidth: 0.76, sidepodWidth: 0.6, frontWingWidth: 1.9, rearWingHeight: 0.95, rearWingWidth: 0.95, engineCoverHeight: 0.6 },
    stats: { topSpeed: 93.0, accel: 12.9, grip: 16.4, downforce: 0.00127, brake: 31.0, mass: 740, steerResponse: 9.5, draftStrength: 1.0, draftRange: 30, spinTendency: 0.45 },
    ability: {
      kind: 'phase',
      name: 'Phase Dash',
      description: '3 s of ghost mode: pass straight through rivals and scrape barriers without losing speed.',
      duration: 3.0,
      chargeTime: 28,
      cooldown: 3,
      effect: { ghost: true, wallNoLoss: true, accelAdd: 2.0, topSpeedMul: 1.03 },
    },
  },
  {
    id: 'falcon',
    name: 'Aero Falcon',
    team: 'Falcon Aero Dynamics',
    tagline: 'Glued to the road. King of the twisty stuff.',
    weakness: 'Lowest top speed.',
    colors: { primary: 0x1e2a5a, secondary: 0xdc0a2d, accent: 0xffc906, helmet: 0xffffff }, // Red Bull-style navy / red / yellow,
    shape: { noseLength: 1.4, bodyWidth: 0.76, sidepodWidth: 0.6, frontWingWidth: 2.05, rearWingHeight: 1.05, rearWingWidth: 1.05, engineCoverHeight: 0.6 },
    stats: { topSpeed: 86.5, accel: 12.4, grip: 16.95, downforce: 0.00137, brake: 32.0, mass: 745, steerResponse: 10.0, draftStrength: 1.0, draftRange: 30, spinTendency: 0.35 },
    ability: {
      kind: 'downforce',
      name: 'Downforce Mode',
      description: '5 s of massive cornering grip and braking. Corner speeds rise, top speed drops.',
      duration: 5.0,
      chargeTime: 22,
      cooldown: 2,
      effect: { gripMul: 1.28, brakeMul: 1.25, topSpeedMul: 0.93 },
    },
  },
];

export function getCar(id: string): CarDef {
  return CARS.find((c) => c.id === id) ?? CARS[0];
}

/** Global ability-energy rules. */
export const ENERGY = {
  /** Charge-rate multiplier while driving cleanly (on track, no wall contact for a few seconds). */
  cleanMul: 1.35,
  /** Seconds without a wall hit / off-road before driving counts as clean. */
  cleanDelay: 3,
  /** Energy granted per overtake. */
  overtakeBonus: 0.12,
  /** Extra charge-rate multiplier while drafting. */
  draftMul: 1.25,
};

/**
 * Overtake mode (every car, key V / RB / OT button): a short power boost to complete a pass, then a cooldown.
 * Not available in the pit lane (limiter on).
 */
export const OVERTAKE = {
  duration: 2.5,
  cooldown: 15,
  accelAdd: 4.5,
  topSpeedMul: 1.06,
  /** AI uses it when attacking a car within this gap (m) on a straight. */
  aiGap: 28,
};

/** 0..10 stat bars for the garage, normalised across the roster. */
export function statBars(car: CarDef): { label: string; value: number }[] {
  const norm = (v: number, sel: (c: CarDef) => number) => {
    const vals = CARS.map(sel);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    return hi === lo ? 7 : 3 + (7 * (v - lo)) / (hi - lo);
  };
  const s = car.stats;
  const handling = (c: CarDef) => c.stats.grip + c.stats.downforce * 3600 + c.stats.steerResponse * 0.25;
  return [
    { label: 'Top speed', value: norm(s.topSpeed, (c) => c.stats.topSpeed) },
    { label: 'Acceleration', value: norm(s.accel, (c) => c.stats.accel) },
    { label: 'Handling', value: norm(handling(car), handling) },
    { label: 'Braking', value: norm(s.brake, (c) => c.stats.brake) },
    { label: 'Weight', value: norm(s.mass, (c) => c.stats.mass) },
  ];
}
