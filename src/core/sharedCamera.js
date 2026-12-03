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
 * Holds a single hardware webcam stream (prioritizing external USB cameras)
 * and hands out instant stream.clone() streams to every demo iframe so switching
 * demos never hits UVC NotReadableError hardware lock contention.
 */
export class SharedCamera {
  constructor(videoEl) {
    this.videoEl = videoEl;
    this.masterStream = null;
    this.pendingPromise = null;
    this.activeDeviceId = null;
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

  async handleDeviceChange() {
    const md = navigator.mediaDevices;
    if (!md?.enumerateDevices) return;
    try {
      const devices = await md.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput');
      const preferred = pickPreferredCamera(cams);
      if (preferred && preferred.deviceId && preferred.deviceId !== this.activeDeviceId) {
        this.releaseMaster();
        await this.getStream();
      }
    } catch {
      // ignore transient enumeration errors during USB plug/unplug
    }
  }

  releaseMaster() {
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

  async openPreferredStream() {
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

    const preferred = pickPreferredCamera(cams);
    const maxAttempts = 5;
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const constraints =
          preferred && preferred.deviceId
            ? {
                video: {
                  deviceId: { exact: preferred.deviceId },
                  width: { ideal: 1280 },
                  height: { ideal: 720 },
                },
                audio: false,
              }
            : {
                video: { width: { ideal: 1280 }, height: { ideal: 720 } },
                audio: false,
              };

        const stream = await md.getUserMedia(constraints);
        const track = stream.getVideoTracks()[0];
        const st = track?.getSettings?.() || {};

        this.masterStream = stream;
        this.activeDeviceId = st.deviceId || preferred?.deviceId || null;
        this.meta = {
          label: preferred?.label || track?.label || 'default',
          width: st.width || 0,
          height: st.height || 0,
          fps: st.frameRate ? Math.round(st.frameRate) : 0,
          error: null,
        };

        if (track) {
          track.addEventListener('ended', () => {
            if (this.masterStream === stream) {
              this.releaseMaster();
            }
          });
        }

        if (this.videoEl) {
          this.videoEl.srcObject = stream;
          await this.videoEl.play().catch(() => {});
          if (this.videoEl.videoWidth > 0) {
            this.meta.width = this.videoEl.videoWidth;
            this.meta.height = this.videoEl.videoHeight;
          }
        }

        return stream;
      } catch (err) {
        lastError = err;
        if (err && (err.name === 'NotReadableError' || err.name === 'TrackStartError') && attempt < maxAttempts - 1) {
          await sleep(450);
          continue;
        }
        break;
      }
    }

    this.meta.error = lastError ? `${lastError.name}: ${preferred?.label || 'camera'}` : 'CameraError';
    throw lastError;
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
      this.pendingPromise = this.openPreferredStream().finally(() => {
        this.pendingPromise = null;
      });
    }
    return this.pendingPromise;
  }
}
