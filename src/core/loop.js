// @ts-check

/**
 * @typedef {Object} LoopStats
 * @property {number} physicsTicksTotal
 * @property {number} logicTicksTotal
 * @property {number} lastFrameSubsteps
 * @property {number} droppedSubstepFrames
 * @property {number} physicsTicksPerSec
 * @property {number} logicTicksPerSec
 */

/**
 * @typedef {Object} LoopOptions
 * @property {number} physicsHz
 * @property {number} logicHz
 * @property {number} maxFrameDt
 * @property {number} maxSubstepsPerFrame
 * @property {(dt: number) => void} onPhysicsStep
 * @property {(dt: number) => void} onLogicStep
 * @property {(alpha: number) => void} onRender
 */

/**
 * Create a framework-free fixed-timestep game loop.
 * @param {LoopOptions} options
 */
export function createLoop({
  physicsHz,
  logicHz,
  maxFrameDt,
  maxSubstepsPerFrame,
  onPhysicsStep,
  onLogicStep,
  onRender,
}) {
  const fixedPhysicsDt = 1 / physicsHz;
  const fixedLogicDt = 1 / logicHz;
  const physicsPerLogic = Math.round(physicsHz / logicHz);

  let accumulator = 0;
  let paused = false;
  let lastAlpha = 0;
  let physicsSubstepCounter = 0;

  // Rolling ~0.5 s window for TPS metrics (no wall-clock APIs)
  let windowDt = 0;
  let windowPhysicsTicks = 0;
  let windowLogicTicks = 0;

  /** @type {LoopStats} */
  const stats = {
    physicsTicksTotal: 0,
    logicTicksTotal: 0,
    lastFrameSubsteps: 0,
    droppedSubstepFrames: 0,
    physicsTicksPerSec: 0,
    logicTicksPerSec: 0,
  };

  /**
   * Advance simulation and render for one animation frame.
   * @param {number} rawDtSeconds
   */
  function frame(rawDtSeconds) {
    if (paused) {
      stats.lastFrameSubsteps = 0;
      onRender(lastAlpha);
      return;
    }

    const clampedDt = rawDtSeconds < 0 ? 0 : Math.min(rawDtSeconds, maxFrameDt);
    accumulator += clampedDt;

    let substeps = 0;
    let logicStepsThisFrame = 0;

    while (accumulator >= fixedPhysicsDt && substeps < maxSubstepsPerFrame) {
      onPhysicsStep(fixedPhysicsDt);
      accumulator -= fixedPhysicsDt;
      substeps++;
      stats.physicsTicksTotal++;
      physicsSubstepCounter++;

      if (physicsSubstepCounter >= physicsPerLogic) {
        physicsSubstepCounter = 0;
        onLogicStep(fixedLogicDt);
        stats.logicTicksTotal++;
        logicStepsThisFrame++;
      }
    }

    // If the substep cap was hit with remaining step(s) pending, discard accumulator (no catch-up)
    if (substeps >= maxSubstepsPerFrame && accumulator >= fixedPhysicsDt) {
      accumulator = 0;
      stats.droppedSubstepFrames++;
    }

    stats.lastFrameSubsteps = substeps;

    windowDt += clampedDt;
    windowPhysicsTicks += substeps;
    windowLogicTicks += logicStepsThisFrame;
    if (windowDt >= 0.5) {
      stats.physicsTicksPerSec = windowPhysicsTicks / windowDt;
      stats.logicTicksPerSec = windowLogicTicks / windowDt;
      windowDt = 0;
      windowPhysicsTicks = 0;
      windowLogicTicks = 0;
    }

    lastAlpha = accumulator * physicsHz;
    if (lastAlpha >= 1) {
      lastAlpha = 1 - 1e-12;
    } else if (lastAlpha < 0) {
      lastAlpha = 0;
    }

    onRender(lastAlpha);
  }

  function pause() {
    paused = true;
  }

  function resume() {
    accumulator = 0;
    paused = false;
  }

  function resetAccumulator() {
    accumulator = 0;
  }

  function isPaused() {
    return paused;
  }

  return {
    frame,
    pause,
    resume,
    resetAccumulator,
    isPaused,
    stats,
  };
}
