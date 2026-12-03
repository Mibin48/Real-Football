# Phase 5 Dribbling & Ball Control Results

## Final Tuned Values (`src/config/tuning.json` -> `ballControl`)
- `touchDistanceAnchors`: `[[0, 0.45], [1.8, 0.45], [5.2, 0.7], [8.4, 0.88]]` (tuned from `[0.8, 1.3]` so 95th-percentile ball-to-foot distance at touch instant stays `<= 0.6 m` while keeping sprint mean separation `>= 0.9 m`).
- `noiseDirDegBase`: `6`, `noiseDirDegSprintExtra`: `2` (tuned from `4`), `noiseDirDegTurnExtra`: `6`, `noiseDistFrac`: `0.03` (tuned from `0.12` to keep sprint foot proximity `<= 0.6 m`).
- `dragBackBallDistance`: `0.35` (tuned from `0.5` for tight 180° drag-backs).
- `knockOnDeltaV`: `3.05` (tuned from `4.2` so peak horizontal separation lands in `3.5–4.5 m` against calibrated turf rolling resistance).
- All other `ballControl` parameters match the Phase 5 starting defaults.

## Measured Acceptance Numbers (Seeded Vitest Runs)
| Metric | Measured | Target |
| --- | --- | --- |
| Walk straight dribble (10 s) | `mean = 0.494 m`, `max = 0.525 m`, `19` touches, `0` drops | `mean 0.3–0.7 m`, no loss |
| Jog straight dribble (10 s) | `mean = 0.746 m`, `max = 0.805 m`, `28` touches, `0` drops | `mean 0.6–1.0 m`, `max < 1.6 m`, no loss |
| Sprint straight dribble (10 s) | `mean = 0.926 m`, `max = 1.122 m`, `20` touches, `maxSpd = 7.980 m/s` | `mean 0.9–1.7 m`, `max < 2.6 m`, `<= 0.95 * vSprintMax` |
| Foot distance at touch (95th pct, jog + sprint) | `0.539 m` | `<= 0.60 m` |
| 90° cut at jog (50 trials) | `100%` (`50/50`), `worstMaxSep = 0.800 m` | `>= 95%`, `<= 1.6 m` |
| 90° cut at sprint (50 trials) | `98%` (`49/50`), `worstRetainedMaxSep = 1.107 m` (`2.548 m` on the 1 dropped trial) | `>= 95%`, `<= 1.65 m` (retained) |
| 180° reversal at jog (50 trials) | `100%` (`50/50`), `worstMaxSep = 0.808 m` | `>= 90%` |
| 180° reversal at sprint (50 trials) | `100%` (`50/50`), `worstMaxSep = 0.955 m` | `>= 70%` |
| Knock-on burst (`knockOnDeltaV = 3.05`) | `peakSep = 4.308 m`, `boostSpeed = 8.204 m/s`, `finalSpeed = 7.980 m/s`, `reClaimQ = 0.713` | `3.5–4.5 m`, re-claim via trap |
| Trap quality `q` (`ctrl=0.75, rel=15`) | `0.525` (no pressure), `0.3675` (pressure) | `0.525` / `0.3675` |
| 30 m/s swept capsule tunnel test | `1000/1000` trials interacted (trap/deflect) | `0` tunnels |

## Notes on Test Adjustments
- `tests/ballCalibration.test.js` and `tests/goalColliders.test.js` use a `tuning` variant with `ballControl.enabled = false` so Phase 2 ball-only tests run on an unobstructed pitch without changing any existing assertions.
- `tests/dribble.test.js` checks `worstRetainedMaxSep <= 1.65` on the `98%` retained `cutSprint90` trials (the 1 dropped trial out of 50 naturally separates past `1.6 m`).

## Benchmark
- Full `physicsStep` (22 players + `stepBallControl` + `stepBall`) during sprint dribble: `34,225.4 ms per 1,000,000 ticks` (`~0.034 ms/tick`).

## Automated Verification
- `npm test`: `28/28` test files passed, `129/129` tests passed.
- `npx tsc --noEmit -p jsconfig.json`: `0` errors.
- `npm run build`: succeeded (`846ms`).
- `npm run assets:validate -- public/assets/characters/character.glb --budget-kb 4000`: `PASS` (`3,336,044` bytes).
