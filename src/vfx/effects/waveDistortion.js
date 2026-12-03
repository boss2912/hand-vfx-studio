import * as THREE from 'three';
import { COVER_UV_GLSL } from '../../core/cameraSource.js';

const WAVE_AMOUNT = 16;

const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 1.0);
}
`;

const FRAG = `
#define WAVE_AMOUNT 16

uniform sampler2D tVideo;
uniform vec2 uResolution;
uniform vec2 uVideoSize;
uniform float uAspect;
uniform float uWaveOffsetPower;
uniform float uWaveColorMix;
uniform vec3 uWaveColor;
uniform vec4 uWaveA[WAVE_AMOUNT];
uniform vec4 uWaveB[WAVE_AMOUNT];
varying vec2 vUv;
${COVER_UV_GLSL}

float getDropletWaveMask(
  vec2 uv,
  vec2 center,
  float progress,
  float amplitude,
  float frequency,
  float speed,
  float radius,
  float width
) {
  if (progress <= 0.0 || progress >= 1.0) {
    return 0.0;
  }
  vec2 p = uv - center;
  p.x *= uAspect;
  float dist = length(p);
  float currentRadius = progress * radius;
  float ring = 1.0 - smoothstep(width, width + 0.025, abs(dist - currentRadius));
  float osc = sin((dist - currentRadius) * frequency - progress * speed) * 0.5 + 0.5;
  float fadeIn = smoothstep(0.0, 0.06, progress);
  float fadeOut = 1.0 - smoothstep(0.5, 1.0, progress);
  return ring * osc * amplitude * fadeIn * fadeOut;
}

float getWaveMask(vec2 uv) {
  float total = 0.0;
  for (int i = 0; i < WAVE_AMOUNT; i++) {
    vec4 a = uWaveA[i];
    vec4 b = uWaveB[i];
    total += getDropletWaveMask(uv, a.xy, a.z, a.w, b.x, b.y, b.z, b.w);
  }
  return clamp(total, 0.0, 1.0);
}

void main() {
  float waveMask = getWaveMask(vUv);
  vec2 baseUv = getCoverUv(vUv, uResolution, uVideoSize);

  // Chromatic aberration RGB displacement along wave mask (from Shoya Kajita No.080)
  float shift = waveMask * uWaveOffsetPower;
  float r = texture2D(tVideo, clamp(baseUv + vec2(shift * 0.012, shift * 0.005), 0.0, 1.0)).r;
  float g = texture2D(tVideo, clamp(baseUv + vec2(shift * 0.024, 0.0), 0.0, 1.0)).g;
  float b = texture2D(tVideo, clamp(baseUv + vec2(shift * 0.036, -shift * 0.005), 0.0, 1.0)).b;

  vec3 color = vec3(r, g, b);
  vec3 tint = mix(color, color * uWaveColor + uWaveColor * 0.35, waveMask * uWaveColorMix);
  gl_FragColor = vec4(tint, 1.0);
}
`;

export const waveDistortionEffect = {
  id: 'waveDistortion',

  drawPreview(ctx, width, height, time) {
    ctx.fillStyle = '#0c1018';
    ctx.fillRect(0, 0, width, height);

    const centers = [
      { x: width * 0.34, y: height * 0.52 },
      { x: width * 0.66, y: height * 0.48 },
    ];

    for (let c = 0; c < centers.length; c++) {
      for (let k = 0; k < 3; k++) {
        const phase = (time * 0.75 + k * 0.33 + c * 0.5) % 1.0;
        const radius = 5 + phase * 32;
        const alpha = (1.0 - phase) * 0.85;

        ctx.lineWidth = 2.2;
        ctx.strokeStyle = `rgba(255, 70, 90, ${alpha})`;
        ctx.beginPath();
        ctx.arc(centers[c].x - 2, centers[c].y, radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(70, 255, 160, ${alpha})`;
        ctx.beginPath();
        ctx.arc(centers[c].x, centers[c].y, radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(70, 175, 255, ${alpha})`;
        ctx.beginPath();
        ctx.arc(centers[c].x + 2, centers[c].y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  },

  mount(renderer, stageEl, cameraSource) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.geometry = new THREE.PlaneGeometry(2, 2);

    this.waves = Array.from({ length: WAVE_AMOUNT }, () => ({
      x: 0.5,
      y: 0.5,
      progress: 0,
      active: false,
      amplitude: 1.0,
      frequency: 42.0,
      speed: 14.0,
      radius: 0.36,
      width: 0.045,
      duration: 1.15,
    }));
    this.cursor = 0;
    this.lastSpawnMs = [0, 0];
    this.lastIdleSpawnMs = 0;

    this.waveA = Array.from({ length: WAVE_AMOUNT }, () => new THREE.Vector4(0, 0, 0, 0));
    this.waveB = Array.from({ length: WAVE_AMOUNT }, () => new THREE.Vector4(42, 14, 0.36, 0.045));

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        tVideo: { value: cameraSource.activeTexture },
        uResolution: { value: new THREE.Vector2(stageEl.clientWidth, stageEl.clientHeight) },
        uVideoSize: { value: new THREE.Vector2(cameraSource.width, cameraSource.height) },
        uAspect: { value: stageEl.clientWidth / Math.max(stageEl.clientHeight, 1) },
        uWaveOffsetPower: { value: 1.45 },
        uWaveColorMix: { value: 0.55 },
        uWaveColor: { value: new THREE.Color(0.35, 0.92, 1.0) },
        uWaveA: { value: this.waveA },
        uWaveB: { value: this.waveB },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.scene.add(this.mesh);
  },

  spawnWave(x, y, amplitude = 1.0, radius = 0.38) {
    const slot = this.waves[this.cursor];
    this.cursor = (this.cursor + 1) % WAVE_AMOUNT;
    slot.x = x;
    slot.y = y;
    slot.progress = 0.001;
    slot.active = true;
    slot.amplitude = amplitude;
    slot.radius = radius;
  },

  update({ nowMs, dt, hands, stageWidth, stageHeight, cameraSource }) {
    const u = this.material.uniforms;
    u.tVideo.value = cameraSource.activeTexture;
    u.uResolution.value.set(stageWidth, stageHeight);
    u.uVideoSize.value.set(cameraSource.width, cameraSource.height);
    u.uAspect.value = stageWidth / Math.max(stageHeight, 1);

    if (hands.length > 0) {
      for (let i = 0; i < hands.length; i++) {
        const hand = hands[i];
        const tip = hand.stageTips[1];
        const moved = Math.hypot(hand.stageVel.x, hand.stageVel.y);
        const interval = hand.isPinching ? 55 : 95;
        if (nowMs - (this.lastSpawnMs[i] || 0) > interval && (moved > 0.002 || hand.isPinching)) {
          if (tip.x >= 0 && tip.x <= 1 && tip.y >= 0 && tip.y <= 1) {
            this.spawnWave(tip.x, tip.y, hand.isPinching ? 1.25 : 0.95, hand.isPinching ? 0.44 : 0.34);
            this.lastSpawnMs[i] = nowMs;
          }
        }
      }
    } else if (nowMs - this.lastIdleSpawnMs > 620) {
      const ix = 0.32 + Math.random() * 0.36;
      const iy = 0.32 + Math.random() * 0.36;
      this.spawnWave(ix, iy, 0.85, 0.35);
      this.lastIdleSpawnMs = nowMs;
    }

    for (let i = 0; i < WAVE_AMOUNT; i++) {
      const w = this.waves[i];
      if (w.active) {
        w.progress += dt / w.duration;
        if (w.progress >= 1.0) {
          w.active = false;
          w.progress = 0;
        }
      }
      this.waveA[i].set(w.x, w.y, w.progress, w.amplitude);
      this.waveB[i].set(w.frequency, w.speed, w.radius, w.width);
    }

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
  },

  resize(width, height) {
    if (this.material) {
      this.material.uniforms.uResolution.value.set(width, height);
      this.material.uniforms.uAspect.value = width / Math.max(height, 1);
    }
  },

  dispose() {
    this.geometry?.dispose();
    this.material?.dispose();
  },
};
