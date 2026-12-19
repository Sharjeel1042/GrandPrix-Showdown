# Grand Prix Showdown

Open-wheel Grand Prix arcade racing for the browser (HTML5), built for CrazyGames. TypeScript + Vite + Three.js.
All art is procedural and the car, tyre and effect sounds are synthesized; the only audio files are the race
engineer's voice lines. The build is 11 files, about 0.9 MB gzipped.

## Features
- **Modes:** Quick Race (every circuit available), Championship (all circuits in order, points 25-18-15-12-10-8-6-4-2-1)
  and Time Trial (solo laps against the ghost of your best lap). Garage with a 3D car preview and stat bars.
- **5 teams, 13 circuits.** Each car has its own special ability (Shift). Three circuits are unlocked on a new save;
  finishing a race (any position) on the newest unlocked circuit unlocks the next one for Championship and Time Trial.
  A Championship round always counts once it is finished, and rounds are raced in order.
- **Race options** (Quick Race and Championship): 3, 5, 7, 10 or 15 laps; optional 5-minute practice and 5-minute
  qualifying before the race, with the race grid set by the qualifying times; difficulty Easy / Medium / Hard.
- **Dynamic racing line** (setup screens and Settings): a line on the track ahead, green where you can accelerate,
  red where you need to brake, blending smoothly through yellow; it accounts for damage to your car.
- **Slipstream and overtake mode:** following another car closely raises your top speed and acceleration; overtake
  mode (V) gives a 2.5 s boost with a 15 s cooldown. AI cars use both.
- **Damage and pit stops:** impacts damage the front wing, the left or right sidepod or the rear wing, and each changes
  the handling (front wing: understeer; sidepods: drag, lower top speed and acceleration; rear wing: less downforce).
  AI cars take damage too. The HUD shows a damage diagram of the car. Every circuit has a pit lane: entering it turns
  the pit limiter on, the car drives itself to its team box, a pit crew services and repairs it, and the limiter turns
  off at the end of the lane. AI cars pit when their damage is extensive.
- **Race engineer radio** (team-coloured radio box, with voice recordings where present): reports front wing, sidepod
  and rear wing damage, calls you in when the damage is extensive, and comments on a win, a podium or winning the
  championship.
- **Effects:** tyre smoke and skid marks, underbody sparks, side mirrors, reflective car paint and road, synthesized
  engine sound for your car and the nearest AI cars (distance, stereo position and Doppler).
- Keyboard, gamepad and touch controls; automatic quality scaling.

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
npm run sim                      # headless: every car x every track, 3 laps, balance table, damage effects,
                                 #   slipstream / overtake mode gains
npm run sim -- --full            # + one 10-car race per track (traffic, collisions, damage, pit stops, AI overtake
                                 #   mode and slipstream use)
npm run size                     # dist size vs CrazyGames limits
npm run browser-test -- shots    # screenshots of menu, garage (5 cars), every track -> test-output/
npm run browser-test -- memory   # 20 consecutive races: GPU resources / heap must stay flat
npm run browser-test -- flow     # SDK lifecycle with fake SDKs (local + disabled), ads, pause, mobile
npm run browser-test -- weekend  # lap choices, practice -> qualifying -> race grid, racing line, engineer finish call
npm run browser-test -- fx       # tyre smoke, skid marks, sparks, mirrors, damage + radio, overtake mode, pit lane +
                                 #   crew -> test-output/fx-*.png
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

In practice and qualifying the pause menu also has **End session**, which shows the classification so far.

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
src/data      cars.ts, tracks.ts, themes.ts, difficulty.ts, points.ts, effects.ts, damage.ts, sound.ts, weekend.ts
              (all tuning is here)
src/track     TrackPath (spline + query + pit lane), RacingLine, validate, TrackBuilder, Scenery, Sky, Minimap
src/vehicle   CarSim (physics, abilities, overtake mode, part damage), CarModel (procedural mesh, PBR material)
src/ai        AIDriver (racing line, overtaking, traffic avoidance, abilities, stuck detector)
src/race      Race (grid, start lights, laps, positions, drafting, collisions), PitLane (limiter, boxes, service)
src/game      Game (orchestrator, race weekend, engineer radio), Input, CameraRig, Ghost, Quality, TyreFX, Sparks,
              Mirrors, PitCrew, RacingLineFX
src/ui        Menus, HUD, GaragePreview, styles.css
src/audio     AudioEngine (Web Audio synthesis, radio chain), voices.ts + voice/ (engineer recordings)
src/platform  crazy.ts (SDK wrapper), storage.ts (versioned save)
src/tests     validateTracks, sim, diag, sizeCheck, browser
```

## Content notes
Team, car, driver and circuit names are fictional, and no series names, sponsors or logos are used. The car
colour schemes are styled on real Formula 1 teams (colours only). Three circuits (Kingsmead Airfield, Grunwald Ring,
Valmont Forest Circuit) are shorter layouts loosely modelled on famous real circuits.
