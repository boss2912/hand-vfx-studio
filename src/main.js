import './style.css';
import { SharedCamera } from './core/sharedCamera.js';
import { RailSelector } from './core/railSelector.js';
import { VFX_REGISTRY } from './vfx/registry.js';

const railEl = document.getElementById('vfx-rail');
const stageFrame = document.getElementById('stage-frame');
const sharedWebcamEl = document.getElementById('shared-webcam');

const sharedCamera = new SharedCamera(sharedWebcamEl);
sharedCamera.getStream().catch(() => {});

function stopOutgoingFrameClones() {
  try {
    const doc = stageFrame.contentDocument;
    if (!doc) return;
    const videos = doc.querySelectorAll('video');
    for (let i = 0; i < videos.length; i++) {
      const src = videos[i].srcObject;
      if (src && typeof src.getTracks === 'function') {
        const tracks = src.getTracks();
        for (let t = 0; t < tracks.length; t++) {
          tracks[t].stop();
        }
        videos[i].srcObject = null;
      }
    }
  } catch {
    // ignore cross-origin or unloading frame access
  }
}

function mountDemoById(id) {
  const item = VFX_REGISTRY.find((entry) => entry.id === id) || VFX_REGISTRY[0];
  if (!item) return;
  if (stageFrame.getAttribute('src') !== item.url) {
    stopOutgoingFrameClones();
    stageFrame.setAttribute('src', item.url);
  }
}

const railSelector = new RailSelector({
  railEl,
  sharedCamera,
  effects: VFX_REGISTRY,
  onSelect: (id) => mountDemoById(id),
});

mountDemoById(VFX_REGISTRY[0].id);

function loop(nowMs) {
  requestAnimationFrame(loop);
  railSelector.update(nowMs, nowMs / 1000.0);
}

requestAnimationFrame(loop);
