# Known Issues

- Offside scenario (`offsideTrap`) does not reflect the real rule. Real rule: a player is offside if, at the moment the pass is struck, he is in the opponent's half and nearer the opponent's goal line than BOTH the ball and the second-last opponent (the goalkeeper counts as an opponent). Level counts as onside. Fix in Phase 8 together with the offside snapshot logic (positions captured on the physics tick the ball leaves the passer's foot).
