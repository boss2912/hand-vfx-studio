import * as THREE from 'three';
import { COVER_UV_GLSL } from '../../core/cameraSource.js';

const ASCII_CHARS = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@'];

function buildAsciiAtlasTexture() {
  const cell = 64;
  const count = ASCII_CHARS.length;
  const canvas = document.createElement('canvas');
  canvas.width = cell * count;
  canvas.height = cell;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 46px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < count; i++) {
    ctx.fillText(ASCII_CHARS[i], i * cell + cell * 0.5, cell * 0.54);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  return tex;
}

const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 1.0);
}
`;

const FRAG = `
uniform sampler2D tVideo;
uniform sampler2D tAscii;
uniform vec2 uResolution;
uniform vec2 uVideoSize;
uniform vec2 uBoxCenter;
uniform vec2 uBoxHalf;
uniform float uBoxAngle;
uniform float uTime;
varying vec2 vUv;
${COVER_UV_GLSL}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 videoUv = getCoverUv(vUv, uResolution, uVideoSize);
  vec3 raw = texture2D(tVideo, videoUv).rgb;

  // Transform UV into oriented ASCII lens box space
  vec2 p = vUv - uBoxCenter;
  p.x *= aspect;
  float ca = cos(-uBoxAngle);
  float sa = sin(-uBoxAngle);
  vec2 local = vec2(p.x * ca - p.y * sa, p.x * sa + p.y * ca);

  vec2 halfScaled = vec2(uBoxHalf.x * aspect, uBoxHalf.y);
  vec2 d = abs(local) - halfScaled;
  float boxDist = max(d.x, d.y);

  if (boxDist > 0.0) {
    gl_FragColor = vec4(raw, 1.0);
    return;
  }

  // Crisp glowing border around the ASCII band
  if (boxDist > -0.006) {
    gl_FragColor = vec4(0.95, 0.25, 0.35, 1.0);
    return;
  }

  // Sample video in quantized grid cells (adapted from Shoya Kajita No.077)
  float tileSize = 44.0;
  vec2 gridUv = vUv * vec2(aspect, 1.0) * tileSize;
  vec2 cellFract = fract(gridUv);
  vec2 cellUv = floor(gridUv) / (tileSize * vec2(aspect, 1.0));
  vec2 cellVideoUv = getCoverUv(cellUv, uResolution, uVideoSize);
  vec3 cellColor = texture2D(tVideo, cellVideoUv).rgb;

  float gray = dot(cellColor, vec3(0.299, 0.587, 0.114));
  float stepSize = 0.1;
  float shift = clamp(floor(gray / stepSize) * stepSize, 0.0, 0.9);
  vec2 glyphUv = vec2(cellFract.x * stepSize + shift, cellFract.y);
  float glyph = texture2D(tAscii, glyphUv).r;

  // Cyber matrix palette blending neon emerald + subtle magenta highlights
  vec3 darkBg = vec3(0.02, 0.03, 0.04);
  vec3 neonGreen = vec3(0.05, 0.92, 0.48);
  vec3 neonCyan = vec3(0.2, 0.85, 1.0);
  vec3 tint = mix(neonGreen, neonCyan, smoothstep(0.55, 0.95, gray + 0.12 * sin(uTime)));
  vec3 finalAscii = mix(darkBg, tint * (0.45 + gray * 0.9), glyph);

  gl_FragColor = vec4(finalAscii, 1.0);
}
`;

export const asciiArtEffect = {
  id: 'asciiArt',

  drawPreview(ctx, width, height, time) {
    ctx.fillStyle = '#141418';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(width * 0.5, height * 0.5);
    ctx.rotate(Math.sin(time * 0.9) * 0.25 - 0.18);

    const bw = width * 0.72;
    const bh = height * 0.36;
    ctx.fillStyle = '#040806';
    ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);

    // Dot-matrix flickering grid inside oriented band
    const cols = 14;
    const rows = 5;
    const cw = bw / cols;
    const ch = bh / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const pulse = Math.sin(time * 4.0 + r * 1.3 + c * 0.7) * 0.5 + 0.5;
        ctx.fillStyle = `rgba(30, 235, 130, ${0.2 + pulse * 0.8})`;
        const sz = 2.0 + pulse * 3.2;
        ctx.fillRect(
          -bw * 0.5 + c * cw + (cw - sz) * 0.5,
          -bh * 0.5 + r * ch + (ch - sz) * 0.5,
          sz,
          sz
        );
      }
    }

    ctx.strokeStyle = '#ef476f';
    ctx.lineWidth = 2;
    ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);
    ctx.restore();
  },

  mount(renderer, stageEl, cameraSource) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.geometry = new THREE.PlaneGeometry(2, 2);
    this.asciiTex = buildAsciiAtlasTexture();

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        tVideo: { value: cameraSource.activeTexture },
        tAscii: { value: this.asciiTex },
        uResolution: { value: new THREE.Vector2(stageEl.clientWidth, stageEl.clientHeight) },
        uVideoSize: { value: new THREE.Vector2(cameraSource.width, cameraSource.height) },
        uBoxCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uBoxHalf: { value: new THREE.Vector2(0.3, 0.14) },
        uBoxAngle: { value: -0.2 },
        uTime: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.scene.add(this.mesh);
  },

  update({ time, hands, stageWidth, stageHeight, cameraSource }) {
    const u = this.material.uniforms;
    u.tVideo.value = cameraSource.activeTexture;
    u.uResolution.value.set(stageWidth, stageHeight);
    u.uVideoSize.value.set(cameraSource.width, cameraSource.height);
    u.uTime.value = time;

    const aspect = stageWidth / Math.max(stageHeight, 1);

    if (hands.length >= 2) {
      const p0 = hands[0].stageTips[1];
      const p1 = hands[1].stageTips[1];
      const cx = (p0.x + p1.x) * 0.5;
      const cy = (p0.y + p1.y) * 0.5;
      const dx = (p1.x - p0.x) * aspect;
      const dy = p1.y - p0.y;
      const dist = Math.max(Math.hypot(dx, dy), 0.16);
      const angle = Math.atan2(dy, dx);

      u.uBoxCenter.value.set(cx, cy);
      u.uBoxHalf.value.set((dist * 0.52) / aspect, Math.min(0.24, Math.max(0.11, dist * 0.22)));
      u.uBoxAngle.value = angle;
    } else if (hands.length === 1) {
      const h = hands[0];
      const idx = h.stageTips[1];
      const thm = h.stageTips[0];
      const spread = Math.hypot((idx.x - thm.x) * aspect, idx.y - thm.y);
      const halfH = Math.min(0.28, Math.max(0.1, spread * 1.4));
      u.uBoxCenter.value.set(idx.x, idx.y);
      u.uBoxHalf.value.set(Math.min(0.38, Math.max(0.22, halfH * 1.6)), halfH);
      u.uBoxAngle.value = Math.sin(time * 0.6) * 0.15;
    } else {
      u.uBoxCenter.value.set(0.5, 0.5);
      u.uBoxHalf.value.set(0.32, 0.13);
      u.uBoxAngle.value = Math.sin(time * 0.7) * 0.22;
    }

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
  },

  resize(width, height) {
    if (this.material) {
      this.material.uniforms.uResolution.value.set(width, height);
    }
  },

  dispose() {
    this.geometry?.dispose();
    this.material?.dispose();
    this.asciiTex?.dispose();
  },
};
