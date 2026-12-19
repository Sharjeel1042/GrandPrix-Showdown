// All circuits are pure data. Adding a track = adding an entry here (and it is validated at startup in dev).
// points: polygon vertices [x, z, filletRadius, y?] in metres. The polygon is filleted with the given corner
// radii and then run through a closed centripetal Catmull-Rom spline. Travel follows the vertex order.
// The start/finish line sits at the beginning of the segment that leads into vertex 0.

export type TrackCategory = 'High-speed' | 'Mixed' | 'Technical';
export type ThemeId = 'desert' | 'mountain' | 'neon' | 'sunset' | 'harbor' | 'dunes' | 'forest' | 'city' | 'alpine' | 'park';
export type TimeOfDay = 'day' | 'evening' | 'night' | 'sunset' | 'overcast';
export type BarrierKind = 'wall' | 'armco' | 'tyres';

export interface TrackDef {
  id: string;
  name: string;
  category: TrackCategory;
  description: string;
  points: [number, number, number, number?][];
  scale?: number;
  /** Road width (constant per track). */
  width: number;
  /** Run-off from road edge to barrier. */
  runoff: number;
  /** Default lap count for quick races. */
  laps: number;
  theme: ThemeId;
  timeOfDay: TimeOfDay;
  /** Tyre grip multiplier for the asphalt (1 = dry and grippy). */
  surfaceGrip: number;
  barrier: BarrierKind;
  /** Where the start line sits along the segment from the last vertex to vertex 0 (0..1, default 0.55). */
  startAt?: number;
  /** Optional tunnel covering the corners at these two vertex indices (plus some lead-in/out). */
  tunnel?: [number, number];
  /** Fog density multiplier (1 = theme default). */
  fog?: number;
  /** Side of the start straight for the pit lane (default PIT.side). */
  pitSide?: 'left' | 'right';
}

export const TRACKS: readonly TrackDef[] = [
  // ---------------------------------------------------------------- HIGH-SPEED
  {
    id: 'skyline',
    name: 'Skyline Speedway',
    category: 'High-speed',
    description: 'A colossal flat-out straight broken by two fast chicanes. Sun-baked desert edge.',
    points: [
      [350, 0, 260], [430, -18, 260], [1050, -18, 260], [1130, 0, 260],
      [1900, 0, 130], [2000, 250, 110], [1700, 420, 160], [1100, 470, 300],
      [500, 380, 200], [0, 470, 90], [-300, 300, 80], [-280, 60, 90],
    ],
    scale: 0.82,
    width: 15,
    runoff: 12,
    laps: 3,
    theme: 'desert',
    timeOfDay: 'day',
    surfaceGrip: 1.0,
    barrier: 'armco',
  },
  {
    id: 'thunder',
    name: 'Thunder Ridge',
    category: 'High-speed',
    description: 'Fast, flowing sweepers rolling over a mountain ridge in the evening light.',
    points: [
      [900, 0, 200, 0], [1300, 200, 250, 6], [1250, 600, 180, 16], [900, 750, 220, 20],
      [600, 600, 160, 14], [350, 800, 180, 10], [-50, 750, 200, 6], [-300, 450, 150, 3], [-200, 150, 180, 0],
    ],
    scale: 1.0,
    width: 14,
    runoff: 10,
    laps: 3,
    theme: 'mountain',
    timeOfDay: 'evening',
    surfaceGrip: 1.0,
    barrier: 'armco',
  },
  {
    id: 'aurora',
    name: 'Aurora Ring',
    category: 'High-speed',
    description: 'A wide, ultra-fast near-oval under a neon night and a shimmering aurora. One slow hairpin.',
    points: [
      [1200, 0, 250], [1200, 520, 250], [150, 330, 150], [-300, 260, 22], [150, 190, 150],
    ],
    scale: 1.0,
    width: 16,
    runoff: 12,
    laps: 3,
    theme: 'neon',
    timeOfDay: 'night',
    surfaceGrip: 1.0,
    barrier: 'wall',
  },
  {
    id: 'redline',
    name: 'Redline Raceway',
    category: 'High-speed',
    description: 'Two enormous straights joined by heavy-braking hairpins. Built for overtaking at sunset.',
    points: [
      [1450, 65, 26], [750, 140, 400], [-100, 130, 32], [-100, 0, 32],
    ],
    scale: 1.0,
    width: 14,
    runoff: 12,
    laps: 3,
    theme: 'sunset',
    timeOfDay: 'sunset',
    surfaceGrip: 1.0,
    barrier: 'tyres',
  },
  // ---------------------------------------------------------------- MIXED
  {
    id: 'harbor',
    name: 'Harbor Grand Prix',
    category: 'Mixed',
    description: 'A coastal street circuit squeezed between walls, cranes and the open water.',
    points: [
      [800, 0, 60], [900, -150, 40], [700, -300, 25], [400, -280, 120], [200, -420, 30],
      [-200, -400, 45], [-350, -200, 80], [-250, -60, 30], [-100, 0, 50],
    ],
    scale: 1.0,
    width: 13,
    runoff: 3,
    laps: 3,
    theme: 'harbor',
    timeOfDay: 'day',
    surfaceGrip: 0.97,
    barrier: 'wall',
  },
  {
    id: 'mirage',
    name: 'Mirage Desert Circuit',
    category: 'Mixed',
    description: 'A wide road with long, fast corners and one tight complex, wrapped in dusty haze.',
    points: [
      [1200, 0, 300], [1600, 400, 350], [1300, 900, 250], [700, 1000, 300],
      [400, 900, 30], [420, 700, 30], [200, 650, 30], [-100, 800, 200], [-300, 400, 280], [-100, 0, 200],
    ],
    scale: 0.85,
    width: 16,
    runoff: 10,
    laps: 3,
    theme: 'dunes',
    timeOfDay: 'day',
    surfaceGrip: 0.95,
    barrier: 'tyres',
    fog: 1.6,
  },
  {
    id: 'cascade',
    name: 'Cascade Forest',
    category: 'Mixed',
    description: 'Tree-lined and flowing, with blind crests and a damp, foggy atmosphere.',
    points: [
      [700, 0, 120, 0], [1000, 200, 150, 8], [900, 550, 100, 16], [550, 600, 90, 11],
      [350, 400, 110, 15], [100, 550, 90, 7], [-200, 450, 120, 3], [-250, 150, 100, 0],
    ],
    scale: 1.0,
    width: 13,
    runoff: 7,
    laps: 3,
    theme: 'forest',
    timeOfDay: 'overcast',
    surfaceGrip: 0.9,
    barrier: 'armco',
    fog: 2.2,
  },
  // ---------------------------------------------------------------- TECHNICAL
  {
    id: 'oldquarter',
    name: 'Old Quarter Streets',
    category: 'Technical',
    description: 'Narrow streets, square corners, unforgiving walls and a chicane inside a tunnel.',
    points: [
      [500, 0, 20], [500, -200, 20], [300, -200, 18], [300, -380, 20], [-100, -380, 22],
      [-100, -260, 30], [-118, -225, 30], [-118, -100, 20], [-300, -100, 20], [-300, 80, 22],
      [100, 80, 20], [100, 0, 20],
    ],
    scale: 1.0,
    width: 11,
    runoff: 2.5,
    laps: 3,
    theme: 'city',
    timeOfDay: 'evening',
    surfaceGrip: 1.0,
    barrier: 'wall',
    tunnel: [5, 6],
  },
  {
    id: 'serpent',
    name: 'Serpent Pass',
    category: 'Technical',
    description: 'A mountain road of stacked hairpins and snaking esses high above the valley.',
    points: [
      [350, -30, 16, 3], [-100, -90, 16, 8], [350, -150, 16, 12], [0, -230, 60, 14],
      [-150, -170, 50, 12], [-300, -240, 50, 9], [-450, -150, 40, 6], [-420, -20, 40, 2], [-300, 20, 40, 0],
    ],
    scale: 1.0,
    width: 11,
    runoff: 5,
    laps: 3,
    theme: 'alpine',
    timeOfDay: 'day',
    surfaceGrip: 0.98,
    barrier: 'armco',
  },
  {
    id: 'labyrinth',
    name: 'Labyrinth Ring',
    category: 'Technical',
    description: 'Compact and twisty, with a maze of repeated chicanes and a long final corner onto the straight.',
    points: [
      [550, 0, 35], [550, -200, 35], [450, -200, 22], [420, -225, 22], [370, -225, 22], [340, -200, 22],
      [290, -200, 22], [260, -225, 22], [150, -225, 30], [80, -300, 30], [-100, -300, 40], [-150, -150, 25],
      [100, -130, 25], [-260, -65, 50],
    ],
    scale: 1.0,
    width: 12,
    runoff: 5,
    laps: 3,
    theme: 'park',
    timeOfDay: 'day',
    surfaceGrip: 1.0,
    barrier: 'tyres',
  },
  // ---------------------------------------------------------------- CLASSIC-STYLE (shorter, fictional circuits)
  {
    id: 'kingsmead',
    name: 'Kingsmead Airfield',
    category: 'High-speed',
    description: 'A fast old airfield: flowing esses into a long straight, a slow village loop and a long right-hander.',
    points: [
      [600, 0, 170], [790, 150, 230], [820, 370, 30], [650, 390, 22], [640, 480, 24], [990, 610, 35], [1010, 420, 55],
      [1140, 430, 55], [1160, 650, 150], [1050, 790, 140], [910, 700, 80], [790, 800, 70], [670, 700, 80], [540, 780, 110],
      [-100, 770, 150], [-170, 330, 60], [-60, 220, 40], [-130, 0, 90],
    ],
    scale: 0.75,
    width: 15,
    runoff: 12,
    laps: 3,
    theme: 'park',
    timeOfDay: 'overcast',
    surfaceGrip: 1.0,
    barrier: 'tyres',
  },
  {
    id: 'grunwald',
    name: 'Grunwald Ring',
    category: 'Mixed',
    description: 'A tight first hairpin and twisty arena, a fast plunge to the bottom hairpin and a quick S back up the hill.',
    points: [
      [500, 0, 20, 0], [540, 120, 22, 0], [380, 150, 40, -2], [300, 260, 35, -3], [420, 330, 30, -4], [300, 420, 60, -8],
      [-100, 700, 24, -24], [-220, 640, 24, -24], [-100, 420, 150, -14], [-180, 300, 80, -8], [-120, 180, 40, -4],
      [-200, 120, 30, -2], [-260, 0, 30, 0],
    ],
    scale: 0.95,
    width: 14,
    runoff: 10,
    laps: 3,
    theme: 'alpine',
    timeOfDay: 'overcast',
    surfaceGrip: 0.97,
    barrier: 'armco',
  },
  {
    id: 'valmont',
    name: 'Valmont Forest Circuit',
    category: 'High-speed',
    description: 'Hairpin, a plunge into a left-right compression and up the crest, a long uphill blast and a last chicane.',
    points: [
      [0, -360, 22, 10], [85, -370, 22, 10], [95, 90, 45, -6], [175, 165, 40, -4], [180, 260, 60, 2], [500, 650, 40, 20],
      [520, 740, 40, 18], [470, 860, 45, 14], [330, 860, 22, 8], [320, 780, 22, 6], [280, 650, 90, 2], [100, 700, 90, -2],
      [40, 880, 60, -6], [-120, 900, 70, -6], [-200, 450, 200, -3], [-110, 215, 26, -1], [-45, 200, 22, -1], [-55, 130, 24, 0],
      [0, 80, 30, 0],
    ],
    scale: 0.85,
    width: 14,
    runoff: 10,
    laps: 3,
    theme: 'forest',
    timeOfDay: 'day',
    surfaceGrip: 1.0,
    barrier: 'armco',
    pitSide: 'left',
  },
];

export function getTrack(id: string): TrackDef {
  return TRACKS.find((t) => t.id === id) ?? TRACKS[0];
}

export function trackIndex(id: string): number {
  return Math.max(0, TRACKS.findIndex((t) => t.id === id));
}
