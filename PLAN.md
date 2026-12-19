# Grand Prix Showdown — Plan

Open-wheel Grand Prix arcade racer for CrazyGames. TypeScript (strict) + Vite + Three.js, all art procedural,
synthesized sound effects plus recorded race-engineer voice lines.

## Architecture

```
src/
  core/      fixed-step loop (120 Hz sim, interpolated render), state machine, disposal, math utils
  data/      cars.ts, tracks.ts, themes.ts, difficulty.ts, points.ts, effects.ts, damage.ts, sound.ts, weekend.ts
             <- all tuning lives here
  track/     TrackPath (pure: spline sampling, query(), curvature, pit lane), RacingLine (pure),
             validate (pure), TrackBuilder (meshes), Scenery (instanced), Sky, Minimap (2D canvas)
  vehicle/   CarSim (pure physics, ability, overtake mode, part damage), CarModel (smooth lofted mesh, PBR material)
  ai/        AIDriver (pure: racing line follower, overtake/defend, traffic avoidance, ability use, stuck detector)
  race/      Race (pure: grid, start lights, laps, checkpoints, positions, drafting, collisions),
             PitLane (pure: limiter, team boxes, service, release)
  game/      Game (orchestrator, race weekend sessions, engineer radio), Input (kbd/gamepad/touch), CameraRig, Ghost,
             Quality, TyreFX, Sparks, Mirrors, PitCrew, RacingLineFX
  ui/        Menus, HUD, GaragePreview, styles.css
  audio/     AudioEngine (Web Audio synthesis, radio chain), voices.ts + voice/ (recorded engineer lines)
  platform/  crazy.ts (SDK wrapper, safe when missing/disabled), storage.ts (versioned save)
  tests/     sim.ts (headless 10x5 bot runs + balance table), validateTracks.ts, sizeCheck.ts,
             browser.ts (screenshots + 20-race memory test via playwright-core + local Chrome)
```

Key rule: everything under `track/` (pure parts), `vehicle/CarSim`, `ai/`, `race/` and `data/` has no DOM or
renderer dependency, so the exact same simulation runs in the browser and in Node (tsx) for testing/balancing.

## Milestones
- M1 Data-driven cars/tracks, TrackPath with elevation + query(), validator (dev startup + CLI).
- M2 10 tracks + TrackBuilder (road, kerbs, barriers, verge, start gantry), themed instanced scenery, minimap.
- M3 5 cars: stats, abilities with energy meter, low-poly models + liveries, ability HUD and effects.
- M4 AI: racing line (min-curvature smoothing + speed profile), overtake/defend, abilities, car collisions, drafting, stuck detector. Headless sim + balance pass.
- M5 Menus, garage (3D preview, stat bars), track select, race flow (grid, 5 lights, HUD, pause, results).
- M6 Championship (points, standings, unlocks), Time Trial + ghost, saves (SDK Data + localStorage).
- M7 Synth audio, camera modes/FOV/shake, touch controls, auto quality scaling.
- M8 SDK review vs live docs, midgame ads between races, perf/memory test, size check, README/CLAUDE.md, submission checklist.

## Added after M8
- Tyre smoke, skid marks, underbody sparks and side mirrors.
- Car colour schemes styled on real Formula 1 teams (colours only); Quick Race offers every circuit.
- Per-part damage (front wing, sidepods, rear wing) with handling effects for every car, damage diagram on the HUD,
  pit lane on every circuit with limiter, team boxes, pit crew and repairs; AI pits when its damage is extensive.
- Race engineer radio: damage reports, box call, win / podium / championship lines (recorded voice where present).
- AI traffic avoidance (contact damages both cars); slipstream that adds acceleration; overtake mode (V) for all cars.
- Smooth car bodies with a low-detail version for distant cars, reflective car and road materials, richer procedural
  asphalt and grass, CSS vignette.
- Engine sound built from uneven exhaust pulses, louder, with a compressor; nearest AI cars get their own engine
  sound with distance, panning and Doppler.
- Championship: every finished round counts and unlocks the next circuit (no podium needed).
- Race options: 3 / 5 / 7 / 10 / 15 laps, optional 5-minute practice + 5-minute qualifying (qualifying sets the grid),
  dynamic racing line.
- Three more circuits (13 in total): Kingsmead Airfield, Grunwald Ring, Valmont Forest Circuit.

## Risks
- Hand-authored track shapes violating radius/separation rules -> validator + SVG preview loop.
- Balance across 5 cars x 13 tracks -> headless sim, tune numbers in cars.ts only.
- Low-end performance -> instancing, merged geometry, DPR cap 1.5, auto quality, no shadows by default.
- SDK "disabled" environment throws -> every SDK call wrapped and guarded.
- Visual bugs not covered by sim -> headless Chrome screenshots of every track and car.
