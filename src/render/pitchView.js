// @ts-check
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { CreateRibbon } from '@babylonjs/core/Meshes/Builders/ribbonBuilder.js';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';

/**
 * Create a flat quad-strip arc mesh from a list of 2D/3D points in the XZ plane.
 * @param {string} name
 * @param {Array<{ x: number, z: number }>} points
 * @param {number} centerX
 * @param {number} centerZ
 * @param {number} lineWidth
 * @param {number} elevation
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @returns {Mesh}
 */
function createArcFromPoints(name, points, centerX, centerZ, lineWidth, elevation, scene) {
  const halfW = lineWidth / 2;
  /** @type {Vector3[]} */
  const innerPath = [];
  /** @type {Vector3[]} */
  const outerPath = [];

  for (let i = 0; i < points.length; i++) {
    const dx = points[i].x - centerX;
    const dz = points[i].z - centerZ;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    innerPath.push(new Vector3(points[i].x - nx * halfW, elevation, points[i].z - nz * halfW));
    outerPath.push(new Vector3(points[i].x + nx * halfW, elevation, points[i].z + nz * halfW));
  }

  return CreateRibbon(
    name,
    {
      pathArray: [innerPath, outerPath],
      sideOrientation: Mesh.DOUBLESIDE,
    },
    scene
  );
}

/**
 * Create a flat quad-strip arc mesh in the XZ plane at y = elevation.
 * @param {string} name
 * @param {number} cx
 * @param {number} cz
 * @param {number} radius
 * @param {number} lineWidth
 * @param {number} startAngle
 * @param {number} endAngle
 * @param {number} segments
 * @param {number} elevation
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @returns {Mesh}
 */
function createArcLine(
  name,
  cx,
  cz,
  radius,
  lineWidth,
  startAngle,
  endAngle,
  segments,
  elevation,
  scene
) {
  const halfW = lineWidth / 2;
  const rInner = Math.max(0.01, radius - halfW);
  const rOuter = radius + halfW;
  /** @type {Vector3[]} */
  const innerPath = [];
  /** @type {Vector3[]} */
  const outerPath = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = startAngle + (endAngle - startAngle) * t;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    innerPath.push(new Vector3(cx + cos * rInner, elevation, cz + sin * rInner));
    outerPath.push(new Vector3(cx + cos * rOuter, elevation, cz + sin * rOuter));
  }

  return CreateRibbon(
    name,
    {
      pathArray: [innerPath, outerPath],
      sideOrientation: Mesh.DOUBLESIDE,
    },
    scene
  );
}

/**
 * Create a flat axis-aligned rectangular line segment in the XZ plane.
 * @param {string} name
 * @param {number} x
 * @param {number} z
 * @param {number} widthX
 * @param {number} depthZ
 * @param {number} elevation
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @returns {Mesh}
 */
function createLineRect(name, x, z, widthX, depthZ, elevation, scene) {
  const mesh = CreateGround(name, { width: widthX, height: depthZ }, scene);
  mesh.position.set(x, elevation, z);
  return mesh;
}

/**
 * Build procedural mowing-stripe texture for the pitch ground.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} pitchGeo
 * @returns {DynamicTexture}
 */
function createMowingTexture(scene, pitchGeo) {
  const texW = 1024;
  const texH = 64;
  const tex = new DynamicTexture('pitchStripeTex', { width: texW, height: texH }, scene, false);
  const ctx = tex.getContext();

  const marginRatio = pitchGeo.groundMargin / pitchGeo.groundLength;
  const pitchStartPx = marginRatio * texW;
  const pitchWidthPx = (pitchGeo.length / pitchGeo.groundLength) * texW;
  const stripeCount = pitchGeo.stripeCount;
  const stripePx = pitchWidthPx / stripeCount;

  // Fill outer margin with darker grass shade
  ctx.fillStyle = pitchGeo.grassColorA;
  ctx.fillRect(0, 0, texW, texH);

  for (let i = 0; i < stripeCount; i++) {
    ctx.fillStyle = i % 2 === 0 ? pitchGeo.grassColorA : pitchGeo.grassColorB;
    ctx.fillRect(pitchStartPx + i * stripePx, 0, Math.ceil(stripePx), texH);
  }

  tex.update(false);
  return tex;
}

/**
 * Build the 3D pitch ground, mowing stripes, white markings, penalty arcs, corner flags, goal frames & nets.
 * @param {import('@babylonjs/core/scene.js').Scene} scene
 * @param {import('../sim/PitchGeometry.js').PitchGeometry} pitchGeo
 */
export function buildPitchView(scene, pitchGeo) {
  const {
    length,
    width,
    halfLength,
    halfWidth,
    halfGoalWidth,
    goalWidth,
    goalHeight,
    goalDepth,
    postRadius,
    groundLength,
    groundWidth,
    lineElevation,
    lineWidth,
    penaltyAreaLength,
    penaltyAreaWidth,
    halfPenaltyAreaWidth,
    sixYardLength,
    sixYardWidth,
    halfSixYardWidth,
    centerCircleRadius,
    cornerArcRadius,
  } = pitchGeo;

  const groundMat = new StandardMaterial('pitchGroundMat', scene);
  groundMat.diffuseTexture = createMowingTexture(scene, pitchGeo);
  groundMat.specularColor = new Color3(0, 0, 0);

  const ground = CreateGround(
    'pitchGround',
    { width: groundLength, height: groundWidth },
    scene
  );
  ground.material = groundMat;
  ground.receiveShadows = true;

  const lineMat = new StandardMaterial('pitchLineMat', scene);
  lineMat.diffuseColor = new Color3(0.96, 0.96, 0.96);
  lineMat.emissiveColor = new Color3(0.22, 0.22, 0.22);
  lineMat.specularColor = new Color3(0, 0, 0);
  lineMat.zOffset = -2;

  /** @type {Mesh[]} */
  const lineMeshes = [];

  // Touchlines
  lineMeshes.push(
    createLineRect('touchlineTop', 0, halfWidth, length + lineWidth, lineWidth, lineElevation, scene),
    createLineRect('touchlineBottom', 0, -halfWidth, length + lineWidth, lineWidth, lineElevation, scene)
  );

  // Goal lines
  lineMeshes.push(
    createLineRect('goalLineA', -halfLength, 0, lineWidth, width + lineWidth, lineElevation, scene),
    createLineRect('goalLineB', halfLength, 0, lineWidth, width + lineWidth, lineElevation, scene)
  );

  // Halfway line
  lineMeshes.push(
    createLineRect('halfwayLine', 0, 0, lineWidth, width, lineElevation, scene)
  );

  // Center circle and center spot
  lineMeshes.push(
    createArcLine(
      'centerCircle',
      0,
      0,
      centerCircleRadius,
      lineWidth,
      0,
      Math.PI * 2,
      64,
      lineElevation,
      scene
    )
  );

  const centerSpot = CreateDisc(
    'centerSpot',
    { radius: lineWidth * 1.6, tessellation: 24 },
    scene
  );
  centerSpot.rotation.x = Math.PI / 2;
  centerSpot.position.set(0, lineElevation, 0);
  lineMeshes.push(centerSpot);

  /** @type {Mesh[]} */
  const flagPoleMeshes = [];
  /** @type {Mesh[]} */
  const flagClothMeshes = [];

  /** @type {Array<'A' | 'B'>} */
  const sides = ['A', 'B'];
  for (let i = 0; i < sides.length; i++) {
    const side = sides[i];
    const dir = pitchGeo.getAttackDirection(side);
    const goalX = pitchGeo.getGoalCenter(side).x;

    // Penalty area
    const paFrontX = goalX + dir * penaltyAreaLength;
    const paMidX = goalX + dir * (penaltyAreaLength / 2);
    lineMeshes.push(
      createLineRect(`paFront_${side}`, paFrontX, 0, lineWidth, penaltyAreaWidth + lineWidth, lineElevation, scene),
      createLineRect(`paTop_${side}`, paMidX, halfPenaltyAreaWidth, penaltyAreaLength, lineWidth, lineElevation, scene),
      createLineRect(`paBot_${side}`, paMidX, -halfPenaltyAreaWidth, penaltyAreaLength, lineWidth, lineElevation, scene)
    );

    // Six-yard box
    const syFrontX = goalX + dir * sixYardLength;
    const syMidX = goalX + dir * (sixYardLength / 2);
    lineMeshes.push(
      createLineRect(`syFront_${side}`, syFrontX, 0, lineWidth, sixYardWidth + lineWidth, lineElevation, scene),
      createLineRect(`syTop_${side}`, syMidX, halfSixYardWidth, sixYardLength, lineWidth, lineElevation, scene),
      createLineRect(`syBot_${side}`, syMidX, -halfSixYardWidth, sixYardLength, lineWidth, lineElevation, scene)
    );

    // Penalty spot & exterior penalty arc ("D")
    const spot = pitchGeo.getPenaltySpot(side);
    const spotMesh = CreateDisc(
      `penaltySpot_${side}`,
      { radius: lineWidth * 1.5, tessellation: 24 },
      scene
    );
    spotMesh.rotation.x = Math.PI / 2;
    spotMesh.position.set(spot.x, lineElevation, spot.z);
    lineMeshes.push(spotMesh);

    const arcPts = pitchGeo.getPenaltyArcPoints(side, 24);
    lineMeshes.push(
      createArcFromPoints(`penaltyArc_${side}`, arcPts, spot.x, spot.z, lineWidth, lineElevation, scene)
    );

    // Corner arcs & corner flags
    const topCorner = pitchGeo.getCornerArc(side, 'top');
    const botCorner = pitchGeo.getCornerArc(side, 'bottom');

    const topStart = side === 'A' ? -Math.PI / 2 : -Math.PI;
    const topEnd = side === 'A' ? 0 : -Math.PI / 2;
    const botStart = side === 'A' ? 0 : Math.PI / 2;
    const botEnd = side === 'A' ? Math.PI / 2 : Math.PI;

    lineMeshes.push(
      createArcLine(
        `cornerTop_${side}`,
        topCorner.x,
        topCorner.z,
        cornerArcRadius,
        lineWidth,
        topStart,
        topEnd,
        16,
        lineElevation,
        scene
      ),
      createArcLine(
        `cornerBot_${side}`,
        botCorner.x,
        botCorner.z,
        cornerArcRadius,
        lineWidth,
        botStart,
        botEnd,
        16,
        lineElevation,
        scene
      )
    );

    const corners = [topCorner, botCorner];
    for (let c = 0; c < corners.length; c++) {
      const cornerPos = corners[c];
      const poleHeight = 1.5;
      const pole = CreateCylinder(
        `cornerPole_${side}_${c}`,
        { height: poleHeight, diameter: 0.05, tessellation: 10 },
        scene
      );
      pole.position.set(cornerPos.x, poleHeight / 2, cornerPos.z);
      flagPoleMeshes.push(pole);

      const cloth = CreateDisc(
        `cornerFlag_${side}_${c}`,
        { radius: 0.22, tessellation: 3, sideOrientation: Mesh.DOUBLESIDE },
        scene
      );
      cloth.position.set(cornerPos.x + dir * 0.14, poleHeight - 0.14, cornerPos.z);
      flagClothMeshes.push(cloth);
    }
  }

  const mergedLines = Mesh.MergeMeshes(lineMeshes, true, true);
  if (mergedLines) {
    mergedLines.name = 'pitchLines';
    mergedLines.material = lineMat;
    mergedLines.receiveShadows = false;
  }

  const poleMat = new StandardMaterial('cornerPoleMat', scene);
  poleMat.diffuseColor = new Color3(0.95, 0.95, 0.95);
  const mergedPoles = Mesh.MergeMeshes(flagPoleMeshes, true, true);
  if (mergedPoles) {
    mergedPoles.name = 'cornerPoles';
    mergedPoles.material = poleMat;
  }

  const flagMat = new StandardMaterial('cornerFlagMat', scene);
  flagMat.diffuseColor = new Color3(0.95, 0.3, 0.1);
  flagMat.emissiveColor = new Color3(0.25, 0.06, 0.02);
  const mergedFlags = Mesh.MergeMeshes(flagClothMeshes, true, true);
  if (mergedFlags) {
    mergedFlags.name = 'cornerFlags';
    mergedFlags.material = flagMat;
  }

  // Goal frames & translucent nets
  const goalMat = new StandardMaterial('goalMat', scene);
  goalMat.diffuseColor = new Color3(0.95, 0.95, 0.95);
  goalMat.specularColor = new Color3(0.3, 0.3, 0.3);

  const netMat = new StandardMaterial('goalNetMat', scene);
  netMat.diffuseColor = new Color3(0.92, 0.94, 0.96);
  netMat.emissiveColor = new Color3(0.15, 0.15, 0.18);
  netMat.alpha = 0.25;
  netMat.backFaceCulling = false;

  /** @type {Mesh[]} */
  const goalMeshes = [];
  /** @type {Mesh[]} */
  const netMeshes = [];
  const postDiameter = postRadius * 2;

  for (let i = 0; i < sides.length; i++) {
    const side = sides[i];
    const dir = pitchGeo.getAttackDirection(side);
    const goalX = pitchGeo.getGoalCenter(side).x;
    const backX = goalX - dir * goalDepth;
    const midDepthX = goalX - dir * (goalDepth / 2);

    const postTop = CreateCylinder(
      `goalPostTop_${side}`,
      { height: goalHeight, diameter: postDiameter, tessellation: 16 },
      scene
    );
    postTop.position.set(goalX, goalHeight / 2, halfGoalWidth);

    const postBot = CreateCylinder(
      `goalPostBot_${side}`,
      { height: goalHeight, diameter: postDiameter, tessellation: 16 },
      scene
    );
    postBot.position.set(goalX, goalHeight / 2, -halfGoalWidth);

    const crossbar = CreateCylinder(
      `goalCrossbar_${side}`,
      { height: goalWidth + postDiameter, diameter: postDiameter, tessellation: 16 },
      scene
    );
    crossbar.rotation.x = Math.PI / 2;
    crossbar.position.set(goalX, goalHeight, 0);

    const backPostTop = CreateCylinder(
      `goalBackPostTop_${side}`,
      { height: goalHeight, diameter: postDiameter, tessellation: 12 },
      scene
    );
    backPostTop.position.set(backX, goalHeight / 2, halfGoalWidth);

    const backPostBot = CreateCylinder(
      `goalBackPostBot_${side}`,
      { height: goalHeight, diameter: postDiameter, tessellation: 12 },
      scene
    );
    backPostBot.position.set(backX, goalHeight / 2, -halfGoalWidth);

    const backTopBar = CreateCylinder(
      `goalBackTopBar_${side}`,
      { height: goalWidth + postDiameter, diameter: postDiameter, tessellation: 12 },
      scene
    );
    backTopBar.rotation.x = Math.PI / 2;
    backTopBar.position.set(backX, goalHeight, 0);

    const sideTopLeft = CreateCylinder(
      `goalSideTopLeft_${side}`,
      { height: goalDepth, diameter: postDiameter, tessellation: 12 },
      scene
    );
    sideTopLeft.rotation.z = Math.PI / 2;
    sideTopLeft.position.set(midDepthX, goalHeight, halfGoalWidth);

    const sideTopRight = CreateCylinder(
      `goalSideTopRight_${side}`,
      { height: goalDepth, diameter: postDiameter, tessellation: 12 },
      scene
    );
    sideTopRight.rotation.z = Math.PI / 2;
    sideTopRight.position.set(midDepthX, goalHeight, -halfGoalWidth);

    goalMeshes.push(
      postTop,
      postBot,
      crossbar,
      backPostTop,
      backPostBot,
      backTopBar,
      sideTopLeft,
      sideTopRight
    );

    // Translucent net panels (back, left side, right side, top)
    const netBack = CreateBox(
      `netBack_${side}`,
      { width: 0.02, height: goalHeight, depth: goalWidth },
      scene
    );
    netBack.position.set(backX, goalHeight / 2, 0);

    const netTop = CreateBox(
      `netTop_${side}`,
      { width: goalDepth, height: 0.02, depth: goalWidth },
      scene
    );
    netTop.position.set(midDepthX, goalHeight, 0);

    const netSideTop = CreateBox(
      `netSideTop_${side}`,
      { width: goalDepth, height: goalHeight, depth: 0.02 },
      scene
    );
    netSideTop.position.set(midDepthX, goalHeight / 2, halfGoalWidth);

    const netSideBot = CreateBox(
      `netSideBot_${side}`,
      { width: goalDepth, height: goalHeight, depth: 0.02 },
      scene
    );
    netSideBot.position.set(midDepthX, goalHeight / 2, -halfGoalWidth);

    netMeshes.push(netBack, netTop, netSideTop, netSideBot);
  }

  const mergedGoals = Mesh.MergeMeshes(goalMeshes, true, true);
  if (mergedGoals) {
    mergedGoals.name = 'goalFrames';
    mergedGoals.material = goalMat;
  }

  const mergedNets = Mesh.MergeMeshes(netMeshes, true, true);
  if (mergedNets) {
    mergedNets.name = 'goalNets';
    mergedNets.material = netMat;
  }

  return {
    ground,
    mergedLines,
    mergedPoles,
    mergedFlags,
    mergedGoals,
    mergedNets,
  };
}
