# Phase 8: Match State Machine & Rules Results

## Step 0: Goalkeeper Final Values

- `react.elite = 0.22`, `react.poor = 0.44`
- `dive.speedStart = 1.5`, `dive.speedPeak = 4.0`, `dive.reachH = 1.12`, `dive.handsRadius = 0.38`, `dive.extendSeconds = 0.25`, `dive.maxSeconds = 0.55`
- Exact 3D `segmentToSegmentDistSq` swept collision + `SET`/`RUSH`/`CLOSE_DOWN`/`REACT` body blocking + deflection re-planning + `0.15 s` save cooldown + goal-line crossing priority verified in `tests/gkMath.test.js` and `tests/gkSaves.test.js` (including 8 m 25 m/s body-block and 5 m `CLOSE_DOWN` >= 60% tests).

## Implemented Systems

- **Sides & Half-Time Flip** (`src/sim/sides.js`): `sideOfTeam`, `attackSign`, `defendSideOf`, `attackSideOf`, `goalXOfTeam`, `facingOfTeam`, `teamDefendingSide` audited across sim, camera, and render. Verified by `tests/flip.test.js`.
- **Match Clock & State Machine** (`src/sim/match.js`, `src/sim/matchMath.js`, `src/ui/formatClock.js`, `src/ui/scoreboard.js`):
  - `8` real minutes -> `11.25x` clock ratio (`2700 s` per half), stoppage accumulation (`+15 s` goal, `+5 s` yellow, `+15 s` red, capped at `6` min), half-time/full-time triggers on dead ball or `8.0 s` no-threat outside both final thirds.
  - Clock display uses `"mm:ss"` and `"45:00 +N"` / `"90:00 +N"` during stoppage (`tests/formatClock.test.js`).
- **Restarts, Foul Rules, Offside** (`src/sim/restarts.js`, `src/sim/restartAI.js`, `src/sim/foulRules.js`, `src/sim/offside.js`):
  - Out-of-play classification (`THROW_IN`, `GOAL_KICK`, `CORNER`), `0.6 s` freeze, taker teleport + opponent exclusion (`2.0 m` throw-in, `9.15 m` free kick, wall sizing `0/2/3/5`, box exclusion on goal kick / penalty), and auto-execute timers (`5 s` throw-in, `8 s` others).
  - Foul enforcement with yellow/red/send-off (`players.active = 0`, parked off pitch, GK red recorded only) and `2.0 s` advantage window with possession-loss & shot-miss recall (`tests/foulRules.test.js`).
  - Real-rule offside kick snapshot (`u > 0 && u > ballU && u > secondLastU`), interference check (`1.5 m` / `2.0 m`), exemptions (kickoff, throw-in, goal kick, corner), indirect free kick enforcement, and same-tick goal cancellation (`tests/offside.test.js`).
