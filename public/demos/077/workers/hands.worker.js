let detector = null;
let running = false;
let lastTs = 0;

self.onmessage = async (ev) => {
  const { type, readable, options } = ev.data || {};
  if (type === "dispose") {
    running = false;
    try { detector?.close?.(); } catch {}
    detector = null;
    return;
  }
  if (type !== "init") return;

  const WASM_BASE = self.location.origin + "/mediapipe/wasm";
  const MODEL_PATH = self.location.origin + "/mediapipe/models/hand_landmarker.task";
  self.importScripts(self.location.origin + "/mediapipe/wasm/vision_bundle.js");
  const { FilesetResolver, HandLandmarker } = self.mediapipeVision;

  const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
  const numHands = Math.min(options?.numHands ?? 2, 2);
  const minDet = options?.minDet ?? 0.5;
  const minPres = options?.minPres ?? 0.5;
  const minTrk = options?.minTrk ?? 0.5;

  try {
    detector = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands,
      minHandDetectionConfidence: minDet,
      minHandPresenceConfidence: minPres,
      minTrackingConfidence: minTrk,
    });
  } catch {
    detector = await HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: "CPU" },
      runningMode: "VIDEO",
      numHands,
      minHandDetectionConfidence: minDet,
      minHandPresenceConfidence: minPres,
      minTrackingConfidence: minTrk,
    });
  }

  running = true;
  const MIN_DT_MS = 16;
  const reader = readable.getReader();

  for (;;) {
    const { value: frame, done } = await reader.read();
    if (done || !running) break;

    try {
      const tsMs = typeof frame.timestamp === "number" ? Math.max(0, frame.timestamp / 1000) : performance.now();
      if (tsMs - lastTs < MIN_DT_MS) continue;
      lastTs = tsMs;

      const fw = frame.displayWidth || frame.codedWidth || 0;
      const fh = frame.displayHeight || frame.codedHeight || 0;

      let res = null;
      try {
        res = detector.detectForVideo(frame, tsMs);
      } catch {
        const bmp = await createImageBitmap(frame, { resizeWidth: 640, resizeHeight: 360, resizeQuality: "low" });
        try {
          res = detector.detectForVideo(bmp, tsMs);
        } finally {
          bmp.close?.();
        }
      }

      const tips = [];
      if (res?.landmarks?.length) {
        for (let i = 0; i < res.landmarks.length; i++) {
          const lm = res.landmarks[i];
          if (!lm) continue;
          const idx = lm[8];
          const th = lm[4];
          const mid = lm[12];
          if (!idx || !th) continue;
          const hand = res.handedness?.[i]?.[0]?.categoryName ?? null;
          tips.push({
            id: i,
            idx: { x: idx.x, y: idx.y, z: idx.z ?? 0 },
            th: { x: th.x, y: th.y, z: th.z ?? 0 },
            mid: mid ? { x: mid.x, y: mid.y, z: mid.z ?? 0 } : null,
            handedness: hand,
          });
        }
      }

      postMessage({ type: "tips", tips, nowMs: tsMs, hasHand: tips.length > 0, fw, fh });
    } finally {
      frame.close();
    }
  }
};