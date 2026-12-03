import * as THREE from 'three';
import './style.css';
import { CameraSource } from './core/cameraSource.js';
import { HandTracker } from './core/handTracker.js';
import { RailSelector } from './core/railSelector.js';
import { VFX_REGISTRY } from './vfx/registry.js';

const stageEl = document.getElementById('main-stage');
const railEl = document.getElementById('vfx-rail');
const videoEl = document.getElementById('webcam');
const cursorCanvas = document.getElementById('cursor-layer');

const renderer = new THREE.WebGLRenderer({
  antialias: true,
  powerPreference: 'high-performance',
  alpha: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(stageEl.clientWidth, stageEl.clientHeight);
stageEl.appendChild(renderer.domElement);

const cameraSource = new CameraSource(videoEl);
const handTracker = new HandTracker(cameraSource);

let currentEffect = null;

function mountEffectById(id) {
  const next = VFX_REGISTRY.find((item) => item.id === id) || VFX_REGISTRY[0];
  if (!next || next === currentEffect) return;

  if (currentEffect) {
    currentEffect.dispose();
  }
  currentEffect = next;
  currentEffect.mount(renderer, stageEl, cameraSource);
}

const railSelector = new RailSelector({
  railEl,
  cursorCanvas,
  effects: VFX_REGISTRY,
  onSelect: (id) => mountEffectById(id),
});

function handleStageResize() {
  const w = Math.max(1, stageEl.clientWidth);
  const h = Math.max(1, stageEl.clientHeight);
  renderer.setSize(w, h);
  if (currentEffect) {
    currentEffect.resize(w, h);
  }
}

const resizeObserver = new ResizeObserver(handleStageResize);
resizeObserver.observe(stageEl);

function mapHandsToStage(hands, stageRect) {
  const vw = Math.max(window.innerWidth, 1);
  const vh = Math.max(window.innerHeight, 1);
  const sw = Math.max(stageRect.width, 1);
  const sh = Math.max(stageRect.height, 1);

  const toStage = (p) => ({
    x: (p.x * vw - stageRect.left) / sw,
    y: 1.0 - (p.y * vh - stageRect.top) / sh,
  });

  return hands.map((hand) => ({
    ...hand,
    stageTips: hand.tips.map(toStage),
    stageLandmarks: hand.landmarks.map(toStage),
    stageVel: {
      x: (hand.velocity.x * vw) / sw,
      y: -(hand.velocity.y * vh) / sh,
    },
  }));
}

mountEffectById(VFX_REGISTRY[0].id);

cameraSource.start().then(() => {
  handTracker.init();
});

let lastMs = performance.now();

function animate(nowMs) {
  requestAnimationFrame(animate);

  const dt = Math.min((nowMs - lastMs) / 1000.0, 0.05);
  lastMs = nowMs;
  const timeSec = nowMs / 1000.0;

  cameraSource.update(timeSec);
  const hands = handTracker.update(nowMs);
  const stageRect = stageEl.getBoundingClientRect();
  const stageHands = mapHandsToStage(hands, stageRect);

  railSelector.update(nowMs, timeSec, hands);

  if (currentEffect) {
    currentEffect.update({
      nowMs,
      time: timeSec,
      dt,
      hands: stageHands,
      stageWidth: Math.max(1, stageEl.clientWidth),
      stageHeight: Math.max(1, stageEl.clientHeight),
      cameraSource,
    });
  }
}

requestAnimationFrame(animate);
