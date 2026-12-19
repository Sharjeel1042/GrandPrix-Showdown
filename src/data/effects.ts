// Visual tyre effects tuning (skid marks + smoke/dust). Used by src/game/TyreFX.ts; per-quality particle budgets
// live in the quality presets (src/game/Quality.ts).

export const TYRE_FX = {
  // ---- skid marks
  /** Ring buffer size (quads). Oldest marks are overwritten. 4 verts each. */
  skidSegments: 2400,
  /** Slip intensity (CarSim.slip, 0..1) above which a tyre leaves a mark. */
  skidThreshold: 0.18,
  /** Max opacity of a mark. */
  skidAlpha: 0.55,
  /** Mark colour (linear grey, multiplied into the road). */
  skidShade: 0.02,
  /** Tyre contact width (m). */
  skidWidth: 0.34,
  /** Lay a new segment every this many metres. */
  skidStep: 0.7,
  /** Gap (m) between frames that breaks a trail instead of bridging it (reset teleports). */
  skidBreak: 4,
  /** Height above the car's ground point (m). */
  skidLift: 0.035,

  // ---- smoke / dust
  /** Pool size. Quality presets choose a budget up to this. */
  smokeMax: 320,
  /** Only cars within this distance of the camera emit (m). */
  emitRadius: 140,
  /** Slip intensity above which a tyre smokes on tarmac. */
  smokeThreshold: 0.3,
  /** Puffs per second per tyre at intensity 1. */
  smokeRate: 22,
  smokeLife: 1.6,
  smokeAlpha: 0.32,
  smokeColor: 0xd8d8dc,
  /** Size multiplier reached at end of life (1 + grow). */
  smokeGrow: 2.4,
  /** Velocity damping per second. */
  smokeDrag: 2.2,
  /** Grass dust: puffs per second per tyre at speed, minimum speed (m/s). */
  dustRate: 9,
  dustSpeed: 6,
  dustLife: 1.1,
  dustAlpha: 0.45,
  dustColor: 0x9c8a66,

  // ---- visual-only triggers the sim doesn't model as slip
  /** Launch wheelspin: full throttle below this speed (m/s) in gears 1-2. */
  launchSpeed: 11,
  launchIntensity: 0.42,
  /** Hard braking (brake > 0.8) above this speed (m/s) counts as a light lock-up. */
  lockSpeed: 25,
  lockIntensity: 0.3,
  /** Handbrake above this speed (m/s) slides the rear tyres. */
  handbrakeSpeed: 8,
  handbrakeIntensity: 0.55,
} as const;

// Underbody sparks: the skid plank scraping the tarmac. Random short bursts on the road at speed; continuous
// while the car rides a kerb. Per-quality particle budgets live in the quality presets (src/game/Quality.ts).
export const SPARKS = {
  /** Pool size. Quality presets choose a budget up to this. */
  max: 480,
  /** Only cars within this distance of the camera emit (m). */
  emitRadius: 120,
  // ---- road: random bursts, more likely the faster the car goes
  /** Below this speed (m/s) no random road sparks. */
  roadMinSpeed: 38,
  /** At this speed (m/s) bursts reach roadChance per second. */
  roadFullSpeed: 85,
  /** Bursts per second at roadFullSpeed. */
  roadChance: 0.9,
  /** Burst length range (s). */
  burstMin: 0.08,
  burstMax: 0.35,
  /** Sparks per second during a burst. */
  roadRate: 140,
  // ---- kerb: always while the car's underside is on a kerb
  kerbMinSpeed: 6,
  /** Sparks per second on a kerb at kerbBump = 1. */
  kerbRate: 170,
  // ---- particle look/motion
  /** Fraction of the car's velocity a spark inherits (rest flies backwards relative to the car). */
  inheritMin: 0.55,
  inheritMax: 0.85,
  /** Random sideways / upward launch speed (m/s). */
  spread: 2.6,
  upMin: 0.4,
  upMax: 2.8,
  gravity: 14,
  /** Vertical speed kept after hitting the road. */
  bounce: 0.3,
  /** Horizontal speed kept after hitting the road. */
  bounceFriction: 0.6,
  lifeMin: 0.18,
  lifeMax: 0.5,
  /** Streak length = speed * tail seconds, capped (m). */
  tail: 0.022,
  maxTail: 1.6,
  /** Streak width (m). */
  width: 0.075,
  /** Underside emission area (local z range, half-width in x), metres. */
  plankZMin: -1.7,
  plankZMax: 0.5,
  plankHalfWidth: 0.32,
} as const;

// Side mirrors (HUD). Layout/size is in CSS (.hud .mirror); refresh rate per quality in src/game/Quality.ts.
export const MIRRORS = {
  /** Vertical field of view (degrees). */
  fov: 24,
  /** Far plane (m): keeps the mirror passes cheap. */
  far: 320,
  /** Mirror position on the car: half-width out from the centre line, forward of the car origin, height (m). */
  offsetX: 0.8,
  offsetZ: 0.45,
  height: 1.02,
  /** Outward yaw (rad) and downward tilt (rad). */
  toeOut: 0.17,
  down: 0.05,
  /** Render-target resolution cap relative to CSS pixels. */
  maxPixelRatio: 1.25,
} as const;

// Pit crew (src/game/PitCrew.ts): one InstancedMesh for every team's crew, shown while its car comes in, is serviced
// and leaves. Positions are in the car frame: x = left (+) / right (-), z = forward; `lane` = flip x to the side of the
// fast lane. `kneel` squashes the figure (wheel gunners, jack crew); everyone faces the car.
export const PIT_CREW = {
  /** Show the crew when its car is this close (m along the lane) to the box. */
  showWithin: 70,
  /** Figure height (m). */
  height: 1.78,
  members: [
    // wheel gunners (kneeling at each wheel) and tyre carriers behind them
    { x: 1.5, z: 1.62, kneel: true }, { x: -1.5, z: 1.62, kneel: true },
    { x: 1.48, z: -1.52, kneel: true }, { x: -1.48, z: -1.52, kneel: true },
    { x: 2.15, z: 2.15, kneel: false }, { x: -2.15, z: 2.15, kneel: false },
    { x: 2.1, z: -2.05, kneel: false }, { x: -2.1, z: -2.05, kneel: false },
    // front and rear jack, front-wing crew, lollipop / release at the front on the lane side
    { x: 0, z: 3.35, kneel: true }, { x: 0, z: -3.05, kneel: true },
    { x: 1.05, z: 2.75, kneel: false }, { x: -1.05, z: 2.75, kneel: false },
    { x: 1.9, z: 3.7, kneel: false, lane: true },
  ] as { x: number; z: number; kneel: boolean; lane?: boolean }[],
} as const;

/** Cars further than this from the camera (m) use the low-detail body (same draw calls, fewer triangles). */
export const CAR_LOD_DISTANCE = 45;

/** Dynamic racing line (Settings / race setup): a ribbon on the racing line ahead of the player, green where the
 *  player can accelerate, red where they need to brake for the speed ahead, blending smoothly through yellow. */
export const RACING_LINE = {
  /** Ribbon width (m), samples along it, and how far ahead it reaches (m: base + per m/s of speed, capped). */
  width: 0.9,
  samples: 110,
  startAhead: 3,
  aheadBase: 60,
  aheadPerMs: 2.3,
  aheadMax: 240,
  /** Corner-speed scale of the target profile (below the AI's limit: a human-friendly target). */
  cornerScale: 0.94,
  /** Speed difference (m/s) over which the colour goes from green (target - margin) to red (target + margin). */
  margin: 5,
  /** Colour smoothing rate (1/s) and the ribbon's opacity. */
  smoothing: 7,
  alpha: 0.72,
  green: [0.15, 0.95, 0.35],
  yellow: [1.0, 0.85, 0.1],
  red: [1.0, 0.12, 0.08],
} as const;
