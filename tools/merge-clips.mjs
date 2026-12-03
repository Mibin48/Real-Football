// @ts-check
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';

const DEFAULT_BUDGET_KB = 4000;

/**
 * Collect joint node map (name -> Node) from a character gltf-transform Document.
 * @param {import('@gltf-transform/core').Document} doc
 * @returns {Map<string, import('@gltf-transform/core').Node>}
 */
function getJointMap(doc) {
  const map = new Map();
  const skins = doc.getRoot().listSkins();
  if (skins.length > 0) {
    for (const skin of skins) {
      for (const j of skin.listJoints()) {
        if (j.getName()) map.set(j.getName(), j);
      }
      const skel = skin.getSkeleton();
      if (skel && skel.getName()) map.set(skel.getName(), skel);
    }
  } else {
    for (const n of doc.getRoot().listNodes()) {
      if (n.getName()) map.set(n.getName(), n);
    }
  }
  return map;
}

/**
 * Merge animations from `{ name, doc }[]` clip entries into `charDoc` in-place.
 * Verifies every animated joint exists in `charDoc`, strips non-joint tracks,
 * and warns on duplicate clip names.
 * @param {import('@gltf-transform/core').Document} charDoc
 * @param {Array<{ clipName: string, doc: import('@gltf-transform/core').Document }>} clipEntries
 * @returns {{ warnings: string[], clipDurations: Record<string, number> }}
 */
export function mergeClipsIntoCharacter(charDoc, clipEntries) {
  const charJoints = getJointMap(charDoc);
  const buffer = charDoc.getRoot().listBuffers()[0] ?? charDoc.createBuffer('animBuf');
  const existingNames = new Set(charDoc.getRoot().listAnimations().map((a) => a.getName()));
  /** @type {string[]} */
  const warnings = [];
  /** @type {Record<string, number>} */
  const clipDurations = {};

  for (const entry of clipEntries) {
    const clipRoot = entry.doc.getRoot();
    const anims = clipRoot.listAnimations();
    if (anims.length === 0) {
      warnings.push(`Clip "${entry.clipName}" has no animations`);
      continue;
    }

    const clipJointNames = new Set();
    for (const skin of clipRoot.listSkins()) {
      for (const j of skin.listJoints()) {
        if (j.getName()) clipJointNames.add(j.getName());
      }
    }

    const anim = anims[0];
    const channels = anim.listChannels();

    // Verify all animated joint nodes exist in character
    /** @type {string[]} */
    const mismatched = [];
    for (const ch of channels) {
      const target = ch.getTargetNode();
      const targetName = target ? target.getName() : '';
      if (!targetName) continue;
      // Only treat as joint mismatch if it's a joint in the clip (or clip has no skins)
      const isJoint = clipJointNames.size === 0 || clipJointNames.has(targetName);
      if (isJoint && !charJoints.has(targetName)) {
        mismatched.push(targetName);
      }
    }

    if (mismatched.length > 0) {
      const unique = Array.from(new Set(mismatched));
      throw new Error(
        `Clip "${entry.clipName}" has mismatched joints not found in character: ${unique.join(', ')}`
      );
    }

    if (existingNames.has(entry.clipName)) {
      warnings.push(`Duplicate clip name "${entry.clipName}"`);
    }
    existingNames.add(entry.clipName);

    const newAnim = charDoc.createAnimation(entry.clipName);
    /** @type {Map<import('@gltf-transform/core').AnimationSampler, import('@gltf-transform/core').AnimationSampler>} */
    const samplerMap = new Map();
    let maxTime = 0;

    for (const ch of channels) {
      const target = ch.getTargetNode();
      const targetName = target ? target.getName() : '';
      // Strip tracks that do not target character joints
      if (!targetName || !charJoints.has(targetName)) {
        continue;
      }

      const charTargetNode = charJoints.get(targetName);
      const srcSampler = ch.getSampler();
      if (!srcSampler || !charTargetNode) continue;

      let dstSampler = samplerMap.get(srcSampler);
      if (!dstSampler) {
        const srcIn = srcSampler.getInput();
        const srcOut = srcSampler.getOutput();
        if (!srcIn || !srcOut) continue;

        const inArr = srcIn.getArray();
        if (inArr && inArr.length > 0) {
          const lastT = Number(inArr[inArr.length - 1]);
          if (lastT > maxTime) maxTime = lastT;
        }

        const dstIn = charDoc
          .createAccessor()
          .setType(srcIn.getType())
          .setArray(srcIn.getArray()?.slice() ?? new Float32Array(0))
          .setBuffer(buffer);
        const dstOut = charDoc
          .createAccessor()
          .setType(srcOut.getType())
          .setArray(srcOut.getArray()?.slice() ?? new Float32Array(0))
          .setNormalized(srcOut.getNormalized())
          .setBuffer(buffer);

        dstSampler = charDoc
          .createAnimationSampler()
          .setInput(dstIn)
          .setOutput(dstOut)
          .setInterpolation(srcSampler.getInterpolation());
        newAnim.addSampler(dstSampler);
        samplerMap.set(srcSampler, dstSampler);
      }

      const dstChannel = charDoc
        .createAnimationChannel()
        .setTargetNode(charTargetNode)
        .setTargetPath(/** @type {any} */ (ch.getTargetPath()))
        .setSampler(dstSampler);
      newAnim.addChannel(dstChannel);
    }

    clipDurations[entry.clipName] = maxTime;
  }

  return { warnings, clipDurations };
}

function printUsage() {
  console.error(
    'Usage: node tools/merge-clips.mjs --character <character.glb> --clips <dir> --out <out.glb> [--names file=ClipName,...] [--budget-kb 4000]'
  );
}

async function runCli() {
  const args = process.argv.slice(2);
  let characterPath = '';
  let clipsDir = '';
  let outPath = '';
  let budgetKb = DEFAULT_BUDGET_KB;
  /** @type {Record<string, string>} */
  const nameMap = {};

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--character') {
      characterPath = args[++i] ?? '';
    } else if (args[i] === '--clips') {
      clipsDir = args[++i] ?? '';
    } else if (args[i] === '--out') {
      outPath = args[++i] ?? '';
    } else if (args[i] === '--budget-kb') {
      budgetKb = Number(args[++i]);
    } else if (args[i] === '--names') {
      const raw = args[++i] ?? '';
      for (const pair of raw.split(',')) {
        const [k, v] = pair.split('=');
        if (k && v) nameMap[k.trim()] = v.trim();
      }
    }
  }

  if (!characterPath || !clipsDir || !outPath || !Number.isFinite(budgetKb) || budgetKb <= 0) {
    printUsage();
    process.exit(1);
  }

  const io = new NodeIO();
  const charDoc = await io.read(characterPath);

  const clipFiles = fs
    .readdirSync(clipsDir)
    .filter((f) => f.toLowerCase().endsWith('.glb'))
    .sort();

  /** @type {Array<{ clipName: string, doc: import('@gltf-transform/core').Document }>} */
  const entries = [];
  for (const file of clipFiles) {
    const base = path.basename(file, path.extname(file));
    const clipName = nameMap[file] ?? nameMap[base] ?? base;
    const doc = await io.read(path.join(clipsDir, file));
    entries.push({ clipName, doc });
  }

  const { warnings, clipDurations } = mergeClipsIntoCharacter(charDoc, entries);
  for (const w of warnings) {
    console.warn(`[WARN] ${w}`);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await io.write(outPath, charDoc);

  const sizeBytes = fs.statSync(outPath).size;
  const sizeKb = sizeBytes / 1024;
  console.log(`Merged ${entries.length} clip(s) -> ${outPath} (${sizeKb.toFixed(1)} KB)`);
  console.log('Clip durations (s):', clipDurations);

  if (sizeBytes > budgetKb * 1024) {
    console.error(`[FAIL] Merged size ${sizeKb.toFixed(1)} KB exceeds budget ${budgetKb} KB`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
