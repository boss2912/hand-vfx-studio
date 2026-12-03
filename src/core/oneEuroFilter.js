/**
 * 1D One Euro Filter for smoothing noisy real-time landmark coordinates
 * while keeping fast hand motion responsive.
 */
export class OneEuroFilter {
  constructor(minCutoff = 1.2, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.lastTime = null;
    this.prevValue = 0;
    this.prevDeriv = 0;
    this.initialized = false;
  }

  alpha(cutoff, dt) {
    const tau = 1.0 / (2.0 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / dt);
  }

  filter(value, timestampMs) {
    if (!this.initialized) {
      this.initialized = true;
      this.prevValue = value;
      this.prevDeriv = 0;
      this.lastTime = timestampMs;
      return value;
    }

    const dt = Math.max((timestampMs - this.lastTime) / 1000.0, 1.0 / 240.0);
    this.lastTime = timestampMs;

    const rawDeriv = (value - this.prevValue) / dt;
    const dAlpha = this.alpha(this.dCutoff, dt);
    const smoothDeriv = dAlpha * rawDeriv + (1.0 - dAlpha) * this.prevDeriv;

    const dynamicCutoff = this.minCutoff + this.beta * Math.abs(smoothDeriv);
    const xAlpha = this.alpha(dynamicCutoff, dt);
    const smoothValue = xAlpha * value + (1.0 - xAlpha) * this.prevValue;

    this.prevValue = smoothValue;
    this.prevDeriv = smoothDeriv;
    return smoothValue;
  }

  reset() {
    this.initialized = false;
    this.lastTime = null;
    this.prevValue = 0;
    this.prevDeriv = 0;
  }
}

/**
 * 2D wrapper combining independent X and Y OneEuroFilter instances.
 */
export class OneEuroFilter2D {
  constructor(minCutoff = 1.2, beta = 0.04, dCutoff = 1.0) {
    this.fx = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter(minCutoff, beta, dCutoff);
  }

  filter(x, y, timestampMs) {
    return {
      x: this.fx.filter(x, timestampMs),
      y: this.fy.filter(y, timestampMs),
    };
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
  }
}
