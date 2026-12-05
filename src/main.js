import './config/theme.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/cameraDrawer.css';
import './styles/vfxRail.css';

import { VFX_REGISTRY } from './config/vfxRegistry.js';
import { ThemeService } from './services/themeService.js';
import { CameraService } from './services/cameraService.js';
import { AutoExposureService } from './services/autoExposureService.js';
import { StageController } from './components/stageController.js';
import { DrawerController } from './components/drawerController.js';
import { ThemePicker } from './components/themePicker.js';
import { CameraDrawer } from './components/cameraDrawer.js';
import { VfxRail } from './components/vfxRail/vfxRail.js';
import { HandBridgeService } from './services/handBridgeService.js';

const themeService = new ThemeService();

const stageController = new StageController(document.getElementById('stage-frame'));

const handBridgeService = new HandBridgeService({
  linkBadgeEl: document.getElementById('tracker-link-badge'),
  handCursorBtnEl: document.getElementById('hand-cursor-btn'),
  cursorEl: document.getElementById('hand-cursor'),
  stageFrameEl: document.getElementById('stage-frame'),
});

let trackerPopup = null;

function stopTrackerPopupTracks() {
  try {
    if (!trackerPopup || trackerPopup.closed) return;
    const videos = trackerPopup.document?.querySelectorAll?.('video') || [];
    for (let i = 0; i < videos.length; i++) {
      const src = videos[i].srcObject;
      if (src && typeof src.getTracks === 'function') {
        src.getTracks().forEach((t) => t.stop());
        videos[i].srcObject = null;
      }
    }
  } catch {
    // ignore closed or cross-window access race
  }
}

const openTrackerBtn = document.getElementById('open-tracker-btn');
if (openTrackerBtn) {
  openTrackerBtn.addEventListener('click', () => {
    trackerPopup = window.open(
      '/demos/hand-tracker/index.html',
      'hand_vfx_tracker_screen',
      'width=1280,height=760'
    );
    trackerPopup?.focus?.();
  });
}

const handCursorBtn = document.getElementById('hand-cursor-btn');
if (handCursorBtn) {
  handCursorBtn.addEventListener('click', () => {
    handBridgeService.toggleHandCursor();
  });
}

const cameraService = new CameraService(document.getElementById('shared-webcam'), {
  autoExposure: new AutoExposureService({ targetFps: 30 }),
  onBeforeRelease: () => {
    stageController.stopOutgoingClones();
    stopTrackerPopupTracks();
  },
  onActiveStreamChanged: () => {
    stageController.reloadActiveDemo();
    try {
      if (trackerPopup && !trackerPopup.closed) {
        trackerPopup.location.reload();
      }
    } catch {
      // ignore closed popup race
    }
  },
});

new ThemePicker({
  listEl: document.getElementById('theme-list'),
  themeService,
});

new CameraDrawer({
  countEl: document.getElementById('camera-count'),
  listEl: document.getElementById('camera-list'),
  cameraService,
});

const vfxRail = new VfxRail({
  railEl: document.getElementById('vfx-rail'),
  cameraService,
  effects: VFX_REGISTRY,
  onSelect: (id) => stageController.mountDemo(id),
});

const drawers = new DrawerController({
  leftSlotEl: document.getElementById('left-slot'),
  rightSlotEl: document.getElementById('right-slot'),
  toggleLeftBtn: document.getElementById('toggle-left-btn'),
  toggleRightBtn: document.getElementById('toggle-right-btn'),
  onBeforeOpenRight: (now) => {
    if (vfxRail.lastPreviewMs === 0) {
      vfxRail.update(now, now / 1000.0);
    }
  },
  onAfterOpenLeft: () => cameraService.refreshDevices(),
});

cameraService
  .getStream()
  .then(() => cameraService.refreshDevices())
  .catch(() => cameraService.refreshDevices());

stageController.mountDemo(VFX_REGISTRY[0]?.id);

function loop(nowMs) {
  requestAnimationFrame(loop);
  if (drawers.isRightOpen() && !drawers.isSlidePaused(nowMs)) {
    vfxRail.update(nowMs, nowMs / 1000.0);
  }
}

requestAnimationFrame(loop);
