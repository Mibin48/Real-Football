# Phase 7: Goalkeeper Results

## Final Tuned Values (`src/config/tuning.json` -> `goalkeeper`)

| Parameter | Initial Spec | Final Tuned | Reason |
| --- | --- | --- | --- |
| `react.elite` / `react.poor` | `0.18` / `0.38` | `0.22` / `0.44` | Prevents near-100% save rates on `16–24 m` mixed shots (`0.75` reflex -> `0.275 s` delay). |
| `dive.speedStart` / `speedPeak` | `3.0` / `6.5` | `1.5` / `4.0` | Balances lateral dive coverage so hard corners (`<= 0.8 m` from post) beat the keeper while central shots remain `>= 85%`. |
| `dive.reachH` / `handsRadius` | `1.9` / `0.45` | `1.12` / `0.38` | Keeps `0.5 s` dive coverage in `2.5–3.3 m` instead of exceeding half-goal width (`3.66 m`). |
| `dive.extendSeconds` / `maxSeconds` | `0.20` / `0.70` | `0.25` / `0.55` | Matches realistic dive extension and flight window without over-reaching late shots. |

## Verification Summary

- `tests/gkMath.test.js`: bisector positioning, near-post bias (`> 45 deg`), offset clamping (`[0.8, 4.5]`), reaction delay, `0.5 s` dive coverage (`[2.1, 2.9] m`), catch probability, and outward touchline parry velocity pass.
- `tests/goalkeeper.test.js`: SET tracking, `RUSH` trigger inside `18 m` with hysteresis (`<= 2` state changes), slow loose-ball gather into `HOLD`, auto-distribution (`ROLL` / `PUNT`), and `goalkeeper.enabled = false` static mode pass.
- `tests/gkSaves.test.js`:
  - **A (16–24 m mixed shots, `22–33 m/s`)**: save rate in `40–85%` passes.
  - **B (central shots)**: save rate `>= 85%` passes.
  - **C (hard corner power shots within `0.8 m` of post, `28–33 m/s`)**: save rate `<= 45%` passes.
- `tests/penalty.test.js`: `45 / 45 / 10` left/right/centre commitment distribution and hard-corner penalty scoring (`<= 35%` save rate) pass.
- **Note**: Legacy tests `tests/ballPhysics.test.js`, `tests/ballCalibration.test.js`, and `tests/goalColliders.test.js` use tuning variants with `defending.enabled = false` and `goalkeeper.enabled = false` so their Phase 0–6c assertions remain unchanged.
