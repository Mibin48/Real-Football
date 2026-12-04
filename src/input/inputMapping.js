// @ts-check

export const PASS = 1;
export const THROUGH = 2;
export const SHOOT = 4;
export const TACKLE = 8;
export const SLIDE = 16;
export const SWITCH = 32;
/** Bit 64: sprint double-tap knock-on burst. */
export const KNOCKON = 64;
/** Bit 128: lofted pass / cross (keyboard O, gamepad L3 / button 10). */
export const LOB = 128;
/** Held shot modifier bits (no edge events). Priority: FINESSE > DIP > CHIP > LOW. */
export const FINESSE = 256;
export const CHIP = 512;
export const LOW = 1024;
export const DIP = 2048;
/** Bit 4096: standing poke tackle (keyboard N, gamepad button 11 placeholder). */
export const POKE = 4096;

/**
 * Resolve at most one shot modifier from `held` bits.
 * Priority: FINESSE > DIP > CHIP > LOW.
 * @param {number} held
 * @returns {number}
 */
export function resolveShotModifier(held) {
  if ((held & FINESSE) !== 0) return FINESSE;
  if ((held & DIP) !== 0) return DIP;
  if ((held & CHIP) !== 0) return CHIP;
  if ((held & LOW) !== 0) return LOW;
  return 0;
}

const NON_TACKLE_MASK = PASS | THROUGH | SHOOT | SLIDE | SWITCH | LOB | POKE;

/**
 * @typedef {Object} InputSnapshot
 * @property {number} moveX
 * @property {number} moveY
 * @property {number} sprint
 * @property {number} jockey
 * @property {number} held
 * @property {number} pressed
 * @property {number} released
 */

/**
 * Map screen-space input (moveX, moveY) to world-space XZ using camera horizontal yaw.
 * forward = (sin(yaw), cos(yaw)), right = (cos(yaw), -sin(yaw)).
 * @param {number} moveX
 * @param {number} moveY
 * @param {number} viewYaw
 * @param {{ x: number, z: number }} [out]
 * @returns {{ x: number, z: number }}
 */
export function screenToWorld(moveX, moveY, viewYaw, out = { x: 0, z: 0 }) {
  const cosY = Math.cos(viewYaw);
  const sinY = Math.sin(viewYaw);
  out.x = cosY * moveX + sinY * moveY;
  out.z = -sinY * moveX + cosY * moveY;
  return out;
}

/**
 * Map a set of pressed keyboard codes into a normalized screen-relative snapshot.
 * @param {Set<string>} keysDown
 * @param {{ keyboardWalkScale: number }} inputCfg
 * @param {InputSnapshot} [out]
 * @returns {InputSnapshot}
 */
export function mapKeyboard(keysDown, inputCfg, out = { moveX: 0, moveY: 0, sprint: 0, jockey: 0, held: 0, pressed: 0, released: 0 }) {
  const right = keysDown.has('KeyD') || keysDown.has('ArrowRight') ? 1 : 0;
  const left = keysDown.has('KeyA') || keysDown.has('ArrowLeft') ? 1 : 0;
  const up = keysDown.has('KeyW') || keysDown.has('ArrowUp') ? 1 : 0;
  const down = keysDown.has('KeyS') || keysDown.has('ArrowDown') ? 1 : 0;

  let mx = right - left;
  let my = up - down;
  const len = Math.hypot(mx, my);
  if (len > 1) {
    mx /= len;
    my /= len;
  }

  if (keysDown.has('KeyZ')) {
    mx *= inputCfg.keyboardWalkScale;
    my *= inputCfg.keyboardWalkScale;
  }

  let held = 0;
  if (keysDown.has('KeyJ')) held |= PASS;
  if (keysDown.has('KeyK')) held |= THROUGH;
  if (keysDown.has('KeyL')) held |= SHOOT;
  if (keysDown.has('KeyU')) held |= TACKLE;
  if (keysDown.has('KeyI')) held |= SLIDE;
  if (keysDown.has('KeyN')) held |= POKE;
  if (keysDown.has('Space')) held |= SWITCH;
  if (keysDown.has('KeyO')) held |= LOB;
  if (keysDown.has('KeyE')) held |= FINESSE;
  if (keysDown.has('KeyT')) held |= CHIP;
  if (keysDown.has('KeyF')) held |= LOW;
  if (keysDown.has('KeyY')) held |= DIP;

  out.moveX = mx;
  out.moveY = my;
  out.sprint = keysDown.has('ShiftLeft') || keysDown.has('ShiftRight') ? 1 : 0;
  out.jockey = keysDown.has('KeyQ') ? 1 : 0;
  out.held = held;
  out.pressed = 0;
  out.released = 0;
  return out;
}

/**
 * Map standard gamepad axes/buttons into a normalized screen-relative snapshot.
 * Applies radial deadzone and rescales [deadzone, 1] -> [0, 1].
 * @param {readonly number[] | null} axes
 * @param {readonly { pressed?: boolean, value?: number }[] | null} buttons
 * @param {{ gamepadDeadzone: number }} inputCfg
 * @param {InputSnapshot} [out]
 * @returns {InputSnapshot}
 */
export function mapGamepad(axes, buttons, inputCfg, out = { moveX: 0, moveY: 0, sprint: 0, jockey: 0, held: 0, pressed: 0, released: 0 }) {
  let mx = 0;
  let my = 0;
  if (axes && axes.length >= 2) {
    const rawX = axes[0] ?? 0;
    const rawY = -(axes[1] ?? 0); // Up on stick is -1 -> +1 screen up
    const mag = Math.hypot(rawX, rawY);
    const dz = inputCfg.gamepadDeadzone;
    if (mag > dz && dz < 1) {
      const scaled = Math.min(1, (mag - dz) / (1 - dz));
      mx = (rawX / mag) * scaled;
      my = (rawY / mag) * scaled;
    }
  }

  let held = 0;
  let sprint = 0;
  let jockey = 0;
  if (buttons) {
    if (buttons[0]?.pressed) held |= PASS;
    if (buttons[1]?.pressed) held |= SHOOT;
    if (buttons[3]?.pressed) held |= THROUGH;
    if (buttons[2]?.pressed) held |= TACKLE;
    if (buttons[4]?.pressed) held |= SLIDE;
    if (buttons[5]?.pressed) held |= SWITCH;
    // Gamepad button 10 (L3) = LOB, button 11 = POKE (placeholders)
    if (buttons[10]?.pressed) held |= LOB;
    if (buttons[11]?.pressed) held |= POKE;
    if (buttons[7]?.pressed || (buttons[7]?.value ?? 0) > 0.5) sprint = 1;
    if (buttons[6]?.pressed || (buttons[6]?.value ?? 0) > 0.5) jockey = 1;
  }

  out.moveX = mx;
  out.moveY = my;
  out.sprint = sprint;
  out.jockey = jockey;
  out.held = held;
  out.pressed = 0;
  out.released = 0;
  return out;
}

/**
 * Create a stateful pure input mapper handling edge latching, tackle tap vs hold, and sprint double-tap knock-on.
 * @param {{ keyboardWalkScale: number, gamepadDeadzone: number, holdThresholdSeconds: number, knockOnDoubleTapSeconds?: number }} inputCfg
 */
export function createInputMapper(inputCfg) {
  let prevNonTackleHeld = 0;
  let tackleWasDown = false;
  let tackleHoldTime = 0;
  let pendingPressed = 0;
  let pendingReleased = 0;
  let prevSprint = 0;
  let sprintTapTimer = Infinity;
  const doubleTapWindow = inputCfg.knockOnDoubleTapSeconds ?? 0.3;

  /** @type {InputSnapshot} */
  const kbSnap = { moveX: 0, moveY: 0, sprint: 0, jockey: 0, held: 0, pressed: 0, released: 0 };
  /** @type {InputSnapshot} */
  const gpSnap = { moveX: 0, moveY: 0, sprint: 0, jockey: 0, held: 0, pressed: 0, released: 0 };
  /** @type {InputSnapshot} */
  const snapshot = { moveX: 0, moveY: 0, sprint: 0, jockey: 0, held: 0, pressed: 0, released: 0 };

  /**
   * Update mapper with raw device state and elapsed `dt` seconds.
   * @param {Set<string>} keysDown
   * @param {{ axes?: readonly number[], buttons?: readonly { pressed?: boolean, value?: number }[] } | null} gamepad
   * @param {number} dt
   * @returns {InputSnapshot}
   */
  function update(keysDown, gamepad, dt) {
    mapKeyboard(keysDown, inputCfg, kbSnap);
    mapGamepad(gamepad?.axes ?? null, gamepad?.buttons ?? null, inputCfg, gpSnap);

    const kbMag = Math.hypot(kbSnap.moveX, kbSnap.moveY);
    const gpMag = Math.hypot(gpSnap.moveX, gpSnap.moveY);
    if (gpMag > kbMag) {
      snapshot.moveX = gpSnap.moveX;
      snapshot.moveY = gpSnap.moveY;
    } else {
      snapshot.moveX = kbSnap.moveX;
      snapshot.moveY = kbSnap.moveY;
    }

    const held = kbSnap.held | gpSnap.held;
    const nonTackleHeld = held & NON_TACKLE_MASK;
    pendingPressed |= nonTackleHeld & ~prevNonTackleHeld;
    pendingReleased |= prevNonTackleHeld & ~nonTackleHeld;
    prevNonTackleHeld = nonTackleHeld;

    const tackleDown = (held & TACKLE) !== 0;
    let jockeyFromTackle = 0;
    if (tackleDown) {
      if (!tackleWasDown) {
        tackleHoldTime = 0;
      }
      tackleHoldTime += dt;
      if (tackleHoldTime >= inputCfg.holdThresholdSeconds) {
        jockeyFromTackle = 1;
      }
    } else {
      if (tackleWasDown && tackleHoldTime < inputCfg.holdThresholdSeconds) {
        pendingPressed |= TACKLE;
      }
      tackleHoldTime = 0;
    }
    tackleWasDown = tackleDown;

    const sprintNow = kbSnap.sprint | gpSnap.sprint;
    if (sprintNow === 1 && prevSprint === 0) {
      if (sprintTapTimer <= doubleTapWindow) {
        pendingPressed |= KNOCKON;
        sprintTapTimer = Infinity;
      } else {
        sprintTapTimer = 0;
      }
    } else if (sprintTapTimer <= doubleTapWindow) {
      sprintTapTimer += dt;
    }
    prevSprint = sprintNow;

    snapshot.sprint = sprintNow;
    snapshot.jockey = (kbSnap.jockey | gpSnap.jockey | jockeyFromTackle) ? 1 : 0;
    snapshot.held = held;
    snapshot.pressed = pendingPressed;
    snapshot.released = pendingReleased;
    return snapshot;
  }

  /**
   * Consume accumulated pressed edge bits, returning them and clearing `pressed`.
   * @returns {number}
   */
  function consume() {
    const p = pendingPressed;
    pendingPressed = 0;
    snapshot.pressed = 0;
    return p;
  }

  /**
   * Consume accumulated released edge bits, returning them and clearing `released`.
   * @returns {number}
   */
  function consumeReleased() {
    const r = pendingReleased;
    pendingReleased = 0;
    snapshot.released = 0;
    return r;
  }

  function reset() {
    prevNonTackleHeld = 0;
    tackleWasDown = false;
    tackleHoldTime = 0;
    pendingPressed = 0;
    pendingReleased = 0;
    prevSprint = 0;
    sprintTapTimer = Infinity;
    snapshot.moveX = 0;
    snapshot.moveY = 0;
    snapshot.sprint = 0;
    snapshot.jockey = 0;
    snapshot.held = 0;
    snapshot.pressed = 0;
    snapshot.released = 0;
  }

  return {
    update,
    consume,
    consumeReleased,
    reset,
    getSnapshot: () => snapshot,
  };
}
