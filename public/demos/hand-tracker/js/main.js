import { HandTrackStabilizer, SMOOTHING_PRESETS } from './handTracker.js';
import { renderCameraPane, renderSkeletonPane } from './handRenderer.js';

const videoEl = document.getElementById('video');
const cameraCanvas = document.getElementById('camera-canvas');
const skeletonCanvas = document.getElementById('skeleton-canvas');
const cameraCtx = cameraCanvas.getContext('2d', { alpha: false });
const skeletonCtx = skeletonCanvas.getContext('2d', { alpha: false });

const statEngineEl = document.getElementById('stat-engine');
const statSyncEl = document.getElementById('stat-sync');
const statResEl = document.getElementById('stat-res');
const statHandsEl = document.getElementById('stat-hands');
const statFpsEl = document.getElementById('stat-fps');
const statDetEl = document.getElementById('stat-det');
const statInferEl = document.getElementById('stat-infer');
const statRealEl = document.getElementById('stat-real');
const statBlockedEl = document.getElementById('stat-blocked');

const sensitivitySlider = document.getElementById('sensitivity-slider');
const sensitivityValEl = document.getElementById('sensitivity-val');
const smoothingSlider = document.getElementById('smoothing-slider');
const smoothingValEl = document.getElementById('smoothing-val');
const lightSlider = document.getElementById('light-slider');
const lightValEl = document.getElementById('light-val');
const engineBtn = document.getElementById('engine-btn');
const handsModeBtn = document.getElementById('hands-mode-btn');
const rgbBtn = document.getElementById('rgb-btn');
const leadBtn = document.getElementById('lead-btn');
const mirrorBtn = document.getElementById('mirror-btn');
const resetBtn = document.getElementById('reset-btn');

const DEFAULTS = {
  threshold: 0.5, // 0.35 let a pink chair pass as a hand in ~30% of frames; 0.5 = 0% ghosts, real hand 100%
  smoothing: 1,
  lightBoost: 1.0,
  delegate: 'GPU',
  maxHands: 2,
  useRgbFilter: true,
  predictLead: false,
  mirror: true,
};

const state = {
  ...DEFAULTS,
  mediaW: 1280,
  mediaH: 720,
  syncedFrame: null,
  lastInferMs: 0,
  frameCount: 0,
  fps: 0,
  detCount: 0,
  detHz: 0,
  lastDetWindowMs: performance.now(),
  lastStatUpdateMs: 0,
  lastFpsWindowMs: performance.now(),
};

let shortGpuName = 'WebGL';

const stabilizer = new HandTrackStabilizer(state.smoothing, state.predictLead, state.useRgbFilter);
let worker = null;

const bridgeChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('hand-vfx-bridge') : null;
let lastPeerPingMs = 0;

function updateSyncBadge(nowMs = performance.now()) {
  const isLive = lastPeerPingMs > 0 && nowMs - lastPeerPingMs < 4000;
  if (statSyncEl) {
    statSyncEl.textContent = isLive ? 'Sync: LIVE' : 'Sync: Waiting';
    statSyncEl.classList.toggle('pill-tag--live', isLive);
  }
  document.documentElement.dataset.syncLive = isLive ? '1' : '0';
  return isLive;
}

if (bridgeChannel) {
  bridgeChannel.onmessage = (ev) => {
    const msg = ev.data;
    if (!msg) return;
    if (msg.type === 'bridge-ping' || msg.type === 'bridge-pong') {
      const now = performance.now();
      lastPeerPingMs = now;
      updateSyncBadge(now);
      try {
        bridgeChannel.postMessage({ type: 'bridge-alive', ts: now });
      } catch {
        // ignore channel close race
      }
      syncVisibilityPause();
    }
  };

  setInterval(() => {
    const now = performance.now();
    updateSyncBadge(now);
    try {
      bridgeChannel.postMessage({ type: 'bridge-alive', ts: now });
    } catch {
      // ignore channel close race
    }
  }, 500);
}

function probeGpuRenderer() {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { powerPreference: 'high-performance' }) || c.getContext('webgl');
    if (!gl) return 'unknown';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      return String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'WebGL2');
    }
    return String(gl.getParameter(gl.RENDERER) || 'WebGL2');
  } catch {
    return 'unknown';
  }
}

function shortenGpuName(raw) {
  if (!raw || raw === 'unknown') return 'WebGL';
  const rtx = raw.match(/RTX\s*\d{4}/i) || raw.match(/GTX\s*\d{4}/i);
  if (rtx) return rtx[0].toUpperCase();
  if (/AMD\s*Radeon/i.test(raw)) return 'AMD Radeon';
  if (/Intel.*Graphics|UHD|Iris/i.test(raw)) return 'Intel GPU';
  if (/Apple/i.test(raw)) return 'Apple GPU';
  return 'WebGL';
}

const canvasSizes = new Map();

function measureCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const targetW = Math.max(2, Math.round(rect.width));
  const targetH = Math.max(2, Math.round(rect.height));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const size = { w: targetW, h: targetH };
  canvasSizes.set(canvas, size);
  return size;
}

function getCanvasSize(canvas) {
  return canvasSizes.get(canvas) || measureCanvas(canvas);
}

if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver((entries) => {
    for (let i = 0; i < entries.length; i++) {
      measureCanvas(entries[i].target);
    }
  });
  ro.observe(cameraCanvas);
  ro.observe(skeletonCanvas);
}

function releaseSyncedFrame() {
  if (state.syncedFrame) {
    try {
      state.syncedFrame.close?.();
    } catch {
      // ignore closed frame race
    }
    state.syncedFrame = null;
  }
}

function syncVisibilityPause() {
  const peerAlive = lastPeerPingMs > 0 && performance.now() - lastPeerPingMs < 4000;
  const shouldPause = document.hidden && !peerAlive;
  if (shouldPause) {
    releaseSyncedFrame();
  }
  if (!worker) return;
  worker.postMessage({ type: 'pause', paused: shouldPause });
}

document.addEventListener('visibilitychange', syncVisibilityPause);

function pushWorkerConfig() {
  if (!worker) return;
  const det = state.threshold;
  const pres = state.threshold;
  const trk = Math.max(0.12, Number((det - 0.15).toFixed(2)));
  worker.postMessage({
    type: 'config',
    numHands: state.maxHands,
    minDet: det,
    minPres: pres,
    minTrk: trk,
    lightBoost: state.lightBoost,
    useRgbFilter: state.useRgbFilter,
  });
}

function updateControlsUI() {
  sensitivitySlider.value = String(state.threshold);
  sensitivityValEl.textContent = state.threshold.toFixed(2);

  smoothingSlider.value = String(state.smoothing);
  smoothingValEl.textContent = SMOOTHING_PRESETS[state.smoothing]?.label || 'Snap';

  lightSlider.value = String(state.lightBoost);
  lightValEl.textContent = `${state.lightBoost.toFixed(2)}x`;

  engineBtn.textContent = state.delegate === 'CPU' ? 'CPU' : 'GPU';
  engineBtn.classList.toggle('is-active', state.delegate === 'CPU');

  handsModeBtn.textContent = state.maxHands === 1 ? 'Hands: 1 (Fast)' : 'Hands: 2';
  handsModeBtn.classList.toggle('is-active', state.maxHands === 1);
  document.documentElement.dataset.maxHands = String(state.maxHands);

  rgbBtn.textContent = state.useRgbFilter ? 'RGB: ON' : 'RGB: OFF';
  rgbBtn.classList.toggle('is-active', state.useRgbFilter);
  document.documentElement.dataset.rgbFilter = state.useRgbFilter ? 'on' : 'off';

  leadBtn.textContent = state.predictLead ? 'Lead: ON' : 'Lead: OFF';
  leadBtn.classList.toggle('is-active', state.predictLead);

  mirrorBtn.textContent = state.mirror ? 'Mirror: ON' : 'Mirror: OFF';
  mirrorBtn.classList.toggle('is-active', state.mirror);
}

sensitivitySlider.addEventListener('input', () => {
  state.threshold = Number(sensitivitySlider.value);
  updateControlsUI();
  pushWorkerConfig();
});

smoothingSlider.addEventListener('input', () => {
  state.smoothing = Number(smoothingSlider.value);
  stabilizer.setSmoothingLevel(state.smoothing);
  updateControlsUI();
});

lightSlider.addEventListener('input', () => {
  state.lightBoost = Number(lightSlider.value);
  updateControlsUI();
  pushWorkerConfig();
});

engineBtn.addEventListener('click', () => {
  state.delegate = state.delegate === 'GPU' ? 'CPU' : 'GPU';
  state.detCount = 0;
  state.detHz = 0;
  state.lastDetWindowMs = performance.now();
  statEngineEl.textContent = 'Switching...';
  updateControlsUI();
  worker?.postMessage({ type: 'set-delegate', delegate: state.delegate });
});

handsModeBtn.addEventListener('click', () => {
  state.maxHands = state.maxHands === 2 ? 1 : 2;
  updateControlsUI();
  pushWorkerConfig();
});

rgbBtn.addEventListener('click', () => {
  state.useRgbFilter = !state.useRgbFilter;
  stabilizer.setUseRgbFilter(state.useRgbFilter);
  updateControlsUI();
  pushWorkerConfig();
});

leadBtn.addEventListener('click', () => {
  state.predictLead = !state.predictLead;
  stabilizer.setPredictLead(state.predictLead);
  updateControlsUI();
});

mirrorBtn.addEventListener('click', () => {
  state.mirror = !state.mirror;
  updateControlsUI();
});

resetBtn.addEventListener('click', () => {
  const prevDelegate = state.delegate;
  state.threshold = DEFAULTS.threshold;
  state.smoothing = DEFAULTS.smoothing;
  state.lightBoost = DEFAULTS.lightBoost;
  state.delegate = DEFAULTS.delegate;
  state.maxHands = DEFAULTS.maxHands;
  state.useRgbFilter = DEFAULTS.useRgbFilter;
  state.predictLead = DEFAULTS.predictLead;
  state.mirror = DEFAULTS.mirror;
  stabilizer.setSmoothingLevel(state.smoothing);
  stabilizer.setUseRgbFilter(state.useRgbFilter);
  stabilizer.setPredictLead(state.predictLead);
  stabilizer.reset();
  releaseSyncedFrame();
  updateControlsUI();
  if (prevDelegate !== state.delegate) {
    statEngineEl.textContent = 'Switching...';
    worker?.postMessage({ type: 'set-delegate', delegate: state.delegate });
  }
  pushWorkerConfig();
});

// Screen 1 borrows its camera from Screen 2 (window.opener). If Screen 2 reloads,
// the borrowed track ends; wait until Screen 2 is ready again, then reload to re-borrow.
// Polled, not an 'ended' listener: the track lives in Screen 2's page, and when that
// page unloads the track dies without firing 'ended' (tested).
function watchBorrowedCamera(stream) {
  const track = stream.getVideoTracks()[0];
  if (!track || !window.opener) return;
  const deadCheck = setInterval(() => {
    if (track.readyState !== 'ended') return;
    clearInterval(deadCheck);
    const giveUpAt = Date.now() + 10000;
    const timer = setInterval(() => {
      let ready = false;
      try {
        ready =
          !window.opener ||
          window.opener.closed ||
          (window.opener.document.readyState === 'complete' &&
            typeof window.opener.__acquireSharedCameraClone === 'function');
      } catch {
        ready = false;
      }
      if (ready || Date.now() > giveUpAt) {
        clearInterval(timer);
        location.reload();
      }
    }, 500);
  }, 1000);
}

async function startCameraAndTracker() {
  if (!navigator.mediaDevices?.getUserMedia) return;

  const gpuRenderer = probeGpuRenderer();
  shortGpuName = shortenGpuName(gpuRenderer);
  const isDiscreteGpu = /RTX|GTX|Radeon\s*RX/i.test(gpuRenderer);
  const targetMaxWidth = isDiscreteGpu ? 384 : 320;
  document.documentElement.dataset.gpuRenderer = gpuRenderer;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, max: 60 } },
      audio: false,
    });
    videoEl.srcObject = stream;
    watchBorrowedCamera(stream);
    await Promise.race([
      videoEl.play().catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);

    if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      state.mediaW = videoEl.videoWidth;
      state.mediaH = videoEl.videoHeight;
    }

    worker = new Worker('./workers/handTracker.worker.js');
    worker.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg) return;

      if (msg.type === 'ready') {
        const engine = msg.delegate || 'GPU';
        const resTag = `${msg.maxWidth || targetMaxWidth}p`;
        state.delegate = engine;
        statEngineEl.textContent =
          engine === 'CPU' ? `${resTag} · CPU (XNNPACK)` : `${resTag} · GPU (${shortGpuName})`;
        document.documentElement.dataset.loaded = '1';
        document.documentElement.dataset.trackerReady = '1';
        document.documentElement.dataset.delegate = engine;
        updateControlsUI();
        syncVisibilityPause();
        return;
      }

      if (msg.type === 'hands') {
        if (msg.fw > 0 && msg.fh > 0) {
          state.mediaW = msg.fw;
          state.mediaH = msg.fh;
        }
        if (msg.syncedFrame) {
          releaseSyncedFrame();
          state.syncedFrame = msg.syncedFrame;
          document.documentElement.dataset.syncedFrame = '1';
        }
        const now = performance.now();
        state.detCount++;
        const detDt = now - state.lastDetWindowMs;
        if (detDt >= 500) {
          state.detHz = Math.round((state.detCount * 1000) / detDt);
          state.detCount = 0;
          state.lastDetWindowMs = now;
          document.documentElement.dataset.detHz = String(state.detHz);
        }
        state.lastInferMs = msg.inferMs || 0;
        document.documentElement.dataset.inferMs = state.lastInferMs.toFixed(1);
        const aspect = state.mediaW / Math.max(state.mediaH, 1);
        stabilizer.updateDetections(msg.hands || [], now, state.lastInferMs, aspect);

        if (bridgeChannel) {
          const stabilized = stabilizer.getRenderHands(now);
          const payloadHands = new Array(stabilized.length);
          for (let i = 0; i < stabilized.length; i++) {
            const h = stabilized[i];
            const lm = h.landmarks;
            const pinching = lm && lm[4] && lm[8] ? Math.hypot(lm[8].x - lm[4].x, lm[8].y - lm[4].y) < 0.06 : false;
            payloadHands[i] = {
              slotId: h.slotId,
              handedness: h.handedness,
              score: h.score,
              realScore: h.realScore,
              gesture: h.gesture,
              landmarks: lm,
              idx: lm?.[8] || null,
              th: lm?.[4] || null,
              mid: lm?.[12] || null,
              pinching,
            };
          }
          try {
            bridgeChannel.postMessage({
              type: 'hand-frame',
              ts: now,
              fw: state.mediaW,
              fh: state.mediaH,
              mirror: state.mirror,
              hands: payloadHands,
            });
          } catch {
            // ignore channel error
          }
        }
      }
    };

    const [track] = stream.getVideoTracks();
    const initialOpts = {
      delegate: state.delegate,
      maxWidth: targetMaxWidth,
      numHands: state.maxHands,
      minDet: state.threshold,
      minPres: state.threshold,
      minTrk: Math.max(0.12, Number((state.threshold - 0.15).toFixed(2))),
      lightBoost: state.lightBoost,
      useRgbFilter: state.useRgbFilter,
    };

    let processorReadable = null;
    if ('MediaStreamTrackProcessor' in window && track) {
      try {
        const processor = new MediaStreamTrackProcessor({ track });
        processorReadable = processor.readable;
      } catch {
        processorReadable = null;
      }
    }

    if (processorReadable) {
      worker.postMessage(
        {
          type: 'init',
          readable: processorReadable,
          options: initialOpts,
        },
        [processorReadable]
      );
    } else {
      worker.postMessage({ type: 'init', options: initialOpts });
      const pumpBitmap = async () => {
        if (!worker) return;
        if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
          try {
            const bitmap = await createImageBitmap(videoEl);
            worker.postMessage({ type: 'frame', bitmap, tsMs: performance.now() }, [bitmap]);
          } catch {
            // ignore transient frame error
          }
        }
        setTimeout(pumpBitmap, 20);
      };
      pumpBitmap();
    }
  } catch (err) {
    document.documentElement.dataset.trackerError = err?.message || 'CameraUnavailable';
  }
}

function updateStatsHUD(nowMs, hands) {
  state.frameCount++;
  const winDt = nowMs - state.lastFpsWindowMs;
  if (winDt >= 500) {
    state.fps = Math.round((state.frameCount * 1000) / winDt);
    state.frameCount = 0;
    state.lastFpsWindowMs = nowMs;
  }

  if (nowMs - state.lastStatUpdateMs < 160) return;
  state.lastStatUpdateMs = nowMs;

  if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
    state.mediaW = videoEl.videoWidth;
    state.mediaH = videoEl.videoHeight;
  }

  statResEl.textContent = `${state.mediaW}×${state.mediaH}`;
  statHandsEl.textContent = `${hands.length}/${state.maxHands}`;
  statFpsEl.textContent = `${state.fps} fps`;
  statDetEl.textContent = `${state.detHz} Hz`;
  statInferEl.textContent = `${state.lastInferMs.toFixed(1)} ms`;
  statBlockedEl.textContent = String(stabilizer.getRejectedCount());
  document.documentElement.dataset.lastReject = stabilizer.getLastRejectReason() || '';

  if (hands.length > 0) {
    const primary = hands[0];
    const avgReal = hands.reduce((acc, h) => acc + (h.realScore || 0), 0) / hands.length;
    statRealEl.textContent = `${Math.round(avgReal * 100)}% ${primary.gesture || ''}`.trim();
  } else {
    statRealEl.textContent = '--';
  }
}

function renderLoop(nowMs) {
  requestAnimationFrame(renderLoop);
  if (document.hidden) return;

  const camSize = getCanvasSize(cameraCanvas);
  const skelSize = getCanvasSize(skeletonCanvas);
  const renderHands = stabilizer.getRenderHands(nowMs);

  renderCameraPane(cameraCtx, camSize.w, camSize.h, videoEl, state.mediaW, state.mediaH, renderHands, {
    mirror: state.mirror,
    lightBoost: state.lightBoost,
    syncedFrame: state.syncedFrame,
  });

  renderSkeletonPane(skeletonCtx, skelSize.w, skelSize.h, state.mediaW, state.mediaH, renderHands, {
    mirror: state.mirror,
    useRgbFilter: state.useRgbFilter,
  });

  updateStatsHUD(nowMs, renderHands);
}

window.addEventListener('beforeunload', () => {
  releaseSyncedFrame();
  try {
    const src = videoEl.srcObject;
    if (src && typeof src.getTracks === 'function') {
      src.getTracks().forEach((t) => t.stop());
      videoEl.srcObject = null;
    }
  } catch {
    // ignore track cleanup error
  }
  try {
    bridgeChannel?.close?.();
  } catch {
    // ignore close error
  }
  try {
    worker?.postMessage({ type: 'dispose' });
    worker?.terminate();
    worker = null;
  } catch {
    // ignore teardown error
  }
});

updateControlsUI();
startCameraAndTracker();
requestAnimationFrame(renderLoop);
