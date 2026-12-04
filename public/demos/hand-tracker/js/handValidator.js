const FINGER_CHAINS = [
  { name: 'thumb', indices: [1, 2, 3, 4] },
  { name: 'index', indices: [5, 6, 7, 8] },
  { name: 'middle', indices: [9, 10, 11, 12] },
  { name: 'ring', indices: [13, 14, 15, 16] },
  { name: 'pinky', indices: [17, 18, 19, 20] },
];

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

function classifyFingerStates(lm, aspect, screenPalmScale) {
  const thumbExtended =
    distAspect(lm[4], lm[17], aspect) > distAspect(lm[3], lm[17], aspect) * 1.12;

  const states = {
    thumb: thumbExtended,
    index:
      distAspect(lm[8], lm[0], aspect) > distAspect(lm[6], lm[0], aspect) * 1.12 &&
      distAspect(lm[8], lm[5], aspect) > distAspect(lm[6], lm[5], aspect) * 1.08,
    middle:
      distAspect(lm[12], lm[0], aspect) > distAspect(lm[10], lm[0], aspect) * 1.12 &&
      distAspect(lm[12], lm[9], aspect) > distAspect(lm[10], lm[9], aspect) * 1.08,
    ring:
      distAspect(lm[16], lm[0], aspect) > distAspect(lm[14], lm[0], aspect) * 1.12 &&
      distAspect(lm[16], lm[13], aspect) > distAspect(lm[14], lm[13], aspect) * 1.08,
    pinky:
      distAspect(lm[20], lm[0], aspect) > distAspect(lm[18], lm[0], aspect) * 1.12 &&
      distAspect(lm[20], lm[17], aspect) > distAspect(lm[18], lm[17], aspect) * 1.08,
  };

  let extendedCount = 0;
  if (states.thumb) extendedCount++;
  if (states.index) extendedCount++;
  if (states.middle) extendedCount++;
  if (states.ring) extendedCount++;
  if (states.pinky) extendedCount++;

  const pinchDist = distAspect(lm[4], lm[8], aspect) / Math.max(screenPalmScale, 1e-6);
  let gesture;
  if (pinchDist < 0.36 && extendedCount <= 3) {
    gesture = 'PINCH';
  } else if (extendedCount === 0) {
    gesture = 'FIST (0)';
  } else if (extendedCount === 1 && states.index) {
    gesture = 'POINT (1)';
  } else if (extendedCount === 2 && states.index && states.middle && !states.ring && !states.pinky) {
    gesture = 'PEACE (2)';
  } else if (extendedCount === 5) {
    gesture = 'OPEN (5)';
  } else {
    gesture = `${extendedCount} FINGERS`;
  }

  return { fingerStates: states, extendedCount, gesture };
}

/**
 * Validates anatomical proportions of a 21-point hand using 3D worldLandmarks when available
 * (or aspect-corrected 2D fallback) with hysteresis for already-tracked hands.
 */
export function validateAndAnalyzeHand(hand, aspect = 16 / 9, isAlreadyTracked = false) {
  const lm = hand?.landmarks;
  if (!lm || lm.length < 21) {
    return {
      isRealHand: false,
      realScore: 0,
      anatomyScore: 0,
      fingerStates: null,
      extendedCount: 0,
      gesture: 'INVALID',
      reason: 'incomplete-landmarks',
    };
  }

  const screenPalmScale = distAspect(lm[0], lm[9], aspect);
  if (screenPalmScale < 0.03 || screenPalmScale > 0.85) {
    return {
      isRealHand: false,
      realScore: 0,
      anatomyScore: 0,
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
      anatomyScore: 0,
      fingerStates: null,
      extendedCount: 0,
      gesture: 'INVALID',
      reason: 'zero-palm-scale',
    };
  }

  const palmWidth = distFn(metricLm[5], metricLm[17]);
  const widthRatio = palmWidth / metricPalmScale;
  const scaleScore = bandScore(screenPalmScale, 0.03, 0.06, 0.62, 0.85);
  const aspectScore = bandScore(widthRatio, 0.14, 0.32, 1.15, 1.65);
  const palmScore = Math.min(scaleScore, aspectScore);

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

  const boneScore = Math.max(0, Math.min(1, validChains / 5 - chainPenalty * 0.5));
  const anatomyScore = 0.5 * palmScore + 0.5 * boneScore;
  const modelScore = typeof hand.score === 'number' ? hand.score : 0.75;
  const realScore = 0.45 * modelScore + 0.55 * anatomyScore;

  const minPalm = isAlreadyTracked ? 0.18 : 0.3;
  const minBone = isAlreadyTracked ? 0.22 : 0.35;
  const minReal = isAlreadyTracked ? 0.24 : 0.4;

  const isRealHand = palmScore >= minPalm && boneScore >= minBone && realScore >= minReal;
  if (!isRealHand) {
    return {
      isRealHand: false,
      realScore,
      anatomyScore,
      fingerStates: null,
      extendedCount: 0,
      gesture: 'REJECTED',
      reason: palmScore < minPalm ? 'palm-aspect' : 'finger-proportion',
    };
  }

  const { fingerStates, extendedCount, gesture } = classifyFingerStates(lm, aspect, screenPalmScale);

  return {
    isRealHand: true,
    realScore,
    anatomyScore,
    fingerStates,
    extendedCount,
    gesture,
    reason: 'ok',
  };
}
