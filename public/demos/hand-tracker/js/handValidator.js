import { classifyGesture } from './gestureClassifier.js';

const FINGER_CHAINS = [
  { name: 'thumb', indices: [1, 2, 3, 4] },
  { name: 'index', indices: [5, 6, 7, 8] },
  { name: 'middle', indices: [9, 10, 11, 12] },
  { name: 'ring', indices: [13, 14, 15, 16] },
  { name: 'pinky', indices: [17, 18, 19, 20] },
];

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function distAspect(a, b, aspect) {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

function dist3D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

function bandScore(val, minOk, idealLow, idealHigh, maxOk) {
  if (val < minOk || val > maxOk) return 0;
  if (val >= idealLow && val <= idealHigh) return 1;
  if (val < idealLow) return (val - minOk) / Math.max(idealLow - minOk, 1e-6);
  return (maxOk - val) / Math.max(maxOk - idealHigh, 1e-6);
}

function computePalmTriangleCoherence(metricLm, distFn, use3D) {
  const v1x = metricLm[5].x - metricLm[0].x;
  const v1y = metricLm[5].y - metricLm[0].y;
  const v1z = use3D ? (metricLm[5].z ?? 0) - (metricLm[0].z ?? 0) : 0;

  const v2x = metricLm[17].x - metricLm[0].x;
  const v2y = metricLm[17].y - metricLm[0].y;
  const v2z = use3D ? (metricLm[17].z ?? 0) - (metricLm[0].z ?? 0) : 0;

  const cx = v1y * v2z - v1z * v2y;
  const cy = v1z * v2x - v1x * v2z;
  const cz = v1x * v2y - v1y * v2x;
  const crossMag = Math.hypot(cx, cy, cz);

  const l1 = use3D ? distFn(metricLm[0], metricLm[5]) : Math.hypot(v1x, v1y);
  const l2 = use3D ? distFn(metricLm[0], metricLm[17]) : Math.hypot(v2x, v2y);
  const denom = Math.max(l1 * l2, 1e-6);
  const sinTheta = crossMag / denom;
  return clamp01((sinTheta - 0.08) / 0.25);
}

function computeJointAngleScore(metricLm, use3D) {
  let sharpInversions = 0;
  for (let f = 1; f < FINGER_CHAINS.length; f++) {
    const [mcp, pip, dip] = FINGER_CHAINS[f].indices;
    const ax = metricLm[pip].x - metricLm[mcp].x;
    const ay = metricLm[pip].y - metricLm[mcp].y;
    const az = use3D ? (metricLm[pip].z ?? 0) - (metricLm[mcp].z ?? 0) : 0;

    const bx = metricLm[dip].x - metricLm[pip].x;
    const by = metricLm[dip].y - metricLm[pip].y;
    const bz = use3D ? (metricLm[dip].z ?? 0) - (metricLm[pip].z ?? 0) : 0;

    const la = Math.hypot(ax, ay, az);
    const lb = Math.hypot(bx, by, bz);
    if (la < 1e-5 || lb < 1e-5) continue;

    const cosTheta = (ax * bx + ay * by + az * bz) / (la * lb);
    if (cosTheta < -0.78) {
      sharpInversions++;
    }
  }
  return clamp01(1 - sharpInversions * 0.25);
}

/**
 * Validates a 21-point hand candidate across 5 layers:
 *   L1: Model score
 *   L2: RGB / YCbCr skin chrominance + foreground contrast (with colored-LED soft-veto)
 *   L3: 3D/Aspect palm geometry & triangle coherence
 *   L4: 5-finger phalanx ratios + 3D joint-angle kinematics
 *   L5: Temporal frame continuity
 */
export function validateAndAnalyzeHand(hand, aspect = 16 / 9, options = {}) {
  const { isAlreadyTracked = false, useRgbFilter = true, temporalScore = 1.0 } =
    typeof options === 'boolean' ? { isAlreadyTracked: options } : options;

  const emptyLayers = { model: 0, rgb: 0, palm: 0, joints: 0, temporal: 0 };
  const lm = hand?.landmarks;
  if (!lm || lm.length < 21) {
    return {
      isRealHand: false,
      realScore: 0,
      layers: emptyLayers,
      rgbMetrics: null,
      fingerStates: null,
      extendedCount: 0,
      gesture: 'INVALID',
      reason: 'incomplete-landmarks',
    };
  }

  // L1: Model confidence
  const modelScore = clamp01(typeof hand.score === 'number' ? hand.score : 0.75);

  // L2: RGB / YCbCr skin chrominance + contrast filter
  const hasRgb = Boolean(useRgbFilter && hand.rgbMetrics);
  const rgbScore = hasRgb ? clamp01(hand.rgbMetrics.rgbScore) : 1.0;

  // L3: Palm geometry + 3D triangle coherence
  const screenPalmScale = distAspect(lm[0], lm[9], aspect);
  const minScale = isAlreadyTracked ? 0.04 : 0.05;
  if (screenPalmScale < minScale || screenPalmScale > 0.85) {
    return {
      isRealHand: false,
      realScore: 0,
      layers: { ...emptyLayers, model: modelScore, rgb: rgbScore },
      rgbMetrics: hand.rgbMetrics || null,
      fingerStates: null,
      extendedCount: 0,
      gesture: 'INVALID',
      reason: 'palm-scale-out-of-range',
    };
  }

  const use3D = Boolean(hand.worldLandmarks && hand.worldLandmarks.length >= 21);
  const metricLm = use3D ? hand.worldLandmarks : lm;
  const distFn = use3D ? dist3D : (a, b) => distAspect(a, b, aspect);

  const metricPalmScale = distFn(metricLm[0], metricLm[9]);
  if (metricPalmScale <= 1e-5) {
    return {
      isRealHand: false,
      realScore: 0,
      layers: { ...emptyLayers, model: modelScore, rgb: rgbScore },
      rgbMetrics: hand.rgbMetrics || null,
      fingerStates: null,
      extendedCount: 0,
      gesture: 'INVALID',
      reason: 'zero-palm-scale',
    };
  }

  const palmWidth = distFn(metricLm[5], metricLm[17]);
  const widthRatio = palmWidth / metricPalmScale;
  const scaleScore = bandScore(screenPalmScale, 0.05, 0.08, 0.62, 0.85);
  const aspectScore = bandScore(widthRatio, 0.14, 0.32, 1.15, 1.65);
  const triCoherence = computePalmTriangleCoherence(metricLm, distFn, use3D);
  const palmScore = Math.min(scaleScore, aspectScore) * (0.7 + 0.3 * triCoherence);

  // L4: Five-finger phalanx ratios + 3D joint-angle kinematics
  let chainPenalty = 0;
  let validChains = 0;
  for (let f = 0; f < FINGER_CHAINS.length; f++) {
    const idx = FINGER_CHAINS[f].indices;
    let totalLen = 0;
    let maxSeg = 0;
    for (let j = 0; j < idx.length - 1; j++) {
      const seg = distFn(metricLm[idx[j]], metricLm[idx[j + 1]]);
      totalLen += seg;
      if (seg > maxSeg) maxSeg = seg;
    }

    const maxSegRatio = maxSeg / metricPalmScale;
    const totalLenRatio = totalLen / metricPalmScale;
    if (maxSegRatio > 1.8) {
      chainPenalty += 1.2;
    } else if (maxSegRatio > 1.45) {
      chainPenalty += 0.35;
    } else if (totalLenRatio < 0.2 || totalLenRatio > 2.65) {
      chainPenalty += 0.25;
    } else {
      validChains++;
    }
  }

  const boneScore = clamp01(validChains / 5 - chainPenalty * 0.5);
  const angleScore = computeJointAngleScore(metricLm, use3D);
  const jointScore = boneScore * (0.8 + 0.2 * angleScore);

  // L5: Temporal continuity score
  const tempScore = clamp01(temporalScore);

  // Weighted 5-layer fusion
  const realScore = hasRgb
    ? 0.3 * modelScore + 0.22 * rgbScore + 0.2 * palmScore + 0.18 * jointScore + 0.1 * tempScore
    : 0.38 * modelScore + 0.25 * palmScore + 0.25 * jointScore + 0.12 * tempScore;

  const layers = {
    model: modelScore,
    rgb: rgbScore,
    palm: palmScore,
    joints: jointScore,
    temporal: tempScore,
  };

  const minPalm = isAlreadyTracked ? 0.06 : 0.28;
  const minJoints = isAlreadyTracked ? 0.08 : 0.32;
  const minReal = isAlreadyTracked ? 0.16 : 0.42;

  // Soft-veto for RGB filter on unconfirmed births: skip when backlit dark/overexposed so real moving hands aren't blocked
  const meanRgb = hand.rgbMetrics?.meanRgb;
  const meanLuma = meanRgb ? 0.299 * meanRgb[0] + 0.587 * meanRgb[1] + 0.114 * meanRgb[2] : 128;
  const nonRgbStrength = (modelScore + palmScore + jointScore) / 3;
  const rgbVeto =
    hasRgb &&
    !isAlreadyTracked &&
    rgbScore < 0.22 &&
    nonRgbStrength < 0.8 &&
    meanLuma > 38 &&
    meanLuma < 236;

  if (palmScore < minPalm || jointScore < minJoints || realScore < minReal || rgbVeto) {
    let reason = 'low-score';
    if (rgbVeto) reason = 'rgb-non-skin';
    else if (palmScore < minPalm) reason = 'palm-aspect';
    else if (jointScore < minJoints) reason = 'finger-proportion';

    return {
      isRealHand: false,
      realScore,
      layers,
      rgbMetrics: hand.rgbMetrics || null,
      fingerStates: null,
      extendedCount: 0,
      gesture: 'REJECTED',
      reason,
    };
  }

  const { fingerStates, extendedCount, gesture } = classifyGesture(
    use3D ? hand.worldLandmarks : null,
    lm,
    aspect,
    screenPalmScale
  );

  return {
    isRealHand: true,
    realScore,
    layers,
    rgbMetrics: hand.rgbMetrics || null,
    fingerStates,
    extendedCount,
    gesture,
    reason: 'ok',
  };
}
