# CrazyGames submission checklist: Grand Prix Showdown

## Technical (verified locally, see README "Checks")
- [x] `npm run build` passes (strict TypeScript, zero errors)
- [x] Size: 3 files, ~0.17 MB gzip total. Initial download = total (single bundle). Limits: initial ≤ 20 MB, total ≤ 50 MB, < 1500 files
- [x] Relative paths only (`base: './'`, checked by `npm run size`)
- [x] SDK v3 via script tag in `<head>`; `await SDK.init()` on the loading screen; `loadingStart/loadingStop`
- [x] `gameplayStart` only after lights out / on resume; `gameplayStop` on pause, menus, results, tab hidden and ads
- [x] Midgame ads only between races ("Race again" / "Next round" / "Retry round"); audio muted and game paused during the ad; continues on `adFinished` or `adError`
- [x] `happytime` only for race wins, new track records and a championship win
- [x] SDK `muteAudio` setting respected (overrides the in-game sound setting)
- [x] Data module save with localStorage fallback; versioned save, ghosts under separate keys (~10 KB per track)
- [x] Works without the SDK and with a "disabled" SDK where every call throws (tested with fake SDKs)
- [x] Keyboard, gamepad (standard mapping), touch controls; landscape layout with safe-area padding; rotate hint in portrait
- [x] `user-select: none` (with vendor prefixes) on body
- [x] AudioContext created/resumed on a user gesture (click / keydown / touchend)
- [x] DPR capped at 1.5; no real-time shadows by default; auto quality scaling below 45 FPS; ~18–25 draw calls per race
- [x] Memory flat across 20 consecutive races (GPU geometries/textures constant)
- [ ] In the submission flow select **Progress Save → "Yes, using the Data Module from the CrazyGames SDK"**
- [ ] Test in the CrazyGames Preview tool (ads, events, saves) on desktop Chrome/Edge, Safari (macOS/iOS) and an Android phone
- [ ] Test on a 4 GB Chromebook if one is available

## Title ideas (no trademarks)
1. **Grand Prix Showdown** (current)
2. Apex Rivals: Grand Prix
3. Open Wheel Legends
4. Redline Grand Prix
5. Velocity Circuit Championship

## Short description
Race open-wheel Grand Prix cars on 13 original circuits! Pick one of five rival teams, each with its own special
ability: ride the slipstream, fire a nitro burst, shove rivals aside, phase through traffic or switch on extra
downforce. Win races, climb the championship standings, unlock new circuits and beat your own ghost in Time Trial. Choose 3 to 15 laps, add practice and qualifying
to set the grid, and turn on the dynamic racing line while you learn a track.

## Controls text
W/A/S/D or arrow keys to drive, Shift for your car's special ability, V for overtake mode (a short boost), Space handbrake, C camera, R reset, Esc pause.
Gamepad supported. On mobile: on-screen buttons.

## Tags
Racing, Car, 3D, Driving, Arcade, Sports, Time Trial, Mobile (pick the closest ones the dashboard offers).
Do not use trademarked series names as tags or keywords.

## Thumbnail suggestions (all original art)
- Landscape 16:9: two cars side by side into a sunset hairpin at Redline Raceway, the Nova Comet (orange) firing its
  nitro flame, the Apex Viper (green) in its slipstream; title text "GRAND PRIX SHOWDOWN" in italic white/red.
- Portrait 2:3: the Aero Falcon (blue/pink) under the aurora at Aurora Ring with neon posts; big "SHOWDOWN".
- Square: the five cars fanned out in a V on a podium, each with its ability colour glow.
- Capture from the game: `?autotest&autopilot`, start a race, use the chase cam, then crop. Avoid UI in thumbnails.

## Content rating
PEGI 12 friendly: no violence beyond arcade car contact (no damage, no injuries), no gambling, no chat.
