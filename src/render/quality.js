// @ts-check
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';

/** @typedef {'low' | 'medium' | 'high'} QualityTier */

/**
 * Determine initial quality tier from ?quality=low|medium|high or device heuristics.
 * @returns {QualityTier}
 */
export function resolveInitialQualityTier() {
  const params = new URLSearchParams(window.location.search);
  const q = params.get('quality');
  if (q === 'low' || q === 'medium' || q === 'high') {
    return q;
  }
  const isTouchSmall =
    typeof navigator !== 'undefined' &&
    navigator.maxTouchPoints > 0 &&
    Math.min(window.innerWidth, window.innerHeight) < 820;
  return isTouchSmall ? 'low' : 'high';
}

/**
 * Manage live quality tier switching (shadows, stadium, hardware scaling, MSAA).
 * @param {Object} opts
 * @param {import('@babylonjs/core/Engines/engine.js').Engine} opts.engine
 * @param {import('@babylonjs/core/Lights/directionalLight.js').DirectionalLight} opts.dirLight
 * @param {Readonly<import('../config/loadTuning.js').TuningConfig>} opts.tuning
 * @param {import('@babylonjs/core/Meshes/mesh.js').Mesh[]} opts.shadowCasters
 * @param {{ setVisible: (visible: boolean) => void }} opts.stadiumView
 */
export function createQualityManager({
  engine,
  dirLight,
  tuning,
  shadowCasters,
  stadiumView,
}) {
  /** @type {ShadowGenerator | null} */
  let shadowGen = null;
  /** @type {QualityTier} */
  let currentTier = resolveInitialQualityTier();

  /**
   * Apply a quality tier live without page reload.
   * @param {QualityTier} tier
   */
  function applyTier(tier) {
    currentTier = tier;
    const cfg = tuning.quality[tier];

    if (shadowGen) {
      shadowGen.dispose();
      shadowGen = null;
    }

    if (cfg.shadowsEnabled) {
      shadowGen = new ShadowGenerator(cfg.shadowMapSize, dirLight);
      shadowGen.useBlurExponentialShadowMap = true;
      shadowGen.blurKernel = 8;
      for (let i = 0; i < shadowCasters.length; i++) {
        shadowGen.addShadowCaster(shadowCasters[i], true);
      }
    }

    stadiumView.setVisible(cfg.stadiumEnabled);
    const dpr =
      typeof window !== 'undefined'
        ? Math.min(Math.max(window.devicePixelRatio || 1, 1), 2)
        : 1;
    engine.setHardwareScalingLevel(cfg.hardwareScalingLevel / dpr);
  }

  applyTier(currentTier);

  return {
    applyTier,
    getTier: () => currentTier,
    dispose() {
      if (shadowGen) {
        shadowGen.dispose();
        shadowGen = null;
      }
    },
  };
}
