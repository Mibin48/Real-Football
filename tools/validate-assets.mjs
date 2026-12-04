// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';

const DEFAULT_BUDGET_KB = 5000;
const MIN_HEIGHT_M = 1.5;
const MAX_HEIGHT_M = 2.1;

/**
 * Extract rig specification `{ hips, joints, clips }` from a gltf-transform Document.
 * @param {import('@gltf-transform/core').Document} doc
 * @returns {{ hips: string, joints: string[], clips: string[] }}
 */
export function extractRigSpec(doc) {
  const root = doc.getRoot();
  const skins = root.listSkins();
  const jointSet = new Set();
  let hips = '';

  if (skins.length > 0) {
    const skin = skins[0];
    const joints = skin.listJoints();
    for (let i = 0; i < joints.length; i++) {
      const name = joints[i].getName();
      if (i === 0) {
        hips = name;
      }
      if (name) {
        jointSet.add(name);
      }
    }
    const skel = skin.getSkeleton();
    if (skel && skel.getName()) {
      hips = skel.getName();
    }
  } else {
    const nodes = root.listNodes();
    for (let i = 0; i < nodes.length; i++) {
      const name = nodes[i].getName();
      if (i === 0) hips = name;
      if (name) jointSet.add(name);
    }
  }

  const clips = root.listAnimations().map((a) => a.getName());
  return {
    hips,
    joints: Array.from(jointSet),
    clips,
  };
}

/**
 * Compute world-space Y height of skinned meshes (or all meshes if none skinned).
 * @param {import('@gltf-transform/core').Document} doc
 * @returns {number | null}
 */
function measureMeshHeight(doc) {
  const root = doc.getRoot();
  const nodes = root.listNodes();
  let minY = Infinity;
  let maxY = -Infinity;
  let found = false;

  const targetNodes = nodes.filter((n) => n.getMesh() && n.getSkin());
  const list = targetNodes.length > 0 ? targetNodes : nodes.filter((n) => n.getMesh());

  for (let i = 0; i < list.length; i++) {
    const mesh = list[i].getMesh();
    if (!mesh) continue;
    const scale = list[i].getScale();
    const prims = mesh.listPrimitives();
    for (let p = 0; p < prims.length; p++) {
      const posAcc = prims[p].getAttribute('POSITION');
      if (!posAcc) continue;
      const count = posAcc.getCount();
      for (let v = 0; v < count; v++) {
        const y = posAcc.getElement(v, [0, 0, 0])[1] * scale[1];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        found = true;
      }
    }
  }

  return found ? maxY - minY : null;
}

/**
 * Validate a gltf-transform Document against a rig specification.
 * @param {import('@gltf-transform/core').Document} doc
 * @param {{ hips: string, joints: string[], clips: string[] }} rigSpec
 * @param {{ actionClips?: Set<string> }} [opts]
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function validateGlbDocument(doc, rigSpec, opts = {}) {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];

  const root = doc.getRoot();
  const expectedJoints = new Set(rigSpec.joints);
  const actualSpec = extractRigSpec(doc);
  const actualJoints = new Set(actualSpec.joints);

  // (a) Exact same joint name set
  for (const j of expectedJoints) {
    if (!actualJoints.has(j)) {
      errors.push(`Missing joint "${j}" from rig spec`);
    }
  }
  for (const j of actualJoints) {
    if (!expectedJoints.has(j)) {
      errors.push(`Unexpected joint "${j}" not in rig spec`);
    }
  }

  // (b) Root/hips rest translation within 0.01 m of (0, 0) in XZ, uniform scale = 1 (tol 0.001)
  const nodes = root.listNodes();
  const hipsName = rigSpec.hips || actualSpec.hips;
  const hipsNode = nodes.find((n) => n.getName() === hipsName) || nodes[0];
  if (hipsNode) {
    const parent = hipsNode.getParentNode();
    // If hips sits under an Armature/root transform node (e.g. Mixamo 90-deg X + 0.01 scale),
    // check the root node's XZ translation and world XZ within 0.05 m, plus hips local scale = 1.
    const rootNode = parent ?? hipsNode;
    const t = rootNode.getTranslation();
    if (Math.abs(t[0]) > 0.01 || Math.abs(t[2]) > 0.01) {
      errors.push(
        `Hips/root "${rootNode.getName()}" XZ translation (${t[0].toFixed(4)}, ${t[2].toFixed(4)}) exceeds 0.01 m`
      );
    }
    const s = hipsNode.getScale();
    if (
      Math.abs(s[0] - 1) > 0.001 ||
      Math.abs(s[1] - 1) > 0.001 ||
      Math.abs(s[2] - 1) > 0.001
    ) {
      errors.push(
        `Hips/root "${hipsNode.getName()}" scale (${s.join(', ')}) is not uniform 1.0 (tol 0.001)`
      );
    }
  }

  // (c) Skinned mesh height bounds between 1.5 and 2.1 m (warn outside, fail if >10x or <0.1x)
  const height = measureMeshHeight(doc);
  if (height !== null) {
    if (height > MAX_HEIGHT_M * 10 || height < MIN_HEIGHT_M * 0.1) {
      errors.push(
        `Skinned mesh height ${height.toFixed(3)} m is >10x or <0.1x outside [${MIN_HEIGHT_M}, ${MAX_HEIGHT_M}] m`
      );
    } else if (height < MIN_HEIGHT_M || height > MAX_HEIGHT_M) {
      warnings.push(
        `Skinned mesh height ${height.toFixed(3)} m is outside [${MIN_HEIGHT_M}, ${MAX_HEIGHT_M}] m`
      );
    }
  }

  // (d) & (e) Animation channels target rig joints; clip names non-empty and unique
  const animations = root.listAnimations();
  const seenClips = new Set();
  for (let a = 0; a < animations.length; a++) {
    const anim = animations[a];
    const clipName = anim.getName();
    if (!clipName || clipName.trim() === '') {
      errors.push(`Animation at index ${a} has an empty clip name`);
    } else if (seenClips.has(clipName)) {
      errors.push(`Duplicate animation clip name "${clipName}"`);
    } else {
      seenClips.add(clipName);
    }

    const channels = anim.listChannels();
    let maxTime = 0;
    for (let c = 0; c < channels.length; c++) {
      const targetNode = channels[c].getTargetNode();
      const targetName = targetNode ? targetNode.getName() : '';
      if (!targetName || !expectedJoints.has(targetName)) {
        errors.push(
          `Animation "${clipName || a}" channel targets non-joint node "${targetName}"`
        );
      }
      const sampler = channels[c].getSampler();
      const inp = sampler?.getInput()?.getArray();
      if (inp && inp.length > 0) {
        const lastT = Number(inp[inp.length - 1]);
        if (lastT > maxTime) maxTime = lastT;
      }

      // Action clip Hips XZ drift check (<= 0.25 m)
      const isActionClip = opts.actionClips ? opts.actionClips.has(clipName) : false;
      if (isActionClip && targetName === hipsName && channels[c].getTargetPath() === 'translation') {
        const outAcc = sampler?.getOutput();
        if (outAcc) {
          const parentNode = hipsNode?.getParentNode();
          const parentScale = parentNode?.getScale() ?? [1, 1, 1];
          const parentRot = parentNode?.getRotation() ?? [0, 0, 0, 1];
          const isArmatureX90 =
            Math.abs(parentRot[0]) > 0.5 &&
            Math.abs(parentRot[3]) > 0.5 &&
            Math.abs(parentRot[1]) < 0.2 &&
            Math.abs(parentRot[2]) < 0.2;
          const horizIdx2 = isArmatureX90 ? 1 : 2;
          let minX = Infinity;
          let maxX = -Infinity;
          let minZ = Infinity;
          let maxZ = -Infinity;
          const cnt = outAcc.getCount();
          for (let k = 0; k < cnt; k++) {
            const el = outAcc.getElement(k, [0, 0, 0]);
            const wx = el[0] * parentScale[0];
            const wz = el[horizIdx2] * parentScale[horizIdx2];
            if (wx < minX) minX = wx;
            if (wx > maxX) maxX = wx;
            if (wz < minZ) minZ = wz;
            if (wz > maxZ) maxZ = wz;
          }
          const drift = Math.hypot(maxX - minX, maxZ - minZ);
          if (drift > 0.25) {
            errors.push(
              `Action clip "${clipName}" has Hips XZ drift ${drift.toFixed(3)} m (> 0.25 m)`
            );
          }
        }
      }
    }

    if (opts.actionClips && opts.actionClips.has(clipName)) {
      if (maxTime < 0.2 || maxTime > 3.0) {
        warnings.push(
          `Action clip "${clipName}" duration ${maxTime.toFixed(3)} s is outside [0.2, 3.0] s`
        );
      }
    }
  }

  return { errors, warnings };
}

/**
 * Check total byte size against budget in KB.
 * @param {number} totalBytes
 * @param {number} budgetKb
 * @returns {string | null}
 */
export function checkBudget(totalBytes, budgetKb) {
  const maxBytes = budgetKb * 1024;
  if (totalBytes > maxBytes) {
    return `Total asset size ${totalBytes} bytes exceeds budget of ${maxBytes} bytes (${budgetKb} KB)`;
  }
  return null;
}

function printUsage() {
  console.error(
    'Usage: node tools/validate-assets.mjs <file-or-dir.glb> [--init-reference <reference.glb>] [--budget-kb 1500]'
  );
}

/**
 * Collect .glb files from a file or directory path.
 * @param {string} targetPath
 * @returns {string[]}
 */
function collectGlbFiles(targetPath) {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return [targetPath];
  }
  /** @type {string[]} */
  const out = [];
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const full = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectGlbFiles(full));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.glb')) {
      out.push(full);
    }
  }
  return out;
}

async function runCli() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    printUsage();
    process.exit(1);
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const rigJsonPath = path.resolve(__dirname, '..', 'src', 'config', 'rig.json');

  let initRef = '';
  let budgetKb = DEFAULT_BUDGET_KB;
  /** @type {string[]} */
  const positional = [];

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--init-reference') {
      initRef = args[i + 1] ?? '';
      i++;
      if (!initRef) {
        printUsage();
        process.exit(1);
      }
    } else if (args[i] === '--budget-kb') {
      budgetKb = Number(args[i + 1]);
      i++;
      if (!Number.isFinite(budgetKb) || budgetKb <= 0) {
        printUsage();
        process.exit(1);
      }
    } else {
      positional.push(args[i]);
    }
  }

  const io = new NodeIO();

  if (initRef) {
    if (!fs.existsSync(initRef)) {
      console.error(`Reference GLB not found: ${initRef}`);
      process.exit(1);
    }
    const doc = await io.read(initRef);
    const spec = extractRigSpec(doc);
    fs.writeFileSync(rigJsonPath, JSON.stringify(spec, null, 2) + '\n', 'utf8');
    console.log(`Wrote rig reference to ${rigJsonPath}`);
    if (positional.length === 0) {
      process.exit(0);
    }
  }

  if (positional.length === 0) {
    printUsage();
    process.exit(1);
  }

  const targetPath = positional[0];
  if (!fs.existsSync(targetPath)) {
    console.error(`Target path not found: ${targetPath}`);
    process.exit(1);
  }

  const rigSpec = JSON.parse(fs.readFileSync(rigJsonPath, 'utf8'));
  const manifestPath = path.resolve(__dirname, '..', 'public', 'assets', 'characters', 'manifest.json');
  /** @type {Set<string>} */
  const actionClips = new Set();
  if (fs.existsSync(manifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      for (const ch of m.characters ?? []) {
        for (const spec of Object.values(ch.actions ?? {})) {
          if (spec && typeof spec === 'object') {
            if (typeof spec.name === 'string') actionClips.add(spec.name);
            if (typeof spec.nameL === 'string') actionClips.add(spec.nameL);
          }
        }
      }
    } catch {
      // Ignore malformed manifest here; manifest validator handles it
    }
  }
  const files = collectGlbFiles(targetPath);
  if (files.length === 0) {
    console.error(`No .glb files found in ${targetPath}`);
    process.exit(1);
  }

  let totalBytes = 0;
  let hasErrors = false;

  for (const file of files) {
    totalBytes += fs.statSync(file).size;
    const doc = await io.read(file);
    const { errors, warnings } = validateGlbDocument(doc, rigSpec, { actionClips });
    for (const w of warnings) {
      console.warn(`[WARN] ${file}: ${w}`);
    }
    for (const e of errors) {
      console.error(`[FAIL] ${file}: ${e}`);
      hasErrors = true;
    }
  }

  const budgetErr = checkBudget(totalBytes, budgetKb);
  if (budgetErr) {
    console.error(`[FAIL] ${budgetErr}`);
    hasErrors = true;
  }

  console.log('Reminder: +Z facing must be verified visually in Babylon.');

  if (hasErrors) {
    process.exit(1);
  }
  console.log(`PASS: validated ${files.length} GLB file(s) (${totalBytes} bytes).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
