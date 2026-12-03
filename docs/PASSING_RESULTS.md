# Phase 6a: Passing Results

## Summary
Phase 6a implemented ground, driven ground, ground through, lofted through, lofted pass, and crossing mechanics across pure `/src/sim` modules (`passMath.js`, `passing.js`, `ballPredict.js`, `ballPhysics.js`, `locomotion.js`, `ballControl.js`, `step.js`, `scenarios.js`, `state.js`, `events.js`), input buffering (`inputMapping.js`, `devices.js`), debug/render (`passView.js`, `passScripts.js`, `debugPanel.js`), and 7 new test suites.

## Tuned Parameters (`src/config/tuning.json` -> `passing`)
- **Charge & timing**: `tapMaxSeconds = 0.12`, `chargeSeconds = 0.7`, `chargeExponent = 1.3`, `tapCharge = 0.3`, `windupGround = 0.10`, `windupThrough = 0.10`, `windupLoft = 0.12`, `windupCross = 0.12`, `oneTouchWindup = 0.05`, `followSeconds = 0.20`
- **Action buffering & coyote**: `bufferPass = 0.25`, `bufferThrough = 0.25`, `bufferLob = 0.25`, `bufferLate = 0.12`, `coyote = 0.10`, `bufferMaxDistance = 2.0`, `kickReach = 1.2`, `kickAbortReach = 2.0`
- **Assist presets**: `high` (`40 deg`, `alpha = 0.9`), `medium` (`25 deg`, `alpha = 0.6`), `low` (`12 deg`, `alpha = 0.3`), `manual` (`0 deg`, `alpha = 0.0`); `hysteresis = 0.85`, `manualBreakout = 0.6`
- **Power & flight**: `groundSpeedBase = 6`, `groundSpeedRange = 18`, `drivenMinCharge = 0.6`, `drivenMult = 1.1`, `autoArrivalSpeed = 7.0`, `autoArrivalSpeedThrough = 8.0`, `loftSpeedBase = 12`, `loftSpeedRange = 14`, `loftBackspin = 25`
- **Lead & corridor**: `lambdaGround = 0.9`, `lambdaThrough = 1.0`, `maxLead = 12`, `throughExtra = 1.5`, `touchlineMargin = 2.5`, `goalLineMargin = 3.0`, `overhitCharge = 0.92`
- **Crossing**: `wideFrac = 0.55`, `progressMin = 0.6`, `nearPostDist = 4.0`, `farPostDist = 5.0`, `sidespin = 40`, `elevMinDeg = 22`, `elevMaxDeg = 32`
- **Receiver steering**: `switchDelay = 0.15`, `laneAvoidRadius = 1.2`, `lockTimeout = 3`, `passerLockout = 0.35`, `sprintSlack = 0.4`, `arriveRadius = 0.6`, `pathStep = 0.1`, `pathHorizon = 3.5`

## Verification & Benchmarks
- `npm test`: **35 test files passed, 156 tests passed** (0 failures, 0 skipped)
- `npx tsc --noEmit -p jsconfig.json`: **0 errors**
- `npm run build`: **succeeded** (`vite build`, 834 ms)
- `npm run assets:validate -- public/assets/characters/character.glb --budget-kb 4000`: **PASS** (`3336044 bytes`)
- **Benchmarks** (from `tests/receiver.test.js`):
  - `physicsStep + logicStep (22 players + passing)`: `28,315.9 ms` per 1,000,000 ticks
  - `single predictBallPath call`: `0.0013 ms`

## Notes & Known Issues
- `LOB` is mapped to a dedicated button (`KeyO`, Gamepad button 10) instead of Pass double-tap so single-tap passes incur no double-tap wait.
- Human-controlled receivers (`controlledBy >= 0`) continue using `stepPassingLogic` intercept steering while the human stick is within `inputDeadzone`, yielding immediately when the user moves the stick.
- Kick/pass animation clips are deferred to Phase 6c; contact is indicated by a visual flash marker (`src/render/passView.js`).
