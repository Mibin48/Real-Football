Football Gameplay Mechanics & Systems Specification
Reverse-engineered from observed EA Sports FC and Dream League Soccer play, for a Babylon.js replica. No code: rules, parameters, formulas.
0. Conventions and honesty note
• Source of numbers. Neither game publishes internals. Every value below is an observation-derived tuning target (ball travel times, sprint durations, camera behavior seen in play) plus real-world physics where the games stay close to reality. Treat them as starting values in a tuning table (Section 8), not facts about the games' code.
• Units: meters, seconds, kg, radians internally. Y is up. Pitch 105 × 68 m, centered at origin; X = length, Z = width. Goal: 7.32 m wide, 2.44 m high, post radius 0.06 m, depth 2 m. Penalty area 40.32 × 16.5 m; 6-yard box 18.32 × 5.5 m.
• Fixed timestep: physics 120 Hz (the ball needs it for post collisions and tunneling), gameplay logic/AI 30 Hz, render at display rate with interpolation.
• Game-scale rule. Both games run "arcade-real": ball speeds ≈ real, player speeds ≈ real × 0.9–1.0, match clock compressed. Where realism hurts feel, bias toward faster, snappier values.
1. Core Gameplay Loop & Match Flow
1.1 Loop (per possession)
Win ball → build (short passes, dribble to space) → progress (through ball / switch / dribble) → final third (cross, cutback, shot) → outcome (goal / save / block / loss / out) → restart → repeat. Cadence target: a shot attempt every 25–40 real seconds per team, a possession change every 6–12 s.
1.2 Match clock
• 2 halves; 90 game-min = 6–10 real min total (FC default 6 min/half; DLS offers shorter). Clock ratio R = 5400 / realSeconds (8 real min → R = 11.25).
• Clock runs only in OPEN_PLAY and live set pieces after first touch. Stoppage time: +15 s per goal, +10 s per substitution/injury, +5 s per card (game-seconds), shown as +1/+2/+3 (round up).
1.3 State machine
State
Entry trigger
Behavior
Exit trigger
PRE_MATCH
Match start
Line-up intro, teams in formation positions
Auto or Start press
KICKOFF
Match start, after goal, start of 2nd half
Clock stopped. Ball on center spot. All players in own half, opponents outside the 9.15 m circle. Kicking team has 2 players in the circle (taker + support)
Ball moves ≥ 0.2 m after a pass/shoot input → OPEN_PLAY, clock starts (any direction allowed)
OPEN_PLAY
Any restart executed
Full physics, clock running, possession tracked continuously
Ball fully crosses a line, goal, foul/offside, or clock expiry at next dead ball
POSSESSION_TRANSITION (sub-state of OPEN_PLAY)
Possession changes team (tackle won, interception, GK catch, loose ball won)
0–1.5 s window: transition boost (1.5), control switch, AI flips shape
Timer ends or new possessor has control
OUT_OF_BOUNDS
Entire ball over touchline/goal line
Freeze 0.6 s, camera holds, spawn restart by last-touch team: throw-in (touchline), goal kick (goal line, attacker last), corner (goal line, defender last)
Restart executed
THROW_IN
Ball out on touchline
Taker at exit point, aim arrow, 3 receivers auto-highlighted, opponents held ≥ 2 m away
Pass input (min power 0.3)
GOAL_KICK
Out over goal line, attacker last
Ball at 6-yard box edge, opponents outside the penalty area (relax for arcade: immediate play)
Kick input
CORNER
Out over goal line, defender last
Ball in corner arc, 5–6 attackers in the box, defenders zonal/man mix (6.8), landing-zone cursor
Kick input
FREE_KICK
Foul or offside
Wall at 9.15 m (5.7); pass, cross or shot
Kick input
PENALTY
Foul in box
Ball at 11 m, GK on line, aim + power
Resolved in ≤ 4 s → GOAL / SAVE / MISS
GOAL_SCORED
Ball fully crosses goal line between posts under the bar
Clock stops. 0.5× slow-mo for 1 s, celebration 3–5 s (skippable), optional replay 5–8 s
KICKOFF for conceding team
HALF_TIME
Clock ≥ 45:00 + stoppage, at next dead ball or after 8 s with no attacking threat
Whistle, stats card, side swap
KICKOFF (2nd half)
FULL_TIME
Clock ≥ 90:00 + stoppage, same rule
Whistle, result (extra time/penalties optional)
Results
1.4 Advantage and dead-ball rules
• Advantage: after a foul, if the fouled team keeps a progressing possession, delay the whistle 2.0 s; if possession is lost, call the foul at the original spot.
• Offside: evaluated when the pass is struck. Receiver is offside if nearer the goal line than both the ball and the second-last defender, in the opponent half. Whistle when he touches the ball or interferes within 1.5 m of its path.
1.5 Transition boost (feel rule)
On possession change, for 1.5 s the new possessor's first-touch error radius is halved and the nearest 2 teammates get +1 m/s max speed toward goal. The losing team's nearest 2 players enter counter-press (6.6) for 3 s. This creates the fast ebb and flow both games share.
1.6 How DLS simplifies FC while keeping tactical structure
Dimension
EA FC
DLS
Spec decision
Controls
Stick + ~6 buttons + modifiers: pass, through, lob, shoot, sprint, skill, jockey, contain, pressure
Virtual stick + 2 contextual buttons (pass/shoot; tackle/slide) + sprint
Build the DLS control surface on an FC-style action model: 3 contextual buttons + sprint; extra actions via hold/double-tap
Pass target
Manual or assisted
Heavy auto-aim at best receiver
Single strong assist (Section 3)
Power
Hold-to-charge gauge
Short gauge, shot is hold on button
Keep a gauge: tap = default power, hold = 1.0 in ~0.7 s
Player switching
Auto + manual with nuanced logic
Mostly auto (nearest to ball/line)
Auto plus optional manual
Tactics
Formation, instructions, custom roles
Formation + simple style
Formation + 3 sliders: line height, pressing, width
Match length
6+ min halves
Shorter possible
11v11, compress with R
Fouls
Detailed
Lighter, fewer whistles
Foul mainly on slides from behind or heavy contact
Animation
Deep, contextual
Simplified, snappy
Few high-quality locomotion clips + procedural foot touch
Principle: reduce decisions per second (inputs), not tactical depth (AI shape, runs, pressing). Complexity moves from the player's thumbs to the AI.
2. Ball Physics & Dribbling
2.1 Ball as a free rigid body
m = 0.43 kg, r = 0.11 m, I = (2/3) m r² (thin shell), g = 9.81 m/s², sphere collider. Per step (dt = 1/120):
1.  Gravity: v.y −= g·dt (airborne only).
2.  Air drag (quadratic): a = −k_d·|v|·v, k_d = ½ρ·C_d·A/m ≈ 0.013 m⁻¹ (ρ = 1.2, C_d = 0.25, A = πr² = 0.038). A 30 m/s shot starts losing about 12 m/s².
3.  Magnus: a = k_m·(ω × v), k_m ≈ 0.004 (arcade-boosted; real is 2–3× smaller). Example: ω = 60 rad/s sidespin, v = 22 m/s → 5.3 m/s² lateral, about 2.5 m of bend over 30 m. Clamp |a_magnus| ≤ 12 m/s².
4.  Spin decay (air): ω *= exp(−0.25·dt) (about 22% lost per second).
5.  Integration: semi-implicit Euler.
2.2 Ground interaction
• Contact: y ≤ r.
• Bounce: normal restitution e = 0.62 for impact speed > 2 m/s, scaling down linearly to 0.2 below 2 m/s. If post-bounce vertical speed < 0.8 m/s, zero it and enter rolling.
• Tangential: on impact v_t keeps ~0.8 of its value; spin couples to ground: ω_t = lerp(ω_t, v_t/r, 0.4) (topspin accelerates, backspin brakes after landing).
• Rolling resistance (grass): 1.1 m/s² linear + 0.25/s exponential. A 20 m/s ground pass stops after about 25–30 m. Use 0.8 for a dry fast pitch, 1.6 for a sticky one.
• Visual roll: angular velocity tracks v/r so the mesh rolls correctly.
• Sleep: speed < 0.15 m/s.
2.3 Collisions
• Posts and crossbar: cylinder colliders, restitution 0.55, tangential retention 0.9, ±2° random jitter. Use swept-sphere CCD: a 35 m/s shot moves 0.29 m per step, more than post thickness. Sub-step ×2 above 28 m/s near the goal.
• Net: inside the goal volume drag ×6, speed decays to 0 in about 0.3 s, restitution 0.1 against back/side netting; net ripple is cosmetic.
• Players (deflection only, when ball is not in a control window): capsule r = 0.35 m, h = 1.8 m. v' = v − (1 + e_p)(v_rel·n)n + 0.5·v_player, e_p = 0.35. Heads: sphere at y 1.55–1.85 m, e_p = 0.6 with a directed impulse (3.9).
• Goalkeeper hands: no physics bounce; use catch/parry logic (5.8).
2.4 The dribble: tether vs free ball
The ball is always a free body. Control is a soft touch system, never a rigid parent.
Possession definition: a player "has" the ball when the ball is within R_ctrl = 0.75 m (y < 0.6), relative speed |v_ball − v_player| < 6 m/s, and the ball bearing is within 100° of facing. Closest qualifying player wins, weighted by control stat and facing.
Touch-based model:
1.  Stride clock: phase φ cycles 0→1 per step. Step frequency 2.2 steps/s (jog), 3.1 (sprint). A foot contact fires at φ = 0 (left) and 0.5 (right).
2.  Touch event: every N-th contact (N = 1 at walk/jog, N = 2 at sprint) the ball gets an impulse (the knock-on).
3.  Touch velocity: v_ball = v_player + dir_input × Δv, Δv = lerp(1.5 m/s jog, 3.5 m/s sprint) × (1.15 − 0.25·control), control in 0..1.
4.  Resulting separation: about 0.45 m walking, 0.8 m jogging, 1.8–2.4 m sprinting. Rolling resistance slows the ball and the player catches up before the next touch: the visible touch → run → touch rhythm.
5.  Touch noise: direction error σ = (1 − control)·6°, +4° at sprint, +6° when turning > 90°; distance error ±12%.
6.  Close-control assist: between touches, pull the ball toward a carry point 0.9 m ahead along heading at 3 m/s² when separation > 1.0 m and speed < sprint, preventing runaway balls in tight spaces.
7.  Sprint-dribble separation: with sprint held use the larger distances above. If a defender is within 2 m ahead, shorten touches by 30%.
8.  Turn deceleration: heading change > 45° triggers a dribble-turn touch at the next contact: ball velocity redirects to the new heading with magnitude max(0.9·v_player_after_turn, 2 m/s). For 180°, a drag-back touch keeps the ball within 0.5 m.
9.  Losing the ball: separation > 2.6 m with no touch for > 0.6 s → LOOSE; defenders may claim it.
10.  Shielding offset: with a defender within 1.2 m on the ball side, the carrier uses the far foot, ball lateral +0.3 m away from the defender, and tackle success drops (5.3).
Skill moves (optional): scripted 3–5 touch sequences (0.4–0.8 s) with fixed offsets, overriding noise and granting a 0.3 s defender-feint penalty.
2.5 First touch / receiving
• Trap quality q = control × (1 − 0.5·pass_speed/25) × (1 − 0.3·pressure), pressure = nearest defender within 2 m.
• Ground ball: speed reduced to v·(1 − 0.85q), then redirected toward input/facing (touch-on) if input is held.
• Air ball (y > 0.5): cushioned trap, kill vertical velocity by q.
• Poor trap (q < 0.35): ball kicks off up to 2 m, no possession for 0.4 s.
3. Passing, Crossing & Shooting
3.1 Input layer
Intent = (stick direction d, button type, charge c ∈ [0,1], modifiers). Execution = intent + assist + noise.
3.2 Target assist
For each teammate T (excluding passer, excluding GK for most passes):
• Cone: θ = angle between d and (T − P). Accept if θ < 40° (high assist), 25° (medium), 12° (low). With neutral stick use facing ± 15°.
• Distance weight: w_dist = exp(−(dist − d_pref)² / (2σ²)), d_pref = 14 m (ground), 25 m (through), 30 m (lob), σ = 10.
• Angle weight: w_ang = cos((θ/cone)·π/2).
• Openness: w_open = clamp(1 − Σ over opponents of max(0, 1 − dist_to_lane/2.5 m), 0.1, 1). The lane is the segment from passer to the receiver's predicted position.
• Progress: w_prog = 1 + 0.25·(forward gain/20 m) (negative backward).
• Score = w_ang · w_dist · w_open · w_prog. Pick the max with hysteresis (keep the previous target if its score ≥ 0.85× best). Show a ring on the target while the button is held.
• Blend: pass direction = slerp(d, dir_to_target, α), α = 0.9 (DLS-like), 0.6 (FC semi-assisted), 0 (manual). A strong manual stick beyond 0.6 halves α.
3.3 Lead passing
Solve t such that ball arrival time (from the power curve) equals the receiver's arrival at P_r + v_r·t·λ, λ = 0.9 ground, 1.0 through, lead clamped ≤ 12 m. Stationary receiver → no lead. Through balls add +1.5 m toward goal beyond the defender line. Target is fixed at kick time; the receiver AI adjusts its run in flight.
3.4 Power gauge curves
Charge c(t) = min(1, (t/T)^p), T = 0.7 s, p = 1.3 (slow start for fine control, faster ramp). Tap (< 0.12 s) maps to c = 0.25–0.35. Overcharge > 0.95 adds +8% error.
Action
Speed (m/s)
Launch angle
Spin
Ground pass
6 + 18c
0–3°
slight backspin 20 rad/s at low c
Auto-power ground pass
clamp(√(2·1.1·dist)·1.15, 8, 26), arrives at ~6–8 m/s
0–3°
none
Ground through ball
10 + 16c
0–4°
none
Lofted through ball
12 + 14c
20° + dist/3° (cap 40°)
backspin 25 rad/s; apex 7–10 m for 35 m
Chip
7 + 9c
45–55°
backspin
Lofted cross
14 + 14c
22–32°
sidespin 30–50 rad/s, curling toward goal
Whipped cross
18 + 10c
8–14°
strong inward curl
Cross targeting: 3 zones (near post, penalty spot, far post) chosen by stick; assist aims so header contact lands at y ≈ 1.8–2.2 m.
3.5 Shot types
Shot
Speed (m/s)
Launch angle
Spin
Notes
Normal
16 + 16c
6–12°
light topspin
Default, accurate
Power
20 + 16c (max ~36)
3–9°
knuckle (±5 rad/s random)
Accuracy −25% above c = 0.9
Finesse / curl
14 + 8c (max ~22)
8–14°
sidespin 50–90 rad/s toward far post
2–3 m bend, from 14–25 m
Chip / lob
9 + 6c
35–50°
backspin 30
Viable only if GK > 4 m off line
Low driven
18 + 12c
2–5°
none
Skims the ground
Volley / half-volley
Normal × 0.9
contact-dependent
topspin 20
Ball height 0.3–1.2 m
Header
8 + 10c
−10° to +15°
none
Direction limited by head swivel
3.6 Shot aim and error
• Aim on the goal plane by stick (x up to 0.5 m beyond the posts allows misses); height bands low/mid/top by stick forward/back.
• Error σ (degrees) = 2° × (2 − shooting_stat) × (1 + 1.5·max(0, c − 0.8)) × (1 + 0.4 if defender within 1.5 m) × (1 + 0.3 if off-balance/off-foot). Sample a 2D Gaussian (horizontal, vertical), capped at 14°.
• Aim lock: for c < 0.8 with aim near goal, pull aim 20% toward the nearest inside-post corner.
3.7 Dip, curl, knuckle
• Dip: topspin 40–70 rad/s on a power shot gives a downward Magnus accel ≈ 0.004 × 55 × 28 ≈ 6 m/s², about 1.5 m of drop over 30 m.
• Curl: sidespin as above; in the last 30% of flight multiply k_m by 1.25 for the late swerve seen in play.
• Knuckle: zero the spin and add lateral wobble a = 1.5·sin(2πft + φ) with f = 1.5–3 Hz, amplitude ≤ 2 m/s².
3.8 Execution timing
Kick animation: windup (0.08–0.14 s) → contact frame (impulse applied here) → follow-through. Error adds: body > 45° off target → +3°; off-balance → +5°.
3.9 Heading
Window: ball at 1.4–2.4 m height within 1.2 m horizontally. Auto-jump at t_contact − 0.25 s; apex +0.6 m; contest by strength + height stats. Header velocity = incoming × 0.35 + aim_dir × (8 + 8c); shot headers can be driven, clearances lofted (+30°).
4. Player Movement, Inertia & Animation Blending
4.1 Locomotion model
Kinematic character controller driven by velocity physics. State per player: position p, velocity v (xz), facing ψ, desired velocity from input.
Speed tiers (m/s): walk 1.8 · jog 5.2 · sprint 8.4 (stat 1.0 → 9.2, stat 0.5 → 7.6) · dribble sprint = sprint × 0.95 · jockey 3.2 forward / 2.6 lateral / 2.0 backward · slide tackle 7.0 decaying to 0 (5.2).
Acceleration: a(v) = a₀·(1 − (|v|/v_max)^1.6), a₀ = 8.5 m/s². Rest → jog ≈ 0.8 s; rest → sprint ≈ 1.8 s. Release deceleration −9 m/s² (about 0.9 s from sprint); reverse-input braking −14 m/s².
4.2 Input → intent
Stick magnitude m: deadzone 0–0.15; 0.15–0.6 walk-to-jog band; > 0.6 jog; sprint only if button held and m > 0.7. Dribbling lowers top speed 5%.
4.3 Facing and turn rate (the weight of the player)
Heading rate limit ω_max(v) = lerp(720°/s at v = 0, 150°/s at sprint); ×0.85 with the ball. Body rotates toward velocity with critically damped smoothing (τ = 0.08 s). Velocity direction itself turns slower than the body (480°/s at jog, 180°/s at sprint); that gap produces the visible drift in arcs.
4.4 Sharp-turn penalty (inertia)
When the input angle differs from velocity by Δ > 90° at speed > 4.5 m/s, enter TURN:
• speed multiplier over the turn: 1 − 0.6·sin²(Δ/2); a 180° turn from sprint leaves ~2.5 m/s;
• duration 0.30 s (jog) to 0.55 s (sprint);
• plant-and-cut (skill/precision modifier) halves the penalty but locks out 0.15 s;
• pivot about the support foot (0.25 m lateral shift);
• 90° cuts: speed ×0.75, duration 0.25 s.
4.5 Jockey / strafe
Hold the button: facing locks to the carrier, 8-way strafe blend, speed caps as above, deceleration −12 m/s² for shadowing, facing turn rate 360°/s, shoulders widen the hitbox by 0.1 m. AI defenders within 4 m of the carrier auto-enter CONTAIN.
4.6 Player-to-player collisions
Capsule r = 0.32 m, soft separation F = k·penetration so overlap stays < 0.15 m. Strength shifts push weighting from 40/60 to 25/75. A collision above 6 m/s costs 30% speed; if relative speed > 7 m/s and the other player faces away, 25% chance of stumble (no foul).
4.7 Stamina
S ∈ [0,1]. Sprint drains 1/45 per s; recovers 1/120 per s at jog, 1/60 per s idle. S < 0.3 → top speed 90%; S < 0.1 → 80%. Hide or minimize in the DLS-style UI.
4.8 Animation state machine and blend trees
Locomotion tree: 1D blend on speed (Idle 0 → Walk 1.8 → Jog 5.2 → Sprint 8.4) with an additive lean layer (±15° roll from lateral acceleration). Jockey tree: 2D strafe blend (forward, lateral) over 8 clips.
Transition
Trigger
Blend (s)
Notes
Idle → Jog/Sprint
stick > deadzone
0.12
2 acceleration-lean frames (torso +10°)
Jog → Sprint
sprint held
0.20
stride 2.2 → 3.1 steps/s
Sprint → Jog / Idle
release
0.25 / 0.35
Decel skid + settle
Locomotion → Turn
Δ > 90° and v > 4.5
0.08
Clips 90L/90R/180L/180R, root motion drives position
Locomotion → Touch
foot contact with possession
0.06
Additive ball-touch overlay with foot IK
Locomotion → Pass
release with ball
0.06
Windup 0.1, contact, follow 0.2; keeps ≥ 60% speed
Locomotion → Shoot
release
0.08
Windup 0.12, contact, follow 0.3; speed ×0.5 during
Any → Stand tackle
press, target in 1.6 m cone
0.05
0.45 s total (5.1)
Any → Slide tackle
slide press at jog/sprint
0.05
0.9 s, uncancellable (5.2)
Tackle fail / bump → Stumble
imbalance
0.1
0.5–0.8 s, speed ×0.2, no actions
Heavy foul → Fall
foul
0.1
1.2–1.8 s get-up
Any → Header/Jump
air ball in intercept window
0.06
0.7 s
Any → GK dive
shot reaction
0.04
5.8
Anti-float rules:
1.  Playback rate = |v| / clipSpeed (±8%) so feet never skate.
2.  Root motion for turns and plants; procedural root-following for locomotion.
3.  Foot IK to ground, no sliding, ±3 cm vertical bob synced to steps.
4.  0.05 s anticipation pose before kicks and tackles; commitment (no cancel) begins 0.1 s before contact.
4.9 Latency target
Input to first visible motion ≤ 100 ms (about 6 frames at 60 fps); anything slower leans on buffering (7.4).
5. Defending & Goalkeeping AI
5.1 Standing tackle
• Reach: foot reach 1.1 m forward, 0.7 m lateral (cone ±55°). Windup 0.10 s, active 0.15 s, recovery 0.20 s.
• Success probability: p = clamp(0.35 + 0.30·(tackle − dribble) + 0.20·facing_front + 0.15·carrier_turning − 0.20·carrier_shielding − 0.15·carrier_sprinting + 0.10·angle_bonus, 0.05, 0.90).
• Win: ball knocked loose 1.5–3 m toward the defender's facing; 40% chance the defender gains direct possession. Fail: defender out 0.35 s; carrier gets a blow-by boost of +1 m/s for 0.6 s.
• Poke: tap variant, reach 1.3 m, p −0.15, recovery 0.2 s.
5.2 Slide tackle
• Commit: initial speed 7.0 m/s (or current speed if higher, cap 8.5), deceleration −8 m/s², about 3–4 m of travel, 0.9 s total plus 0.3 s get-up. No steering after commit (±5° only).
• Hitbox: capsule along slide direction, length 1.4 m (boot reach 1.2 m beyond the torso), width 0.5 m, active from 0.1 s until speed < 1.5 m/s.
• Outcomes: (1) ball first, no player contact → clean, ball knocked 4–8 m; (2) player first, or from behind (angle > 120° of carrier facing) → FOUL; (3) simultaneous → 35% foul chance (lower in DLS-style).
• Foul rule: contact with player AND (contact before ball OR from behind OR angle > 90° with relative speed > 5 m/s). Severity from speed and angle: yellow > 0.55, red > 0.85; second yellow = red. Advantage per 1.4.
• Cooldown: 1.5 s before another slide.
5.3 Shielding and shoulder charge
• Shield (attacker): defender within 1.5 m on the ball side and shield held (or auto when stationary under pressure): body sits between defender and ball, ball on far foot (+0.4 m lateral), tackle success −0.20, turn speed −30%.
• Shoulder charge (defender): side by side within 0.7 m and relative velocity < 2 m/s: push impulse scales with strength difference; the weaker player loses 0.3 s of sprint and 25% chance of losing the ball. Foul only for hits to the back at speed.
5.4 Automatic interception
• Passive intercept: if the ball path passes within 1.1 m of a defender's foot and he can arrive before the ball (t_reach < t_ball − 0.1 s) with a feasible facing, he adjusts to block the lane at 90% effort.
• Radii: body 0.6 m (ground); stretching animation 1.6 m for 0.3 s (one use per 2 s); head 1.2 m horizontal at 1.5–2.2 m height.
• Priority: lowest arrival time wins; ties go to higher awareness. If ball speed > 22 m/s and distance < 3 m, allow a deflection (not control) at p = 0.4.
5.5 User defensive controls
• Auto-switch: to the defender with the lowest estimated time to the ball or the threat line (ball → goal), evaluated at 10 Hz with 0.3 s hysteresis; manual switch cycles the nearest 3.
• Contain (hold): auto-jockey, retreating goal-side. Press: close at 6–7 m/s, tackle inside 1.4 m.
• Second defender: nearest AI defender assists when the carrier is within 10 m of the user's defender.
5.6 Goalkeeper positioning
Let B = ball position and G = goal center. Bisector rule: T = goal-line point + bisector of the angle between the posts seen from B, times offset.
• Offset o = clamp(0.9 + 4.5·(1 − dist_BG/30), 0.8, 4.5) m for a balanced keeper: nearer ball → farther off the line (narrows the angle).
• Lateral shuffle 4.5 m/s, facing the ball; stay ≥ 0.5 m from the line.
• Ball behind the byline or at a tight corner: hug the near post covering 40–60% of its angle.
• Rush out when the ball carrier is within 18 m with no defender between, or a loose ball is closer to the GK by 1.0 s. Run at 7.0 m/s. Score S = P(GK first) − 0.5·P(lob over) > 0.35 → rush. If the attacker is within 5 m, close down: slow to 3 m/s and spread (better vs low shots, worse vs lobs).
• Stay on the line when the ball is > 25 m away, defenders are goal-side, or the angle is wide.
5.7 Free-kick wall
Wall size 2 (> 35 m) to 5 (< 22 m central), placed at 9.15 m covering the near post; GK stands inside the far post by 1 m. Wall jumps at strike with 50% probability, 0.15 s delay, +0.5 m height.
5.8 Shot reaction and dive selection
On a shot (speed > 12 m/s, crossing the goal mouth):
1.  Predict: sample the trajectory (drag, gravity, spin) at 10 ms; find goal-plane crossing X and arrival time T.
2.  Reaction delay: t_react = lerp(0.18 s elite, 0.38 s poor) × (1 + 0.5·deception), deception = spin / knuckle / deflection in 0..1. Until then the GK keeps positioning.
3.  Feasibility: dive accelerates 3 → 6.5 m/s over 0.25 s; reach radius 1.9 m horizontal, 2.4 m vertical on the jump. Save possible if t_arrive(d) ≤ T − t_react + 0.06 s; otherwise he still dives for visuals.
4.  Dive type by target:
    ◦ low corner (y < 0.8, |z| > 2.2 m): ground dive, reach 3.0 m;
    ◦ top corner (y > 1.5, |z| > 2.2 m): full stretch, reach 3.2 m, 0.45 s;
    ◦ center chest/low: step and block;
    ◦ reflex (distance < 8 m, v > 25 m/s, T < t_react): stand-and-react, save p = 0.35 × reflex stat.
5.  Catch vs parry vs deflect: P(catch) = clamp(0.9 − 0.025·(v − 10) − 0.2·deception, 0.1, 0.95), only if v < 20 m/s, hands within 0.3 m, ball height 0.4–2.2 m. Otherwise parry: velocity reflected away from goal center, 15–35° sideways, speed ×0.45, ±12° random (so rebounds stay unpredictable). Top-corner shots: 50% tip over the bar (corner). Fast shots may be palmed (speed ×0.3, forward).
6.  Error: GK stat scales reach ±12%; 4% fumble chance on hard low shots.
5.9 Penalties
GK picks side before the strike: left 45%, right 45%, center 10% (bias from the taker's last shot). A shot within 1.0 m of the chosen side at < 28 m/s is saved 55% of the time; shots to a corner above 1.8 m and wide are nearly unstoppable (< 10%). Taker miss chance rises with c > 0.9 or low stat.
6. Off-the-Ball Teammate & Opponent AI
6.1 Architecture
Per player: Role, Formation anchor, Tactics modifiers, Mode (attack / defend / transition), Task (one active job: support, run, mark, press...). Two layers: Team brain at 2 Hz (phase, press intensity, line height) and Player brain at 10 Hz (choose Task by utility scoring, then steer at 30 Hz). Utility = Σ weights × factors (distance to ball, role relevance, space value, pass availability, risk).
6.2 Attacking phase
Shape: anchor A_i = formation_base + shift. The team shifts laterally toward the ball (0.35 × ball x-offset, max ±18 m) and longitudinally (line moves 0.6× ball progress), keeping unit compactness.
Runs:
• Through run (striker): trigger: carrier has a clear forward angle and is facing forward, striker within 3 m of the offside line, space exists behind. Path: diagonal from the shoulder of the last defender into the channel between CB and FB (25–40° to the goal line); stay ≤ 0.5 m onside until the pass is struck, then sprint. Timeout 3.5 s, cooldown 4 s.
• Overlap (full-back): trigger: winger holds the ball wide with the FB within 12 m behind. Curved sprint outside to touchline − 3 m, 8–12 m ahead of the carrier. At most one FB overlaps at a time; the other covers.
• Underlap: a CM runs into the half-space when the winger cuts wide.
• Support triangle: the 2–3 nearest teammates take spots 8–14 m from the carrier, 40–70° apart relative to carrier facing, with an open lane (no opponent within 1.5 m), onside, ≥ 8 m from other supports. Updated at 5 Hz with smoothing, jog speed.
• Check to ball: striker drops 10 m when no runs are available and the carrier is pressured.
• Width: wingers hold touchline − 3 m; ST and CAM occupy half-spaces.
• Box arrivals on a cross: 3 attackers to near post, penalty spot, far post, 1 edge-of-box for the cutback, 2–3 hold for the counter.
• Weak-side winger stays high and wide for switches.
Spacing: min 6 m between teammates on the same lane; penalize standing in a teammate's pass lane.
6.3 Defensive shape
• Line height (distance from own goal line): high 40 m / mid 30 m / low 20 m. Vertical compactness between lines 25–35 m (compact) to 40 m (stretched); block width 32–40 m, shifting with the ball.
• Line behavior: moves as one unit at the pace of its slowest member. Offside trap: when the carrier faces sideways/back or is pressured and the line is > 20 m from the ball, step up 3–5 m at 6 m/s, synchronized.
• Marking: zone-based with man orientation. An attacker entering a zone within 8 m is marked goal-side at 1.5–2.5 m, body turned 30° to see the ball. Runners (speed > 6 m/s toward the space behind) trigger track-run: shadow at 1.5 m, drop the line if beaten.
• Roles around the ball: nearest = presser, second = cover (3–5 m behind, offset inside), third = balance.
6.4 Pressing triggers
A player presses (7.5 m/s close-down) when the ball is within R_p (high 14 m / mid 9 m / low 5 m) and he is nearest or the zone owner, or when a trigger event occurs: poor first touch, carrier facing own goal, backward pass, receiver with back to goal or on the touchline in his third. Max 2 pressers (3 in a trap). Intensity decays with stamina and the style slider; stop pressing when beaten by 2+ players and drop.
6.5 Switching active defender (AI side)
Hand over when another defender gets closer by > 1.2 m or has a 0.25 s ETA advantage.
6.6 Transitions
• Counter-press: after losing the ball within 6 s of winning it, 2–3 nearest players press for 3–4 s; the rest retreat.
• Recovery runs: players beyond the ball sprint back to (anchor behind ball line + 10 m).
• Fast break: ≥ 2 attackers vs ≤ 2 defenders → forwards sprint diagonally, carrier's progress weight ×1.5.
6.7 AI ball-carrier decisions
Every 0.25 s choose Dribble / Pass / Shoot / Cross / Clear by expected value:
• EV_shoot = xG(distance, angle, pressure) (threshold ~0.07, lower under pressure);
• EV_pass = p_complete × Δthreat, p_complete from lane openness and distance;
• EV_dribble = p_beat·Δthreat − p_lose·cost. Select with softmax (temperature 0.3) so play is not deterministic. Difficulty levers: reaction time (0.15–0.4 s), pass σ, press intensity, run frequency, shot threshold.
6.8 Set-piece AI
Corner (attack): 3 near post / 6-yard, 2 far, 1 edge, 2–3 stay back. Corner (defense): 4 zonal in the 6-yard box, 3 man-markers, 1 on each post, 1 short corner. Free kick: attackers spread in the box with runners starting on the offside line.
7. Broadcast Camera & Input Buffering
7.1 Camera rig
• Tele/broadcast: height 22–28 m, 38–45 m behind the touchline, pitch angle −32° to −38°, FOV 32–40° (long lens, compressed perspective). DLS-style: higher and closer for mobile legibility: height 18–22 m, FOV ~45°.
• Focus point: F = 0.65·ball + 0.20·possessor + 0.15·centroid of outfielders within 25 m of the ball.
7.2 Smoothing
• Position follows with critically damped springs: ω = 3.5 rad/s along the pitch, 2.5 laterally/vertically; max camera speed 20 m/s.
• Look-at uses a faster spring, ω = 6 rad/s.
• Dead zone: ignore focus movements < 3 m inside the middle 30% of the screen to remove micro-jitter; outside it, track proportionally.
• No cuts during play; cut only for replays and stoppages.
7.3 Zoom and look-ahead
• Distance: base D = 38 m. Zoom in (D ×0.85, min 30 m) when the possessor is slow in tight space; zoom out when ball speed > 20 m/s or players are spread: D = clamp(38 + 0.6·spread_x, 38, 52). Spring ω = 1.5.
• Look-ahead: offset the focus toward the attack by L = clamp(0.35·possessor_speed_x + 4 m·progress_in_attacking_third, 0, 10) m, +3 m inside the attacking third, 0 in the defensive third. On a possession change lerp the sign over 1.2 s.
• Set pieces: corners/penalties move to a lower goal-angled camera over 1.0 s; free kicks go behind the taker.
• Goal: orbit plus slow zoom; replay cameras optional.
7.4 Input buffering and action queuing
A ring buffer stores button events with timestamps.
Action
Window
Resolve rule
Pass
0.25 s before first touch (+0.12 s late tolerance)
No ball yet but ball controllable within 0.25 s (ETA, within 2 m): queue and execute at the first-touch frame (one-touch pass); otherwise discard
Shoot
0.30 s
Same; one-touch shot/volley, keeps charging to the contact frame, min c = 0.35
Through / lob
0.25 s
Same
Tackle / slide
0.15 s
Only if the target will be in reach within the window
Sprint, jockey
0
Held state
Skill move
0.20 s
Cancelled if possession is lost
Switch player
0.15 s
Immediate
• Ordering: FIFO per category; a later press cancels an earlier one of the same category (no stacked kicks). Priority: Shoot > Pass > Skill.
• First-touch sync: execution waits for the receive animation's contact event, then uses a one-touch variant (windup 0.05 s) striking at contact + 0.04 s.
• Coyote time: a press stays valid 0.1 s after control is lost.
• Stick sampling: direction is smoothed over the last 0.08 s at release to avoid flick errors.
7.5 Snap and alignment
On a kick, rotate the body toward the target up to 25° during windup and translate the kicking foot ≤ 0.4 m to guarantee contact. If the ball is beyond 1.2 m, use a stretched kick (+4° error).
8. Master Tuning Table (starting values)
Group
Parameter
Value
Ball
mass, radius
0.43 kg, 0.11 m
Ball
drag k_d, Magnus k_m
0.013, 0.004
Ball
restitution (ground / post / player)
0.62 / 0.55 / 0.35
Ball
rolling decel
1.1 m/s² + 0.25/s
Player
jog / sprint / jockey
5.2 / 8.4 / 3.2 m/s
Player
accel a₀, brake
8.5, −9 m/s²
Player
turn rate (0 → sprint)
720 → 150 °/s
Player
control radius
0.75 m
Dribble
touch distance jog / sprint
0.8 / 1.8–2.4 m
Passing
assist cone, high
40°
Passing
ground speed range
6–24 m/s
Shooting
normal / power / finesse max
32 / 36 / 22 m/s
Defense
stand tackle reach
1.1 m
Defense
slide speed / duration / cooldown
7.0 m/s / 0.9 s / 1.5 s
GK
reaction
0.18–0.38 s
GK
dive reach
1.9 m (h), 2.4 m (v)
AI
tick rates
logic 30 Hz, decisions 10 Hz, team 2 Hz
Camera
base distance / FOV
38 m / 36°
Input
buffer pass / shoot / tackle
0.25 / 0.30 / 0.15 s
8.1 Feel acceptance tests
1.  A 30 m ground pass at c = 0.6 arrives in 1.7–2.1 s.
2.  Sprint from rest takes 1.8–2.2 s; a 180° turn at sprint costs ≥ 0.5 s.
3.  A power shot from 20 m reaches the goal in 0.6–0.8 s; the keeper saves ~70% of central on-target shots.
4.  The ball is never rigidly attached; sprint touches are visible every second stride.
5.  A one-touch pass works when the press comes within 0.25 s of arrival.
6.  The camera keeps a 60 m pass in frame with no visible oscillation.
8.2 Recommended build order for the next step
(1) Ball physics sandbox → (2) locomotion + dribble touch → (3) pass/shoot with assist → (4) tackles + fouls → (5) goalkeeper → (6) team AI shape → (7) off-ball runs → (8) match state machine → (9) camera + buffering → (10) tune against 8.1.
9. Amendments from Playtest Review (these override Sections 1–8 where they conflict)
Each amendment names the section it patches. Where a number here differs from an earlier one, this section wins.
9.1 Ball physics patches (amends 2.1–2.5)
9.1.1 Skim bounce and ground lock (replaces the 0.8 m/s rule in 2.2).
• Keep bouncing, down to v_y = 0.25 m/s, whenever horizontal speed |v_xz| > 12 m/s, so low driven shots and hard passes skip across the turf.
• Lock y = r and v_y = 0 only when v_y < 0.25 m/s and |v_xz| ≤ 12 m/s, then apply a 0.08 s bounce cooldown so floating-point noise cannot retrigger ground impacts.
9.1.2 Spin-to-bounce coupling (extends 2.2 tangential rule). The earlier rule updated spin but never fed back into linear velocity, so topspin and backspin bounced identically. At each ground impact:
• slip velocity v_slip = v_t − (ω × n)·r;
• v_t' = v_t − μ_grass · (J_n / m) · v̂_slip, with μ_grass ≈ 0.25 and J_n the normal impulse; clamp so v_t' never reverses the sign of v_t unless backspin is > 40 rad/s.
• Result: topspin shots kick forward off the turf, backspin chips bite and stop.
9.1.3 Spin-ratio Magnus (replaces the Magnus line in 2.1). The old linear form let fast power shots with accidental spin curve as much as slow finesse shots. Use a saturating form based on the spin-to-speed ratio:
• a_magnus = K_m · (|ω|·r · |v| / (|v| + 4)) · (ω̂ × v̂), K_m ≈ 0.8 s⁻¹.
• Check values: finesse (ω = 70, v = 20) ≈ 5.1 m/s² (about 2.5–3 m bend); power shot (ω = 40, v = 34) ≈ 3.1 m/s² (no boomerang). Keep the 12 m/s² clamp and the ×1.25 late-flight multiplier from 3.7.
• Tuning note: K_m is derived from the check values above, not from the earlier k_m = 0.004. Re-verify the dip example in 3.7 (should drop about 1.5 m over 30 m) after switching.
9.1.4 Inside-post magnetism (extends 2.3). When a shot above 18 m/s strikes the inward-facing quadrant of a post or crossbar (normal pointing toward the goal center), rotate the reflection normal 8° toward the back of the net and drop restitution from 0.55 to 0.42, so grazed inside-post shots ricochet into the net more often than back across the goalmouth. Keep the ±2° jitter.
9.1.5 Net as viscoelastic pocket (replaces the net rule in 2.3).
• Latch goalScored = true permanently once the whole ball is over the line: |x| > 52.5 + r (see 9.7.2).
• After latching, disable ball-vs-player collisions and treat back, side and roof netting as a spring-damper membrane (k ≈ 180 N/m, critically damped) that stretches 0.4–0.7 m and then drops the ball straight down (v_xz → 0) at the base of the net. Drive net mesh vertex displacement from the same contact force.
• Reason: a 35 m/s shot with only drag ×6 and e = 0.1 would otherwise rebound out of the goal before the slow-mo celebration ends.
9.1.6 Dribble touch lift (extends 2.4 step 3). When a touch fires while y < 0.35 m: clamp y = max(y, r), set v_y = max(v_y, 0.35 m/s) (a small hop off the boot), and set rolling spin ω = (v̂_dir × ŷ)·|v_ball|/r. This stops a bouncing ball from diving into the turf right after the touch.
9.1.7 Height-gated first touch (replaces the air-ball line in 2.5).
Arrival height y
Trap
Effect
≤ 0.35 m
Sole / instep
Kills horizontal speed, rolls on immediately
0.35–1.15 m
Thigh / knee cushion
Kills vertical velocity, ball drops ~0.6 m ahead with a small forward hop
1.15–1.75 m
Chest trap
Ball pops +0.35 m up and 0.8 m forward; 0.25 s before a volley or pass can fire
> 1.75 m
Header (3.9)

9.1.8 Knock-on sprint burst. Double-tap Sprint while dribbling: v_ball = v_player + 4.2 m/s (ball lands 3.5–4.5 m ahead) and the dribbler gets 0.8 s of acceleration boost with no ball-control speed penalty. Cooldown 3 s.
9.1.9 Dead-ball safeguards. If the ball rests above y = 2.44 m with horizontal speed < 0.5 m/s (flag or net roof), nudge it outward at 1.5 m/s. Skip this check inside the net pocket.
9.1.10 Deflection pinball guard. After a ball deflects off a defender above 15 m/s: that defender's hitbox gets a 0.25 s cooldown (no double hits) and the original shooter has a 0.35 s control lockout (no instant re-trap of his own blocked shot).
9.2 Passing and shooting patches (amends Section 3)
9.2.1 Hard receiver lock (extends 3.3). The instant the ball leaves the foot, lock intendedReceiverId. That player enters RECEIVE_BALL and adjusts stride to the predicted landing point; user control switches to him after 0.15 s. Non-targeted teammates within 1.2 m of the lane slow down or step over the ball unless an opponent is within 1.5 m of intercepting.
9.2.2 Through-ball corridor clamp (extends 3.3). Clamp the through-ball target at least 2.5 m inside the touchlines and 3.0 m inside the opponent goal line, unless charge > 0.92 (an intentional overhit). Bleed excess speed so the ball decelerates into the corner pocket instead of rolling out.
9.2.3 Pressure-inverted progress weight (replaces w_prog in 3.2 and EV_pass in 6.7). Let P_local = opponents within 3.5 m of the carrier.
• P_local = 0: w_prog = 1 + 0.35·(forward gain / 20 m).
• P_local ≥ 1: ignore forward gain; score = w_open × 1.5 × safety, and explicitly allow negative Δthreat passes (weak-side full-back, reset to CB or GK) so the team circulates possession.
9.2.4 Auto-elevation (extends 3.4). On a ground pass with a defender in the lane within 3.5 m of the passer and passing_stat > 0.75, add a dink: launch 8–12°, apex 0.45 m.
9.2.5 Feet and weak foot. Each player has preferredFoot (L/R) and weakFootRating (0.2–1.0). With the ball on the weak side: if curve_stat > 0.82 and aiming at the far post, hit an outside-of-boot curl with the strong foot (inverted spin direction); otherwise use the weak foot with error σ × (2.0 − weakFootRating) and max shot speed −12%. Inverted-winger trigger: a winger cutting into the half-space (|z| < 14 m) on his strong foot gets EV_shoot (finesse) ×1.4.
9.2.6 Panic clearance. In the own penalty area (|x| > 36 m), Shoot while facing away from the opponent goal fires a clearance: launch 32–42°, speed 24–28 m/s toward the touchlines or halfway line.
9.2.7 Timed finishing. Releasing the shot gauge in the 0.78–0.85 band flashes green, reduces error σ by 25% and adds +8% speed.
9.2.8 Shot-block pose. When a defender within 2.5 m faces a shooter entering the 0.12 s windup, trigger a lunge block that widens his leg hitbox from 0.35 m to 0.75 m.
9.3 Movement and defending patches (amends Sections 4–5)
• Speed-coupled stride (replaces fixed 2.2 / 3.1 steps/s in 2.4 and 4.8): stride frequency scales with √|v|, and the planted foot's world XZ is locked from heel strike (φ = 0.0) to toe-off (φ = 0.42). Removes skating during acceleration and braking.
• Look-at layer: procedural neck/spine yaw ±35°, pitch ±15° toward the ball (off-ball/defending) or the selected pass target (charging a pass).
• Follow-through carry: after a running shot or cross, decelerate along the kick vector at −6 m/s² for 0.35 s before returning to normal locomotion.
• Prone-defender ghosting: a defender in the 0.3 s get-up after a missed slide has zero penetration against the ball carrier (the carrier runs through him).
• Shirt-pull / micro-tug: a defender within 0.85 m behind a faster attacker for > 0.6 s who presses Tackle applies −12% attacker sprint for 0.25 s and +15% stamina drain. More than 2 tugs in 1.5 s = tactical foul and yellow card.
• Auto-switch lock: never auto-switch the user's player twice within 0.45 s unless the ball is deflected or shot.
• Aerial duel cap (replaces simultaneous auto-jumps in 3.9): for any aerial ball elect at most 1 attacker and 1 defender (highest jump reach + positioning utility). All other nearby players stay grounded in a 3–5 m second-ball zone around the predicted landing point.
• Foul and advantage edge cases (extends 1.4 and 5.2):
    ◦ GK immunity: any contact with the keeper inside the 6-yard box while he is airborne or has hands within 0.4 m of the ball is an automatic foul on the attacker.
    ◦ Shot-miss recall: during the 2.0 s advantage window, if the fouled team shoots and the shot goes off target (not saved, not off the post), cancel the advantage and award the original free kick.
9.4 Goalkeeper patches (amends 5.6, 5.8)
• Near-post bias: when the ball's angle to the goal is > 45° off central, weight the bisector 65% near post / 35% far post.
• Rush hysteresis: once S > 0.35 commits a rush, lock RUSH for at least 0.8 s; cancel only if the ball is passed backward > 5 m.
• Parry safety: the sideways parry angle always takes the sign of the nearest touchline (sign(z_ball)), so rebounds never go across the open goalmouth.
• GK_POSSESSION state: after a catch, opponents are held outside the box and the keeper has 6.0 s to distribute (auto-kick at 6.0 s).
    ◦ Quick roll/throw (Pass tap within 1.5 s): 14–18 m/s, 0° launch, to a full-back or midfielder within 28 m.
    ◦ Punt / drop-kick (Shoot or Through hold): 26–30 m/s, launch 28–35°, 45–65 m.
• Sweeper-keeper: if a through ball drops 16.5–28 m from goal and the GK arrives > 0.6 s before any attacker, he rushes out and clears first-time toward the touchline (no dribbling).
• Back-pass rule: AI never passes directly to a GK under pressure within 8 m, and a GK receiving a deliberate foot pass plays it first-time (no hand catch).
9.5 Team AI patches (amends Section 6)
9.5.1 Rest defense (extends 6.2). While attacking in the opponent half, hold a 2+1 (or 3+1) rest defense: at least 2 CBs plus 1 holding CM (or the opposite FB) stay ≥ 8 m behind the ball line and do not cross x = +15 m, except when chasing a late goal (clock > 80:00 and losing).
9.5.2 Anti-clustering (extends 6.2, 6.4).
• Slot reservation: divide the space around the ball into six 60° sectors. Once a teammate claims a sector, every other teammate takes −0.7 utility for it before scoring support or run tasks.
• Separation steering: at the 30 Hz layer add a boids-style repulsion F_sep when two teammates are within 4.5 m in open play (disabled in the penalty box during crosses and corners).
9.5.3 Wing-play decisions (extends 6.7).
Zone
Rule
Early cross zone (16–28 m from goal line, wide)
Cross only if a striker has > 1.5 m step on his marker and p_complete > 0.45
Byline zone (< 10 m from goal line, wide)
Cutback (pass to penalty-spot / edge-of-box runner) if the near post is blocked; otherwise lofted far-post cross
Half-space cut-in (
z
9.5.4 Dribble sub-modes (splits EV_dribble in 6.7).
• Carry into space: > 4 m of open grass ahead → sprint carry.
• Shield and hold-up: strong striker/CAM, facing > 120° from goal, defender within 1.5 m → hold 1.0–1.5 s until an overlap or support run arrives, then lay off.
• 1v1 beat: only for dribble_stat > 0.8, isolated against one defender with no cover within 6 m → skill move or cut.
9.5.5 Game-state mentality (extends 6.1 team brain, 2 Hz).
• Trailing by 1+ after 75:00: line height +8 m, press radius +4 m, one CB may join late crosses.
• Leading by 1 after 80:00: line height −7 m, no full-back overlaps, EV_clear ×1.5 in the defensive third.
9.5.6 Short set-piece option. On corners and wide free kicks always spawn one short-pass teammate 7 m away near the touchline.
9.6 Controls: gesture and modifier layer (amends 1.6)
The surface stays Pass / Through / Shoot / Sprint plus contextual gestures:
Context
Input
Action
Attack
Pass tap
Ground pass
Attack
Pass hold
Driven ground pass
Attack
Pass double-tap
Lofted cross / switch
Attack
Through tap / hold
Ground through ball / lofted through ball
Attack
Shoot tap / hold
Normal / power shot
Attack
Shoot + stick curve, or Sprint-release + Shoot in the box
Finesse curl
Attack
Shoot double-tap
Low driven shot
Attack
Through + Shoot (or Lob when GK rushes)
Chip
Attack
Sprint double-tap while dribbling
Knock-on burst (9.1.8)
Defense
Switch tap / hold
Change player / second-defender press
Defense
Tackle tap / hold
Standing tackle or poke / jockey-contain
Defense
Slide button
Slide tackle
9.7 Match-flow patches (amends Section 1)
• 9.7.1 Offside snapshot: store every player's x on the exact 1/120 s physics tick the ball leaves the passer's foot, not at button press and not at arrival.
• 9.7.2 Goal-line rule: a goal needs |ball.x| − r > 52.5 m (whole sphere over the line); otherwise play on.
• 9.7.3 Quick restarts: during the 0.6 s OUT_OF_BOUNDS freeze, snap the nearest suitable player to the throw-in or goal-kick spot (no ball-fetching jog). Auto-execute a safe short pass if the user holds a set piece with no input for 8.0 s (5.0 s for throw-ins).
• 9.7.4 PENALTY_SHOOTOUT (optional state after FULL_TIME): 5 kicks each, then sudden death; camera locked behind the taker; GK limited to lateral movement along the goal line until the kick.
• 9.7.5 Queued substitutions: accept during open play; execute on the next OUT_OF_BOUNDS, GOAL_SCORED or HALF_TIME.
9.8 Camera, feedback and HUD (amends Section 7)
• Audio juice: scale kick, post-hit and net-swish volume and low-pass cutoff by ball_speed / 35 m/s. Add a camera micro-shake (0.08 m, damped over 0.15 s) when a > 28 m/s shot hits post or bar.
• Pass-target ring: translucent ring under the assisted receiver, opacity scaling with w_open (green = open lane, amber = tight).
• Radar: semi-transparent top-down minimap with all 22 dots and the camera frustum, mandatory with the tight DLS-style camera.
• Replay director: first ~60% of the 5–8 s goal replay from the broadcast camera (build-up), final ~40% from a low behind-the-goal or ball-tracking camera at 0.4× (strike and net ripple).
10. Web Runtime Requirements (Babylon.js, desktop + mobile)
10.1 Main loop and tab stability
• Frame clamp: dt = min(rawDt, 0.05 s). Run the 120 Hz physics with an accumulator, capped at 6 sub-steps per frame, and drop the remainder. This prevents the spiral of death after a tab sleeps (a 15 s dt would otherwise mean ~1,800 sub-steps).
• Auto-pause: on visibilitychange (hidden) and window blur, pause the simulation and match clock, show a Paused overlay, and resume only on user input. Reset the accumulator on resume.
10.2 Audio
• Unlock: create and resume() the AudioContext on the first user gesture (the Kickoff / Start button).
• Polyphony cap: limit simultaneous footstep foley to the 4 players closest to the camera; steal the quietest voice first. Keep a global budget of ~24 voices.
10.3 Loading and memory
• Pre-warm before the first whistle: compile every material (material.forceCompilationAsync), wait for scene.executeWhenReady, and trigger one off-screen dummy particle burst and one dummy shot trail during the loading screen, so the first goal or celebration does not hitch (100–300 ms otherwise).
• Textures: ship stadium, grass and kit textures as KTX2 / Basis Universal; budget GPU memory under 250 MB so mobile Safari and Chrome do not drop the tab. Provide a low tier (half-resolution textures, fewer crowd instances) selectable at load.
10.4 Unified input
Normalize keyboard (WASD/arrows + Space/J/K/L), Gamepad API (navigator.getGamepads()) and touch into one struct before it reaches the input buffer (7.4):
{ moveX, moveY, sprint, pass, through, shoot, tackle, slide, switch }
• Touch: the left virtual stick anchors where the left thumb first lands (within the left 45% of the viewport) rather than a fixed circle; apply a 0.15 deadzone; right-hand contextual buttons follow 9.6.
• Buffer windows in 7.4 are measured in wall-clock timestamps so they behave the same at any frame rate.
10.5 Replay ring buffer
• Do not record video. Keep a circular buffer of 10 s at 60 Hz (600 frames) holding { ballPos, ballQuat, playerPos[22], playerRotY[22], animState[22], animTime[22] }, packed in typed arrays. Budget ≤ 1.5 KB per frame (≤ ~900 KB total); the packed layout is typically well below that.
• Replay scrubs backward through the buffer at 0.4× with interpolation and no physics recalculation. Note this is a state-snapshot replay, not a deterministic re-simulation, so it works regardless of float differences across devices.
10.6 Acceptance additions to 8.1
7.  A 15 s tab-away returns without a freeze and the match is paused.
8.  Audio plays on the first Kickoff press on iOS Safari and Chrome Android.
9.  First goal celebration shows no frame spike > 50 ms.
10.  A grazed inside-post shot at 22 m/s goes in at least 6 times out of 10 trials; a 35 m/s shot never rebounds out of the net.
11.  A 25 m/s shallow driven shot skips at least twice before settling; a backspin chip stops within 2 m of landing.
11. Implementation Plan (Revised)
This plan turns Sections 1–10 into a build order. It reflects a review pass that moved work earlier where late discovery would force re-tuning (animation clips, defenders, goalkeepers) and added Day-1 engineering contracts.
11.1 Guiding rules
1.  Sim and render are separate. src/sim/ is plain TypeScript with no Babylon imports; render/ and ui/ only draw and react.
2.  Custom ball and player physics (no general physics engine): the spec needs exact control of drag, Magnus, touches and kinematic movement.
3.  Every number lives in config (tuning.json, hot-reloadable with a debug panel). Section 8 is the seed file.
4.  Debug tooling ships with each feature: trajectories, pass lanes, AI targets, GK reach, hitboxes.
5.  Vertical slices, feel first. One player and one ball must feel right before 22 players exist.
11.2 Day-1 engineering contracts (all in Phase 0)
Contract
File
Rule
Seeded PRNG
sim/rng.ts
A ~15-line Mulberry32 generator. The sim never calls Math.random(). Gaussian shot error, knuckle wobble, softmax AI choice, parry jitter and fumbles all draw from it, so any match or edge case replays from a seed. Store the seed in the replay and in bug reports. Caveat: a fixed seed plus fixed timestep gives reproducibility on one machine and browser; bit-identical results across devices are not guaranteed by floating point.
Pitch geometry
sim/PitchGeometry.ts
One object derived from tuning.json (length, width, goal size, box sizes). Exposes isInsidePenaltyBox(pos, side), getGoalCenter(side), getCornerArc(side, corner), distanceToGoalLine(pos, side), clampToPitch(pos, margin), plus attack-direction helpers so rules are written once for both teams. No module hardcodes 52.5, 34, 16.5, 7.32 or 2.44. A 7v7 or small-pitch mode becomes a config change.
Event queue
sim/SimEventQueue on MatchState
The sim pushes typed events during each tick, for example { type: 'BALL_KICKED', tick, speed, pos }, POST_HIT, GOAL_SCORED, FOUL_CALLED, WHISTLE. At the end of each render frame, render/, audio/ and ui/ drain and clear the queue. This removes sim-to-render coupling and guarantees a 1/120 s event (a post hit) is never missed between 60 Hz frames. Events carry the tick number so replays can re-emit them.
Serializable state
MatchState
Plain objects, numbers, booleans and Float32Array only: no class instances with methods, no circular references, no functions. Logic lives in pure functions that take and return state. That keeps snapshots, replays and a future Web Worker move cheap (move src/sim/ into a worker and pass typed arrays plus the event queue).
Asset import contract
tools/validate-assets
Before any .glb enters the project: faces +Z, 1 unit = 1 m, root/hips at (0,0,0), one shared rig hierarchy (mixamorig:Hips or a custom ~32-bone football rig) with identical bone names across every clip, unused tracks stripped, total character + clip payload under ~1.5 MB. A small validation script (or Blender batch-export preset) rejects anything that breaks the contract, and a test scene plays every clip on one skeleton.
Scenario loader
tools/scenarios.ts
A debug dropdown (F1–F9) that teleports the ball and all 22 players into fixed states: Penalty Kick, 2v1 Counter-Attack, Corner Kick Left, Tight-Angle Near-Post Shot, High Press Trap, 1v1 GK Rush, Offside Trap. Skeleton in Phase 0, new scenarios added in every later phase. Used for testing and for the regression checks in Phase 14.
11.3 Changes from the first plan
Change
Reason
Split animation: locomotion clips in Phase 4, action clips deferred until the kick windup and contact timings are locked
Sourcing, retargeting and foot-IK tuning for 15+ clips before dribbling and passing exist stalls momentum, and the windup window (0.08–0.14 s) and contact frame are not final yet
New Phase 7: minimal defending + GK prototype before match rules and team AI
AI shot thresholds and dribble risk (EV_shoot, EV_dribble) tuned against empty goals and passive defenders would need a full re-tune once real tackles and keepers exist
Seeded PRNG from Day 1
Reproducible physics edge cases, AI decisions and regression runs
Asset, geometry, event, serialization and scenario contracts moved to Phase 0
Cheap on Day 1, expensive to retrofit
11.4 Phase sequence
Phase 0 — Foundations (days 1–4). Vite + TypeScript + Babylon scaffold; fixed-step loop (120 Hz physics, 30 Hz logic, frame clamp 0.05 s, render interpolation, pause on visibilitychange); tuning.json + live panel; all six contracts in 11.2. Done when: an empty pitch renders at a stable 60 fps, the sim ticks at 120 Hz independent of frame rate, and a sim unit test passes with a fixed seed.
Phase 1 — Pitch and camera (days 4–7). Pitch from PitchGeometry, goals, flags, placeholder stadium, one directional light. Broadcast camera rig with springs, look-ahead and zoom (Section 7) following a dummy target. Done when: the camera tracks a moving target without jitter.
Phase 2 — Ball lab (weeks 1–2). Integrator with gravity, drag, spin-ratio Magnus (9.1.3), spin decay; bounce with skim rule, ground lock and spin coupling (9.1.1, 9.1.2); swept-sphere post CCD, inside-post bias, net pocket and goal latch (9.1.4, 9.1.5); trajectory and bounce debug draw; unit tests for 8.1 and 10.6 checks. Done when: curl bends 2–3 m, a backspin chip stops within 2 m, a skim shot skips twice, and a 35 m/s shot never leaves the net.
Phase 3 — One player, capsule visuals (weeks 2–3). Input abstraction first (keyboard + gamepad into the normalized struct, touch later); locomotion model (acceleration curve, tiers, turn-rate limit, 180° penalty, jockey, stamina) from Section 4. Done when: about 1.8 s to sprint, a visible penalty on sharp turns, no sliding.
Phase 4 — Locomotion animation only (week 3–4). Import and validate the minimal clip set: Idle, Walk, Jog, Sprint, Turn 90/180 L/R. Build the locomotion blend tree (1D speed, lean layer), speed-coupled stride and foot-plant lock (9.3), head look-at layer. Use a placeholder pose or capsule bob for any action not yet animated. Done when: no foot skating at any speed and the stride clock (phase φ) is exposed to the sim for touch timing.
Phase 5 — Possession and dribbling (weeks 4–5). Possession test; stride-clock touch system with distance by speed, noise, close-control assist, turn touch, shielding offset and touch lift (2.4, 9.1.6); height-gated first touch (9.1.7); knock-on burst. Verify visually against the real locomotion clips from Phase 4. Done when: the touch → run → touch rhythm matches the footfalls, sprint separation is about 2 m, a 180° turn keeps the ball close.
Phase 6 — Passing and shooting (weeks 5–7). Charge gauge and power tables; target assist and lead solver with corridor clamp; receiver lock; shot error, finesse, dip, knuckle; headers; input buffering with one-touch at the contact frame; gesture layer (9.6). Use 3 stationary teammates as targets and a placeholder kick pose. Done when: one-touch passes work within 0.25 s, assisted passes reach the intended player, and the windup and contact-frame timings are final and written into tuning.json.
Phase 6b — Action clips (week 7). Now that timings are locked, source and validate Kick (pass, shot, cross), Trap/Receive, Header, Throw-in, add them to the controller, and align each clip's contact frame to the sim's contact event. Done when: ball impulse and foot contact coincide within one frame.
Phase 7 — Minimal defending + GK prototype (weeks 7–8). Before any match rules or team AI: a 1v1 setup with capsule/box visuals. Standing tackle with reach, windows and success formula; interception radii; a first-pass slide hitbox and foul detection; goalkeeper with bisector positioning (near-post bias), shot prediction, reaction delay, dive/catch/parry (5.6, 5.8, 9.4). Scenarios: 1v1 GK Rush, Tight-Angle Shot, Penalty. Done when: keepers save about 70% of central on-target shots, tackles resolve fairly, and no rush flicker. This version is intentionally rough; polish comes in Phase 11.
Phase 8 — Match state machine and rules (weeks 8–9). Every state in 1.3; clock and stoppage; offside with the tick snapshot; goal-line check; fouls, advantage and the 9.3 edge cases; set-piece flow with quick restarts and auto-execute timers. Done when: a full 11v11 shell (idle players) runs kickoff to full-time with every restart.
Phase 9 — Team AI shape and movement (weeks 9–11). Formations, ball-relative shift, line height; layered brains (team 2 Hz, player 10 Hz, steering 30 Hz); defensive shape, marking, pressing triggers, rest defense; attacking support triangles with slot reservation, through runs, overlaps; task and utility debug overlay. Done when: two teams hold shape and shift with the ball without clustering.
Phase 10 — AI ball-carrier decisions (weeks 11–12). EV model for dribble, pass, shoot, cross, clear with seeded softmax; pressure-inverted progress, wing zones, dribble sub-modes (9.2.3, 9.5.3, 9.5.4). Tuned against the Phase 7 defenders and keepers, so thresholds do not need a second pass. The AI uses the same action pipeline as the human. Done when: headless AI-vs-AI runs (seeded) give roughly 8–14 shots per team per 10 min, 70–85% pass completion, few out-of-bounds.
Phase 11 — Defending and keeper completion (weeks 12–14). Promote the Phase 7 prototype: full slide tackle, shielding, shoulder charge, micro-tug, auto-switch lock, user defensive controls; goalkeeper distribution, sweeper behavior, wall, penalties. Import and wire the remaining clips: Slide, Stumble/Fall, Jump/Header, GK dives and catches, Celebrations. Done when: tackles feel committed and fair, slides cannot be spammed, keepers never parry across the goalmouth.
Phase 12 — Presentation (weeks 14–16). Camera set pieces and goal orbit; replay ring buffer and director (10.5, 9.8); HUD (scoreboard, gauge, pass ring, radar); audio with unlock, scaling and polyphony cap, driven by the event queue; VFX (net ripple, trails, particles).
Phase 13 — Menus, platforms, performance (weeks 16–18). Menus, team/formation select, pause; touch controls with dynamic-origin stick; gamepad remap; shader pre-warm, KTX2 textures, bone and draw-call budgets, quality tiers; profile on a real mid-range Android phone. If the main thread drops below 30 fps from sim spikes, move src/sim/ into a Web Worker (enabled by the serializable-state contract).
Phase 14 — Tuning, QA, release (weeks 18–21). Run acceptance tests (8.1, 10.6); batch 100 seeded headless matches and check stats; replay every scenario preset as a regression suite; playtest for passing predictability, tackle fairness and AI exploits; deploy as a static site.
11.5 Milestones
Milestone
Target
Demo
M1 Ball lab
End of week 2
Ball physics sandbox
M2 One player
Week 5
Run, dribble with real locomotion clips
M3 Pass and shoot
Week 7
Passing and shooting, timings locked, action clips in
M4 Duels
Week 8
1v1 defending and keeper prototype
M5 Match shell
Week 9
Full match flow with rules
M6 AI match
Week 12
Watchable AI-vs-AI vs real defenders and keepers
M7 Full game
Week 16
Complete defending, keeper, presentation
M8 Release candidate
Week 21
Mobile + desktop, tuned, tested
Estimates assume one developer. A team of 3–4 (gameplay, AI, animation/art, UI/audio) can finish in about 11–13 weeks.
11.6 Risks
• Feel never settles: protect time in Phases 2–6; do not start AI until passing and dribbling feel right.
• Animation pipeline: the asset contract and validation script are the defense; keep the clip list small until timings lock.
• AI complexity creep: add runs and sub-modes one at a time, each with a debug view and a seeded AI-vs-AI stat check.
• Mobile performance: 22 skinned characters, shadows and particles; keep quality tiers from day one and test on hardware regularly.
• Scope: exclude tournaments, licenses, career mode and online multiplayer. Online play would need a deterministic lockstep or authoritative-server design, which this plan does not cover.