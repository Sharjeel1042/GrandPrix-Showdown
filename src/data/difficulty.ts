// AI skill per difficulty. speedScale multiplies the AI's corner-speed targets and power,
// mistakeRate is mistakes per minute, aggression 0..1 drives overtaking/defending decisions.
export type DifficultyId = 'easy' | 'medium' | 'hard';

export interface DifficultyDef {
  id: DifficultyId;
  label: string;
  /** Multiplier on the AI's target corner speeds (grip usage). */
  cornerScale: number;
  /** Multiplier on AI engine power. */
  powerScale: number;
  mistakesPerMinute: number;
  aggression: number;
  /** 0..1 how well AI times its ability. */
  abilitySkill: number;
  /** Max rubber-band adjustment (fraction). Capped at 0.05 by design. */
  rubberBand: number;
}

export const DIFFICULTIES: Record<DifficultyId, DifficultyDef> = {
  easy: { id: 'easy', label: 'Easy', cornerScale: 0.86, powerScale: 0.93, mistakesPerMinute: 2.0, aggression: 0.25, abilitySkill: 0.4, rubberBand: 0.05 },
  medium: { id: 'medium', label: 'Medium', cornerScale: 0.93, powerScale: 0.97, mistakesPerMinute: 1.0, aggression: 0.55, abilitySkill: 0.75, rubberBand: 0.04 },
  hard: { id: 'hard', label: 'Hard', cornerScale: 0.985, powerScale: 1.0, mistakesPerMinute: 0.35, aggression: 0.85, abilitySkill: 1.0, rubberBand: 0.03 },
};

/** Skill used by the headless balance simulation (a near-perfect bot). */
export const SIM_DIFFICULTY: DifficultyDef = { id: 'hard', label: 'Sim', cornerScale: 0.985, powerScale: 1, mistakesPerMinute: 0, aggression: 0.5, abilitySkill: 1, rubberBand: 0 };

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
  /** Strength of the sideways push away from a car alongside (1 = 1 m per m of overlap). */
  repel: 1.5,
} as const;
