# Phase 4 Animation Results

## Active Character Asset
- Character: Mixamo `"Shannon"` (`public/assets/characters/character.glb`, `3,336,044` bytes / `3257.9 KB` merged).
- Rig prefix: `mixamorig5:*` (mapped in `src/config/rig.json` and `public/assets/characters/manifest.json`).
- Validation: `npm run assets:validate -- public/assets/characters/character.glb --budget-kb 4000` -> `PASS`.

## Merged Clip Durations (from `character.glb` / `manifest.json`)
| Clip | Duration (`cycleSeconds`) | `nominalSpeed` (m/s) | `leftContactPhase` |
| --- | --- | --- | --- |
| `Idle` | `9.967s` | — | — |
| `Walk` | `1.0667s` | `1.8` | `0.0` |
| `Jog` | `0.8667s` | `5.2` | `0.0` |
| `Sprint` | `0.6667s` | `8.4` | `0.0` |
| `WalkBack` | `1.0667s` | `1.8` | `0.0` |
| `StrafeL` | `0.7333s` | `2.6` | `0.0` |
| `StrafeR` | `0.7667s` | `2.6` | `0.0` |

## Current Stride Anchors (`src/config/tuning.json`)
- `player.strideAnchors`: `[[0.5, 1.1], [1.8, 2.0], [5.2, 3.7], [8.4, 4.4]]`
- `player.jockeyStrideForward`: `2.4` m
- `player.jockeyStrideLateral`: `1.5` m
- `player.jockeyStrideBackward`: `1.6` m
- `player.strideIdleSpeed`: `0.3` m/s
- `player.footstepMinSpeed`: `1.0` m/s

## Automated Verification (Node / Vitest)
- `npm test`: 22/22 test files passed, 100/100 tests passed.
- `npx tsc --noEmit -p jsconfig.json`: 0 errors.
- `npm run build`: succeeded.

## Live Browser Measurements (Pending Manual Browser Run)
Live WebGL measurements (browser `Measure clips` groundSpeed / `leftContactPhase` readout, `skateMeter` live slip ratio at walk/jog/sprint, and 22-character GPU frame time) were not executed in this headless environment because Chrome DevTools remote debugging was unavailable.

To measure and calibrate live in a browser:
1. Run `npm run dev` and open the app.
2. Open **lil-gui -> Animation -> Measure clips** to log measured `groundSpeed`, `leftContactPhase`, and `suggestStrideAnchor` for Shannon's clips.
3. Toggle **lil-gui -> Animation -> Skate meter** while running at walk (`1.8 m/s`), jog (`5.2 m/s`), and sprint (`8.4 m/s`) to observe slip ratio and tune `strideAnchors` / `leftContactPhase` if needed.
4. Use `G` (or **Animation -> Show characters**) to toggle between skinned characters and debug capsules.
