// @ts-check

const REQUIRED_BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'leftFoot', 'rightFoot'];
const OPTIONAL_BONES = ['leftUpLeg', 'leftLeg', 'rightUpLeg', 'rightLeg', 'leftArm', 'rightArm'];
const REQUIRED_CLIPS = ['idle', 'walk', 'jog', 'sprint'];
const LOCO_CLIPS = ['walk', 'jog', 'sprint', 'walkBack', 'strafeL', 'strafeR'];
const REQUIRED_ACTION_CLIPS = ['passShort', 'shot', 'header', 'trapGround'];
const KICK_ACTION_KEYS = ['passShort', 'passLoft', 'shot', 'volley'];
const TRAP_ACTION_KEYS = ['trapGround', 'trapThigh', 'trapChest'];

/**
 * Validate a character manifest object against rig.json.
 * Returns a list of human-readable error strings (empty if valid).
 * @param {any} manifest
 * @param {{ hips?: string, joints?: string[], clips?: string[] }} rigJson
 * @returns {string[]}
 */
export function validateManifest(manifest, rigJson) {
  /** @type {string[]} */
  const errors = [];
  if (!manifest || typeof manifest !== 'object') {
    return ['Manifest must be a non-null object'];
  }

  if (!Array.isArray(manifest.characters) || manifest.characters.length === 0) {
    errors.push('Manifest "characters" must be a non-empty array');
    return errors;
  }

  const jointSet = new Set(rigJson.joints ?? []);
  const clipSet = new Set(rigJson.clips ?? []);
  const checkClipsAgainstRig = clipSet.size > 0;

  for (let idx = 0; idx < manifest.characters.length; idx++) {
    const ch = manifest.characters[idx];
    const prefix = `characters[${idx}] (${ch?.id ?? 'unknown'})`;

    if (!ch || typeof ch !== 'object') {
      errors.push(`${prefix}: must be an object`);
      continue;
    }
    if (!ch.file || typeof ch.file !== 'string') {
      errors.push(`${prefix}: missing "file" string`);
    }
    if (!Number.isFinite(ch.scale) || ch.scale <= 0) {
      errors.push(`${prefix}: "scale" must be > 0`);
    }

    // Bones
    if (!ch.bones || typeof ch.bones !== 'object') {
      errors.push(`${prefix}: missing "bones" map`);
    } else {
      for (const boneKey of REQUIRED_BONES) {
        const boneName = ch.bones[boneKey];
        if (!boneName || typeof boneName !== 'string') {
          errors.push(`${prefix}: missing required bone "${boneKey}"`);
        } else if (jointSet.size > 0 && !jointSet.has(boneName)) {
          errors.push(`${prefix}: bone "${boneKey}" -> "${boneName}" not found in rig.json`);
        }
      }
      for (const boneKey of OPTIONAL_BONES) {
        const boneName = ch.bones[boneKey];
        if (boneName !== undefined) {
          if (typeof boneName !== 'string' || boneName === '') {
            errors.push(`${prefix}: optional bone "${boneKey}" must be a non-empty string`);
          } else if (jointSet.size > 0 && !jointSet.has(boneName)) {
            errors.push(`${prefix}: bone "${boneKey}" -> "${boneName}" not found in rig.json`);
          }
        }
      }
    }

    // Clips
    if (!ch.clips || typeof ch.clips !== 'object') {
      errors.push(`${prefix}: missing "clips" map`);
    } else {
      for (const req of REQUIRED_CLIPS) {
        if (!ch.clips[req]) {
          errors.push(`${prefix}: missing required clip "${req}"`);
        }
      }
      if (ch.clips.idle) {
        if (!ch.clips.idle.name) {
          errors.push(`${prefix}: clip "idle" missing "name"`);
        } else if (checkClipsAgainstRig && !clipSet.has(ch.clips.idle.name)) {
          errors.push(`${prefix}: clip "idle" name "${ch.clips.idle.name}" not in rig.json`);
        }
      }
      for (const locoKey of LOCO_CLIPS) {
        const c = ch.clips[locoKey];
        if (!c) continue;
        if (!c.name || typeof c.name !== 'string') {
          errors.push(`${prefix}: clip "${locoKey}" missing "name"`);
        } else if (checkClipsAgainstRig && !clipSet.has(c.name)) {
          errors.push(`${prefix}: clip "${locoKey}" name "${c.name}" not in rig.json`);
        }
        if (!Number.isFinite(c.nominalSpeed) || c.nominalSpeed <= 0) {
          errors.push(`${prefix}: clip "${locoKey}" nominalSpeed must be > 0`);
        }
        if (
          !Number.isFinite(c.leftContactPhase) ||
          c.leftContactPhase < 0 ||
          c.leftContactPhase >= 1
        ) {
          errors.push(`${prefix}: clip "${locoKey}" leftContactPhase must be in [0, 1)`);
        }
      }
    }

    // Actions (optional; if absent, procedural fallback is used)
    if (ch.actions !== undefined) {
      if (!ch.actions || typeof ch.actions !== 'object') {
        errors.push(`${prefix}: "actions" must be an object`);
      } else {
        for (const reqAct of REQUIRED_ACTION_CLIPS) {
          if (!ch.actions[reqAct]) {
            errors.push(`${prefix}: actions missing required clip "${reqAct}"`);
          }
        }
        for (const kKey of KICK_ACTION_KEYS) {
          const a = ch.actions[kKey];
          if (!a) continue;
          if (!a.name || typeof a.name !== 'string') {
            errors.push(`${prefix}: action "${kKey}" missing "name"`);
          } else if (checkClipsAgainstRig && !clipSet.has(a.name)) {
            errors.push(`${prefix}: action "${kKey}" name "${a.name}" not in rig.json`);
          }
          if (a.nameL !== undefined) {
            if (typeof a.nameL !== 'string' || !a.nameL) {
              errors.push(`${prefix}: action "${kKey}" nameL must be a non-empty string`);
            } else if (checkClipsAgainstRig && !clipSet.has(a.nameL)) {
              errors.push(`${prefix}: action "${kKey}" nameL "${a.nameL}" not in rig.json`);
            }
          }
          if (!Number.isFinite(a.backswingTime) || a.backswingTime < 0) {
            errors.push(`${prefix}: action "${kKey}" backswingTime must be >= 0`);
          }
          if (!Number.isFinite(a.contactTime) || a.contactTime <= a.backswingTime) {
            errors.push(`${prefix}: action "${kKey}" contactTime must be > backswingTime`);
          }
          if (!Number.isFinite(a.endTime) || a.endTime <= a.contactTime) {
            errors.push(`${prefix}: action "${kKey}" endTime must be > contactTime`);
          }
        }
        if (ch.actions.header) {
          const h = ch.actions.header;
          if (!h.name || typeof h.name !== 'string') {
            errors.push(`${prefix}: action "header" missing "name"`);
          } else if (checkClipsAgainstRig && !clipSet.has(h.name)) {
            errors.push(`${prefix}: action "header" name "${h.name}" not in rig.json`);
          }
          if (!Number.isFinite(h.takeoffTime) || h.takeoffTime < 0) {
            errors.push(`${prefix}: action "header" takeoffTime must be >= 0`);
          }
          if (!Number.isFinite(h.contactTime) || h.contactTime <= h.takeoffTime) {
            errors.push(`${prefix}: action "header" contactTime must be > takeoffTime`);
          }
          if (!Number.isFinite(h.landTime) || h.landTime <= h.contactTime) {
            errors.push(`${prefix}: action "header" landTime must be > contactTime`);
          }
        }
        for (const tKey of TRAP_ACTION_KEYS) {
          const t = ch.actions[tKey];
          if (!t) continue;
          if (!t.name || typeof t.name !== 'string') {
            errors.push(`${prefix}: action "${tKey}" missing "name"`);
          } else if (checkClipsAgainstRig && !clipSet.has(t.name)) {
            errors.push(`${prefix}: action "${tKey}" name "${t.name}" not in rig.json`);
          }
          if (!Number.isFinite(t.contactTime) || t.contactTime < 0) {
            errors.push(`${prefix}: action "${tKey}" contactTime must be >= 0`);
          }
          if (!Number.isFinite(t.endTime) || t.endTime <= t.contactTime) {
            errors.push(`${prefix}: action "${tKey}" endTime must be > contactTime`);
          }
        }
      }
    }
  }

  if (!manifest.teams || typeof manifest.teams !== 'object') {
    errors.push('Manifest missing "teams" color map');
  } else {
    for (const tKey of ['A', 'B', 'GK']) {
      const col = manifest.teams[tKey];
      if (!Array.isArray(col) || col.length !== 3) {
        errors.push(`Manifest teams.${tKey} must be an [r, g, b] array`);
      }
    }
  }

  return errors;
}

/**
 * Resolve an action clip spec from character manifest `actions` using the fallback chain:
 * passLoft -> passShort, volley -> shot, trapThigh/trapChest -> trapGround, nameL -> name.
 * Returns `{ key, spec, clipName, reason }` (pure, zero Babylon/DOM).
 * @param {any} charEntry - character entry from manifest.characters[i]
 * @param {number} clipKind - ACTION_CLIPS enum value
 * @param {number} kickFoot - 0 = left, 1 = right
 * @returns {{ key: string | null, spec: any | null, clipName: string | null, reason: string }}
 */
export function resolveActionClip(charEntry, clipKind, kickFoot = 1) {
  const actions = charEntry?.actions;
  if (!actions || typeof actions !== 'object') {
    return { key: null, spec: null, clipName: null, reason: 'NO_ACTIONS_SECTION' };
  }

  let key = null;
  let reason = 'DIRECT';
  if (clipKind === 1) key = 'passShort';
  else if (clipKind === 2) {
    if (actions.passLoft) key = 'passLoft';
    else {
      key = 'passShort';
      reason = 'FALLBACK_PASS_LOFT_TO_SHORT';
    }
  } else if (clipKind === 3) key = 'shot';
  else if (clipKind === 4) {
    if (actions.volley) key = 'volley';
    else {
      key = 'shot';
      reason = 'FALLBACK_VOLLEY_TO_SHOT';
    }
  } else if (clipKind === 5) key = 'header';
  else if (clipKind === 6) key = 'trapGround';
  else if (clipKind === 7) {
    if (actions.trapThigh) key = 'trapThigh';
    else {
      key = 'trapGround';
      reason = 'FALLBACK_TRAP_THIGH_TO_GROUND';
    }
  } else if (clipKind === 8) {
    if (actions.trapChest) key = 'trapChest';
    else {
      key = 'trapGround';
      reason = 'FALLBACK_TRAP_CHEST_TO_GROUND';
    }
  }

  if (!key || !actions[key]) {
    return { key: null, spec: null, clipName: null, reason: 'MISSING_CLIP_PROCEDURAL' };
  }

  const spec = actions[key];
  let clipName = spec.name;
  if (kickFoot === 0) {
    if (spec.nameL) {
      clipName = spec.nameL;
    } else if (reason === 'DIRECT') {
      reason = 'FALLBACK_LEFT_TO_RIGHT';
    }
  }

  return { key, spec, clipName, reason };
}
