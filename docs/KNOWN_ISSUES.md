# Known Issues

- Offside scenario (`offsideTrap`) does not reflect the real rule. Real rule: a player is offside if, at the moment the pass is struck, he is in the opponent's half and nearer the opponent's goal line than BOTH the ball and the second-last opponent (the goalkeeper counts as an opponent). Level counts as onside. Fix in Phase 8 together with the offside snapshot logic (positions captured on the physics tick the ball leaves the passer's foot).
- Backspin chip bite (Phase 2, Test 6): rollout after landing is about 61.5% of the no-spin chip, not <= 40% as in spec 9.1.2. The thin-shell friction cap plus the ground-pass timing constraint (Test 8) cannot both be met. Test relaxed to <= 65%. Revisit in Phase 6 with an optional cosmetic 'bite' multiplier if it feels floaty.
- Dip preset (Phase 2, Test 10) is only meaningful above ~20 degrees launch angle; at 8 degrees the ball lands before 30 m. Test 10 launches from y = 10 m. Gameplay dip shots will use higher launch angles.
- Stride frequency (spec 9.3 / 2.4): the spec's 2.2 and 3.1 steps/s anchors imply 2.4-2.7 m per step (a bounding gait). Replaced by stride-length-per-cycle anchors (full left-right cycle) calibrated from real clips.
- TURN clips (90/180 L/R) are deferred: they bake hip yaw that would fight the sim-owned rotY. TURN is procedural lean/roll for now. Revisit with a yaw-stripping strategy.
