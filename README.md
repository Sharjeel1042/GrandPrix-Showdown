# Grand Prix Showdown

Open-wheel Grand Prix arcade racing for the browser (HTML5), built for CrazyGames.
5 fictional teams with unique special abilities, 10 original circuits, Quick Race, Championship and Time Trial
with a ghost. TypeScript + Vite + Three.js. All art is procedural and all audio is synthesized, so the build is
about 0.2 MB gzipped in 3 files.

## Requirements
- Node.js 20+ (tested with Node 22)
- For browser tests: a local Google Chrome install (used through `playwright-core`, no browser download)

## Run
```bash
npm install
npm run dev          # http://localhost:5173 (tracks are validated at startup in dev)
```
URL flags (dev and prod): `?autotest` exposes `window.__gp` for tests; `?autopilot` lets the AI drive your car.

## Build
```bash
npm run build        # tsc --noEmit (strict) + vite build -> dist/
npm run preview      # serve dist/ on http://localhost:4173
```

## Checks
```bash
npm run validate                 # track validator (add -- --preview for test-output/tracks.png)
npm run sim                      # headless: every car x every track, 3 laps, balance table
npm run sim -- --full            # + one 10-car race per track (traffic, collisions, stuck detection)
npm run size                     # dist size vs CrazyGames limits
npm run browser-test -- shots    # screenshots of menu, garage (5 cars), every track -> test-output/
npm run browser-test -- memory   # 20 consecutive races: GPU resources / heap must stay flat
npm run browser-test -- flow     # SDK lifecycle with fake SDKs (local + disabled), ads, pause, mobile
npm run browser-test -- weekend  # lap choices, practice -> qualifying -> race grid, racing line, engineer finish call
npm run browser-test -- fx       # tyre smoke, skid marks, grass dust, underbody sparks, side mirrors -> test-output/fx-*.png
npm run check                    # validate + sim + build + size
npm run diag -- <trackId> [easy|medium|hard]   # per-car breakdown of one 10-car race
```

## Controls
| Action | Keyboard | Gamepad | Touch |
|---|---|---|---|
| Throttle / brake | W / S, Up / Down | RT / LT | GAS / BRAKE |
| Steer | A / D, Left / Right | Left stick | Left / right arrow buttons |
| Handbrake | Space | B | – |
| Ability | Shift | A | Lightning button |
| Overtake mode (2.5 s boost, 15 s cooldown) | V | LB / RB | OT button |
| Reset to track (1.5 s penalty) | R | X | – |
| Camera (chase / T-cam) | C | Y | – |
| Pause | Esc / P | Start | II button |

## Submitting to CrazyGames
1. `npm run check` (all green), then `npm run browser-test` if Chrome is available.
2. Zip the **contents** of `dist/` (index.html at the zip root). PowerShell:
   `Compress-Archive -Path dist\* -DestinationPath grand-prix-showdown.zip -Force`
3. Upload as an HTML5 game. In the submission flow, choose **Progress Save: "Yes, using the Data Module from the
   CrazyGames SDK"** (otherwise the SDK data calls throw `dataModuleDisabled`; the game then falls back to
   localStorage automatically).
4. Test in the CrazyGames Preview tool: gameplay start/stop events, midgame ad between races, saves, mobile.

See `SUBMISSION.md` for the full checklist, title ideas, description, tags and thumbnail suggestions.

## Project layout
```
src/core      loop helpers, state machine, disposal, math
src/data      cars.ts, tracks.ts, themes.ts, difficulty.ts, points.ts, effects.ts   (all tuning is here)
src/track     TrackPath (spline + query), RacingLine, validate, TrackBuilder, Scenery, Sky, Minimap
src/vehicle   CarSim (physics + abilities), CarModel (procedural mesh)
src/ai        AIDriver (racing line, overtaking, abilities, stuck detector)
src/race      Race (grid, start lights, laps, positions, drafting, collisions)
src/game      Game (orchestrator), Input, CameraRig, Ghost, Quality
src/ui        Menus, HUD, GaragePreview, styles.css
src/audio     AudioEngine (Web Audio synthesis)
src/platform  crazy.ts (SDK wrapper), storage.ts (versioned save)
src/tests     validateTracks, sim, diag, sizeCheck, browser
```

## Legal
All teams, cars, liveries, drivers, logos and circuits are original and fictional. The game is described as
"open-wheel Grand Prix racing" and uses no trademarked series names, real teams, drivers, sponsors or circuits.
