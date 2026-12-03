import * as THREE from 'three';
import { COVER_UV_GLSL } from '../../core/cameraSource.js';

// Standard MediaPipe 21-point hand skeleton bone pairs
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 1.0);
}
`;

const FRAG = `
uniform sampler2D tVideo;
uniform vec2 uResolution;
uniform vec2 uVideoSize;
uniform vec2 uQuad0;
uniform vec2 uQuad1;
uniform vec2 uQuad2;
uniform vec2 uQuad3;
uniform float uActiveQuad;
varying vec2 vUv;
${COVER_UV_GLSL}

float cross2(vec2 a, vec2 b) {
  return a.x * b.y - a.y * b.x;
}

bool pointInTriangle(vec2 p, vec2 a, vec2 b, vec2 c) {
  float c1 = cross2(b - a, p - a);
  float c2 = cross2(c - b, p - b);
  float c3 = cross2(a - c, p - c);
  bool hasNeg = (c1 < 0.0) || (c2 < 0.0) || (c3 < 0.0);
  bool hasPos = (c1 > 0.0) || (c2 > 0.0) || (c3 > 0.0);
  return !(hasNeg && hasPos);
}

float distToSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.00001), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  vec2 baseUv = getCoverUv(vUv, uResolution, uVideoSize);
  vec3 raw = texture2D(tVideo, baseUv).rgb;

  if (uActiveQuad < 0.5) {
    gl_FragColor = vec4(raw, 1.0);
    return;
  }

  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2(vUv.x * aspect, vUv.y);
  vec2 q0 = vec2(uQuad0.x * aspect, uQuad0.y);
  vec2 q1 = vec2(uQuad1.x * aspect, uQuad1.y);
  vec2 q2 = vec2(uQuad2.x * aspect, uQuad2.y);
  vec2 q3 = vec2(uQuad3.x * aspect, uQuad3.y);

  // Split quad into 2 triangles so even slightly twisted hand frames fill properly
  bool inside = pointInTriangle(p, q0, q1, q2) || pointInTriangle(p, q0, q2, q3);

  vec3 color = raw;
  if (inside) {
    vec2 blocks = vec2(32.0 * aspect, 32.0);
    vec2 pixUv = (floor(vUv * blocks) + 0.5) / blocks;
    vec2 pixVideoUv = getCoverUv(pixUv, uResolution, uVideoSize);
    color = texture2D(tVideo, pixVideoUv).rgb;
  }

  // Crisp double-edge white frame lines matching TouchDesigner om4VRC4TU_o
  float dEdge = min(
    min(distToSegment(p, q0, q1), distToSegment(p, q1, q2)),
    min(distToSegment(p, q2, q3), distToSegment(p, q3, q0))
  );

  float outerLine = 1.0 - smoothstep(0.0022, 0.0042, dEdge);
  float innerLine = 1.0 - smoothstep(0.0016, 0.0034, abs(dEdge - 0.01));
  color = mix(color, vec3(1.0), clamp(outerLine + innerLine * 0.85, 0.0, 1.0));

  gl_FragColor = vec4(color, 1.0);
}
`;

export const handQuadPixelateEffect = {
  id: 'handQuadPixelate',

  drawPreview(ctx, width, height, time) {
    ctx.fillStyle = '#181a1f';
    ctx.fillRect(0, 0, width, height);

    const sway = Math.sin(time * 1.5) * 6;
    const q0 = { x: width * 0.28, y: height * (0.28 + sway * 0.003) };
    const q1 = { x: width * 0.72, y: height * (0.22 - sway * 0.003) };
    const q2 = { x: width * 0.75, y: height * (0.72 - sway * 0.003) };
    const q3 = { x: width * 0.25, y: height * (0.78 + sway * 0.003) };

    // Pixelated mosaic grid clipped inside quad
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(q0.x, q0.y);
    ctx.lineTo(q1.x, q1.y);
    ctx.lineTo(q2.x, q2.y);
    ctx.lineTo(q3.x, q3.y);
    ctx.closePath();
    ctx.clip();

    const step = 11;
    for (let y = 12; y < height - 10; y += step) {
      for (let x = 24; x < width - 24; x += step) {
        const tone = 65 + Math.floor((Math.sin(x * 0.25 + y * 0.17 + time * 1.5) * 0.5 + 0.5) * 145);
        ctx.fillStyle = `rgb(${tone}, ${Math.floor(tone * 0.85)}, ${Math.floor(tone * 0.72)})`;
        ctx.fillRect(x, y, step - 1, step - 1);
      }
    }
    ctx.restore();

    // Double white border
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(q0.x, q0.y);
    ctx.lineTo(q1.x, q1.y);
    ctx.lineTo(q2.x, q2.y);
    ctx.lineTo(q3.x, q3.y);
    ctx.closePath();
    ctx.stroke();

    // Miniature green/red hand skeletons on left & right sides
    const drawMiniSkeleton = (bx, dir) => {
      const joints = [
        [bx, height * 0.8],
        [bx - dir * 8, height * 0.56],
        [bx, height * 0.34],
        [bx + dir * 7, height * 0.3],
        [bx + dir * 13, height * 0.42],
      ];
      ctx.strokeStyle = '#00ff44';
      ctx.lineWidth = 1.6;
      for (let i = 1; i < joints.length; i++) {
        ctx.beginPath();
        ctx.moveTo(joints[0][0], joints[0][1]);
        ctx.lineTo(joints[i][0], joints[i][1]);
        ctx.stroke();
      }
      ctx.fillStyle = '#ff2222';
      for (let i = 0; i < joints.length; i++) {
        ctx.beginPath();
        ctx.arc(joints[i][0], joints[i][1], 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    drawMiniSkeleton(width * 0.16, 1);
    drawMiniSkeleton(width * 0.84, -1);
  },

  mount(renderer, stageEl, cameraSource) {
    this.renderer = renderer;
    this.stageEl = stageEl;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.geometry = new THREE.PlaneGeometry(2, 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        tVideo: { value: cameraSource.activeTexture },
        uResolution: { value: new THREE.Vector2(stageEl.clientWidth, stageEl.clientHeight) },
        uVideoSize: { value: new THREE.Vector2(cameraSource.width, cameraSource.height) },
        uQuad0: { value: new THREE.Vector2(0.28, 0.68) },
        uQuad1: { value: new THREE.Vector2(0.72, 0.72) },
        uQuad2: { value: new THREE.Vector2(0.74, 0.28) },
        uQuad3: { value: new THREE.Vector2(0.26, 0.24) },
        uActiveQuad: { value: 1.0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.scene.add(this.mesh);

    // Overlay 2D canvas inside #main-stage for crisp green bones + red landmark dots
    this.overlay = document.createElement('canvas');
    this.overlay.style.position = 'absolute';
    this.overlay.style.inset = '0';
    this.overlay.style.width = '100%';
    this.overlay.style.height = '100%';
    this.overlay.style.pointerEvents = 'none';
    this.overlayCtx = this.overlay.getContext('2d');
    this.stageEl.appendChild(this.overlay);
    this.resize(stageEl.clientWidth, stageEl.clientHeight);
  },

  update({ time, hands, stageWidth, stageHeight, cameraSource }) {
    const u = this.material.uniforms;
    u.tVideo.value = cameraSource.activeTexture;
    u.uResolution.value.set(stageWidth, stageHeight);
    u.uVideoSize.value.set(cameraSource.width, cameraSource.height);

    if (hands.length >= 2) {
      // Sort left-to-right by wrist X so quad edges never bowtie-cross
      const sorted = [...hands].sort((a, b) => a.stageLandmarks[0].x - b.stageLandmarks[0].x);
      const left = sorted[0];
      const right = sorted[1];

      const lTop = left.stageTips[1];
      const lBot = left.stageLandmarks[0];
      const rTop = right.stageTips[1];
      const rBot = right.stageLandmarks[0];

      u.uQuad0.value.set(lTop.x, lTop.y);
      u.uQuad1.value.set(rTop.x, rTop.y);
      u.uQuad2.value.set(rBot.x, rBot.y);
      u.uQuad3.value.set(lBot.x, lBot.y);
      u.uActiveQuad.value = 1.0;
    } else if (hands.length === 1) {
      const h = hands[0];
      const idx = h.stageTips[1];
      const thm = h.stageTips[0];
      const cx = (idx.x + thm.x) * 0.5;
      const cy = (idx.y + thm.y) * 0.5;
      const w = 0.2;
      const hh = 0.22;
      u.uQuad0.value.set(cx - w, cy + hh);
      u.uQuad1.value.set(cx + w, cy + hh);
      u.uQuad2.value.set(cx + w, cy - hh);
      u.uQuad3.value.set(cx - w, cy - hh);
      u.uActiveQuad.value = 1.0;
    } else {
      const sway = Math.sin(time * 1.1) * 0.04;
      u.uQuad0.value.set(0.27, 0.72 + sway);
      u.uQuad1.value.set(0.73, 0.74 - sway);
      u.uQuad2.value.set(0.75, 0.28 - sway);
      u.uQuad3.value.set(0.25, 0.26 + sway);
      u.uActiveQuad.value = 1.0;
    }

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);

    this.drawSkeletonOverlay(hands, stageWidth, stageHeight);
  },

  drawSkeletonOverlay(hands, stageWidth, stageHeight) {
    const ctx = this.overlayCtx;
    ctx.clearRect(0, 0, stageWidth, stageHeight);

    for (let h = 0; h < hands.length; h++) {
      const pts = hands[h].stageLandmarks;

      ctx.strokeStyle = '#00ff44';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let i = 0; i < HAND_CONNECTIONS.length; i++) {
        const [a, b] = HAND_CONNECTIONS[i];
        const pa = pts[a];
        const pb = pts[b];
        ctx.beginPath();
        ctx.moveTo(pa.x * stageWidth, (1.0 - pa.y) * stageHeight);
        ctx.lineTo(pb.x * stageWidth, (1.0 - pb.y) * stageHeight);
        ctx.stroke();
      }

      ctx.fillStyle = '#ff2222';
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        ctx.beginPath();
        ctx.arc(p.x * stageWidth, (1.0 - p.y) * stageHeight, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  },

  resize(width, height) {
    if (this.material) {
      this.material.uniforms.uResolution.value.set(width, height);
    }
    if (this.overlay) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.overlay.width = Math.max(1, Math.floor(width * dpr));
      this.overlay.height = Math.max(1, Math.floor(height * dpr));
      this.overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  },

  dispose() {
    this.geometry?.dispose();
    this.material?.dispose();
    if (this.overlay && this.overlay.parentNode) {
      this.overlay.parentNode.removeChild(this.overlay);
    }
  },
};
