import { HandTrackStabilizer, SMOOTHING_PRESETS } from './handTracker.js';
import { renderCameraPane, renderSkeletonPane } from './handRenderer.js';

const videoEl = document.getElementById('video');
const cameraCanvas = document.getElementById('camera-canvas');
const skeletonCanvas = document.getElementById('skeleton-canvas');
const cameraCtx = cameraCanvas.getContext('2d');
const skeletonCtx = skeletonCanvas.getContext('2d');

const statEngineEl = document.getElementById('stat-engine');
const statResEl = document.getElementById('stat-res');
const statHandsEl = document.getElementById('stat-hands');
const statFpsEl = document.getElementById('stat-fps');
const statInferEl = document.getElementById('stat-infer');
const statRealEl = document.getElementById('stat-real');
const statBlockedEl = document.getElementById('stat-blocked');

const sensitivitySlider = document.getElementById('sensitivity-slider');
const sensitivityValEl = document.getElementById('sensitivity-val');
const smoothingSlider = document.getElementById('smoothing-slider');
const smoothingValEl = document.getElementById('smoothing-val');
const lightSlider = document.getElementById('light-slider');
const lightValEl = document.getElementById('light-val');
const leadBtn = document.getElementById('lead-btn');
const mirrorBtn = document.getElementById('mirror-btn');
const resetBtn = document.getElementById('reset-btn');

const DEFAULTS = {
  threshold: 0.35,
  smoothing: 1,
  lightBoost: 1.0,
  predictLead: true,
  mirror: true,
};

const state = {
  ...DEFAULTS,
  mediaW: 1280,
  mediaH: 720,
  lastInferMs: 0,
  frameCount: 0,
  fps: 0,
  lastStatUpdateMs: 0,
  lastFpsWindowMs: performance.now(),
};

const stabilizer = new HandTrackStabilizer(state.smoothing, state.predictLead);
let worker = null;

function syncCanvasSize(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const targetW = Math.max(2, Math.round(rect.width * dpr));
  const targetH = Math.max(2, Math.round(rect.height * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  return { w: targetW, h: targetH };
}

function pushWorkerConfig() {
  if (!worker) return;
  const det = state.threshold;
  const pres = state.threshold;
  const trk = Math.max(0.2, Number((det - 0.05).toFixed(2)));
  worker.postMessage({
    type: 'config',
    minDet: det,
    minPres: pres,
    minTrk: trk,
    lightBoost: state.lightBoost,
  });
}

function updateControlsUI() {
  sensitivitySlider.value = String(state.threshold);
  sensitivityValEl.textContent = state.threshold.toFixed(2);

  smoothingSlider.value = String(state.smoothing);
  smoothingValEl.textContent = SMOOTHING_PRESETS[state.smoothing]?.label || 'Snap';

  lightSlider.value = String(state.lightBoost);
  lightValEl.textContent = `${state.lightBoost.toFixed(2)}x`;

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
  state.threshold = DEFAULTS.threshold;
  state.smoothing = DEFAULTS.smoothing;
  state.lightBoost = DEFAULTS.lightBoost;
  state.predictLead = DEFAULTS.predictLead;
  state.mirror = DEFAULTS.mirror;
  stabilizer.setSmoothingLevel(state.smoothing);
  stabilizer.setPredictLead(state.predictLead);
  stabilizer.reset();
  updateControlsUI();
  pushWorkerConfig();
});

async function startCameraAndTracker() {
  if (!navigator.mediaDevices?.getUserMedia) return;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, max: 60 } },
      audio: false,
    });
    videoEl.srcObject = stream;
    await videoEl.play().catch(() => {});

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
        statEngineEl.textContent = `384p · ${engine}`;
        document.documentElement.dataset.loaded = '1';
        document.documentElement.dataset.trackerReady = '1';
        document.documentElement.dataset.delegate = engine;
        return;
      }

      if (msg.type === 'hands') {
        if (msg.fw > 0 && msg.fh > 0) {
          state.mediaW = msg.fw;
          state.mediaH = msg.fh;
        }
        state.lastInferMs = msg.inferMs || 0;
        document.documentElement.dataset.inferMs = state.lastInferMs.toFixed(1);
        const aspect = state.mediaW / Math.max(state.mediaH, 1);
        stabilizer.updateDetections(msg.hands || [], performance.now(), state.lastInferMs, aspect);
      }
    };

    const [track] = stream.getVideoTracks();
    const initialOpts = {
      numHands: 2,
      minDet: state.threshold,
      minPres: state.threshold,
      minTrk: Math.max(0.2, Number((state.threshold - 0.05).toFixed(2))),
      lightBoost: state.lightBoost,
    };

    if ('MediaStreamTrackProcessor' in window && track) {
      const processor = new MediaStreamTrackProcessor({ track });
      worker.postMessage(
        {
          type: 'init',
          readable: processor.readable,
          options: initialOpts,
        },
        [processor.readable]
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
        setTimeout(pumpBitmap, 22);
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
  statHandsEl.textContent = `${hands.length}/2`;
  statFpsEl.textContent = `${state.fps} fps`;
  statInferEl.textContent = `${state.lastInferMs.toFixed(1)} ms`;
  statBlockedEl.textContent = String(stabilizer.getRejectedCount());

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

  const camSize = syncCanvasSize(cameraCanvas);
  const skelSize = syncCanvasSize(skeletonCanvas);
  const renderHands = stabilizer.getRenderHands(nowMs);

  renderCameraPane(cameraCtx, camSize.w, camSize.h, videoEl, state.mediaW, state.mediaH, renderHands, {
    mirror: state.mirror,
    lightBoost: state.lightBoost,
  });

  renderSkeletonPane(skeletonCtx, skelSize.w, skelSize.h, state.mediaW, state.mediaH, renderHands, {
    mirror: state.mirror,
  });

  updateStatsHUD(nowMs, renderHands);
}

window.addEventListener('beforeunload', () => {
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
