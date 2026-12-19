// AI skill per difficulty. speedScale multiplies the AI's corner-speed targets and power,
// mistakeRate is mistakes per minute, aggression 0..1 drives overtaking/defending decisions.
export type DifficultyId = 'easy' | 'medium' | 'hard';

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Multiplier on the AI's target corner speeds (grip usage; above 1 = faster than the safe speed). */
  cornerScale: number;
  /** Multiplier on the braking the AI plans with (above 1 = brakes later, closer to the limit). */
  brakeScale: number;
  /** Multiplier on AI engine power. */
  powerScale: number;
  mistakesPerMinute: number;
  aggression: number;
  /** 0..1 how well AI times its ability. */
  abilitySkill: number;
  /** Max rubber-band adjustment (fraction). Capped at 0.05 by design. */
  rubberBand: number;
  /** Racecraft. holdInside: keeps its line when alongside on the inside of a corner (the car behind on the
   *  outside still yields). brakeAttack: target-speed multiplier while lunging up the inside under braking
   *  (1 = no lunges). coverInside: moves to the inside before a braking zone when attacked (never late). */
  holdInside: boolean;
  brakeAttack: number;
  coverInside: boolean;
}

export const DIFFICULTIES: Record<DifficultyId, DifficultyDef> = {
  easy: { id: 'easy', label: 'Easy', cornerScale: 0.86, brakeScale: 1, powerScale: 0.93, mistakesPerMinute: 2.0, aggression: 0.25, abilitySkill: 0.4, rubberBand: 0.05, holdInside: false, brakeAttack: 1, coverInside: false },
  medium: { id: 'medium', label: 'Medium', cornerScale: 0.93, brakeScale: 1, powerScale: 0.97, mistakesPerMinute: 1.0, aggression: 0.55, abilitySkill: 0.75, rubberBand: 0.04, holdInside: false, brakeAttack: 1, coverInside: false },
  hard: { id: 'hard', label: 'Hard', cornerScale: 1.06, brakeScale: 1.2, powerScale: 1.0, mistakesPerMinute: 0.35, aggression: 0.85, abilitySkill: 1.0, rubberBand: 0.03, holdInside: true, brakeAttack: 1.05, coverInside: true },
};

/** Skill used by the headless balance simulation (a near-perfect bot). */
export const SIM_DIFFICULTY: DifficultyDef = { id: 'hard', label: 'Sim', cornerScale: 0.985, brakeScale: 1, powerScale: 1, mistakesPerMinute: 0, aggression: 0.5, abilitySkill: 1, rubberBand: 0, holdInside: false, brakeAttack: 1, coverInside: false };

/** AI traffic avoidance (all difficulties). Contact damages both cars, so the AI keeps its distance. */
export const AI_AVOID = {
  /** Lateral overlap (m) at which a car ahead counts as in our path. */
  pathWidth: 2.7,
  /** Gap kept behind a car in our path: metres + seconds of our speed. */
  gap: 8,
  gapPerMs: 0.12,
  /** Deceleration assumed when planning to match a slower car's speed (m/s^2, below real braking for margin). */
  decel: 13,
  /** Extra metres per m/s of closing speed at which the AI starts moving out to pass. */
  passLead: 1.4,
  /** Side by side in a corner, the car behind by more than yieldGap metres lifts to yieldMul of its speed. */
  yieldGap: 1.0,
  yieldMul: 0.94,
  /** Defending (moving to cover a car behind) only while it is between these gaps (m) behind. */
  defendMin: 9,
  defendMax: 20,
  /** Racecraft (DifficultyDef.holdInside / brakeAttack / coverInside). A corner counts from this curvature (1/m);
   *  a braking zone is ahead when the target speed this far ahead (m + s of speed) is brakeMargin m/s below ours. */
  cornerCurv: 1 / 250,
  brakeLook: 10,
  brakeLookPerMs: 1.2,
  brakeMargin: 4,
  /** Late-braking attack: starts within attackGap m of the car ahead, aims attackLat m to its inside. */
  attackGap: 22,
  attackLat: 3.2,
  /** Lateral clearance (m) from the attacked car before braking later; the move ends once ahead by lungeDone m,
   *  or after lungeMax s. */
  lungeClear: 2.3,
  /** Only lunge when closing faster than this (m/s) on a lone car, and not in the first lungeAfter s of a race. */
  lungeClosing: 1,
  lungeAfter: 15,
  lungeDone: 4,
  lungeMax: 5,
  /** Covering the inside: offset (m) towards the inside of the next corner when an attacker is defendMin..coverMax m behind. */
  coverLat: 2.4,
  coverMax: 26,
  /** Leave room (all difficulties): while another car overlaps us (within roomGap m along the track) we never aim
   *  closer than room m to it sideways, so nobody turns in on a car alongside. */
  room: 2.5,
  roomGap: 5,
  /** Strength of the sideways push away from a car alongside (1 = 1 m per m of overlap). */
  repel: 1.5,
} as const;
