/**
 * Renders connected camera count and device cards inside the left drawer,
 * allowing port-independent switching between any detected video inputs.
 */
export class CameraDrawer {
  constructor({ countEl, listEl, cameraService }) {
    this.countEl = countEl;
    this.listEl = listEl;
    this.cameraService = cameraService;
    this.lastRenderKey = '';

    this.unsubscribe = this.cameraService.subscribe((state) => {
      this.render(state);
    });
  }

  render(state) {
    const nextKey = JSON.stringify({
      count: state.count,
      devices: state.devices,
      switchingDeviceId: state.switchingDeviceId,
      w: state.meta?.width || 0,
      h: state.meta?.height || 0,
      err: state.meta?.error || null,
    });
    if (nextKey === this.lastRenderKey) {
      return;
    }
    this.lastRenderKey = nextKey;

    if (this.countEl) {
      this.countEl.textContent = String(state.count);
    }
    if (!this.listEl) return;

    this.listEl.innerHTML = '';

    if (state.devices.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'device-empty';
      emptyEl.textContent = 'No camera detected';
      this.listEl.appendChild(emptyEl);
    } else {
      for (let i = 0; i < state.devices.length; i++) {
        const dev = state.devices[i];
        const card = document.createElement('div');
        card.className = 'device-card';
        if (dev.isActive) {
          card.classList.add('is-active');
        }
        card.dataset.deviceId = dev.deviceId || '';

        const info = document.createElement('div');
        info.className = 'device-info';

        const nameEl = document.createElement('div');
        nameEl.className = 'device-name';
        nameEl.textContent = dev.label;
        info.appendChild(nameEl);

        if (dev.isActive && state.meta.width > 0 && state.meta.height > 0) {
          const metaEl = document.createElement('div');
          metaEl.className = 'device-meta';
          metaEl.textContent = `${state.meta.width}×${state.meta.height}`;
          info.appendChild(metaEl);
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'connect-btn';

        if (state.switchingDeviceId && state.switchingDeviceId === dev.deviceId) {
          btn.textContent = 'Connecting...';
          btn.disabled = true;
        } else if (dev.isActive) {
          btn.textContent = 'Connected';
          btn.disabled = true;
          btn.classList.add('is-connected');
        } else {
          btn.textContent = 'Connect';
          btn.disabled = Boolean(state.switchingDeviceId);
          btn.addEventListener('click', () => {
            this.cameraService.selectCamera(dev.deviceId).catch(() => {});
          });
        }

        card.appendChild(info);
        card.appendChild(btn);
        this.listEl.appendChild(card);
      }
    }

    if (state.meta?.error) {
      const errEl = document.createElement('div');
      errEl.className = 'device-error';
      errEl.textContent = state.meta.error;
      this.listEl.appendChild(errEl);
    }
  }
}
