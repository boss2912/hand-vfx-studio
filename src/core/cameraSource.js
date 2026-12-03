import * as THREE from 'three';

/**
 * Shared GLSL helper that maps plane UV to mirrored cover-fit media UV.
 */
export const COVER_UV_GLSL = `
vec2 getCoverUv(vec2 uv, vec2 planeSize, vec2 mediaSize) {
  float planeAspect = planeSize.x / max(planeSize.y, 1.0);
  float mediaAspect = mediaSize.x / max(mediaSize.y, 1.0);
  vec2 scale = vec2(1.0);
  if (planeAspect > mediaAspect) {
    scale.y = mediaAspect / planeAspect;
  } else {
    scale.x = planeAspect / mediaAspect;
  }
  vec2 fitted = (uv - 0.5) * scale + 0.5;
  fitted.x = 1.0 - fitted.x;
  return clamp(fitted, 0.0, 1.0);
}
`;

/**
 * Manages the live webcam feed and provides an animated procedural canvas
 * fallback so WebGL shaders always receive live-moving visual data.
 */
export class CameraSource {
  constructor(videoElement) {
    this.videoEl = videoElement;
    this.width = 1280;
    this.height = 720;
    this.isLiveCamera = false;
    this.stream = null;

    this.fallbackCanvas = document.createElement('canvas');
    this.fallbackCanvas.width = 960;
    this.fallbackCanvas.height = 540;
    this.fallbackCtx = this.fallbackCanvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.fallbackCanvas);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.videoTexture = null;
    this.drawFallbackFrame(0);
  }

  get aspect() {
    return this.width / Math.max(this.height, 1);
  }

  get activeTexture() {
    return this.texture;
  }

  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      });

      this.stream = stream;
      this.videoEl.srcObject = stream;
      await this.videoEl.play().catch(() => {});

      const settings = stream.getVideoTracks()[0]?.getSettings?.() || {};
      this.width = this.videoEl.videoWidth || settings.width || 1280;
      this.height = this.videoEl.videoHeight || settings.height || 720;

      const vTex = new THREE.VideoTexture(this.videoEl);
      vTex.minFilter = THREE.LinearFilter;
      vTex.magFilter = THREE.LinearFilter;
      vTex.generateMipmaps = false;
      vTex.colorSpace = THREE.SRGBColorSpace;

      this.videoTexture = vTex;
      this.texture.dispose();
      this.texture = vTex;
      this.isLiveCamera = true;
      return true;
    } catch {
      this.isLiveCamera = false;
      return false;
    }
  }

  drawFallbackFrame(timeSec) {
    const ctx = this.fallbackCtx;
    const w = this.fallbackCanvas.width;
    const h = this.fallbackCanvas.height;

    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    bgGrad.addColorStop(0, '#0d1321');
    bgGrad.addColorStop(0.5, '#1d2d44');
    bgGrad.addColorStop(1, '#3e1f47');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // High-contrast moving grid lines and luminous orbs for distortion visibility
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    const step = 48;
    const offset = (timeSec * 24) % step;
    for (let x = -step; x < w + step; x += step) {
      ctx.beginPath();
      ctx.moveTo(x + offset, 0);
      ctx.lineTo(x + offset, h);
      ctx.stroke();
    }
    for (let y = -step; y < h + step; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y + offset * 0.6);
      ctx.lineTo(w, y + offset * 0.6);
      ctx.stroke();
    }

    const orbs = [
      { cx: 0.32, cy: 0.45, rx: 140, ry: 90, speed: 0.9, r: 95, color: '#ff3b9a' },
      { cx: 0.65, cy: 0.52, rx: 130, ry: 110, speed: -0.7, r: 110, color: '#00e5ff' },
      { cx: 0.5, cy: 0.5, rx: 180, ry: 60, speed: 0.55, r: 80, color: '#ffd166' },
    ];

    for (let i = 0; i < orbs.length; i++) {
      const orb = orbs[i];
      const ox = orb.cx * w + Math.cos(timeSec * orb.speed + i) * orb.rx;
      const oy = orb.cy * h + Math.sin(timeSec * orb.speed * 1.3 + i) * orb.ry;
      const g = ctx.createRadialGradient(ox, oy, 8, ox, oy, orb.r);
      g.addColorStop(0, orb.color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(ox, oy, orb.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Central high-contrast geometric silhouette
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.rotate(timeSec * 0.25);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-90, -90, 180, 180);
    ctx.beginPath();
    ctx.arc(0, 0, 56, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  update(timeSec) {
    if (this.isLiveCamera && this.videoEl.readyState >= 2) {
      if (this.videoEl.videoWidth > 0 && this.videoEl.videoHeight > 0) {
        this.width = this.videoEl.videoWidth;
        this.height = this.videoEl.videoHeight;
      }
      if (this.videoTexture) {
        this.videoTexture.needsUpdate = true;
      }
      return;
    }

    this.width = this.fallbackCanvas.width;
    this.height = this.fallbackCanvas.height;
    this.drawFallbackFrame(timeSec);
    this.texture.needsUpdate = true;
  }

  dispose() {
    if (this.stream) {
      const tracks = this.stream.getTracks();
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].stop();
      }
    }
    this.texture.dispose();
  }
}
