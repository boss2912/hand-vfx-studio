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
let running = false;
let activeDelegate = 'GPU';
let lastTs = 0;

let lightBoost = 1.0;
let pendingOptions = null;

let offCanvas = null;
let offCtx = null;

let activeReader = null;
let latestFrame = null;
let wakeProcess = null;

function signalProcess() {
  if (wakeProcess) {
    const fn = wakeProcess;
    wakeProcess = null;
    fn();
  }
}

function ensurePreprocessCanvas(fw, fh) {
  const maxW = 320;
  const scale = fw > maxW ? maxW / fw : 1;
  const tw = Math.max(2, Math.round(fw * scale));
  const th = Math.max(2, Math.round(fh * scale));

  if (!offCanvas || offCanvas.width !== tw || offCanvas.height !== th) {
    offCanvas = new OffscreenCanvas(tw, th);
    offCtx = offCanvas.getContext('2d', { alpha: false });
  }
  return offCtx ? { canvas: offCanvas, ctx: offCtx, tw, th } : null;
}

function extractHands(res) {
  const hands = [];
  if (!res?.landmarks?.length) return hands;

  for (let i = 0; i < res.landmarks.length; i++) {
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
    hands.push({
      handedness,
      score,
      landmarks: points,
      worldLandmarks: world && world.length >= 21 ? world : null,
    });
  }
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
      return detector.detectForVideo(prep.canvas, safeTs);
    }
  }

  try {
    return detector.detectForVideo(source, safeTs);
  } catch {
    const bmp = await createImageBitmap(source, { resizeWidth: 320, resizeHeight: 180, resizeQuality: 'low' });
    try {
      return detector.detectForVideo(bmp, safeTs);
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

    if (latestFrame) {
      latestFrame.close();
    }
    latestFrame = frame;
    signalProcess();
  }
}

async function processLoop() {
  while (running) {
    if (!latestFrame) {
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
      const res = await detectFrameSource(frame, fw, fh, safeTs);
      const inferMs = performance.now() - t0;

      postMessage({
        type: 'hands',
        hands: extractHands(res),
        nowMs: safeTs,
        inferMs,
        fw,
        fh,
      });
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

  if (type === 'config') {
    if (typeof data.lightBoost === 'number') {
      lightBoost = Math.min(2.0, Math.max(1.0, data.lightBoost));
    }
    const nextOpts = {};
    let hasDetOpts = false;
    if (typeof data.minDet === 'number') {
      nextOpts.minHandDetectionConfidence = data.minDet;
      hasDetOpts = true;
    }
    if (typeof data.minPres === 'number') {
      nextOpts.minHandPresenceConfidence = data.minPres;
      hasDetOpts = true;
    }
    if (typeof data.minTrk === 'number') {
      nextOpts.minTrackingConfidence = data.minTrk;
      hasDetOpts = true;
    }
    if (hasDetOpts) {
      pendingOptions = nextOpts;
    }
    return;
  }

  if (type === 'frame' && detector && running && data.bitmap) {
    const bmp = data.bitmap;
    try {
      const safeTs = Math.max(data.tsMs || performance.now(), lastTs + 1);
      lastTs = safeTs;
      if (pendingOptions) {
        const optsToApply = pendingOptions;
        pendingOptions = null;
        try {
          await detector.setOptions(optsToApply);
        } catch {
          // ignore unsupported dynamic option
        }
      }
      const t0 = performance.now();
      const fw = bmp.width || 0;
      const fh = bmp.height || 0;
      const res = await detectFrameSource(bmp, fw, fh, safeTs);
      const inferMs = performance.now() - t0;
      postMessage({
        type: 'hands',
        hands: extractHands(res),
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

  const WASM_BASE = self.location.origin + '/mediapipe/wasm';
  const MODEL_PATH = self.location.origin + '/mediapipe/models/hand_landmarker.task';
  self.importScripts(self.location.origin + '/mediapipe/wasm/vision_bundle.js');
  const { FilesetResolver, HandLandmarker } = self.mediapipeVision;

  const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
  const baseConfig = {
    runningMode: 'VIDEO',
    numHands: Math.min(options.numHands ?? 2, 2),
    minHandDetectionConfidence: options.minDet ?? 0.35,
    minHandPresenceConfidence: options.minPres ?? 0.35,
    minTrackingConfidence: options.minTrk ?? 0.30,
  };

  try {
    detector = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
      ...baseConfig,
    });
    activeDelegate = 'GPU';
  } catch {
    detector = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'CPU' },
      ...baseConfig,
    });
    activeDelegate = 'CPU';
  }

  running = true;
  postMessage({ type: 'ready', delegate: activeDelegate });

  if (!readable) return;

  activeReader = readable.getReader();
  readLoop(activeReader);
  processLoop();
};
