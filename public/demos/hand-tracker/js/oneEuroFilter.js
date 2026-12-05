function smoothingFactor(dt, cutoff) {
  const r = 2 * Math.PI * cutoff * dt;
  return r / (r + 1);
}

function exponentialSmoothing(a, x, xPrev) {
  return a * x + (1 - a) * xPrev;
}

/**
 * Adaptive 1D One-Euro Filter (Casiez et al., 2012):
 * suppresses static landmark jitter while preserving instant velocity response.
 */
export class OneEuroFilter {
  constructor(minCutoff = 1.2, beta = 0.16, dCutoff = 4.5) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
  }

  setParams({ minCutoff, beta, dCutoff }) {
    if (typeof minCutoff === 'number') this.minCutoff = minCutoff;
    if (typeof beta === 'number') this.beta = beta;
    if (typeof dCutoff === 'number') this.dCutoff = dCutoff;
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
  }

  filter(x, dt) {
    if (this.xPrev === null || dt <= 0) {
      this.xPrev = x;
      this.dxPrev = 0;
      return x;
    }

    const clampedDt = Math.min(Math.max(dt, 0.002), 0.12);
    const dx = (x - this.xPrev) / clampedDt;
    const aD = smoothingFactor(clampedDt, this.dCutoff);
    const dxHat = exponentialSmoothing(aD, dx, this.dxPrev);

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(clampedDt, cutoff);
    const xHat = exponentialSmoothing(a, x, this.xPrev);

    this.xPrev = xHat;
    this.dxPrev = dxHat;
    return xHat;
  }
}

/**
 * Smooths all 21 (x, y, z) landmarks of a single tracked hand independently.
 */
export class LandmarkSmoother {
  constructor(params = { minCutoff: 1.2, beta: 0.16, dCutoff: 4.5 }) {
    const dCutoff = typeof params.dCutoff === 'number' ? params.dCutoff : 4.5;
    this.channels = [];
    for (let i = 0; i < 21; i++) {
      this.channels.push({
        x: new OneEuroFilter(params.minCutoff, params.beta, dCutoff),
        y: new OneEuroFilter(params.minCutoff, params.beta, dCutoff),
        z: new OneEuroFilter(params.minCutoff, params.beta, dCutoff),
      });
    }
  }

  setParams(params) {
    for (let i = 0; i < 21; i++) {
      this.channels[i].x.setParams(params);
      this.channels[i].y.setParams(params);
      this.channels[i].z.setParams(params);
    }
  }

  reset() {
    for (let i = 0; i < 21; i++) {
      this.channels[i].x.reset();
      this.channels[i].y.reset();
      this.channels[i].z.reset();
    }
  }

  filter(landmarks, dtSec) {
    const out = new Array(21);
    for (let i = 0; i < 21; i++) {
      const lm = landmarks[i];
      const ch = this.channels[i];
      out[i] = {
        x: ch.x.filter(lm.x, dtSec),
        y: ch.y.filter(lm.y, dtSec),
        z: ch.z.filter(lm.z ?? 0, dtSec),
      };
    }
    return out;
  }
}
