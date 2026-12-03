import './style.css';
import { SharedCamera } from './core/sharedCamera.js';
import { RailSelector } from './core/railSelector.js';
import { DeviceDrawer } from './core/deviceDrawer.js';
import { VFX_REGISTRY } from './vfx/registry.js';

const railEl = document.getElementById('vfx-rail');
const stageFrame = document.getElementById('stage-frame');
const sharedWebcamEl = document.getElementById('shared-webcam');

const leftSlotEl = document.getElementById('left-slot');
const rightSlotEl = document.getElementById('right-slot');
const toggleLeftBtn = document.getElementById('toggle-left-btn');
const toggleRightBtn = document.getElementById('toggle-right-btn');
const cameraCountEl = document.getElementById('camera-count');
const cameraListEl = document.getElementById('camera-list');

let activeDemoId = VFX_REGISTRY[0]?.id || null;
let slidePauseUntilMs = 0;
let refreshDevicesTimerId = null;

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

function reloadActiveStageDemo() {
  try {
    if (stageFrame.contentWindow && stageFrame.getAttribute('src')) {
      stageFrame.contentWindow.location.reload();
      return;
    }
  } catch {
    // fallback to reassigning src below
  }
  const item = VFX_REGISTRY.find((entry) => entry.id === activeDemoId) || VFX_REGISTRY[0];
  if (item) {
    stageFrame.setAttribute('src', item.url);
  }
}

function mountDemoById(id) {
  const item = VFX_REGISTRY.find((entry) => entry.id === id) || VFX_REGISTRY[0];
  if (!item) return;
  activeDemoId = item.id;
  if (stageFrame.getAttribute('src') !== item.url) {
    stopOutgoingFrameClones();
    stageFrame.setAttribute('src', item.url);
  }
}

const sharedCamera = new SharedCamera(sharedWebcamEl, {
  onBeforeRelease: () => stopOutgoingFrameClones(),
  onActiveStreamChanged: () => reloadActiveStageDemo(),
});

new DeviceDrawer({
  countEl: cameraCountEl,
  listEl: cameraListEl,
  sharedCamera,
});

const railSelector = new RailSelector({
  railEl,
  sharedCamera,
  effects: VFX_REGISTRY,
  onSelect: (id) => mountDemoById(id),
});

sharedCamera
  .getStream()
  .then(() => sharedCamera.refreshDevices())
  .catch(() => sharedCamera.refreshDevices());

function setDrawerOpen(side, open) {
  const isLeft = side === 'left';
  const slotEl = isLeft ? leftSlotEl : rightSlotEl;
  const toggleBtn = isLeft ? toggleLeftBtn : toggleRightBtn;
  const now = performance.now();

  if (!isLeft && open && railSelector.lastPreviewMs === 0) {
    railSelector.update(now, now / 1000.0);
  }

  slidePauseUntilMs = now + 300;
  slotEl.classList.toggle('is-collapsed', !open);
  slotEl.setAttribute('aria-hidden', open ? 'false' : 'true');
  toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');

  if (isLeft) {
    toggleBtn.textContent = open ? '<' : '>';
    if (refreshDevicesTimerId !== null) {
      clearTimeout(refreshDevicesTimerId);
      refreshDevicesTimerId = null;
    }
    if (open) {
      refreshDevicesTimerId = setTimeout(() => {
        refreshDevicesTimerId = null;
        sharedCamera.refreshDevices();
      }, 310);
    }
  } else {
    toggleBtn.textContent = open ? '>' : '<';
  }
}

toggleLeftBtn.addEventListener('click', () => {
  const isCurrentlyOpen = !leftSlotEl.classList.contains('is-collapsed');
  setDrawerOpen('left', !isCurrentlyOpen);
});

toggleRightBtn.addEventListener('click', () => {
  const isCurrentlyOpen = !rightSlotEl.classList.contains('is-collapsed');
  setDrawerOpen('right', !isCurrentlyOpen);
});

mountDemoById(VFX_REGISTRY[0].id);

function loop(nowMs) {
  requestAnimationFrame(loop);

  if (!rightSlotEl.classList.contains('is-collapsed') && nowMs >= slidePauseUntilMs) {
    railSelector.update(nowMs, nowMs / 1000.0);
  }
}

requestAnimationFrame(loop);
