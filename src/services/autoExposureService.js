/**
 * Auto exposure that keeps the webcam at its full frame rate (30 fps).
 *
 * Why: in camera "continuous" (auto) exposure mode, a dim room makes the camera
 * lengthen exposure past 1/30 s, which drops delivery to ~20 fps (measured on both
 * Web Camera 32e6:9221 and ASUS FHD webcam). Locking exposure <= 1/fps restores 30 fps.
 *
 * How: every TICK_MS, measure average brightness (luma) of the live video and nudge
 *   1) exposureTime, never above the frame-time cap, then
 *   2) camera brightness, only when exposure is already at the cap.
 * A dead band (LUMA_LOW..LUMA_HIGH) prevents back-and-forth flicker.
 *
 * Camera settings persist inside the device after the page closes (tested), so
 * detach() and pagehide restore exposureMode = 'continuous' for other apps.
 */

const TICK_MS = 500;
const LUMA_LOW = 0.32; // darker than this -> brighten
const LUMA_HIGH = 0.6; // brighter than this -> darken
const EXPOSURE_STEP_RATIO = 1.3;
const FRAME_TIME_MARGIN = 0.9; // request a bit under 1/fps
// Some cameras only accept exposure in x2 steps and ROUND UP (tested on both cameras:
// request 313.7 -> camera uses 625 = 16 fps; request 300 -> 312.5 = 30 fps),
// so apply() always reads back the real value and backs off if it exceeds one frame.
const BRIGHTNESS_MAX_FRACTION = 0.4; // use at most 40% of the positive brightness range

function snapToStep(value, range) {
  const step = range.step || 1;
  const snapped = Math.round((value - range.min) / step) * step + range.min;
  return Math.min(range.max, Math.max(range.min, snapped));
}

export class AutoExposureService {
  constructor({ targetFps = 30 } = {}) {
    this.targetFps = targetFps;
    this.track = null;
    this.videoEl = null;
    this.timer = null;
    this.busy = false;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 64;
    this.canvas.height = 36;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.state = { active: false, reason: 'idle', luma: null, exposureTime: null, brightness: null };
    window.__autoExposure = this.state;

    window.addEventListener('pagehide', () => this.detach());
  }

  async attach(track, videoEl) {
    this.detach();
    const caps = track?.getCapabilities?.() || {};
    if (!caps.exposureMode?.includes('manual') || !caps.exposureTime) {
      this.setState({ active: false, reason: 'camera has no manual exposure' });
      return;
    }

    this.track = track;
    this.videoEl = videoEl;
    this.expRange = caps.exposureTime;
    this.frameLimit = 10000 / this.targetFps; // one frame time, unit: 100 us
    this.expCap = snapToStep(
      Math.min(caps.exposureTime.max, (10000 / this.targetFps) * FRAME_TIME_MARGIN), // unit: 100 us
      caps.exposureTime
    );
    this.briRange = caps.brightness || null;
    const st = track.getSettings();
    this.briDefault = typeof st.brightness === 'number' ? st.brightness : 0;
    this.briMax = this.briRange
      ? this.briDefault + (this.briRange.max - this.briDefault) * BRIGHTNESS_MAX_FRACTION
      : this.briDefault;

    // Start from what auto exposure picked, clamped to the cap: no sudden flash.
    this.exposure = snapToStep(Math.min(st.exposureTime || this.expCap, this.expCap), caps.exposureTime);
    this.brightness = this.briDefault;

    const ok = await this.apply();
    if (!ok || this.track !== track) return;
    this.setState({ active: true, reason: 'running' });
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  detach() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const track = this.track;
    this.track = null;
    this.videoEl = null;
    if (track && track.readyState === 'live') {
      track
        .applyConstraints({ advanced: [{ exposureMode: 'continuous', brightness: this.briDefault }] })
        .catch(() => {});
    }
    this.setState({ active: false, reason: 'idle' });
  }

  measureLuma() {
    const v = this.videoEl;
    if (!v || v.videoWidth === 0 || !this.ctx) return null;
    this.ctx.drawImage(v, 0, 0, this.canvas.width, this.canvas.height);
    const px = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) {
      sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    }
    return sum / (px.length / 4) / 255;
  }

  async tick() {
    if (this.busy || !this.track || this.track.readyState !== 'live') return;
    const luma = this.measureLuma();
    if (luma === null) return;
    this.setState({ luma: Math.round(luma * 1000) / 1000 });

    let changed = false;
    if (luma < LUMA_LOW) {
      if (this.exposure < this.expCap) {
        this.exposure = snapToStep(Math.min(this.expCap, this.exposure * EXPOSURE_STEP_RATIO), this.expRange);
        changed = true;
      } else if (this.briRange && this.brightness < this.briMax) {
        this.brightness = Math.min(this.briMax, this.brightness + (this.briRange.step || 1) * 4);
        changed = true;
      }
    } else if (luma > LUMA_HIGH) {
      if (this.briRange && this.brightness > this.briDefault) {
        this.brightness = Math.max(this.briDefault, this.brightness - (this.briRange.step || 1) * 4);
        changed = true;
      } else if (this.exposure > this.expRange.min) {
        const before = this.exposure;
        this.exposure = snapToStep(Math.max(this.expRange.min, this.exposure / EXPOSURE_STEP_RATIO), this.expRange);
        await this.apply();
        if (this.exposure >= before && before > this.expRange.min) {
          // camera rounded back up to the same step: drop a whole x2 step instead
          this.exposure = snapToStep(Math.max(this.expRange.min, before / 2), this.expRange);
          await this.apply();
        }
        return;
      }
    }
    if (changed) await this.apply();
  }

  async apply() {
    if (!this.track) return false;
    this.busy = true;
    const c = { exposureMode: 'manual', exposureTime: this.exposure };
    if (this.briRange) c.brightness = Math.round(this.brightness);
    try {
      await this.track.applyConstraints({ advanced: [c] });
      let real = this.track.getSettings().exposureTime ?? c.exposureTime;
      const backedOff = real > this.frameLimit;
      for (let i = 0; i < 4 && real > this.frameLimit; i++) {
        // camera rounded up past one frame time -> fps would drop; back off
        c.exposureTime = snapToStep(Math.min(c.exposureTime, real) * 0.5, this.expRange);
        await this.track.applyConstraints({ advanced: [c] });
        real = this.track.getSettings().exposureTime ?? c.exposureTime;
      }
      if (real > this.frameLimit) {
        throw new Error('cannot keep exposure under one frame time');
      }
      this.exposure = real;
      if (backedOff) this.expCap = real; // remember the highest value that keeps full fps
      this.setState({ exposureTime: real, brightness: c.brightness ?? null });
      return true;
    } catch (err) {
      this.setState({ active: false, reason: 'applyConstraints failed: ' + (err?.name || err) });
      return false;
    } finally {
      this.busy = false;
    }
  }

  setState(patch) {
    Object.assign(this.state, patch);
  }
}
