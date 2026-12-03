let detector = null; // HandLandmarker
let running = false; // workerが起動しているか？
let lastTs = 0; // fps計測用に保持

// --------------------------
// 手が検知されていないときに重くならないようにする
// --------------------------
let noHandStreak = 0; // 連続で手が見つからない回数
let detectEveryN = 1; // 検出間引き (1=毎回, 2=2回に1回, 4=4回に1回)
let frameCount = 0;
let postEveryN = 1; // 手が無いときは postMessage 自体も間引く（UI更新が不要なら効く）

// --------------------------
// onmessage
// --------------------------
self.onmessage = async (ev) => {
  const { type, baseURL = "/", readable, options } = ev.data || {};

  // --------------------------
  // 通知: 終了
  // --------------------------
  if (type === "dispose") {
    running = false;
    try {
      detector?.close?.();
    } catch {}
    detector = null;
    return;
  }

  // --------------------------
  // 通知: 初期化
  // --------------------------
  if (type !== "init") return;

  // 1. urlの整形
  const BASE = baseURL.endsWith("/") ? baseURL : baseURL + "/";
  const WASM_BASE = self.location.origin + "/mediapipe/wasm";
  const MODEL_PATH = self.location.origin + "/mediapipe/models/hand_landmarker.task";

  // 2. mediapipeを読み込み
  self.importScripts(self.location.origin + "/mediapipe/wasm/vision_bundle.js");
  const { FilesetResolver, HandLandmarker } = self.mediapipeVision;

  // 3. mediapipe の hand detector を生成
  const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
  detector = await HandLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL_PATH },
    runningMode: "VIDEO",
    numHands: options?.numHands ?? 1,
    minHandDetectionConfidence: options?.minDet ?? 0.5,
    minHandPresenceConfidence: options?.minPres ?? 0.5,
    minTrackingConfidence: options?.minTrk ?? 0.5,
  });

  // 4. レンダリング情報を取得する準備
  running = true;
  const reader = readable.getReader(); // レンダラーを取得
  const TARGET_FPS = options?.targetFPS ?? 30; // FPSの上限値、60fpsは重い..
  const MIN_DT_MS = Math.max(1, Math.round(1000 / TARGET_FPS)); // 30fps→33ms

  // 5. 無限ループでフレームを読む
  for (;;) {
    const { value: frame, done } = await reader.read();
    if (done || !running) break; // ストリームがdoneして終了する or 停止指示 がきたら終了する

    try {
      // --------------------------
      // msのタイムスタンプ
      // --------------------------
      const tsMs =
        typeof frame.timestamp === "number"
          ? Math.max(0, frame.timestamp / 1000) // µs → ms
          : performance.now();

      // --------------------------
      // fpsの上限で間引く
      // --------------------------
      if (tsMs - lastTs < MIN_DT_MS) {
        frame.close();
        continue;
      }
      lastTs = tsMs;
      frameCount++;

      // --------------------------
      // fpsだけでなく「手が検知できない時」も間引く
      // --------------------------
      if (frameCount % detectEveryN !== 0) {
        frame.close();
        continue;
      }

      // --------------------------
      // hand tracking の core
      //   MediaPipeVision は ImageSource
      // --------------------------
      let res = null;
      try {
        // VideoFrame を MediaPipeVision に直接渡して検知してもらう
        res = detector.detectForVideo(frame, tsMs);
      } catch (e) {
        // VideoFrame の検知がダメなら ImageBitmap に変換してから再度検知してもらう（重いが互換性高い）
        const bmp = await createImageBitmap(frame);
        try {
          res = detector.detectForVideo(bmp, tsMs);
        } finally {
          bmp.close?.();
        }
      }

      // --------------------------
      // ランドマークから必要な情報だけ取得する
      // --------------------------
      const tips = [];
      if (res?.landmarks?.length) {
        for (let i = 0; i < res.landmarks.length; i++) {
          const lm = res.landmarks[i];
          if (!lm) continue;

          const idx = lm[8]; // index tip
          const th = lm[4]; // thumb tip
          const mid = lm[12]; // middle tip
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

      // --------------------------
      // 軽量化のために
      // 手の検知状態に応じて
      // 間引く数値を設定する
      // --------------------------
      const hasHand = tips.length > 0;
      if (hasHand) {
        noHandStreak = 0;
        detectEveryN = 1;
        postEveryN = 1;
      } else {
        // --------------------------
        // 手が検知できていない時
        // --------------------------
        noHandStreak++;

        // 10回連続で手が無い → 2回に1回検出
        if (noHandStreak > 10) detectEveryN = 2;

        // 30回連続で手が無い → 4回に1回検出
        if (noHandStreak > 30) detectEveryN = 4;

        // postMessageも間引く
        postEveryN = detectEveryN;
      }

      // --------------------------
      // 手の検知状態に応じて
      // メッセージをメインスレッドに
      // 送信するか決める
      // --------------------------
      if (!hasHand && frameCount % postEveryN !== 0) {
        // 手の検知がないならメッセージを送信しない
      } else {
        postMessage({ type: "tips", tips, nowMs: tsMs, hasHand });
      }
    } finally {
      frame.close();
    }
  }
};
