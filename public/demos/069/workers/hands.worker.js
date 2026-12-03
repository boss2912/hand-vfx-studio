// /public/workers/hands.worker.js （classic：type指定なしで起動）
let detector = null,
  running = false;

// ★ 30fps スロットル用
let lastTs = 0;
const MIN_DT_MS = 33; // 約30fps相当
// const MIN_DT_MS = 16; // 約30fps相当

self.onmessage = async (ev) => {
  const { type, baseURL = "/", readable, options } = ev.data || {};
  if (type !== "init") return;

  const BASE = baseURL.endsWith("/") ? baseURL : baseURL + "/";

  // esbuild で作った IIFE を読み込む（グローバルに mediapipeVision が生える）
  self.importScripts(self.location.origin + "/mediapipe/wasm/vision_bundle.js");
  const { FilesetResolver, HandLandmarker } = self.mediapipeVision;

  const WASM_BASE = self.location.origin + "/mediapipe/wasm";
  const MODEL_PATH = self.location.origin + "/mediapipe/models/hand_landmarker.task";

  const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
  detector = await HandLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL_PATH },
    runningMode: "VIDEO",
    numHands: options?.numHands ?? 4,
    minHandDetectionConfidence: options?.minDet ?? 0.5,
    minHandPresenceConfidence: options?.minPres ?? 0.5,
    minTrackingConfidence: options?.minTrk ?? 0.5,
  });

  running = true;
  const reader = readable.getReader();
  for (;;) {
    const { value: frame, done } = await reader.read();
    if (done || !running) break;

    try {
      const tsMs =
        typeof frame.timestamp === "number"
          ? Math.max(0, frame.timestamp / 1000) // µs → ms
          : performance.now();

      // ★ スロットル（33ms未満ならスキップして frame を閉じる）
      if (tsMs - lastTs < MIN_DT_MS) {
        frame.close();
        continue;
      }
      lastTs = tsMs;

      const bmp = await createImageBitmap(frame);
      const res = detector.detectForVideo(bmp, tsMs);

      const tips = [];
      if (res?.landmarks?.length) {
        for (let i = 0; i < res.landmarks.length; i++) {
          const lm = res.landmarks[i];
          if (!lm?.[8]) continue;
          const t = lm[8];
          const hand = res.handedness?.[i]?.[0]?.categoryName ?? null;
          const th = lm[4]; tips.push({ id: i, x: t.x, y: t.y, z: t.z ?? 0, th: th ? { x: th.x, y: th.y, z: th.z ?? 0 } : null, handedness: hand });
        }
      }

      postMessage({ type: "tips", tips, nowMs: tsMs });
      bmp.close?.();
    } finally {
      frame.close();
    }
  }
};

// // /public/workers/hands.worker.js （classic：type指定なしで起動）
// let detector = null, running = false;

// self.onmessage = async (ev) => {
//   const { type, baseURL = "/", readable, options } = ev.data || {};
//   if (type !== "init") return;

//   const BASE = baseURL.endsWith("/") ? baseURL : baseURL + "/";

//   // esbuild で作った IIFE を読み込む（グローバルに mediapipeVision が生える）
//   self.importScripts(self.location.origin + "/mediapipe/wasm/vision_bundle.js");
//   const { FilesetResolver, HandLandmarker } = self.mediapipeVision;

//   const WASM_BASE = self.location.origin + "/mediapipe/wasm";
//   const MODEL_PATH = self.location.origin + "/mediapipe/models/hand_landmarker.task";

//   const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
//   detector = await HandLandmarker.createFromOptions(vision, {
//     baseOptions: { modelAssetPath: MODEL_PATH },
//     runningMode: "VIDEO",
//     numHands: options?.numHands ?? 4,
//     minHandDetectionConfidence: options?.minDet ?? 0.5,
//     minHandPresenceConfidence: options?.minPres ?? 0.5,
//     minTrackingConfidence: options?.minTrk ?? 0.5,
//   });

//   running = true;
//   const reader = readable.getReader();
//   for (;;) {
//     const { value: frame, done } = await reader.read();
//     if (done || !running) break;
//     try {
//       const tsMs = typeof frame.timestamp === "number" ? Math.max(0, frame.timestamp/1000) : performance.now();
//       const bmp = await createImageBitmap(frame);
//       const res = detector.detectForVideo(bmp, tsMs);
//       const tips = [];
//       if (res?.landmarks?.length) {
//         for (let i=0;i<res.landmarks.length;i++){
//           const lm = res.landmarks[i]; if (!lm?.[8]) continue;
//           const t = lm[8]; const hand = res.handedness?.[i]?.[0]?.categoryName ?? null;
//           tips.push({ id:i, x:t.x, y:t.y, z:t.z??0, handedness: hand });
//         }
//       }
//       postMessage({ type:"tips", tips, nowMs: tsMs });
//       bmp.close?.();
//     } finally {
//       frame.close();
//     }
//   }
// };
