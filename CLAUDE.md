# Project conventions: Grand Prix Showdown

Open-wheel arcade racer for CrazyGames. TypeScript (strict, noUnusedLocals/Parameters) + Vite (`base: './'`) + Three.js.

## Architecture rules
- **Simulation is pure.** `src/track/TrackPath`, `RacingLine`, `validate`, `src/vehicle/CarSim`, `src/ai`, `src/race`
  and `src/data` must not touch the DOM, `window`, or the renderer. They run unchanged in Node (`npm run sim`).
- Physics is a fixed 120 Hz step (`PHYS_DT`); rendering interpolates between `px/py/pz/pheading` and the current state.
- **All tuning lives in `src/data/`**: car stats/abilities in `cars.ts`, circuits in `tracks.ts`, visuals in `themes.ts`,
  AI skill in `difficulty.ts`, points/unlocks in `points.ts`, tyre smoke / skid marks / sparks / mirror cameras / pit crew in `effects.ts`,
  part damage, its handling effects, the pit box and the engineer's radio lines in `damage.ts`, AI traffic avoidance
  in `AI_AVOID` (`difficulty.ts`). Do not hard-code tuning numbers elsewhere (global
  handling constants are in `PHYS` in `CarSim.ts`).
- Every track gets a pit lane (`PIT` in `damage.ts`, positions relative to the start line) beside the start straight
  on `TrackDef.pitSide` (default right); `TrackPath` pushes that side's barrier out for it and the validator requires
  R >= 120 m along it. `src/race/PitLane.ts` (pure) runs it: entering the lane turns the limiter on and an
  auto-driver parks the car in its team box (one per team, team-mates queue), services/repairs it, releases it and
  turns the limiter off at `PIT.limiterOut`. AI pits when `damageExtensive()` and a lap remains. Player resets
  (`Race.resetCar`) abort a pit stop.
- Damage is per part (`CarSim.parts`: front wing, left/right sidepod, rear wing, 0..1), landing on the part facing the
  contact (`CarSim.damage(amount, dirX, dirZ)`); one crash counts once (`DAMAGE.hitWindow`). Effects are real physics
  for every car: front wing = less turn-in grip (understeer), sidepods = drag (top speed / acceleration), rear wing =
  lost downforce. The AI scales its corner speeds by `CarSim.cornerSpeedMul()` and avoids contact (`AI_AVOID`).
  Hard racecraft (`DifficultyDef`: `cornerScale`/`brakeScale` above 1, `holdInside`, `brakeAttack`, `coverInside`):
  corners above the safe speed, brakes later, lunges up the inside under braking, holds the inside line alongside and
  covers the inside before braking zones. For every difficulty a car never aims closer than `AI_AVOID.room` to a
  car overlapping it, so racing stays hard but without deliberate contact.
  `npm run sim` fails if a destroyed part does not cost lap time. The player's engineer (`Game.engineerRadio`) reports
  each part once per stint and calls them in when damage is extensive; the HUD shows a damage diagram, not a health bar.
- Pit crews (`src/game/PitCrew.ts`): one InstancedMesh, team colours, around the car's real parked pose.
- Race weekend (`WEEKEND` / `LAP_OPTIONS` in `src/data/weekend.ts`): optional timed practice + qualifying before a
  Quick Race or each Championship round (`SessionKind` in `Game.ts`). Timed sessions run with `instantStart`, no lap
  limit and staggered AI; after the flag the player's lap in progress ends the session. Qualifying order (best lap)
  becomes the race grid, and in the championship it carries the championship slot mapping (`champSlots`).
- Championship: every finished round counts and unlocks the next circuit (no podium needed); rounds run in order.
- Dynamic racing line (`src/game/RacingLineFX.ts`, `RACING_LINE` in `effects.ts`, setting `racingLine`): one ribbon
  coloured by the player's speed vs their car's (damage-aware) profile speed: green accelerate, red brake.
- Slipstream (`PHYS.draftTopBonus` / `draftAccel`) adds top speed and drag-reduction acceleration; overtake mode
  (`OVERTAKE` in `cars.ts`, key V / LB / RB / OT button) is a short boost with a cooldown, used by the AI when
  attacking on a straight. `npm run sim` fails if either stops gaining real distance on a straight.
- Adding a track = one entry in `tracks.ts`. Vertices are `[x, z, filletRadius, y?]`; the start line sits on the segment
  from the last vertex into vertex 0. Run `npm run validate -- --preview` and look at `test-output/tracks.png`.
- Heading convention: forward = `(sin h, cos h)` in XZ; right = `(-cos h, sin h)`; positive lateral = right;
  positive curvature / yawRate = turning right (heading decreases).

## Performance rules
- No allocations in per-frame / per-step hot paths: reuse vectors/matrices (see scratch fields in `Game.ts`).
- One draw call per track part and per scenery kind (merged geometry + `InstancedMesh`). Car wheels and blob shadows
  are instanced for the whole grid; tyre smoke is one InstancedMesh, skid marks one ring-buffer mesh
  (`src/game/TyreFX.ts`) and underbody sparks one streak mesh (`src/game/Sparks.ts`), all reset per session;
  pit crews are one InstancedMesh.
  Keep the main view of a race under ~30 draw calls (`testInfo().mainCalls`).
- Side mirrors (`src/game/Mirrors.ts`) re-render the scene into small render targets: a mirror refreshes every
  `mirrorEvery` frames per quality (High 1 = two extra passes per frame, Medium 2 = one, Low 4 = half), never
  re-render the shadow map. Effects that face the camera must be double-sided so the rear-facing mirrors see them.
- Dispose track visuals with `disposeObject()` when switching tracks. Car slots and body geometries are reused.
- Car bodies (`src/vehicle/CarModel.ts`) are smooth lofts with per-part normals (never recompute normals on the merged
  mesh: it facets them). Cars beyond `CAR_LOD_DISTANCE` (`effects.ts`) swap to the low-detail body (same draw calls).
- DPR capped at 1.5; shadows only on High; Auto quality drops a level when FPS < 45 for 3 s.
- Colours written into canvas textures must be sRGB bytes from the hex value (`Color.r/g/b` are linear).
- Look: cars (`carMaterial()`, roughness/metalness per vertex) and the road are `MeshStandardMaterial` lit by
  `scene.environment`, the track's sky captured once per track with PMREM (`Game.buildEnvironment`); everything else
  stays Lambert. Textures are procedural canvases (no image downloads). The vignette is CSS, not a render pass.

## CrazyGames SDK
- Only call the SDK through `src/platform/crazy.ts`. It is safe when the SDK is missing or `disabled` (every SDK
  method throws there). `gameplayStart()` only after the start lights go out or on resume; `gameplayStop()` on pause,
  menus, results, tab hidden and ads. Both are idempotent.
- Midgame ads only from the results screen (`Game.nextFromResults`), never during a race. Mute (`audio.setMuted('ad')`)
  and stop the simulation while the ad plays.
- `happytime()` only for real achievements: race win, beating an existing track record, winning the championship.
- Saves go through `src/platform/storage.ts` (SDK Data module, then localStorage, then memory). Bump `SAVE_VERSION`
  and extend `migrate()` when changing the save shape. Ghosts are stored under separate keys.

## Audio
- Sound is synthesized in `src/audio/AudioEngine.ts` (engine = a looped V8 cycle of uneven exhaust pulses, tuned in
  `src/data/sound.ts`; the nearest AI cars get lighter voices with distance falloff, panning and Doppler, `OPP_SOUND`;
  a compressor on the master keeps it from clipping). The only files are optional voice lines in `src/audio/voice/`
  (`RADIO.*Voice` in `damage.ts` name the race engineer's lines: box call and the three part reports), bundled via `import.meta.glob` in `src/audio/voices.ts`; a missing
  file means subtitle + radio squelch only (no request, no 404). Voice plays through the radio filter chain and ducks
  the car sound.

## Legal / content
No real series names, teams, drivers, sponsors, logos or circuit names. Keep everything fictional and PEGI 12.

## Verification before claiming done
`npm run check` (validate + sim + build + size) and, when Chrome is available, `npm run browser-test`
(screenshots in `test-output/`, memory test, SDK flow test). Look at the screenshots after visual changes.
