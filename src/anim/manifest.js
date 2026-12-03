// @ts-check

const REQUIRED_BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'leftFoot', 'rightFoot'];
const REQUIRED_CLIPS = ['idle', 'walk', 'jog', 'sprint'];
const LOCO_CLIPS = ['walk', 'jog', 'sprint', 'walkBack', 'strafeL', 'strafeR'];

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
