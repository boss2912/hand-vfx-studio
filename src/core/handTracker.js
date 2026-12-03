import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { OneEuroFilter2D } from './oneEuroFilter.js';

const TIP_INDICES = [4, 8, 12, 16, 20];

/**
 * Generates a realistic 21-landmark synthetic hand centered on mouse coordinates
 * so effects and right-rail selection can be operated or tested without a webcam.
 */
function createSyntheticHand(vx, vy, prevVx, prevVy, isPinching, id) {
  const landmarks = [];
  const scale = 0.14;
  const wrist = { x: vx, y: vy + scale * 0.75, z: 0 };

  const fingerAngles = [-0.55, -0.2, 0.05, 0.3, 0.55];
  const fingerLengths = [0.55, 0.9, 0.96, 0.88, 0.72];

  // 0: wrist
  landmarks.push(wrist);

  for (let f = 0; f < 5; f++) {
    const angle = fingerAngles[f] - Math.PI * 0.5;
    const len = scale * fingerLengths[f];
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);

    const baseRatio = f === 0 ? 0.25 : 0.42;
    const mcp = {
      x: wrist.x + dirX * len * baseRatio,
      y: wrist.y + dirY * len * baseRatio,
      z: 0,
    };

    for (let j = 0; j < 4; j++) {
      const t = (j + 1) / 4;
      let px = mcp.x + dirX * len * t * 0.75;
      let py = mcp.y + dirY * len * t * 0.75;

      // Align index tip directly on pointer and move thumb tip toward it when pinching
      if (f === 1 && j === 3) {
        px = vx;
        py = vy;
      } else if (f === 0 && j === 3) {
        px = isPinching ? vx + 0.008 : vx - 0.045;
        py = isPinching ? vy + 0.008 : vy + 0.055;
      }
      landmarks.push({ x: px, y: py, z: 0 });
    }
  }

  const indexTip = landmarks[8];
  const thumbTip = landmarks[4];
  return {
    id,
    handedness: id === 0 ? 'Right' : 'Left',
    landmarks,
    indexTip,
    thumbTip,
    tips: TIP_INDICES.map((idx) => landmarks[idx]),
    velocity: { x: vx - prevVx, y: vy - prevVy },
    isPinching,
    palmSize: scale * 0.65,
    isSynthetic: true,
  };
}

/**
 * Tracks up to 2 hands via MediaPipe HandLandmarker with One Euro smoothing,
 * pinch detection with hysteresis, and seamless mouse fallback.
 */
export class HandTracker {
  constructor(cameraSource) {
    this.cameraSource = cameraSource;
    this.landmarker = null;
    this.ready = false;
    this.lastVideoTime = -1;
    this.hands = [];

    // Up to 2 slots of 21 2D filters
    this.slotFilters = [
      Array.from({ length: 21 }, () => new OneEuroFilter2D(1.3, 0.05, 1.0)),
      Array.from({ length: 21 }, () => new OneEuroFilter2D(1.3, 0.05, 1.0)),
    ];
    this.prevIndexBySlot = [null, null];
    this.pinchStateBySlot = [false, false];

    // Mouse fallback state
    this.mouse = {
      active: false,
      vx: 0.5,
      vy: 0.5,
      prevVx: 0.5,
      prevVy: 0.5,
      down: false,
      shiftKey: false,
      lastMoveMs: 0,
    };

    this.bindMouseEvents();
  }

  bindMouseEvents() {
    window.addEventListener('pointermove', (e) => {
      const nx = e.clientX / Math.max(window.innerWidth, 1);
      const ny = e.clientY / Math.max(window.innerHeight, 1);
      this.mouse.vx = nx;
      this.mouse.vy = ny;
      this.mouse.shiftKey = e.shiftKey;
      this.mouse.active = true;
      this.mouse.lastMoveMs = performance.now();
    });

    window.addEventListener('pointerdown', (e) => {
      this.mouse.down = true;
      this.mouse.shiftKey = e.shiftKey;
      this.mouse.active = true;
      this.mouse.lastMoveMs = performance.now();
    });

    window.addEventListener('pointerup', () => {
      this.mouse.down = false;
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') this.mouse.shiftKey = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') this.mouse.shiftKey = false;
    });
  }

  async init() {
    try {
      const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      this.landmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: '/mediapipe/models/hand_landmarker.task',
        },
        runningMode: 'VIDEO',
        numHands: 2,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
      });
      this.ready = true;
      return true;
    } catch {
      this.ready = false;
      return false;
    }
  }

  update(nowMs) {
    let detectedHands = [];

    if (
      this.ready &&
      this.landmarker &&
      this.cameraSource.isLiveCamera &&
      this.cameraSource.videoEl.readyState >= 2
    ) {
      const video = this.cameraSource.videoEl;
      if (video.currentTime !== this.lastVideoTime) {
        this.lastVideoTime = video.currentTime;
        const result = this.landmarker.detectForVideo(video, nowMs);
        detectedHands = this.processLandmarks(result, nowMs);
      } else {
        detectedHands = this.hands.filter((h) => !h.isSynthetic);
      }
    }

    if (detectedHands.length > 0) {
      this.hands = detectedHands;
      return this.hands;
    }

    // Fallback to mouse pointer if moved within last 6 seconds
    if (this.mouse.active && nowMs - this.mouse.lastMoveMs < 6000) {
      const primary = createSyntheticHand(
        this.mouse.vx,
        this.mouse.vy,
        this.mouse.prevVx,
        this.mouse.prevVy,
        this.mouse.down,
        0
      );
      const list = [primary];

      if (this.mouse.shiftKey) {
        const mx = Math.max(0.05, Math.min(0.95, 1.0 - this.mouse.vx));
        const my = this.mouse.vy;
        const prevMx = Math.max(0.05, Math.min(0.95, 1.0 - this.mouse.prevVx));
        list.push(createSyntheticHand(mx, my, prevMx, this.mouse.prevVy, this.mouse.down, 1));
      }

      this.mouse.prevVx = this.mouse.vx;
      this.mouse.prevVy = this.mouse.vy;
      this.hands = list;
      return this.hands;
    }

    this.hands = [];
    return this.hands;
  }

  processLandmarks(result, nowMs) {
    const rawHands = result?.landmarks || [];
    const output = [];

    for (let slot = 0; slot < Math.min(rawHands.length, 2); slot++) {
      const raw = rawHands[slot];
      const filters = this.slotFilters[slot];
      const smoothed = [];

      for (let i = 0; i < 21; i++) {
        // Mirror X so moving hand right moves cursor right
        const mirroredX = 1.0 - raw[i].x;
        const p = filters[i].filter(mirroredX, raw[i].y, nowMs);
        smoothed.push({ x: p.x, y: p.y, z: raw[i].z || 0 });
      }

      const wrist = smoothed[0];
      const middleMcp = smoothed[9];
      const palmSize = Math.max(
        Math.hypot(middleMcp.x - wrist.x, middleMcp.y - wrist.y),
        0.04
      );

      const thumbTip = smoothed[4];
      const indexTip = smoothed[8];
      const pinchRatio = Math.hypot(indexTip.x - thumbTip.x, indexTip.y - thumbTip.y) / palmSize;

      let isPinching = this.pinchStateBySlot[slot];
      if (!isPinching && pinchRatio < 0.32) {
        isPinching = true;
      } else if (isPinching && pinchRatio > 0.44) {
        isPinching = false;
      }
      this.pinchStateBySlot[slot] = isPinching;

      const prevIdx = this.prevIndexBySlot[slot] || indexTip;
      const velocity = {
        x: indexTip.x - prevIdx.x,
        y: indexTip.y - prevIdx.y,
      };
      this.prevIndexBySlot[slot] = { x: indexTip.x, y: indexTip.y };

      const label = result.handedness?.[slot]?.[0]?.categoryName || (slot === 0 ? 'Right' : 'Left');

      output.push({
        id: slot,
        handedness: label,
        landmarks: smoothed,
        indexTip,
        thumbTip,
        tips: TIP_INDICES.map((idx) => smoothed[idx]),
        velocity,
        isPinching,
        palmSize,
        isSynthetic: false,
      });
    }

    // Reset unused filter slots
    for (let slot = rawHands.length; slot < 2; slot++) {
      const filters = this.slotFilters[slot];
      for (let i = 0; i < filters.length; i++) {
        filters[i].reset();
      }
      this.prevIndexBySlot[slot] = null;
      this.pinchStateBySlot[slot] = false;
    }

    return output;
  }
}
