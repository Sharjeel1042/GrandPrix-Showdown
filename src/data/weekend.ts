// Race weekend: optional practice and qualifying sessions (timed) before the race. Qualifying sets the grid.

export const WEEKEND = {
  /** Session lengths (s). */
  practiceSeconds: 300,
  qualifyingSeconds: 300,
  /** After the chequered flag the lap in progress may still be completed, for at most this long (s). */
  overtimeSeconds: 150,
  /** AI cars leave one by one, this many seconds apart, so they spread around the lap. */
  aiStagger: 3,
} as const;

/** Race lap choices offered in the setup screens. */
export const LAP_OPTIONS = [3, 5, 7, 10, 15] as const;
