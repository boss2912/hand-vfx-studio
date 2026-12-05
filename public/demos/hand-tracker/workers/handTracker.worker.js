(function patchWorkerWebGLContext() {
  if (typeof OffscreenCanvas === 'undefined' || typeof OffscreenCanvas.prototype.getContext !== 'function') {
    return;
  }
  const orig = OffscreenCanvas.prototype.getContext;
  OffscreenCanvas.prototype.getContext = function (type, attrs) {
    if (type === 'webgl2' || type === 'webgl') {
      return orig.call(this, type, Object.assign({ powerPreference: 'high-performance' }, attrs || {}));
    }
    return orig.call(this, type, attrs);
  };
})();

let detector = null;
let visionResolver = null;
let HandLandmarkerClass = null;
let running = false;
let paused = false;
let recreating = false;
let activeDelegate = 'GPU';
let lastTs = 0;

const MODEL_PATH_REL = '/mediapipe/models/hand_landmarker.task';

async function createHandDetector(preferredDelegate, configOpts) {
  const modelPath = self.location.origin + MODEL_PATH_REL;
  const req = preferredDelegate === 'CPU' ? 'CPU' : 'GPU';
  try {
    detector = await HandLandmarkerClass.createFromOptions(visionResolver, {
      baseOptions: { modelAssetPath: modelPath, delegate: req },
      runningMode: 'VIDEO',
      ...configOpts,
    });
    activeDelegate = req;
  } catch {
    const fallback = req === 'GPU' ? 'CPU' : 'GPU';
    detector = await HandLandmarkerClass.createFromOptions(visionResolver, {
      baseOptions: { modelAssetPath: modelPath, delegate: fallback },
      runningMode: 'VIDEO',
      ...configOpts,
    });
    activeDelegate = fallback;
  }
}

let lightBoost = 1.0;
let useRgbFilter = true;
let inputMaxWidth = 320;
let pendingOptions = null;
let appliedDetOpts = null;
let lastNormalInferMs = 0;
let ignoreNextInferSpike = false;

let rgbCache = [];
let lastRgbSampleMs = 0;
let lastDetectedCount = 0;
const RGB_SAMPLE_INTERVAL_MS = 180;

let offCanvas = null;
let offCtx = null;
let roiCanvas = null;
let roiCtx = null;

let activeReader = null;
let latestFrame = null;
let wakeProcess = null;

const ROI_SAMPLE_INDICES = [0, 1, 2, 5, 6, 9, 10, 13, 14, 17, 18];

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function signalProcess() {
  if (wakeProcess) {
    const fn = wakeProcess;
    wakeProcess = null;
    fn();
  }
}

function ensurePreprocessCanvas(fw, fh) {
  const scale = fw > inputMaxWidth ? inputMaxWidth / fw : 1;
  const tw = Math.max(2, Math.round(fw * scale));
  const th = Math.max(2, Math.round(fh * scale));

  if (!offCanvas || offCanvas.width !== tw || offCanvas.height !== th) {
    offCanvas = new OffscreenCanvas(tw, th);
    offCtx = offCanvas.getContext('2d', { alpha: false });
  }
  return offCtx ? { canvas: offCanvas, ctx: offCtx, tw, th } : null;
}

function ensureRoiCanvas() {
  if (typeof OffscreenCanvas === 'undefined') return null;
  if (!roiCanvas) {
    roiCanvas = new OffscreenCanvas(16, 16);
    roiCtx = roiCanvas.getContext('2d', { willReadFrequently: true, alpha: false });
  }
  return roiCtx;
}

function analyzeHandRgb(sourceCanvas, lm) {
  const ctx = ensureRoiCanvas();
  if (!ctx || !sourceCanvas) return null;

  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  if (!sw || !sh) return null;

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (let i = 0; i < 21; i++) {
    const p = lm[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const pad = Math.max(0.03, Math.max(maxX - minX, maxY - minY) * 0.15);
  const x0 = clamp(minX - pad, 0, 0.96);
  const y0 = clamp(minY - pad, 0, 0.96);
  const x1 = clamp(maxX + pad, x0 + 0.04, 1);
  const y1 = clamp(maxY + pad, y0 + 0.04, 1);
  const spanX = Math.max(x1 - x0, 0.04);
  const spanY = Math.max(y1 - y0, 0.04);

  const sx = x0 * sw;
  const sy = y0 * sh;
  const cw = Math.max(2, spanX * sw);
  const ch = Math.max(2, spanY * sh);

  ctx.drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, 16, 16);
  const data = ctx.getImageData(0, 0, 16, 16).data;

  // Include palm center alongside interior skeleton joints
  const samples = new Array(ROI_SAMPLE_INDICES.length + 1);
  for (let i = 0; i < ROI_SAMPLE_INDICES.length; i++) {
    samples[i] = lm[ROI_SAMPLE_INDICES[i]];
  }
  samples[ROI_SAMPLE_INDICES.length] = {
    x: (lm[0].x + lm[5].x + lm[9].x + lm[17].x) * 0.25,
    y: (lm[0].y + lm[5].y + lm[9].y + lm[17].y) * 0.25,
  };

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let rgbHits = 0;
  let ycbcrHits = 0;

  for (let i = 0; i < samples.length; i++) {
    const p = samples[i];
    const ix = clamp(Math.round(((p.x - x0) / spanX) * 15), 0, 15);
    const iy = clamp(Math.round(((p.y - y0) / spanY) * 15), 0, 15);
    const off = (iy * 16 + ix) * 4;
    const r = data[off];
    const g = data[off + 1];
    const b = data[off + 2];

    sumR += r;
    sumG += g;
    sumB += b;

    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (r > 60 && g > 30 && b > 15 && r > g && r > b && r - g > 8 && maxC - minC > 12) {
      rgbHits++;
    }

    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (cb >= 75 && cb <= 130 && cr >= 130 && cr <= 178) {
      ycbcrHits++;
    }
  }

  const n = samples.length;
  const meanR = sumR / n;
  const meanG = sumG / n;
  const meanB = sumB / n;

  const corners = [0, 15 * 4, 15 * 16 * 4, (15 * 16 + 15) * 4];
  let cornerDistSum = 0;
  for (let c = 0; c < corners.length; c++) {
    const off = corners[c];
    cornerDistSum += Math.hypot(data[off] - meanR, data[off + 1] - meanG, data[off + 2] - meanB);
  }
  const fgContrast = clamp(cornerDistSum / (corners.length * 75), 0, 1);
  const rgbSkinRatio = rgbHits / n;
  const ycbcrRatio = ycbcrHits / n;
  const rgbScore = clamp(0.45 * ycbcrRatio + 0.35 * rgbSkinRatio + 0.2 * fgContrast, 0, 1);

  return {
    meanRgb: [Math.round(meanR), Math.round(meanG), Math.round(meanB)],
    rgbSkinRatio,
    ycbcrRatio,
    fgContrast,
    rgbScore,
  };
}

function extractHands(res, prepCanvas, nowMs) {
  const hands = [];
  const count = res?.landmarks?.length || 0;
  if (!count) {
    rgbCache = [];
    lastDetectedCount = 0;
    return hands;
  }

  const shouldSampleRgb =
    useRgbFilter &&
    Boolean(prepCanvas) &&
    (nowMs - lastRgbSampleMs >= RGB_SAMPLE_INTERVAL_MS || count !== lastDetectedCount);

  if (count !== lastDetectedCount) {
    rgbCache = new Array(count);
  }

  let sampledThisFrame = false;
  for (let i = 0; i < count; i++) {
    const lm = res.landmarks[i];
    if (!lm || lm.length < 21) continue;

    const category = res.handedness?.[i]?.[0];
    const handedness = category?.categoryName ?? null;
    const score = typeof category?.score === 'number' ? category.score : 0.85;

    const points = new Array(21);
    for (let k = 0; k < 21; k++) {
      points[k] = {
        x: lm[k].x,
        y: lm[k].y,
        z: lm[k].z ?? 0,
      };
    }

    const world = res.worldLandmarks?.[i];
    let rgbMetrics = null;
    if (useRgbFilter && prepCanvas) {
      if (shouldSampleRgb || !rgbCache[i]) {
        rgbCache[i] = analyzeHandRgb(prepCanvas, points);
        sampledThisFrame = true;
      }
      rgbMetrics = rgbCache[i] || null;
    }

    hands.push({
      handedness,
      score,
      landmarks: points,
      worldLandmarks: world && world.length >= 21 ? world : null,
      rgbMetrics,
    });
  }

  if (sampledThisFrame) {
    lastRgbSampleMs = nowMs;
  }
  lastDetectedCount = count;
  return hands;
}

async function detectFrameSource(source, fw, fh, safeTs) {
  if (typeof OffscreenCanvas !== 'undefined' && fw > 0 && fh > 0) {
    const prep = ensurePreprocessCanvas(fw, fh);
    if (prep) {
      if (lightBoost > 1.02) {
        const contrast = 1 + (lightBoost - 1) * 0.45;
        prep.ctx.filter = `brightness(${lightBoost.toFixed(2)}) contrast(${contrast.toFixed(2)})`;
      } else {
        prep.ctx.filter = 'none';
      }
      prep.ctx.drawImage(source, 0, 0, prep.tw, prep.th);
      prep.ctx.filter = 'none';
      const res = detector.detectForVideo(prep.canvas, safeTs);
      return { res, prepCanvas: prep.canvas };
    }
  }

  try {
    return { res: detector.detectForVideo(source, safeTs), prepCanvas: null };
  } catch {
    const fallbackH = Math.max(2, Math.round((inputMaxWidth * 9) / 16));
    const bmp = await createImageBitmap(source, {
      resizeWidth: inputMaxWidth,
      resizeHeight: fallbackH,
      resizeQuality: 'low',
    });
    try {
      return { res: detector.detectForVideo(bmp, safeTs), prepCanvas: null };
    } finally {
      bmp.close?.();
    }
  }
}

async function readLoop(reader) {
  for (;;) {
    let chunk;
    try {
      chunk = await reader.read();
    } catch {
      signalProcess();
      break;
    }

    const { value: frame, done } = chunk;
    if (done || !running) {
      frame?.close?.();
      signalProcess();
      break;
    }

    if (paused || recreating) {
      frame.close();
      continue;
    }

    if (latestFrame) {
      latestFrame.close();
    }
    latestFrame = frame;
    signalProcess();
  }
}

async function processLoop() {
  while (running) {
    if (!latestFrame || paused || recreating || !detector) {
      await new Promise((resolve) => {
        wakeProcess = resolve;
      });
      continue;
    }

    const frame = latestFrame;
    latestFrame = null;

    try {
      if (pendingOptions) {
        const optsToApply = pendingOptions;
        pendingOptions = null;
        try {
          await detector.setOptions(optsToApply);
          appliedDetOpts = Object.assign(appliedDetOpts || {}, optsToApply);
          ignoreNextInferSpike = true;
        } catch {
          // ignore unsupported dynamic option
        }
      }

      const rawTs =
        typeof frame.timestamp === 'number' ? Math.max(0, frame.timestamp / 1000) : performance.now();
      const safeTs = Math.max(rawTs, lastTs + 1);
      lastTs = safeTs;

      const fw = frame.displayWidth || frame.codedWidth || 0;
      const fh = frame.displayHeight || frame.codedHeight || 0;
      const t0 = performance.now();
      const { res, prepCanvas } = await detectFrameSource(frame, fw, fh, safeTs);
      const hands = extractHands(res, prepCanvas, t0);
      const rawInferMs = performance.now() - t0;
      let inferMs = rawInferMs;
      if (ignoreNextInferSpike) {
        ignoreNextInferSpike = false;
        inferMs = lastNormalInferMs || Math.min(rawInferMs, 45);
      } else {
        lastNormalInferMs = rawInferMs;
      }

      let syncedFrame = null;
      try {
        if (typeof frame.clone === 'function') {
          syncedFrame = frame.clone();
        }
      } catch {
        syncedFrame = null;
      }

      postMessage(
        {
          type: 'hands',
          hands,
          syncedFrame,
          nowMs: safeTs,
          inferMs,
          fw,
          fh,
        },
        syncedFrame ? [syncedFrame] : []
      );
    } finally {
      frame.close();
    }
  }
}

self.onmessage = async (ev) => {
  const data = ev.data || {};
  const { type } = data;

  if (type === 'dispose') {
    running = false;
    if (latestFrame) {
      latestFrame.close();
      latestFrame = null;
    }
    signalProcess();
    try {
      await activeReader?.cancel?.();
    } catch {
      // ignore stream cancel race
    }
    activeReader = null;
    try {
      detector?.close?.();
    } catch {
      // ignore close errors during teardown
    }
    detector = null;
    return;
  }

  if (type === 'pause') {
    paused = Boolean(data.paused);
    if (paused && latestFrame) {
      latestFrame.close();
      latestFrame = null;
    }
    if (!paused) {
      signalProcess();
    }
    return;
  }

  if (type === 'set-delegate' && HandLandmarkerClass && visionResolver) {
    const req = data.delegate === 'CPU' ? 'CPU' : 'GPU';
    recreating = true;
    if (latestFrame) {
      latestFrame.close();
      latestFrame = null;
    }
    try {
      detector?.close?.();
    } catch {
      // ignore teardown errors
    }
    detector = null;
    rgbCache = [];
    lastDetectedCount = 0;
    ignoreNextInferSpike = true;
    await createHandDetector(req, appliedDetOpts || {
      numHands: 2,
      minHandDetectionConfidence: 0.35,
      minHandPresenceConfidence: 0.35,
      minTrackingConfidence: 0.2,
    });
    recreating = false;
    postMessage({ type: 'ready', delegate: activeDelegate, maxWidth: inputMaxWidth });
    signalProcess();
    return;
  }

  if (type === 'config') {
    if (typeof data.lightBoost === 'number') {
      lightBoost = Math.min(2.0, Math.max(1.0, data.lightBoost));
    }
    if (typeof data.useRgbFilter === 'boolean') {
      useRgbFilter = data.useRgbFilter;
      if (!useRgbFilter) {
        rgbCache = [];
      }
    }
    const nextOpts = {};
    let hasDetOpts = false;
    if (typeof data.numHands === 'number') {
      const nextNumHands = Math.min(Math.max(Math.round(data.numHands), 1), 2);
      if (!appliedDetOpts || appliedDetOpts.numHands !== nextNumHands) {
        nextOpts.numHands = nextNumHands;
        hasDetOpts = true;
      }
    }
    if (typeof data.minDet === 'number') {
      if (!appliedDetOpts || appliedDetOpts.minHandDetectionConfidence !== data.minDet) {
        nextOpts.minHandDetectionConfidence = data.minDet;
        hasDetOpts = true;
      }
    }
    if (typeof data.minPres === 'number') {
      if (!appliedDetOpts || appliedDetOpts.minHandPresenceConfidence !== data.minPres) {
        nextOpts.minHandPresenceConfidence = data.minPres;
        hasDetOpts = true;
      }
    }
    if (typeof data.minTrk === 'number') {
      if (!appliedDetOpts || appliedDetOpts.minTrackingConfidence !== data.minTrk) {
        nextOpts.minTrackingConfidence = data.minTrk;
        hasDetOpts = true;
      }
    }
    if (hasDetOpts) {
      pendingOptions = Object.assign(pendingOptions || {}, nextOpts);
    }
    return;
  }

  if (type === 'frame' && detector && running && data.bitmap) {
    const bmp = data.bitmap;
    if (paused || recreating) {
      bmp.close?.();
      return;
    }
    try {
      const safeTs = Math.max(data.tsMs || performance.now(), lastTs + 1);
      lastTs = safeTs;
      if (pendingOptions) {
        const optsToApply = pendingOptions;
        pendingOptions = null;
        try {
          await detector.setOptions(optsToApply);
          appliedDetOpts = Object.assign(appliedDetOpts || {}, optsToApply);
          ignoreNextInferSpike = true;
        } catch {
          // ignore unsupported dynamic option
        }
      }
      const t0 = performance.now();
      const fw = bmp.width || 0;
      const fh = bmp.height || 0;
      const { res, prepCanvas } = await detectFrameSource(bmp, fw, fh, safeTs);
      const hands = extractHands(res, prepCanvas, t0);
      const rawInferMs = performance.now() - t0;
      let inferMs = rawInferMs;
      if (ignoreNextInferSpike) {
        ignoreNextInferSpike = false;
        inferMs = lastNormalInferMs || Math.min(rawInferMs, 45);
      } else {
        lastNormalInferMs = rawInferMs;
      }
      postMessage({
        type: 'hands',
        hands,
        syncedFrame: null,
        nowMs: safeTs,
        inferMs,
        fw,
        fh,
      });
    } finally {
      bmp.close?.();
    }
    return;
  }

  if (type !== 'init') return;

  const options = data.options || {};
  const readable = data.readable || null;
  if (typeof options.lightBoost === 'number') {
    lightBoost = options.lightBoost;
  }
  if (typeof options.useRgbFilter === 'boolean') {
    useRgbFilter = options.useRgbFilter;
  }
  if (typeof options.maxWidth === 'number') {
    inputMaxWidth = Math.min(480, Math.max(256, Math.round(options.maxWidth)));
  }

  const WASM_BASE = self.location.origin + '/mediapipe/wasm';
  self.importScripts(self.location.origin + '/mediapipe/wasm/vision_bundle.js');
  const { FilesetResolver, HandLandmarker } = self.mediapipeVision;
  HandLandmarkerClass = HandLandmarker;

  visionResolver = await FilesetResolver.forVisionTasks(WASM_BASE);
  const baseConfig = {
    numHands: Math.min(options.numHands ?? 2, 2),
    minHandDetectionConfidence: options.minDet ?? 0.35,
    minHandPresenceConfidence: options.minPres ?? 0.35,
    minTrackingConfidence: options.minTrk ?? 0.2,
  };

  await createHandDetector(options.delegate || 'GPU', baseConfig);

  appliedDetOpts = {
    numHands: baseConfig.numHands,
    minHandDetectionConfidence: baseConfig.minHandDetectionConfidence,
    minHandPresenceConfidence: baseConfig.minHandPresenceConfidence,
    minTrackingConfidence: baseConfig.minTrackingConfidence,
  };
  running = true;
  postMessage({ type: 'ready', delegate: activeDelegate, maxWidth: inputMaxWidth });

  if (!readable) return;

  activeReader = readable.getReader();
  readLoop(activeReader);
  processLoop();
};
