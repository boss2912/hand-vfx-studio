function pickPreferredCamera(cams) {
  if (!cams || !cams.length) return null;
  for (let i = 0; i < cams.length; i++) {
    const lbl = cams[i].label || '';
    if (/32e6:9221|web camera/i.test(lbl) && !/integrated/i.test(lbl)) {
      return cams[i];
    }
  }
  for (let i = 0; i < cams.length; i++) {
    const lbl = cams[i].label || '';
    if (lbl && !/integrated|internal|front|ir camera|obs|virtual/i.test(lbl)) {
      return cams[i];
    }
  }
  return cams.length > 1 ? cams[cams.length - 1] : cams[0];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Manages a single hardware webcam stream (prioritizing external USB cameras)
 * and issues cloned streams to demo iframes so switching cameras or demos
 * avoids UVC NotReadableError hardware lock contention.
 */
export class CameraService {
  constructor(videoEl, options = {}) {
    this.videoEl = videoEl;
    this.onBeforeRelease = options.onBeforeRelease || null;
    this.onActiveStreamChanged = options.onActiveStreamChanged || null;
    this.autoExposure = options.autoExposure || null;
    this.masterStream = null;
    this.pendingPromise = null;
    this.activeDeviceId = null;
    this.userSelectedDeviceId = null;
    this.switchingDeviceId = null;
    this.devices = [];
    this.listeners = new Set();
    this.meta = {
      label: null,
      width: 0,
      height: 0,
      fps: 0,
      error: null,
    };

    window.__acquireSharedCameraClone = async () => {
      const stream = await this.getStream();
      return stream.clone();
    };
    window.__getSharedCameraMeta = () => ({ ...this.meta });

    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        this.handleDeviceChange();
      });
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.getState());
    return () => {
      this.listeners.delete(fn);
    };
  }

  notifyChange() {
    const state = this.getState();
    for (const fn of this.listeners) {
      fn(state);
    }
  }

  getState() {
    return {
      count: this.devices.length,
      devices: this.devices.map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Camera ${idx + 1}`,
        isActive: Boolean(this.activeDeviceId && d.deviceId === this.activeDeviceId),
      })),
      activeDeviceId: this.activeDeviceId,
      switchingDeviceId: this.switchingDeviceId,
      meta: { ...this.meta },
    };
  }

  async refreshDevices() {
    const md = navigator.mediaDevices;
    if (!md?.enumerateDevices) return [];
    try {
      const devices = await md.enumerateDevices();
      this.devices = devices.filter((d) => d.kind === 'videoinput');
      this.notifyChange();
      return this.devices;
    } catch {
      return this.devices;
    }
  }

  async handleDeviceChange() {
    const cams = await this.refreshDevices();
    const tracks = this.masterStream?.getVideoTracks?.() || [];
    const isLive = tracks.length > 0 && tracks[0].readyState === 'live';
    const activeStillPresent = Boolean(
      this.activeDeviceId && cams.some((c) => c.deviceId === this.activeDeviceId)
    );

    if (isLive && activeStillPresent) {
      if (this.userSelectedDeviceId && cams.some((c) => c.deviceId === this.userSelectedDeviceId)) {
        return;
      }
      const preferred = pickPreferredCamera(cams);
      if (preferred && preferred.deviceId && preferred.deviceId !== this.activeDeviceId) {
        this.onBeforeRelease?.();
        this.releaseMaster();
        await sleep(80);
        await this.getStream().catch(() => {});
        this.onActiveStreamChanged?.(this.activeDeviceId);
      }
      return;
    }

    if (!activeStillPresent) {
      this.userSelectedDeviceId = null;
      this.onBeforeRelease?.();
      this.releaseMaster();
      if (cams.length > 0) {
        await sleep(80);
        await this.getStream().catch(() => {});
        this.onActiveStreamChanged?.(this.activeDeviceId);
      }
    }
  }

  releaseMaster() {
    this.autoExposure?.detach();
    if (this.masterStream) {
      const tracks = this.masterStream.getTracks();
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].stop();
      }
      this.masterStream = null;
    }
    this.activeDeviceId = null;
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }

  async tryOpenDevice(md, chosen) {
    const maxAttempts = 5;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const constraints =
          chosen && chosen.deviceId
            ? {
                video: {
                  deviceId: { exact: chosen.deviceId },
                  width: { ideal: 1280 },
                  height: { ideal: 720 },
                  frameRate: { ideal: 60 },
                },
                audio: false,
              }
            : {
                video: {
                  width: { ideal: 1280 },
                  height: { ideal: 720 },
                  frameRate: { ideal: 60 },
                },
                audio: false,
              };

        let stream;
        try {
          stream = await md.getUserMedia(constraints);
        } catch (err) {
          if (err && err.name === 'OverconstrainedError' && chosen && chosen.deviceId) {
            stream = await md.getUserMedia({
              video: { deviceId: { exact: chosen.deviceId } },
              audio: false,
            });
          } else {
            throw err;
          }
        }

        const track = stream.getVideoTracks()[0];
        const st = track?.getSettings?.() || {};

        const updatedDevices = await md.enumerateDevices();
        this.devices = updatedDevices.filter((d) => d.kind === 'videoinput');

        const matchedCam =
          this.devices.find((d) => d.deviceId && d.deviceId === (st.deviceId || chosen?.deviceId)) ||
          chosen;

        if (this.videoEl) {
          this.videoEl.srcObject = stream;
          await Promise.race([
            this.videoEl.play().catch(() => {}),
            sleep(1200),
          ]);

          const deadline = Date.now() + 1200;
          while (this.videoEl.videoWidth === 0 && Date.now() < deadline) {
            await sleep(60);
          }

          if (this.videoEl.videoWidth === 0) {
            stream.getTracks().forEach((t) => t.stop());
            this.videoEl.srcObject = null;
            const stall = new Error('no frames within 2.4 s');
            stall.name = 'CameraStalledNoFrames';
            throw stall;
          }
        }

        this.masterStream = stream;
        this.autoExposure?.attach(track, this.videoEl);
        this.activeDeviceId = st.deviceId || chosen?.deviceId || null;
        this.meta = {
          label: matchedCam?.label || track?.label || 'default',
          width: (this.videoEl && this.videoEl.videoWidth) || st.width || 0,
          height: (this.videoEl && this.videoEl.videoHeight) || st.height || 0,
          fps: st.frameRate ? Math.round(st.frameRate) : 0,
          error: null,
        };

        if (track) {
          track.addEventListener('ended', () => {
            if (this.masterStream === stream) {
              this.releaseMaster();
              this.notifyChange();
            }
          });
        }

        this.notifyChange();
        return stream;
      } catch (err) {
        lastError = err;
        if (
          err &&
          (err.name === 'NotReadableError' ||
            err.name === 'TrackStartError' ||
            err.name === 'CameraStalledNoFrames') &&
          attempt < maxAttempts - 1
        ) {
          await sleep(450);
          continue;
        }
        break;
      }
    }

    throw lastError || new Error('CameraError');
  }

  async openStreamForTarget(targetDeviceId = null) {
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia || !md?.enumerateDevices) {
      throw new Error('MediaDevices unavailable');
    }

    let devices = await md.enumerateDevices();
    let cams = devices.filter((d) => d.kind === 'videoinput');
    const hasLabels = cams.some((c) => c.label && c.label.length > 0);

    if (cams.length > 1 && !hasLabels) {
      try {
        const probe = await md.getUserMedia({ video: true, audio: false });
        probe.getTracks().forEach((t) => t.stop());
        devices = await md.enumerateDevices();
        cams = devices.filter((d) => d.kind === 'videoinput');
      } catch {
        // proceed with default enumeration
      }
    }

    this.devices = cams;

    let chosen = null;
    if (targetDeviceId) {
      chosen = cams.find((c) => c.deviceId === targetDeviceId) || null;
    } else if (this.userSelectedDeviceId) {
      chosen = cams.find((c) => c.deviceId === this.userSelectedDeviceId) || null;
    }
    if (!chosen) {
      chosen = pickPreferredCamera(cams);
    }

    try {
      return await this.tryOpenDevice(md, chosen);
    } catch (primaryErr) {
      if (!targetDeviceId && !this.userSelectedDeviceId && cams.length > 1) {
        for (let i = 0; i < cams.length; i++) {
          const alt = cams[i];
          if (chosen && alt.deviceId === chosen.deviceId) continue;
          try {
            const altStream = await this.tryOpenDevice(md, alt);
            // Preferred camera failed once: say why, and keep trying to get back to it.
            console.warn(
              `[CameraService] fallback to "${alt.label}" because "${chosen?.label}" failed:`,
              primaryErr?.name,
              primaryErr?.message
            );
            this.meta.fallbackFrom = `${chosen?.label || 'camera'} (${primaryErr?.name || 'Error'})`;
            this.scheduleReturnToPreferred(chosen?.deviceId);
            return altStream;
          } catch {
            // keep trying next camera
          }
        }
      }
      this.meta.error = primaryErr
        ? `${primaryErr.name}: ${chosen?.label || 'camera'}`
        : 'CameraError';
      this.notifyChange();
      throw primaryErr;
    }
  }

  scheduleReturnToPreferred(preferredId) {
    clearTimeout(this.returnTimer);
    if (!preferredId) return;
    this.returnTimer = setTimeout(() => this.tryReturnToPreferred(preferredId), 5000);
  }

  async tryReturnToPreferred(preferredId) {
    if (this.userSelectedDeviceId || this.switchingDeviceId || this.activeDeviceId === preferredId) return;
    if (!this.devices.some((d) => d.deviceId === preferredId)) return;
    // Probe beside the running fallback camera; only swap once a real frame arrives.
    let probe = null;
    try {
      probe = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: preferredId } },
        audio: false,
      });
      const v = document.createElement('video');
      v.muted = true;
      v.srcObject = probe;
      await Promise.race([v.play().catch(() => {}), sleep(1500)]);
      const deadline = Date.now() + 1500;
      while (v.videoWidth === 0 && Date.now() < deadline) await sleep(60);
      if (v.videoWidth === 0) throw new Error('probe got no frames');
    } catch {
      this.scheduleReturnToPreferred(preferredId);
      return;
    } finally {
      probe?.getTracks().forEach((t) => t.stop());
    }
    if (this.userSelectedDeviceId || this.switchingDeviceId) return;
    console.info('[CameraService] preferred camera is back, switching');
    this.meta.fallbackFrom = null;
    this.onBeforeRelease?.();
    this.releaseMaster();
    await sleep(80);
    await this.getStream().catch(() => {});
    this.onActiveStreamChanged?.(this.activeDeviceId);
  }

  async selectCamera(deviceId) {
    if (!deviceId || this.switchingDeviceId) return;
    const tracks = this.masterStream?.getVideoTracks?.() || [];
    const isLive = tracks.length > 0 && tracks[0].readyState === 'live';
    if (deviceId === this.activeDeviceId && isLive) return;

    this.switchingDeviceId = deviceId;
    this.userSelectedDeviceId = deviceId;
    this.meta.error = null;
    this.notifyChange();

    try {
      this.onBeforeRelease?.();
      this.releaseMaster();
      await sleep(80);
      this.pendingPromise = this.openStreamForTarget(deviceId);
      await this.pendingPromise;
      this.onActiveStreamChanged?.(this.activeDeviceId);
    } finally {
      this.pendingPromise = null;
      this.switchingDeviceId = null;
      this.notifyChange();
    }
  }

  async getStream() {
    if (this.masterStream) {
      const tracks = this.masterStream.getVideoTracks();
      if (tracks.length > 0 && tracks[0].readyState === 'live') {
        return this.masterStream;
      }
      this.releaseMaster();
    }

    if (!this.pendingPromise) {
      this.pendingPromise = this.openStreamForTarget().finally(() => {
        this.pendingPromise = null;
      });
    }
    return this.pendingPromise;
  }
}
