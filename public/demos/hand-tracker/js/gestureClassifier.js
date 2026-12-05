const FINGER_TRIPLES = [
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
];

function distVec(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
}

function dotVec(a, b) {
  return a.x * b.x + a.y * b.y + (a.z ?? 0) * (b.z ?? 0);
}

function subVec(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: (a.z ?? 0) - (b.z ?? 0) };
}

export function angleDeg(a, b, c) {
  const u = subVec(a, b);
  const v = subVec(c, b);
  const norm = Math.hypot(u.x, u.y, u.z) * Math.hypot(v.x, v.y, v.z);
  if (norm < 1e-10) return 0;
  const cos = Math.min(1, Math.max(-1, dotVec(u, v) / norm));
  return (Math.acos(cos) * 180) / Math.PI;
}

function toAspect2D(normLandmarks, aspect) {
  const pts = new Array(21);
  for (let i = 0; i < 21; i++) {
    pts[i] = { x: normLandmarks[i].x * aspect, y: normLandmarks[i].y, z: 0 };
  }
  return pts;
}

function frontFacingPeace(p) {
  const palm = subVec(p[9], p[0]);
  const length = Math.hypot(palm.x, palm.y);
  if (length < 1e-6) return false;
  const width = distVec(p[5], p[17]) / length;
  if (width <= 0.45 || width >= 1.8) return false;
  const axis = { x: palm.x / length, y: palm.y / length, z: 0 };

  const extended = [];
  const tucked = [];
  for (let i = 0; i < FINGER_TRIPLES.length; i++) {
    const [mcp, pip, dip, tip] = FINGER_TRIPLES[i];
    const axialTip = dotVec(subVec(p[tip], p[mcp]), axis) / length;
    const axialPip = dotVec(subVec(p[pip], p[mcp]), axis) / length;
    const chain = distVec(p[mcp], p[pip]) + distVec(p[pip], p[dip]) + distVec(p[dip], p[tip]);
    const straightness = distVec(p[tip], p[mcp]) / Math.max(chain, 1e-6);
    extended.push(axialTip > 0.65 && axialPip > 0.2 && straightness > 0.8);
    const foldedTowardWrist = axialTip < -0.15 && axialTip < axialPip - 0.15;
    tucked.push(axialTip < 0.4 && (straightness < 0.75 || angleDeg(p[mcp], p[pip], p[tip]) < 125 || foldedTowardWrist));
  }

  const separation = distVec(p[8], p[12]) / length;
  return Boolean(extended[0] && extended[1] && tucked[2] && tucked[3] && separation > 0.3);
}

function okShape(points) {
  const palm = subVec(points[9], points[0]);
  const scale = Math.hypot(palm.x, palm.y, palm.z);
  if (scale < 1e-6) return false;
  const axis = { x: palm.x / scale, y: palm.y / scale, z: palm.z / scale };

  const indexChain = distVec(points[5], points[6]) + distVec(points[6], points[7]) + distVec(points[7], points[8]);
  const indexRatio = distVec(points[8], points[5]) / Math.max(indexChain, 1e-6);
  if (indexRatio >= 0.9 || angleDeg(points[5], points[6], points[8]) >= 165) {
    return false;
  }

  for (let i = 1; i < FINGER_TRIPLES.length; i++) {
    const [mcp, pip, dip, tip] = FINGER_TRIPLES[i];
    const chain = distVec(points[mcp], points[pip]) + distVec(points[pip], points[dip]) + distVec(points[dip], points[tip]);
    const reach = distVec(points[tip], points[mcp]) / Math.max(chain, 1e-6);
    const raised = dotVec(subVec(points[tip], points[mcp]), axis) / scale;
    if (reach < 0.6 || raised < 0.35 || angleDeg(points[mcp], points[pip], points[tip]) < 110) {
      return false;
    }
  }
  return true;
}

function visibleOpenPalm(p) {
  const scale = distVec(p[9], p[0]);
  if (scale < 1e-6) return false;
  for (let i = 0; i < FINGER_TRIPLES.length; i++) {
    const [mcp, pip, , tip] = FINGER_TRIPLES[i];
    const reach = distVec(p[tip], p[0]) / Math.max(distVec(p[pip], p[0]), 1e-6);
    if (angleDeg(p[mcp], p[pip], p[tip]) < 155 || reach < 1.12) {
      return false;
    }
  }
  return Boolean(
    angleDeg(p[2], p[3], p[4]) > 140 &&
      distVec(p[4], p[5]) / scale > 0.35 &&
      distVec(p[4], p[8]) / scale > 0.5
  );
}

function isOkSign(metricPts, imagePts) {
  const scale = distVec(metricPts[9], metricPts[0]);
  if (scale < 1e-6) return false;
  const gap = distVec(metricPts[4], metricPts[8]) / scale;
  if (gap < 0.35 && okShape(metricPts)) {
    return true;
  }
  if (!imagePts || gap > 1.0) return false;
  const imgScale = distVec(imagePts[9], imagePts[0]);
  if (imgScale < 1e-6) return false;

  const loopIdx = [2, 3, 4, 8, 7, 6, 5];
  const loop = loopIdx.map((idx) => ({
    x: (imagePts[idx].x - imagePts[0].x) / imgScale,
    y: (imagePts[idx].y - imagePts[0].y) / imgScale,
  }));
  let cross1 = 0;
  let cross2 = 0;
  for (let i = 0; i < loop.length; i++) {
    const prev = loop[(i - 1 + loop.length) % loop.length];
    cross1 += loop[i].x * prev.y;
    cross2 += loop[i].y * prev.x;
  }
  const loopArea = Math.abs(cross1 - cross2) * 0.5;
  return Boolean(loopArea > 0.06 && distVec(imagePts[4], imagePts[8]) / imgScale < 0.25 && okShape(imagePts));
}

/**
 * Classifies static poses using chrisoh.zip's 3D + 2D geometric rules with
 * finger-count/pinch fallback so HUD badges stay meaningful across all poses.
 */
export function classifyGesture(worldLandmarks, normLandmarks, aspect = 16 / 9, screenPalmScale = 0) {
  const imagePts = toAspect2D(normLandmarks, aspect);
  const metricPts = worldLandmarks && worldLandmarks.length >= 21 ? worldLandmarks : imagePts;
  const scale = distVec(metricPts[0], metricPts[9]);
  if (scale < 1e-6) {
    return { fingerStates: null, extendedCount: 0, gesture: '' };
  }

  const extended = [];
  const folded = [];
  for (let i = 0; i < FINGER_TRIPLES.length; i++) {
    const [mcp, pip, , tip] = FINGER_TRIPLES[i];
    const bend = angleDeg(metricPts[mcp], metricPts[pip], metricPts[tip]);
    const reach = distVec(metricPts[tip], metricPts[0]) / Math.max(distVec(metricPts[pip], metricPts[0]), 1e-6);
    extended.push(bend > 155 && reach > 1.12);
    folded.push(bend < 120 && reach < 1.1);
  }

  const thumbStraight = angleDeg(metricPts[2], metricPts[3], metricPts[4]) > 150;
  const thumbSpread = distVec(metricPts[4], metricPts[5]) / scale > 0.55;
  const thumbTucked = distVec(metricPts[4], metricPts[9]) / scale < 0.85;
  const thumbOut = thumbStraight && distVec(metricPts[4], metricPts[5]) / scale > 0.5;

  const fingerStates = {
    thumb: thumbOut || thumbSpread,
    index: extended[0],
    middle: extended[1],
    ring: extended[2],
    pinky: extended[3],
  };

  let extendedCount = 0;
  if (fingerStates.thumb) extendedCount++;
  if (fingerStates.index) extendedCount++;
  if (fingerStates.middle) extendedCount++;
  if (fingerStates.ring) extendedCount++;
  if (fingerStates.pinky) extendedCount++;

  let gesture = '';
  const sep = distVec(metricPts[8], metricPts[12]) / scale;
  const pinchDist =
    screenPalmScale > 1e-6 ? distVec(imagePts[4], imagePts[8]) / screenPalmScale : distVec(metricPts[4], metricPts[8]) / scale;

  if (isOkSign(metricPts, imagePts)) {
    gesture = 'OK sign';
  } else if ((extended.every(Boolean) && thumbStraight && thumbSpread) || visibleOpenPalm(imagePts)) {
    gesture = 'Open palm';
  } else if (folded.every(Boolean) && thumbTucked && !thumbOut) {
    gesture = 'Closed fist';
  } else if ((extended[0] && extended[1] && folded[2] && folded[3] && sep > 0.35) || frontFacingPeace(imagePts)) {
    gesture = 'Peace sign';
  } else if (pinchDist < 0.36 && extendedCount <= 3) {
    gesture = 'Pinch';
  } else if (extendedCount === 1 && fingerStates.index) {
    gesture = 'Point (1)';
  } else if (extendedCount > 0) {
    gesture = `${extendedCount} fingers`;
  }

  return { fingerStates, extendedCount, gesture };
}

/**
 * Hysteresis latch from chrisoh.zip/hand-tracking-model:
 * prevents gesture badge text from flickering frame-to-frame.
 */
export class GestureLatch {
  constructor(confirmMs = 160, releaseMs = 350) {
    this.confirmMs = confirmMs;
    this.releaseMs = releaseMs;
    this.reset();
  }

  reset() {
    this.label = '';
    this.candidate = '';
    this.candidateSinceMs = 0;
    this.lastSupportedMs = 0;
  }

  update(candidate, nowMs) {
    const next = candidate || '';
    if (next !== this.candidate) {
      this.candidate = next;
      this.candidateSinceMs = nowMs;
    }
    if (next && next === this.label) {
      this.lastSupportedMs = nowMs;
    }
    if (next && nowMs - this.candidateSinceMs >= this.confirmMs) {
      this.label = next;
      this.lastSupportedMs = nowMs;
    }
    if (this.lastSupportedMs > 0 && nowMs - this.lastSupportedMs > this.releaseMs) {
      this.label = '';
    }
    return this.label;
  }
}
