import { VFX_REGISTRY } from '../config/vfxRegistry.js';

/**
 * Controls the active demo inside #stage-frame without leaking cloned webcam tracks.
 */
export class StageController {
  constructor(stageFrame) {
    this.stageFrame = stageFrame;
    this.activeDemoId = VFX_REGISTRY[0]?.id || null;
  }

  stopOutgoingClones() {
    try {
      const doc = this.stageFrame.contentDocument;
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

  mountDemo(id) {
    const item = VFX_REGISTRY.find((entry) => entry.id === id) || VFX_REGISTRY[0];
    if (!item) return;
    this.activeDemoId = item.id;
    if (this.stageFrame.getAttribute('src') !== item.url) {
      this.stopOutgoingClones();
      this.stageFrame.setAttribute('src', item.url);
    }
  }

  reloadActiveDemo() {
    try {
      if (this.stageFrame.contentWindow && this.stageFrame.getAttribute('src')) {
        this.stageFrame.contentWindow.location.reload();
        return;
      }
    } catch {
      // fallback to reassigning src below
    }
    const item = VFX_REGISTRY.find((entry) => entry.id === this.activeDemoId) || VFX_REGISTRY[0];
    if (item) {
      this.stageFrame.setAttribute('src', item.url);
    }
  }
}
