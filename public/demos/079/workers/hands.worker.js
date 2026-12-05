const MAX_HANDS = 2;
const TIPS_FORMAT = 'nested';
const BRIDGE_CHANNEL = 'hand-vfx-bridge';
const BRIDGE_TIMEOUT_MS = 2000;

let detector = null;
let detectorPromise = null;
let running = false;
let lastTs = 0;
let bridgeChannel = null;
let lastBridgeMs = 0;
let activeReader = null;
let initOptions = {};

function formatBridgeTips(hands) {
  const tips = [];
  if (!Array.isArray(hands)) return tips;
  const limit = Math.min(hands.length, MAX_HANDS);
  for (let i = 0; i < limit; i++) {
    const h = hands[i];
    if (!h) continue;
    const idx = h.idx || h.landmarks?.[8];
    if (!idx) continue;
    const th = h.th || h.landmarks?.[4] || null;
    const mid = h.mid || h.landmarks?.[12] || null;
    if (TIPS_FORMAT === 'flat') {
      tips.push({
        id: i,
        x: idx.x,
        y: idx.y,
        z: idx.z ?? 0,
        th: th ? { x: th.x, y: th.y, z: th.z ?? 0 } : null,
        handedness: h.handedness ?? null,
      });
    } else if (th) {
      tips.push({
        id: i,
        idx: { x: idx.x, y: idx.y, z: idx.z ?? 0 },
        th: { x: th.x, y: th.y, z: th.z ?? 0 },
        mid: mid ? { x: mid.x, y: mid.y, z: mid.z ?? 0 } : null,
        handedness: h.handedness ?? null,
      });
    }
  }
  return tips;
}

function formatResultTips(res) {
  const tips = [];
  if (!res?.landmarks?.length) return tips;
  const limit = Math.min(res.landmarks.length, MAX_HANDS);
  for (let i = 0; i < limit; i++) {
    const lm = res.landmarks[i];
    if (!lm) continue;
    const idx = lm[8];
    const th = lm[4];
    const mid = lm[12];
    const hand = res.handedness?.[i]?.[0]?.categoryName ?? null;
    if (TIPS_FORMAT === 'flat') {
      if (!idx) continue;
      tips.push({
        id: i,
        x: idx.x,
        y: idx.y,
        z: idx.z ?? 0,
        th: th ? { x: th.x, y: th.y, z: th.z ?? 0 } : null,
        handedness: hand,
      });
    } else {
      if (!idx || !th) continue;
      tips.push({
        id: i,
        idx: { x: idx.x, y: idx.y, z: idx.z ?? 0 },
        th: { x: th.x, y: th.y, z: th.z ?? 0 },
        mid: mid ? { x: mid.x, y: mid.y, z: mid.z ?? 0 } : null,
        handedness: hand,
      });
    }
  }
  return tips;
}

async function ensureLocalDetector() {
  if (detector) return detector;
  if (detectorPromise) return detectorPromise;
  detectorPromise = (async () => {
    const WASM_BASE = self.location.origin + '/mediapipe/wasm';
    const MODEL_PATH = self.location.origin + '/mediapipe/models/hand_landmarker.task';
    if (!self.mediapipeVision) {
      self.importScripts(self.location.origin + '/mediapipe/wasm/vision_bundle.js');
    }
    const { FilesetResolver, HandLandmarker } = self.mediapipeVision;
    const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
    const numHands = MAX_HANDS === 1 ? 1 : Math.min(initOptions?.numHands ?? 2, 2);
    const minDet = initOptions?.minDet ?? 0.5;
    const minPres = initOptions?.minPres ?? 0.5;
    const minTrk = initOptions?.minTrk ?? 0.5;

    try {
      detector = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numHands,
        minHandDetectionConfidence: minDet,
        minHandPresenceConfidence: minPres,
        minTrackingConfidence: minTrk,
      });
    } catch {
      detector = await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numHands,
        minHandDetectionConfidence: minDet,
        minHandPresenceConfidence: minPres,
        minTrackingConfidence: minTrk,
      });
    }
    return detector;
  })();
  return detectorPromise;
}

self.onmessage = async (ev) => {
  const { type, readable, options } = ev.data || {};
  if (type === 'dispose') {
    running = false;
    try { bridgeChannel?.close?.(); } catch {}
    bridgeChannel = null;
    try { await activeReader?.cancel?.(); } catch {}
    activeReader = null;
    try { detector?.close?.(); } catch {}
    detector = null;
    return;
  }
  if (type !== 'init') return;

  initOptions = options || {};
  running = true;

  if (typeof BroadcastChannel !== 'undefined') {
    bridgeChannel = new BroadcastChannel(BRIDGE_CHANNEL);
    bridgeChannel.onmessage = (bev) => {
      const bmsg = bev.data;
      if (!bmsg || !running) return;
      if (bmsg.type === 'bridge-alive') {
        lastBridgeMs = performance.now();
        return;
      }
      if (bmsg.type === 'hand-frame') {
        lastBridgeMs = performance.now();
        const tips = formatBridgeTips(bmsg.hands);
        postMessage({
          type: 'tips',
          tips,
          nowMs: bmsg.ts || lastBridgeMs,
          hasHand: tips.length > 0,
          fw: bmsg.fw || 1280,
          fh: bmsg.fh || 720,
        });
      }
    };
    try {
      bridgeChannel.postMessage({ type: 'bridge-ping', ts: performance.now() });
    } catch {}
    await new Promise((r) => setTimeout(r, 180));
  }

  if (!readable) return;
  const MIN_DT_MS = 16;
  activeReader = readable.getReader();

  for (;;) {
    let chunk;
    try {
      chunk = await activeReader.read();
    } catch {
      break;
    }
    const { value: frame, done } = chunk;
    if (done || !running) {
      frame?.close?.();
      break;
    }

    try {
      const nowMs = performance.now();
      if (lastBridgeMs > 0 && nowMs - lastBridgeMs < BRIDGE_TIMEOUT_MS) {
        continue;
      }

      const tsMs = typeof frame.timestamp === 'number' ? Math.max(0, frame.timestamp / 1000) : nowMs;
      if (tsMs - lastTs < MIN_DT_MS) continue;
      lastTs = tsMs;

      const localDetector = await ensureLocalDetector();
      if (!running || !localDetector) continue;

      const fw = frame.displayWidth || frame.codedWidth || 0;
      const fh = frame.displayHeight || frame.codedHeight || 0;

      let res = null;
      try {
        res = localDetector.detectForVideo(frame, tsMs);
      } catch {
        const bmp = await createImageBitmap(frame, { resizeWidth: 640, resizeHeight: 360, resizeQuality: 'low' });
        try {
          res = localDetector.detectForVideo(bmp, tsMs);
        } finally {
          bmp.close?.();
        }
      }

      const tips = formatResultTips(res);
      postMessage({ type: 'tips', tips, nowMs: tsMs, hasHand: tips.length > 0, fw, fh });
    } finally {
      frame.close();
    }
  }
};