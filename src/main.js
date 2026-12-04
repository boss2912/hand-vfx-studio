import './config/theme.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/cameraDrawer.css';
import './styles/vfxRail.css';

import { VFX_REGISTRY } from './config/vfxRegistry.js';
import { ThemeService } from './services/themeService.js';
import { CameraService } from './services/cameraService.js';
import { StageController } from './components/stageController.js';
import { DrawerController } from './components/drawerController.js';
import { ThemePicker } from './components/themePicker.js';
import { CameraDrawer } from './components/cameraDrawer.js';
import { VfxRail } from './components/vfxRail/vfxRail.js';

const themeService = new ThemeService();

const stageController = new StageController(document.getElementById('stage-frame'));

const cameraService = new CameraService(document.getElementById('shared-webcam'), {
  onBeforeRelease: () => stageController.stopOutgoingClones(),
  onActiveStreamChanged: () => stageController.reloadActiveDemo(),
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
