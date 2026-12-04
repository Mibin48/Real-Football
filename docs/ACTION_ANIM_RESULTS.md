# Phase 6c: Action Animation Results

## Summary

Phase 6c integrates action animation playback (`src/anim/actionTimeMap.js`, `src/anim/kickPoseMath.js`, `src/anim/actionMeasure.js`, `src/render/actionLayer.js`, `src/render/animController.js`, `src/render/characterView.js`) driven authoritatively by simulation state (`src/sim/state.js`, `passing.js`, `shooting.js`, `locomotion.js`, `ballControl.js`).

## Merged Character Asset (`public/assets/characters/character.glb`)

- Total merged clips: 14 (7 locomotion + 7 action clips)
- Action clips merged:
  - `passShort`: `1.6000 s`
  - `passLoft`: `1.6667 s`
  - `shot`: `1.5000 s`
  - `volley`: `2.7667 s`
  - `header`: `2.3667 s`
  - `trapGround`: `1.9667 s`
  - `trapChest`: `1.4000 s`
- Bundle size: `3756.8 KB` (`3846976 bytes`), within the `5000 KB` budget.
- Hips XZ root translation stripped via `--strip-hips-xz` in `tools/merge-clips.mjs` and verified `<= 0.25 m` by `tools/validate-assets.mjs`.

## Manifest Action Markers (`public/assets/characters/manifest.json`)

| Clip | Markers (seconds) | Foot | Notes |
| --- | --- | --- | --- |
| `passShort` | `backswingTime: 0.30`, `contactTime: 0.55`, `endTime: 1.10` | `R` | Ground/short pass |
| `passLoft` | `backswingTime: 0.35`, `contactTime: 0.62`, `endTime: 1.25` | `R` | Lofted pass / cross |
| `shot` | `backswingTime: 0.30`, `contactTime: 0.55`, `endTime: 1.15` | `R` | Standard shot |
| `volley` | `backswingTime: 0.65`, `contactTime: 0.90`, `endTime: 1.60` | `R` | Volley kick |
| `header` | `takeoffTime: 0.45`, `contactTime: 0.80`, `landTime: 1.15`, `endTime: 1.40` | - | `stripRootY: true` |
| `trapGround` | `contactTime: 0.35`, `endTime: 1.20` | - | Ground trap reaction |
| `trapChest` | `contactTime: 0.35`, `endTime: 1.00` | - | Chest trap reaction |

## Timing & Speed Ratios

- Configured in `src/config/anim.json` under `actions`:
  - `blendInSeconds`: `0.05`
  - `blendOutSeconds`: `0.15`
  - `followNaturalSpeed`: `1.0`
  - `reactSeconds`: `0.45`
  - `speedRatioWarn`: `2.5`
- Typical windup speed ratios (`(contactTime - backswingTime) / actionDuration`):
  - `passShort` (`0.25 s` span) at `0.10 s` windup: `2.5x` (at warning threshold)
  - `passLoft` (`0.27 s` span) at `0.12 s` windup: `2.25x`
  - `shot` (`0.25 s` span) at `0.12 s` windup: `~2.08x`
  - `volley` (`0.25 s` span) at `0.05 s` windup: `5.0x` (fast swing, expected per `docs/KNOWN_ISSUES.md`)

## Verification Notes

- Unit and integration tests cover `actionTimeMap`, `kickPoseMath`, `actionMeasure`, `actionState`, `manifest`, `assets`, and `architecture`.
- Live browser contact meter timing and 6-simultaneous-action frame time profiling were not run headlessly in this phase; interactive measurement tools (`Measure action clips`, `Apply markers live`, and `contactMeter`) are wired into `lil-gui` for live inspection.
