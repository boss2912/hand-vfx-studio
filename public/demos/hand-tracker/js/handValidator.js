const FINGER_CHAINS = [
  { name: 'thumb', indices: [1, 2, 3, 4] },
  { name: 'index', indices: [5, 6, 7, 8] },
  { name: 'middle', indices: [9, 10, 11, 12] },
  { name: 'ring', indices: [13, 14, 15, 16] },
  { name: 'pinky', indices: [17, 18, 19, 20] },
];

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function bandScore(val, minOk, idealLow, idealHigh, maxOk) {
  if (val < minOk || val > maxOk) return 0;
  if (val >= idealLow && val <= idealHigh) return 1;
  if (val < idealLow) return (val - minOk) / Math.max(idealLow - minOk, 1e-6);
  return (maxOk - val) / Math.max(maxOk - idealHigh, 1e-6);
}

function classifyFingerStates(lm, palmScale) {
  const thumbExtended = dist2D(lm[4], lm[17]) > dist2D(lm[3], lm[17]) * 1.12;

  const states = {
    thumb: thumbExtended,
    index: dist2D(lm[8], lm[0]) > dist2D(lm[6], lm[0]) * 1.12 && dist2D(lm[8], lm[5]) > dist2D(lm[6], lm[5]) * 1.08,
    middle: dist2D(lm[12], lm[0]) > dist2D(lm[10], lm[0]) * 1.12 && dist2D(lm[12], lm[9]) > dist2D(lm[10], lm[9]) * 1.08,
    ring: dist2D(lm[16], lm[0]) > dist2D(lm[14], lm[0]) * 1.12 && dist2D(lm[16], lm[13]) > dist2D(lm[14], lm[13]) * 1.08,
    pinky: dist2D(lm[20], lm[0]) > dist2D(lm[18], lm[0]) * 1.12 && dist2D(lm[20], lm[17]) > dist2D(lm[18], lm[17]) * 1.08,
  };

  let extendedCount = 0;
  if (states.thumb) extendedCount++;
  if (states.index) extendedCount++;
  if (states.middle) extendedCount++;
  if (states.ring) extendedCount++;
  if (states.pinky) extendedCount++;

  const pinchDist = dist2D(lm[4], lm[8]) / Math.max(palmScale, 1e-6);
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
 * Validates anatomical proportions of a 21-point MediaPipe hand candidate
 * to reject non-hand background hallucinations and extracts gesture states.
 */
export function validateAndAnalyzeHand(hand) {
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

  // 1. Palm scale & knuckle span
  const palmScale = dist2D(lm[0], lm[9]);
  const palmWidth = dist2D(lm[5], lm[17]);

  if (palmScale < 0.035 || palmScale > 0.75) {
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

  const widthRatio = palmWidth / palmScale;
  const scaleScore = bandScore(palmScale, 0.035, 0.07, 0.48, 0.75);
  const aspectScore = bandScore(widthRatio, 0.2, 0.42, 1.08, 1.42);
  const palmScore = Math.min(scaleScore, aspectScore);

  // 2. Five-finger phalanx proportion check
  let chainPenalty = 0;
  let validChains = 0;
  for (let f = 0; f < FINGER_CHAINS.length; f++) {
    const idx = FINGER_CHAINS[f].indices;
    let totalLen = 0;
    let maxSeg = 0;
    for (let j = 0; j < idx.length - 1; j++) {
      const seg = dist2D(lm[idx[j]], lm[idx[j + 1]]);
      totalLen += seg;
      if (seg > maxSeg) maxSeg = seg;
    }

    const maxSegRatio = maxSeg / palmScale;
    const totalLenRatio = totalLen / palmScale;
    if (maxSegRatio > 1.3) {
      chainPenalty += 0.35;
    } else if (totalLenRatio < 0.24 || totalLenRatio > 2.35) {
      chainPenalty += 0.25;
    } else {
      validChains++;
    }
  }

  const boneScore = Math.max(0, Math.min(1, validChains / 5 - chainPenalty * 0.5));
  const anatomyScore = 0.5 * palmScore + 0.5 * boneScore;
  const modelScore = typeof hand.score === 'number' ? hand.score : 0.75;
  const realScore = 0.45 * modelScore + 0.55 * anatomyScore;

  const isRealHand = palmScore >= 0.35 && boneScore >= 0.4 && realScore >= 0.42;
  if (!isRealHand) {
    return {
      isRealHand: false,
      realScore,
      anatomyScore,
      fingerStates: null,
      extendedCount: 0,
      gesture: 'REJECTED',
      reason: palmScore < 0.35 ? 'palm-aspect' : 'finger-proportion',
    };
  }

  const { fingerStates, extendedCount, gesture } = classifyFingerStates(lm, palmScale);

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
