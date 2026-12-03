import './style.css';
import { RailSelector } from './core/railSelector.js';
import { VFX_REGISTRY } from './vfx/registry.js';

const railEl = document.getElementById('vfx-rail');
const stageFrame = document.getElementById('stage-frame');
const cursorCanvas = document.getElementById('cursor-layer');

function mountDemoById(id) {
  const item = VFX_REGISTRY.find((entry) => entry.id === id) || VFX_REGISTRY[0];
  if (!item) return;
  if (stageFrame.getAttribute('src') !== item.url) {
    stageFrame.setAttribute('src', item.url);
  }
}

const railSelector = new RailSelector({
  railEl,
  stageFrame,
  cursorCanvas,
  effects: VFX_REGISTRY,
  onSelect: (id) => mountDemoById(id),
});

mountDemoById(VFX_REGISTRY[0].id);

function loop(nowMs) {
  requestAnimationFrame(loop);
  railSelector.update(nowMs, nowMs / 1000.0);
}

requestAnimationFrame(loop);
