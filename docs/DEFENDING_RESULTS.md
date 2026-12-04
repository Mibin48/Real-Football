# Phase 7: Defending Results

## Implemented Mechanics

- **Standing Tackle & Poke** (`src/sim/defending.js`, `src/sim/defendMath.js`):
  - `TACKLE` tap (`U`) / `POKE` (`N`) / `requestTackle(state, i, targetOrNone, poke, tuning)`.
  - Standing windup `0.10 s`, active `0.15 s`, recovery `0.20 s` (`0.35 s` on fail); poke windup `0.08 s`, active `0.12 s`, recovery `0.20 s`, reach `1.3 m`, penalty `-0.15`.
  - Success probability in `[0.05, 0.90]` from `baseP (0.35)`, stat delta, facing within `60 deg`, carrier turning, shielding, sprinting, and approach angle.
  - Win knocks ball `1.5–3.0 m` via `speedForDistance` (inverted rolling model verified `< 5%` against `stepBall`) with `keepChance = 0.40`.
  - Fail applies `blowByTimer = 0.6 s` (`+1.0 m/s` speed ceiling boost) on the carrier.
- **Slide Tackle & Fouls** (`src/sim/defending.js`, `src/sim/locomotion.js`, `src/sim/playerSeparation.js`):
  - `SLIDE` (`I`) / `requestSlide(state, i, dirX, dirZ, tuning)` requires `speed >= 3.0 m/s`, `slideCooldown = 1.5 s`.
  - Constant decel `8.0 m/s^2` (`3.06 m` stop at `7.0 m/s`, `4.52 m` at `8.5 m/s`), `+/- 5 deg` steering limit, `0.30 s` getup.
  - Capsule hitbox (`length 1.4 m`, `width 0.5 m`) resolves ball-first clean (`4–8 m` knock), player-first / behind (`> 120 deg`) / unsafe side (`> 90 deg`, `relSpeed > 5.0`) foul, or simultaneous (`0.35` foul probability).
  - Severity in `[0, 1]` drives yellow (`> 0.55`), red (`> 0.85`), second yellow -> red, and victim `FALL` (`1.2–1.8 s`). Prone/GETUP players ghost against opponent capsules.
- **Stretch Intercept & Auto-Switch**:
  - Non-claimable balls inside `1.6 m` (`y < 1.0 m`, `speed >= 4.0 m/s`) trigger `STRETCH` (`0.3 s` lunge, `2.0 s` cooldown): trap below `22 m/s`, `40%` deflect above.
  - 30 Hz `stepAutoSwitch` switches slot 0 to lowest-ETA outfield teammate on opponent possession with `0.25 s` hysteresis and `0.45 s` lock.

## Verification Summary

- `tests/defendMath.test.js`: 12 success probability cases, cone geometry, slide speed/stop distance, `circleVsSegment2D`, `speedForDistance` vs `stepBall` (`< 5%` error), and 6 severity cases pass.
- `tests/tackle.test.js`: timing, snapshot/restore mid-windup, `tackleLab` win rate (`30–60%`), `keepShare` (`25–55%`), sprint/stat monotonicity, and lockout pass.
- `tests/slide.test.js`: min speed, cooldown, stop distance, mid-slide determinism, foul/fall, and prone ghosting pass.
- `tests/foul.test.js` & `tests/autoSwitch.test.js`: discipline recording, GK 6-yard box immunity foul, and auto-switch hysteresis/lock pass.
