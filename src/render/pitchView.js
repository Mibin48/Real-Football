// @ts-check
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder.js';
import { CreateRibbon } from '@babylonjs/core/Meshes/Builders/ribbonBuilder.js';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';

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
 * Build the 3D pitch ground, white markings, and goal frames solely from PitchGeometry.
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
  groundMat.diffuseColor = new Color3(0.14, 0.45, 0.18);
  groundMat.specularColor = new Color3(0.03, 0.03, 0.03);

  const ground = CreateGround(
    'pitchGround',
    { width: groundLength, height: groundWidth },
    scene
  );
  ground.material = groundMat;

  const lineMat = new StandardMaterial('pitchLineMat', scene);
  lineMat.diffuseColor = new Color3(0.96, 0.96, 0.96);
  lineMat.emissiveColor = new Color3(0.25, 0.25, 0.25);
  lineMat.specularColor = new Color3(0.05, 0.05, 0.05);

  /** @type {Mesh[]} */
  const lineMeshes = [];

  // Touchlines (top and bottom)
  lineMeshes.push(
    createLineRect('touchlineTop', 0, halfWidth, length + lineWidth, lineWidth, lineElevation, scene),
    createLineRect('touchlineBottom', 0, -halfWidth, length + lineWidth, lineWidth, lineElevation, scene)
  );

  // Goal lines (left = A, right = B)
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

  // Penalty areas, six-yard boxes, penalty spots, and corner arcs for both sides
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

    // Penalty spot
    const spot = pitchGeo.getPenaltySpot(side);
    const spotMesh = CreateDisc(
      `penaltySpot_${side}`,
      { radius: lineWidth * 1.5, tessellation: 24 },
      scene
    );
    spotMesh.rotation.x = Math.PI / 2;
    spotMesh.position.set(spot.x, lineElevation, spot.z);
    lineMeshes.push(spotMesh);

    // Corner arcs (top: +halfWidth, bottom: -halfWidth)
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
  }

  const mergedLines = Mesh.MergeMeshes(lineMeshes, true, true);
  if (mergedLines) {
    mergedLines.name = 'pitchLines';
    mergedLines.material = lineMat;
  }

  // Goal frames (posts, crossbar, and back frame)
  const goalMat = new StandardMaterial('goalMat', scene);
  goalMat.diffuseColor = new Color3(0.95, 0.95, 0.95);
  goalMat.specularColor = new Color3(0.3, 0.3, 0.3);

  /** @type {Mesh[]} */
  const goalMeshes = [];
  const postDiameter = postRadius * 2;

  for (let i = 0; i < sides.length; i++) {
    const side = sides[i];
    const dir = pitchGeo.getAttackDirection(side);
    const goalX = pitchGeo.getGoalCenter(side).x;
    const backX = goalX - dir * goalDepth;
    const midDepthX = goalX - dir * (goalDepth / 2);

    // Front posts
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

    // Crossbar
    const crossbar = CreateCylinder(
      `goalCrossbar_${side}`,
      { height: goalWidth + postDiameter, diameter: postDiameter, tessellation: 16 },
      scene
    );
    crossbar.rotation.x = Math.PI / 2;
    crossbar.position.set(goalX, goalHeight, 0);

    // Back frame supports (uses goalDepth)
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
  }

  const mergedGoals = Mesh.MergeMeshes(goalMeshes, true, true);
  if (mergedGoals) {
    mergedGoals.name = 'goalFrames';
    mergedGoals.material = goalMat;
  }

  return {
    ground,
    mergedLines,
    mergedGoals,
  };
}
