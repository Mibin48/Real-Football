# Character Asset Pipeline

## Contract (GLB + `manifest.json`)
1. **Format**: Binary glTF (`.glb`) in `public/assets/characters/`.
2. **Dimensions & Orientation**: Character stands `~1.8 m` tall, feet at `y = 0`, facing `+Z` in local space. (`characterView.js` also auto-scales the loaded root to `player.capsuleHeight` and applies `yawOffsetDeg` from `manifest.json`.)
3. **In-Place Clips**: Root/Armature XZ translation must remain stationary (`<= 0.05 m` drift). All locomotion displacement comes from the simulation (`src/sim/locomotion.js`), never from root motion.
4. **Budget**: Default `--budget-kb` is `4000` (4 MB) to accommodate Shannon's textured mesh (~2.3 MB) plus all 7 locomotion clips (~3.18 MB / `3,336,044` bytes merged).

## `manifest.json` Schema (`public/assets/characters/manifest.json`)
Validated by `src/anim/manifest.js`:
- `characters[]`: `{ id, file, scale, yawOffsetDeg, bones, clips }`
  - `bones`: `{ hips, spine, chest, neck, head, leftFoot, rightFoot }`
  - `clips`: `{ idle, walk, jog, sprint, walkBack, strafeL, strafeR }`, each with `{ name }` and for locomotion clips `{ cycleSeconds, nominalSpeed, leftContactPhase }`.
- `teams`: `{ A: [r,g,b], B: [r,g,b], GK: [r,g,b] }`.

## Mixamo Asset Commands
Source character + In-Place clips live in `public/assets/characters/source/`:
- `character.glb` (Shannon)
- `Idle.glb`, `Walk.glb`, `Jog.glb`, `Sprint.glb`, `WalkBack.glb`, `StrafeL.glb`, `StrafeR.glb`

Pipeline commands:
```bash
# 1. Capture skeleton bone names from source character into src/config/rig.json
npm run assets:init public/assets/characters/source/character.glb

# 2. Merge source character + all In-Place clips into public/assets/characters/character.glb
npm run assets:merge

# 3. Validate budget, skeleton, non-empty animations, and In-Place root/hips XZ drift
npm run assets:validate -- public/assets/characters/character.glb --budget-kb 4000
```

## Measuring Clips in Babylon
Open `npm run dev` in a browser and click **lil-gui -> Animation -> Measure clips**. `src/tools/clipMeasureTool.js` steps each locomotion clip across 64 phases on the hidden measurement rig and uses `src/anim/clipMeasure.js` (`measureClip` + `suggestStrideAnchor`) to report `groundSpeed`, `leftContactPhase`, and suggested stride length.

## Action Clips (Phase 6c)

1. Export Mixamo action clips (`passShort`, `passLoft`, `shot`, `volley`, `header`, `trapGround`, `trapChest`) as FBX (In Place where available) and convert to GLB in `public/assets/characters/source/clips/`.
2. Merge all locomotion and action clips into `public/assets/characters/character.glb` via `npm run assets:merge`, which runs `tools/merge-clips.mjs` with `--budget-kb 5000 --strip-hips-xz passShort,passLoft,shot,volley,header,trapGround,trapChest` so Hips XZ root translation is stripped from action clips while vertical Y motion (e.g. header jump) is preserved.
3. Validate the merged GLB with `npm run assets:validate -- public/assets/characters/character.glb --budget-kb 5000` (checks file size budget, bone/clip parity against `src/config/rig.json`, action clip durations in `[0.2, 3.0] s`, and Hips XZ drift `<= 0.25 m`).
4. In `npm run dev`, use **lil-gui -> Animation -> Measure action clips** (`src/tools/actionMeasureTool.js` + `src/anim/actionMeasure.js`) to inspect peak foot/head/chest height timing and suggested `backswingTime`, `contactTime`, `takeoffTime`, `landTime`, and `endTime` markers, and **Apply markers live** to preview adjustments before saving them to `public/assets/characters/manifest.json`.

