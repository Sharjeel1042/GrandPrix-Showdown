# Grand Prix Showdown — Plan

Open-wheel Grand Prix arcade racer for CrazyGames. TypeScript (strict) + Vite + Three.js, all assets procedural, synthesized audio.

## Architecture

```
src/
  core/      fixed-step loop (120 Hz sim, interpolated render), state machine, disposal, math utils
  data/      cars.ts, tracks.ts, difficulty.ts, points.ts   <- all tuning lives here
  track/     TrackPath (pure: spline sampling, query(), curvature), RacingLine (pure),
             validate (pure), TrackBuilder (meshes), Scenery (instanced), Minimap (2D canvas)
  vehicle/   CarSim (pure physics + ability), Collisions (pure), CarModel (low-poly mesh)
  ai/        AIDriver (pure: racing line follower, overtake/defend, ability use, stuck detector)
  race/      Race (pure: grid, start lights, laps, checkpoints, positions, drafting, collisions)
  game/      Game (orchestrator), Input (kbd/gamepad/touch), CameraRig, Ghost, Quality
  ui/        Menus, HUD, styles.css
  audio/     AudioEngine (Web Audio synthesis)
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

## Risks
- Hand-authored track shapes violating radius/separation rules -> validator + SVG preview loop.
- Balance across 5 cars x 10 tracks -> headless sim, tune numbers in cars.ts only.
- Low-end performance -> instancing, merged geometry, DPR cap 1.5, auto quality, no shadows by default.
- SDK "disabled" environment throws -> every SDK call wrapped and guarded.
- Visual bugs not covered by sim -> headless Chrome screenshots of every track and car.
