// Championship points for positions 1..10.
export const POINTS: readonly number[] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

export function pointsFor(position: number): number {
  return POINTS[position - 1] ?? 0;
}

/** Tracks unlocked at the start of a new save. */
export const INITIAL_UNLOCKED = 3;
/** Finishing a race on the newest unlocked circuit (any position) unlocks the next one. */
