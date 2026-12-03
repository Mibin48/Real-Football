# Locomotion Lab Results (Phase 3)

## Tuned Parameter (`src/config/tuning.json`)

| Parameter | Default | Final | Notes |
| --- | --- | --- | --- |
| `player.accel0` | `8.5` | `8.0` | Tuned so Sprint 90% time (`1.75 s`) and Jog 5.15 m/s (`0.81 s`) both sit squarely in target windows |

## Measured Results (`speedStat = 0.75` → `vSprintMax = 8.40 m/s`)

| Test | Scenario / Metric | Measured Result |
| --- | --- | --- |
| **Test 1** | Jog from rest (`5.20 m/s` target) | Reaches `5.15 m/s` / `99%` (`5.15 m/s`) in **`0.81 s`**; holds **`5.20 m/s`** |
| **Test 2** | Sprint from rest (`vSprintMax = 8.40 m/s`) | Reaches `90%` (`7.56 m/s`) in **`1.75 s`**; top speed **`8.40 m/s`** (`stat 1.0 → 9.20 m/s`, `stat 0.5 → 7.60 m/s`) |
| **Test 3** | Stop from sprint (`8.40 → <= 0.05 m/s`) | **`0.93 s`** (target `0.8–1.05 s`) |
| **Test 4** | 180° reversal at sprint | Min speed **`2.51 m/s`**, heading within `15°` in **`0.53 s`**, `>= 5 m/s` along new heading in **`0.99 s`** |
| **Test 5** | 90° cut at sprint | Entry **`8.37 m/s`**, min **`6.28 m/s`**, ratio **`0.750`** (target `0.67–0.83`) |
| **Test 6** | Jog 180° reversal vs sprint reversal | Verified smaller speed loss than sprint reversal |
| **Test 7** | Below `turnMinSpeed` (`4.0 m/s`) reversal | Brake path without `TURN` state; floors near `1.0–1.38 m/s` then re-accelerates |
| **Test 8** | Body facing vs velocity heading | Per-tick body rate capped by `omega_body(s)`; lags during turn and converges within `0.5 s` |
| **Test 9** | Loco state hysteresis | `<= 1` state change after reaching steady sprint (no flicker) |
| **Test 10** | Stamina drain & recovery | Sprint drain **`45.54 s`** (target `45 ± 1 s`); `staminaMult` `1.0 / 0.9 / 0.8`; idle recovery `60 s`, jog recovery `120 s`; `S ≈ 0` sprint cap `0.8 * vSprintMax` |
| **Test 11** | Jockey strafe (`3.2 / 2.6 / 2.0`) | Forward **`3.20 m/s`**, lateral **`2.59 m/s`**, backward **`2.00 m/s`**; facing locks within `0.3 s` (from 90°) |
| **Test 12** | Bounds & 100k random-input stability | Clamps at `boundsMargin = 3.0 m` and slides tangentially; `100,000` random ticks finite |
| **Test 14** | Benchmark (`100,000` full `stepPlayers` calls, 22 players) | **`1675.7 ms`** (`~16.8 µs` per 22-player step in Vitest) |
