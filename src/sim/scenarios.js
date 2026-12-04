// @ts-check
import {
  PHASES,
  TEAM_A_FACING_Y,
  TEAM_B_FACING_Y,
  setPlayerPos,
  zeroAllVelocities,
  syncPrevTransforms,
  resetBall,
  resetPlayersLocomotion,
} from './state.js';
import { getFormationPositions } from './formations.js';
import { emit, EVENT_TYPES } from './events.js';
import { resetShootingRuntime } from './shooting.js';

/**
 * Reset all 22 players to 4-4-2 kickoff formation and default facings.
 * @param {import('./state.js').MatchState} state
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
function resetToKickoffFormation(state, geometry) {
  getFormationPositions('4-4-2', 'A', geometry, state.players.pos, state.players.role, 0);
  getFormationPositions('4-4-2', 'B', geometry, state.players.pos, state.players.role, 11);
  for (let i = 0; i < 11; i++) {
    state.players.rotY[i] = TEAM_A_FACING_Y;
  }
  for (let i = 11; i < 22; i++) {
    state.players.rotY[i] = TEAM_B_FACING_Y;
  }
}

/**
 * Finalize scenario application: zero velocities, sync prev transforms, set phase/id, emit event.
 * @param {import('./state.js').MatchState} state
 * @param {string} id
 * @param {string} phase
 */
function finalizeScenario(state, id, phase) {
  zeroAllVelocities(state);
  resetPlayersLocomotion(state);
  syncPrevTransforms(state);
  state.phase = phase;
  state.scenario.id = id;
  emit(state, EVENT_TYPES.SCENARIO_LOADED);
}

/**
 * Set ball position on ground and reset dynamic ball flags.
 * @param {import('./state.js').MatchState} state
 * @param {number} x
 * @param {number} z
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} tuning
 */
function setBallGroundPos(state, x, z, tuning) {
  resetBall(state, tuning, x, z);
}

/**
 * Park all 22 players outside the touchlines so they do not interfere with ball tests.
 * @param {import('./state.js').MatchState} state
 * @param {import('./PitchGeometry.js').PitchGeometry} geometry
 */
export function parkPlayers(state, geometry) {
  const outsideZ = geometry.halfWidth + 5.0;
  for (let i = 0; i < state.players.count; i++) {
    const lane = i < 11 ? 0 : 1;
    const idx = i % 11;
    const x = -25 + idx * 5.0;
    const z = outsideZ + lane * 2.0;
    setPlayerPos(state, i, x, 0, z);
  }
}

/**
 * @typedef {Object} ScenarioDef
 * @property {string} id
 * @property {string} label
 * @property {(state: import('./state.js').MatchState, geometry: import('./PitchGeometry.js').PitchGeometry, tuning: Readonly<import('../config/loadTuning.js').TuningConfig>) => void} apply
 */

/** @type {ScenarioDef[]} */
export const SCENARIOS = [
  {
    id: 'kickoff',
    label: '1. Kickoff (4-4-2)',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      setBallGroundPos(state, 0, 0, tuning);
      finalizeScenario(state, 'kickoff', PHASES.KICKOFF);
    },
  },
  {
    id: 'penalty',
    label: '2. Penalty Kick',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      const spot = geometry.getPenaltySpot('B');
      const goalB = geometry.getGoalCenter('B');
      setBallGroundPos(state, spot.x, spot.z, tuning);

      // Team A taker (index 9) 2 m behind spot facing +X; Team B GK (index 11) on goal line facing -X
      setPlayerPos(state, 9, spot.x - 2, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;
      setPlayerPos(state, 11, goalB.x, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;

      // Place other 20 players outside Team B's penalty box along the front box edge
      const boxFrontX = goalB.x - geometry.penaltyAreaLength - 1.5;
      let slot = 0;
      for (let i = 0; i < 22; i++) {
        if (i === 9 || i === 11) continue;
        // Spread across [-halfPenaltyAreaWidth, +halfPenaltyAreaWidth] with >= 1.8m spacing
        const z = -geometry.halfPenaltyAreaWidth + slot * 2.0;
        const rowOffset = slot >= 20 ? -2.0 : 0;
        setPlayerPos(state, i, boxFrontX + rowOffset, 0, Math.min(geometry.halfWidth - 1, z));
        state.players.rotY[i] = TEAM_A_FACING_Y;
        slot++;
      }

      finalizeScenario(state, 'penalty', PHASES.PENALTY);
    },
  },
  {
    id: 'counter2v1',
    label: '3. Counter 2v1',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      const goalB = geometry.getGoalCenter('B');

      // Team A attackers (9, 10) near center circle moving toward B's goal; ball with index 9
      setPlayerPos(state, 9, 2, 0, -3);
      setPlayerPos(state, 10, 4, 0, 5);
      setBallGroundPos(state, 2.5, -3, tuning);

      // Team B defender (12) 20 m from B's goal; GK (11) on line
      setPlayerPos(state, 12, goalB.x - 20, 0, 1);
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);

      // Remaining players deeper in A's half
      for (let i = 1; i < 9; i++) {
        setPlayerPos(state, i, -geometry.halfLength * 0.55 - (i % 3) * 3, 0, (i - 4.5) * 5);
      }
      for (let i = 13; i < 22; i++) {
        setPlayerPos(state, i, -geometry.halfLength * 0.35 - (i % 3) * 3, 0, (i - 17) * 5);
      }

      finalizeScenario(state, 'counter2v1', PHASES.OPEN_PLAY);
    },
  },
  {
    id: 'cornerLeft',
    label: '4. Corner Left (Top)',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      const corner = geometry.getCornerArc('B', 'top');
      const goalB = geometry.getGoalCenter('B');
      setBallGroundPos(state, corner.x - 0.3, corner.z - 0.3, tuning);

      // Team A corner taker (index 7) beside arc
      setPlayerPos(state, 7, corner.x - 1.2, 0, corner.z - 0.8);
      state.players.rotY[7] = Math.PI;

      // 6 Team A attackers inside/around B's box
      const attackers = [3, 4, 5, 8, 9, 10];
      const attOffsets = [
        [-8, -5],
        [-11, 2],
        [-6, 4],
        [-14, -2],
        [-5, -1],
        [-9, 6],
      ];
      for (let k = 0; k < attackers.length; k++) {
        setPlayerPos(
          state,
          attackers[k],
          goalB.x + attOffsets[k][0],
          0,
          attOffsets[k][1]
        );
      }

      // Team B GK + 7 defenders inside/around B's box
      setPlayerPos(state, 11, goalB.x - 0.6, 0, 0.5);
      const defenders = [12, 13, 14, 15, 16, 17, 18];
      const defOffsets = [
        [-3, -3],
        [-4, 2.5],
        [-7, -2],
        [-7, 1],
        [-10, -4],
        [-12, 4],
        [-2, 5],
      ];
      for (let k = 0; k < defenders.length; k++) {
        setPlayerPos(
          state,
          defenders[k],
          goalB.x + defOffsets[k][0],
          0,
          defOffsets[k][1]
        );
      }

      finalizeScenario(state, 'cornerLeft', PHASES.CORNER);
    },
  },
  {
    id: 'tightAngleShot',
    label: '5. Tight Angle Shot',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      const goalB = geometry.getGoalCenter('B');

      // Team A attacker (index 9) 8 m from B's goal line and 12 m wide of center
      const ax = goalB.x - 8;
      const az = 12;
      setPlayerPos(state, 9, ax, 0, az);
      setBallGroundPos(state, ax + 0.5, az - 0.3, tuning);

      // Team B GK near the near post
      setPlayerPos(state, 11, goalB.x - 0.6, 0, geometry.halfGoalWidth - 0.6);

      finalizeScenario(state, 'tightAngleShot', PHASES.OPEN_PLAY);
    },
  },
  {
    id: 'highPressTrap',
    label: '6. High Press Trap',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      const goalB = geometry.getGoalCenter('B');

      // Team B GK (11) with ball inside 6-yard box
      const gkX = goalB.x - geometry.sixYardLength * 0.5;
      setPlayerPos(state, 11, gkX, 0, 0);
      setBallGroundPos(state, gkX - 0.6, 0, tuning);

      // 3 Team A pressers near edge of B's penalty box
      const boxEdgeX = goalB.x - geometry.penaltyAreaLength - 1.0;
      setPlayerPos(state, 9, boxEdgeX, 0, 0);
      setPlayerPos(state, 10, boxEdgeX, 0, 8);
      setPlayerPos(state, 8, boxEdgeX, 0, -8);

      // 2 Team B defenders split wide near box corners
      setPlayerPos(state, 12, goalB.x - geometry.penaltyAreaLength + 2, 0, geometry.halfPenaltyAreaWidth - 2);
      setPlayerPos(state, 13, goalB.x - geometry.penaltyAreaLength + 2, 0, -geometry.halfPenaltyAreaWidth + 2);

      finalizeScenario(state, 'highPressTrap', PHASES.OPEN_PLAY);
    },
  },
  {
    id: 'gk1v1',
    label: '7. GK 1v1',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      const goalB = geometry.getGoalCenter('B');

      // Team A attacker (index 9) 16 m from B's goal line on z = 0 with ball
      setPlayerPos(state, 9, goalB.x - 16, 0, 0);
      setBallGroundPos(state, goalB.x - 15.2, 0, tuning);

      // Team B GK on line
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);

      // All other defenders behind halfway line (in A's half)
      for (let i = 12; i < 22; i++) {
        setPlayerPos(state, i, -4 - (i - 12) * 1.5, 0, ((i % 4) - 1.5) * 6);
      }

      finalizeScenario(state, 'gk1v1', PHASES.OPEN_PLAY);
    },
  },
  {
    id: 'offsideLab',
    label: '8. Offside Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[5] = 0;

      // Team B back 4 (12..15) level at 12 m inside B's half; B keeper (11) on the line
      const lineX = 12;
      const zSpread = [-15, -5, 5, 15];
      for (let k = 0; k < 4; k++) {
        setPlayerPos(state, 12 + k, lineX, 0, zSpread[k]);
      }
      const goalB = geometry.getGoalCenter('B');
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);

      // Team A striker (index 9) 3 m beyond the line (offside position)
      setPlayerPos(state, 9, lineX + 3.0, 0, 2);

      // Team A midfielder (index 5) with ball at halfway line
      setPlayerPos(state, 5, 0, 0, -2);
      finalizeScenario(state, 'offsideLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, 0.5, -2, tuning);
      state.ball.possessor = 5;
      state.match.enabled = 1;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'dribbleLab',
    label: '9. Dribble Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;
      finalizeScenario(state, 'dribbleLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'dribbleShield',
    label: '10. Dribble Shield',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;
      // Team B defender 1.2 m to his right (+z) and 2 m ahead (+x)
      setPlayerPos(state, 12, 2.0, 0, 1.2);
      state.players.rotY[12] = TEAM_B_FACING_Y;
      finalizeScenario(state, 'dribbleShield', PHASES.OPEN_PLAY);
      setBallGroundPos(state, tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'trapLab',
    label: '11. Trap Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_B_FACING_Y;
      finalizeScenario(state, 'trapLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, -15, 0, tuning);
      syncPrevTransforms(state);
    },
  },
  {
    id: 'ballLabEmpty',
    label: '12. Ball Lab (Empty)',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      finalizeScenario(state, 'ballLabEmpty', PHASES.OPEN_PLAY);
      setBallGroundPos(state, 0, 0, tuning);
      syncPrevTransforms(state);
    },
  },
  {
    id: 'passLab',
    label: '13. Pass Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      // Teammates: T1 (15m ahead, 8m right), T2 (left edge of center circle), T3 (6m behind, 5m left), T4 (right touchline 25m ahead)
      setPlayerPos(state, 10, 15, 0, 8);
      state.players.rotY[10] = TEAM_A_FACING_Y;
      setPlayerPos(state, 8, 0, 0, -geometry.centerCircleRadius);
      state.players.rotY[8] = TEAM_A_FACING_Y;
      setPlayerPos(state, 7, -6, 0, -5);
      state.players.rotY[7] = TEAM_A_FACING_Y;
      setPlayerPos(state, 6, 25, 0, geometry.halfWidth - 3);
      state.players.rotY[6] = TEAM_A_FACING_Y;

      // Two Team B defenders near lanes to T1 and T4
      setPlayerPos(state, 12, 8, 0, 3.5);
      state.players.rotY[12] = TEAM_B_FACING_Y;
      setPlayerPos(state, 13, 14, 0, 17);
      state.players.rotY[13] = TEAM_B_FACING_Y;

      finalizeScenario(state, 'passLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'runnerLab',
    label: '14. Runner Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      setPlayerPos(state, 10, 15, 0, 8);
      setPlayerPos(state, 8, 0, 0, -geometry.centerCircleRadius);
      setPlayerPos(state, 7, -6, 0, -5);
      setPlayerPos(state, 6, 25, 0, geometry.halfWidth - 3);
      setPlayerPos(state, 12, 8, 0, 3.5);
      setPlayerPos(state, 13, 14, 0, 17);

      finalizeScenario(state, 'runnerLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'crossLab',
    label: '15. Cross Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;
      const goalB = geometry.getGoalCenter('B');
      const wx = geometry.halfLength * 0.75;
      const wz = geometry.halfWidth * 0.8;
      setPlayerPos(state, 9, wx, 0, wz);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      // Teammates near post, penalty spot, far post
      const pen = geometry.getPenaltySpot('B');
      setPlayerPos(state, 10, goalB.x - 4.0, 0, geometry.halfGoalWidth * 0.9);
      setPlayerPos(state, 8, pen.x, 0, 0);
      setPlayerPos(state, 7, goalB.x - 5.0, 0, -geometry.halfGoalWidth * 0.9);

      // Two B defenders in box + B GK on line
      setPlayerPos(state, 12, pen.x - 1.5, 0, 2.5);
      setPlayerPos(state, 13, pen.x + 1.0, 0, -2.5);
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);

      finalizeScenario(state, 'crossLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, wx + tuning.ballControl.holdDistance, wz, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'oneTouchLab',
    label: '16. One-Touch Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_B_FACING_Y;
      // Teammate 14 m behind (+x side)
      setPlayerPos(state, 10, 14, 0, 0);
      state.players.rotY[10] = TEAM_B_FACING_Y;

  finalizeScenario(state, 'oneTouchLab', PHASES.OPEN_PLAY);
      state.players.heading[9] = TEAM_B_FACING_Y;
      setBallGroundPos(state, -15, 0, tuning);
      syncPrevTransforms(state);
    },
  },
  {
    id: 'shootLab',
    label: '17. Shoot Lab',
    apply(state, geometry, tuning) {
      resetShootingRuntime();
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;

      const goalB = geometry.getGoalCenter('B');
      const sx = goalB.x - 22;
      setPlayerPos(state, 9, sx, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      // B GK standing on goal line centre (static obstacle)
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;

      finalizeScenario(state, 'shootLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, sx + tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'shotTypesLab',
    label: '18. Shot Types Lab',
    apply(state, geometry, tuning) {
      resetShootingRuntime();
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;

      const goalB = geometry.getGoalCenter('B');
      const sx = goalB.x - 20;
      const sz = 10;
      setPlayerPos(state, 9, sx, 0, sz);
      state.players.rotY[9] = Math.atan2(-sz, goalB.x - sx);

      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;

      finalizeScenario(state, 'shotTypesLab', PHASES.OPEN_PLAY);
      const fx = Math.sin(state.players.rotY[9]);
      const fz = Math.cos(state.players.rotY[9]);
      setBallGroundPos(state, sx + fx * tuning.ballControl.holdDistance, sz + fz * tuning.ballControl.holdDistance, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'headerLab',
    label: '19. Header Lab',
    apply(state, geometry, tuning) {
      resetShootingRuntime();
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;

      const goalB = geometry.getGoalCenter('B');
      const pen = geometry.getPenaltySpot('B');
      setPlayerPos(state, 9, pen.x, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      // Teammate crosser parked on right wing
      setPlayerPos(state, 7, pen.x - 2, 0, 24);
      state.players.rotY[7] = Math.atan2(-24, 2);

      // B GK on line
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;

      finalizeScenario(state, 'headerLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, pen.x - 2, 22, tuning);
      syncPrevTransforms(state);
    },
  },
  {
    id: 'volleyLab',
    label: '20. Volley Lab',
    apply(state, geometry, tuning) {
      resetShootingRuntime();
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;

      const goalB = geometry.getGoalCenter('B');
      const sx = goalB.x - geometry.penaltyAreaLength;
      setPlayerPos(state, 9, sx, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;

      finalizeScenario(state, 'volleyLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, sx - 6, 0, tuning);
      syncPrevTransforms(state);
    },
  },
  {
    id: 'tackleLab',
    label: '21. Tackle Lab',
    apply(state, geometry, tuning) {
      resetShootingRuntime();
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[14] = 0;

      const goalB = geometry.getGoalCenter('B');
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      setPlayerPos(state, 14, 12, 0, 0);
      state.players.rotY[14] = TEAM_B_FACING_Y;

      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;

      finalizeScenario(state, 'tackleLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'slideLab',
    label: '22. Slide Lab',
    apply(state, geometry, tuning) {
      resetShootingRuntime();
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[14] = 0;

      const goalB = geometry.getGoalCenter('B');
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      setPlayerPos(state, 14, -8, 0, -2.5);
      state.players.rotY[14] = TEAM_A_FACING_Y;

      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;

      finalizeScenario(state, 'slideLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'gkLab',
    label: '23. GK Lab',
    apply(state, geometry, tuning) {
      resetShootingRuntime();
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;

      const goalB = geometry.getGoalCenter('B');
      const sx = goalB.x - 18;
      setPlayerPos(state, 9, sx, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;

      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;

      finalizeScenario(state, 'gkLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, sx + tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'matchKickoff',
    label: '24. Match Kickoff',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      finalizeScenario(state, 'matchKickoff', PHASES.PRE_MATCH);
      state.match.enabled = 1;
      state.match.kickoffTeam = 0;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'foulLab',
    label: '25. Foul Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[14] = 0;
      const goalB = geometry.getGoalCenter('B');
      setPlayerPos(state, 9, 0, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;
      setPlayerPos(state, 14, -4, 0, 0);
      state.players.rotY[14] = TEAM_A_FACING_Y;
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;
      finalizeScenario(state, 'foulLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      state.match.enabled = 1;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'boxFoulLab',
    label: '26. Box Foul Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[14] = 0;
      const goalB = geometry.getGoalCenter('B');
      const pen = geometry.getPenaltySpot('B');
      setPlayerPos(state, 9, pen.x, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;
      setPlayerPos(state, 14, pen.x - 3, 0, 0);
      state.players.rotY[14] = TEAM_A_FACING_Y;
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;
      finalizeScenario(state, 'boxFoulLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, pen.x + tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      state.match.enabled = 1;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'advantageLab',
    label: '27. Advantage Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;
      const goalB = geometry.getGoalCenter('B');
      setPlayerPos(state, 9, 10, 0, 0);
      state.players.rotY[9] = TEAM_A_FACING_Y;
      setPlayerPos(state, 14, 12, 0, -2.5);
      state.players.rotY[14] = TEAM_B_FACING_Y;
      setPlayerPos(state, 11, goalB.x - 0.5, 0, 0);
      state.players.rotY[11] = TEAM_B_FACING_Y;
      finalizeScenario(state, 'advantageLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, 10 + tuning.ballControl.holdDistance, 0, tuning);
      state.ball.possessor = 9;
      state.match.enabled = 1;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'outLab',
    label: '28. Out-of-Play Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      parkPlayers(state, geometry);
      state.players.controlledBy.fill(-1);
      state.players.controlledBy[9] = 0;
      setPlayerPos(state, 9, 10, 0, geometry.halfWidth - 3.0);
      state.players.rotY[9] = 0;
      setPlayerPos(state, 14, 15, 0, geometry.halfWidth - 5.0);
      finalizeScenario(state, 'outLab', PHASES.OPEN_PLAY);
      setBallGroundPos(state, 10, geometry.halfWidth - 2.5, tuning);
      state.ball.possessor = 9;
      state.match.enabled = 1;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'clockLab',
    label: '29. Clock / Half-Time Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      finalizeScenario(state, 'clockLab', PHASES.OPEN_PLAY);
      state.match.enabled = 1;
      state.match.live = 1;
      state.match.clockRunning = 1;
      state.clock.gameSeconds = 2690;
      syncPrevTransforms(state);
    },
  },
  {
    id: 'fullTimeLab',
    label: '30. Full-Time Lab',
    apply(state, geometry, tuning) {
      resetToKickoffFormation(state, geometry);
      finalizeScenario(state, 'fullTimeLab', PHASES.OPEN_PLAY);
      state.match.enabled = 1;
      state.match.half = 2;
      state.match.flip = 1;
      state.match.live = 1;
      state.match.clockRunning = 1;
      state.clock.gameSeconds = 5390;
      syncPrevTransforms(state);
    },
  },
];
