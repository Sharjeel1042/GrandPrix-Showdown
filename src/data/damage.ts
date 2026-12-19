// Car damage tuning. Each car has four damageable parts (0 = intact .. 1 = destroyed). Impacts land on the part
// facing the contact: nose -> front wing, tail -> rear wing, flanks -> that side's sidepod. Light contact and wall
// scrapes are free. Damage changes handling (DAMAGE_EFFECT), triggers the engineer's radio lines (RADIO) and, when
// extensive, the call to box. Repaired completely in the pit box.

/** Part indices into CarSim.parts. */
export const PART = { front: 0, podL: 1, podR: 2, rear: 3 } as const;
export const PART_COUNT = 4;

export const DAMAGE = {
  // ---- car-to-car: closing speed along the contact normal (m/s)
  carMinImpact: 5,
  /** Damage points per m/s above the minimum, for two equal-mass cars (heavier car takes less, lighter more). */
  carPerMs: 1.4,
  // ---- barriers: speed into the wall (m/s)
  wallMinImpact: 5,
  wallPerMs: 1.2,
  /** Cap on one single hit (points). */
  maxPerHit: 22,
  /** Seconds after a hit during which further impacts only add what exceeds it (a crash's bounces count once). */
  hitWindow: 0.6,
  /** Points that destroy a part completely (a capped hit = maxPerHit / partPoints of one part). */
  partPoints: 55,
  /** Contact direction in the car frame: forward component above this = front wing, below -this = rear wing,
   *  otherwise the sidepod on that side. */
  endArc: 0.55,
  /** A part at or above this is reported by the race engineer (once per part until repaired). */
  reportAt: 0.15,
  /** "Extensive" damage = the call to box (player radio, AI pits): any part at partBox, or all parts summing to totalBox. */
  partBox: 0.6,
  totalBox: 1.2,
} as const;

/** Handling lost at a fully destroyed part (scales linearly with that part's damage). */
export const DAMAGE_EFFECT = {
  /** Front wing: front grip available for turning in (understeer) and steering response. */
  frontTurnGrip: 0.25,
  frontSteerResponse: 0.25,
  /** Sidepods (left + right, summed, max 1): top speed and acceleration lost to drag. */
  podTopSpeed: 0.09,
  podAccel: 0.1,
  /** Rear wing: share of aerodynamic downforce lost (less cornering grip at speed: understeer through fast corners)
   *  plus a little mechanical grip. */
  rearDownforce: 0.55,
  rearGrip: 0.05,
} as const;

/** Engineer lines: subtitle text + an optional recording in src/audio/voice/ (name + .mp3/.ogg/.m4a/.wav).
 *  Missing recordings play the subtitle with a radio squelch only. */
export const RADIO = {
  boxText: 'Box, box, box, box. Pit confirm, please.',
  boxVoice: 'RaceEngineer_Box_1',
  frontText: 'Front wing damage, watch out for understeer.',
  frontVoice: 'FrontWingDamage',
  podText: 'Damage to the side pods, watch out for increased drag.',
  podVoice: 'SidePodDamage',
  rearText: 'Rear wing damage, watch out for understeer.',
  rearVoice: 'RearWingDamage',
  /** Finish lines: a win, a podium (P2/P3) and winning the championship (replaces the other two). */
  winText: "That's a race win, good job.",
  winVoice: 'P1',
  podiumText: 'Good job, a podium finish.',
  podiumVoice: 'Podium',
  champText: 'YEEAAAA, YEEAA, OH MY LORD, YOU ARE THE WORLD CHAMPION, THE WORLD CHAMPION. ... You put in the work bud. Good job.',
  champVoice: 'Championship win',
  /** Seconds the subtitle stays on screen when there is no recording (otherwise: recording length + 0.8 s). */
  subtitleSeconds: 4.5,
  /** Pause between two queued lines (s). */
  gap: 0.6,
} as const;

/** Total damage of a parts array, and whether it is extensive (the call to box). */
export function damageTotal(parts: ArrayLike<number>): number {
  let t = 0;
  for (let k = 0; k < PART_COUNT; k++) t += parts[k];
  return t;
}
export function damageExtensive(parts: ArrayLike<number>): boolean {
  for (let k = 0; k < PART_COUNT; k++) if (parts[k] >= DAMAGE.partBox) return true;
  return damageTotal(parts) >= DAMAGE.totalBox;
}

/**
 * Pit lane beside the start straight (distances are metres relative to the start line, negative = before it).
 * Entering the lane switches the pit limiter on and the car drives itself to its team's box, is repaired, released,
 * and the limiter switches off at the limiter-end line. Layout across the lane, from the road edge outwards:
 * painted separation (sep) | fast lane (laneW) | team boxes (boxDepth) | pit wall/garages.
 */
export const PIT = {
  /** Default side of the start straight (tracks can override with TrackDef.pitSide). */
  side: 'right' as 'left' | 'right',
  entry: -135,
  exit: 115,
  /** Limiter on/off lines. */
  limiterIn: -112,
  limiterOut: 92,
  /** Length of the entry/exit openings where the lane joins the track (no separation line). */
  mouth: 26,
  sep: 1.4,
  laneW: 5,
  boxDepth: 5,
  wallClear: 1.0,
  /** Barrier lead-in/out beyond the lane ends. */
  taper: 30,
  /** One box per team (CARS order), centres from boxFirst every boxSpacing; boxLength along the lane. */
  boxFirst: -84,
  boxSpacing: 15,
  boxLength: 7,
  /** Pit-lane speed limit (m/s; 22.2 = 80 km/h) and the limiter's braking when entering too fast (m/s^2). */
  limit: 22.2,
  limiterDecel: 28,
  /** Service time: base + per unit of total part damage (s): a new front wing alone (1.0) adds perDamage. */
  baseTime: 2.4,
  perDamage: 2.6,
  /** AI pits when its damage is extensive (damageExtensive) and at least one more lap remains after this one;
   *  it decides this far (m) before the pit entry. */
  aiDecision: 420,
} as const;
