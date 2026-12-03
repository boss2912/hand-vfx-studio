// Interactive Metaball — WebGL2 liquid metaball refraction + MediaPipe hand deformation

const canvas = document.getElementById('gl');
const video = document.getElementById('video');
const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });

const LOBE_COUNT = 6;
const HAND_COUNT = 4; // up to 2 hands x (index + thumb/palm)

const VERT_SRC = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

#define LOBE_COUNT 6
#define HAND_COUNT 4

uniform sampler2D uVideo;
uniform vec2 uResolution;
uniform vec2 uVideoSize;
uniform float uTime;
uniform vec4 uLobes[LOBE_COUNT];   // xy = pos (aspect-corrected center=0), z = radius, w = unused
uniform vec4 uHands[HAND_COUNT];   // xy = pos (aspect-corrected), z = pushRadius, w = active (0/1)

in vec2 vUv;
out vec4 fragColor;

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

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float smax(float a, float b, float k) {
  return -smin(-a, -b, k);
}

float mapMetaball(vec2 p) {
  float d = 10.0;
  for (int i = 0; i < LOBE_COUNT; i++) {
    vec4 l = uLobes[i];
    float wobble = 0.012 * sin(uTime * 2.1 + float(i) * 1.7 + p.x * 8.0) * cos(uTime * 1.6 + p.y * 7.0);
    float sphere = length(p - l.xy) - (l.z + wobble);
    d = (i == 0) ? sphere : smin(d, sphere, 0.14);
  }

  // Smooth indentation carved by hands/fingertips
  for (int j = 0; j < HAND_COUNT; j++) {
    vec4 h = uHands[j];
    if (h.w > 0.5) {
      float handDist = length(p - h.xy) - h.z;
      d = smax(d, -handDist, 0.09);
    }
  }
  return d;
}

vec2 calcNormal2D(vec2 p) {
  float e = 0.0028;
  return normalize(vec2(
    mapMetaball(p + vec2(e, 0.0)) - mapMetaball(p - vec2(e, 0.0)),
    mapMetaball(p + vec2(0.0, e)) - mapMetaball(p - vec2(0.0, e))
  ));
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);

  vec2 bgUv = getCoverUv(vUv, uResolution, uVideoSize);
  vec3 bg = texture(uVideo, bgUv).rgb;

  float d = mapMetaball(p);
  float inside = 1.0 - smoothstep(-0.008, 0.005, d);

  if (inside <= 0.001) {
    // Subtle outer white aura right outside the liquid rim
    float outerGlow = exp(-max(d, 0.0) * 58.0) * 0.25;
    fragColor = vec4(bg + vec3(outerGlow), 1.0);
    return;
  }

  vec2 n2 = calcNormal2D(p);
  float depth = clamp(-d * 4.5, 0.0, 1.0);
  float nz = sqrt(max(0.0, 1.0 - dot(n2, n2) * 0.72));
  vec3 normal = normalize(vec3(n2 * (1.0 - depth * 0.35), nz));

  // Chromatic lens refraction matching thick clear liquid
  vec2 refractBase = n2 * (0.085 + 0.045 * (1.0 - depth));
  vec2 uvR = getCoverUv(vUv - refractBase * 1.15, uResolution, uVideoSize);
  vec2 uvG = getCoverUv(vUv - refractBase * 1.00, uResolution, uVideoSize);
  vec2 uvB = getCoverUv(vUv - refractBase * 0.85, uResolution, uVideoSize);

  vec3 refracted = vec3(
    texture(uVideo, uvR).r,
    texture(uVideo, uvG).g,
    texture(uVideo, uvB).b
  );

  // Specular highlights + bright white liquid Fresnel rim
  vec3 lightDir1 = normalize(vec3(-0.55, 0.72, 0.85));
  vec3 lightDir2 = normalize(vec3(0.6, -0.45, 0.65));
  float spec1 = pow(max(dot(normal, lightDir1), 0.0), 36.0);
  float spec2 = pow(max(dot(normal, lightDir2), 0.0), 20.0);

  float rimBand = smoothstep(-0.032, -0.004, d) * (1.0 - smoothstep(-0.004, 0.006, d));
  float innerRim = smoothstep(-0.065, -0.014, d) * 0.45;
  float fresnel = pow(1.0 - nz, 2.2);

  vec3 liquidTint = refracted * vec3(0.96, 0.99, 1.04) + vec3(0.04, 0.06, 0.09);
  liquidTint += vec3(1.0) * (spec1 * 0.85 + spec2 * 0.35 + fresnel * 0.55);
  liquidTint = mix(liquidTint, vec3(0.96, 0.98, 1.0), clamp(rimBand * 0.95 + innerRim * 0.3, 0.0, 1.0));

  vec3 finalColor = mix(bg, liquidTint, inside);
  fragColor = vec4(finalColor, 1.0);
}
`;

function compileShader(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) || 'Shader error');
  }
  return s;
}

const program = gl.createProgram();
gl.attachShader(program, compileShader(gl.VERTEX_SHADER, VERT_SRC));
gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, FRAG_SRC));
gl.linkProgram(program);

const vao = gl.createVertexArray();
gl.bindVertexArray(vao);
const vbo = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
const aPosLoc = gl.getAttribLocation(program, 'aPos');
gl.enableVertexAttribArray(aPosLoc);
gl.vertexAttribPointer(aPosLoc, 2, gl.FLOAT, false, 0, 0);

const uVideoLoc = gl.getUniformLocation(program, 'uVideo');
const uResLoc = gl.getUniformLocation(program, 'uResolution');
const uVidSizeLoc = gl.getUniformLocation(program, 'uVideoSize');
const uTimeLoc = gl.getUniformLocation(program, 'uTime');
const uLobesLoc = gl.getUniformLocation(program, 'uLobes[0]');
const uHandsLoc = gl.getUniformLocation(program, 'uHands[0]');

const videoTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, videoTex);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

// Animated procedural camera fallback when webcam is unavailable
const fallbackCanvas = document.createElement('canvas');
fallbackCanvas.width = 960;
fallbackCanvas.height = 540;
const fallbackCtx = fallbackCanvas.getContext('2d');
let isLiveCamera = false;
let mediaWidth = 960;
let mediaHeight = 540;

function drawFallback(timeSec) {
  const w = fallbackCanvas.width;
  const h = fallbackCanvas.height;
  const g = fallbackCtx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#182232');
  g.addColorStop(0.5, '#2b3d52');
  g.addColorStop(1, '#3b2442');
  fallbackCtx.fillStyle = g;
  fallbackCtx.fillRect(0, 0, w, h);

  fallbackCtx.strokeStyle = 'rgba(255,255,255,0.16)';
  fallbackCtx.lineWidth = 2;
  const step = 48;
  const shift = (timeSec * 20) % step;
  for (let x = -step; x < w + step; x += step) {
    fallbackCtx.beginPath();
    fallbackCtx.moveTo(x + shift, 0);
    fallbackCtx.lineTo(x + shift, h);
    fallbackCtx.stroke();
  }
  for (let y = -step; y < h + step; y += step) {
    fallbackCtx.beginPath();
    fallbackCtx.moveTo(0, y + shift * 0.5);
    fallbackCtx.lineTo(w, y + shift * 0.5);
    fallbackCtx.stroke();
  }

  const cx = w * 0.5 + Math.cos(timeSec * 0.6) * 120;
  const cy = h * 0.5 + Math.sin(timeSec * 0.8) * 70;
  const orb = fallbackCtx.createRadialGradient(cx, cy, 10, cx, cy, 150);
  orb.addColorStop(0, 'rgba(255, 190, 120, 0.9)');
  orb.addColorStop(1, 'rgba(255, 190, 120, 0)');
  fallbackCtx.fillStyle = orb;
  fallbackCtx.beginPath();
  fallbackCtx.arc(cx, cy, 150, 0, Math.PI * 2);
  fallbackCtx.fill();
}

// Spring-damper metaball lobe state
const lobes = Array.from({ length: LOBE_COUNT }, (_, i) => {
  const angle = (i / LOBE_COUNT) * Math.PI * 2;
  const dist = i === 0 ? 0.0 : 0.13;
  return {
    bx: Math.cos(angle) * dist,
    by: Math.sin(angle) * dist,
    x: Math.cos(angle) * dist,
    y: Math.sin(angle) * dist,
    vx: 0,
    vy: 0,
    r: i === 0 ? 0.19 : 0.115 + (i % 2) * 0.02,
    phase: i * 1.1,
  };
});

// Tracked hands + mouse fallback
let trackedHands = [];
const mousePointer = { active: false, x: 0.5, y: 0.5, down: false, lastMs: 0 };

window.addEventListener('pointermove', (e) => {
  mousePointer.x = e.clientX / Math.max(window.innerWidth, 1);
  mousePointer.y = e.clientY / Math.max(window.innerHeight, 1);
  mousePointer.active = true;
  mousePointer.lastMs = performance.now();
});
window.addEventListener('pointerdown', () => {
  mousePointer.down = true;
  mousePointer.active = true;
  mousePointer.lastMs = performance.now();
});
window.addEventListener('pointerup', () => {
  mousePointer.down = false;
});

async function startCameraAndTracking() {
  if (!navigator.mediaDevices?.getUserMedia) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play().catch(() => {});
    isLiveCamera = true;

    const [track] = stream.getVideoTracks();
    if ('MediaStreamTrackProcessor' in window && track) {
      const processor = new MediaStreamTrackProcessor({ track });
      const worker = new Worker('./workers/hands.worker.js');
      worker.onmessage = (ev) => {
        const d = ev.data;
        if (d && d.type === 'tips' && Array.isArray(d.tips)) {
          const next = [];
          const parentHands = [];
          for (let i = 0; i < d.tips.length; i++) {
            const item = d.tips[i];
            const ix = item.idx ? item.idx.x : item.x;
            const iy = item.idx ? item.idx.y : item.y;
            if (typeof ix !== 'number' || typeof iy !== 'number') continue;
            const mirroredX = 1.0 - ix;
            let pinching = false;
            if (item.th) {
              pinching = Math.hypot(ix - item.th.x, iy - item.th.y) < 0.065;
            }
            next.push({ x: mirroredX, y: iy, r: pinching ? 0.14 : 0.1 });
            if (item.th) {
              next.push({ x: 1.0 - item.th.x, y: item.th.y, r: 0.08 });
            }
            parentHands.push({ id: item.id ?? i, x: mirroredX, y: iy, isPinching: pinching });
          }
          trackedHands = next;
          try {
            window.parent.postMessage({ type: 'vfx-hand-tips', hands: parentHands, nowMs: d.nowMs || performance.now() }, '*');
          } catch {}
        }
      };
      worker.postMessage(
        {
          type: 'init',
          baseURL: window.location.origin + '/demos/073/',
          readable: processor.readable,
          options: { numHands: 2, targetFPS: 30 },
        },
        [processor.readable]
      );
    }
  } catch {
    isLiveCamera = false;
  }
}

startCameraAndTracking();

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
  gl.viewport(0, 0, canvas.width, canvas.height);
}
window.addEventListener('resize', resize);
resize();

let lastMs = performance.now();
const lobeData = new Float32Array(LOBE_COUNT * 4);
const handData = new Float32Array(HAND_COUNT * 4);

function render(nowMs) {
  requestAnimationFrame(render);
  const dt = Math.min((nowMs - lastMs) / 1000.0, 0.04);
  lastMs = nowMs;
  const t = nowMs / 1000.0;

  const aspect = canvas.width / Math.max(canvas.height, 1);

  // Build active hand force list in aspect-corrected centered space
  const activeForces = [];
  if (trackedHands.length > 0) {
    for (let i = 0; i < Math.min(trackedHands.length, HAND_COUNT); i++) {
      const h = trackedHands[i];
      activeForces.push({
        x: (h.x - 0.5) * aspect,
        y: (0.5 - h.y),
        r: h.r,
      });
    }
  } else if (mousePointer.active && nowMs - mousePointer.lastMs < 5000) {
    activeForces.push({
      x: (mousePointer.x - 0.5) * aspect,
      y: (0.5 - mousePointer.y),
      r: mousePointer.down ? 0.14 : 0.1,
    });
  }

  // Update spring-damper metaball lobes
  for (let i = 0; i < LOBE_COUNT; i++) {
    const l = lobes[i];
    const targetX = l.bx + Math.cos(t * 0.9 + l.phase) * 0.055;
    const targetY = l.by + Math.sin(t * 1.15 + l.phase) * 0.055;

    let fx = (targetX - l.x) * 18.0;
    let fy = (targetY - l.y) * 18.0;

    for (let j = 0; j < activeForces.length; j++) {
      const f = activeForces[j];
      const dx = l.x - f.x;
      const dy = l.y - f.y;
      const dist = Math.max(Math.hypot(dx, dy), 0.001);
      const pushRange = l.r + f.r + 0.14;
      if (dist < pushRange) {
        const strength = (1.0 - dist / pushRange) * 32.0;
        fx += (dx / dist) * strength;
        fy += (dy / dist) * strength;
      }
    }

    l.vx = (l.vx + fx * dt) * Math.exp(-5.5 * dt);
    l.vy = (l.vy + fy * dt) * Math.exp(-5.5 * dt);
    l.x += l.vx * dt;
    l.y += l.vy * dt;

    lobeData[i * 4 + 0] = l.x;
    lobeData[i * 4 + 1] = l.y;
    lobeData[i * 4 + 2] = l.r;
    lobeData[i * 4 + 3] = 0;
  }

  for (let j = 0; j < HAND_COUNT; j++) {
    if (j < activeForces.length) {
      handData[j * 4 + 0] = activeForces[j].x;
      handData[j * 4 + 1] = activeForces[j].y;
      handData[j * 4 + 2] = activeForces[j].r;
      handData[j * 4 + 3] = 1.0;
    } else {
      handData[j * 4 + 3] = 0.0;
    }
  }

  gl.bindTexture(gl.TEXTURE_2D, videoTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  if (isLiveCamera && video.readyState >= 2) {
    mediaWidth = video.videoWidth || 1280;
    mediaHeight = video.videoHeight || 720;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
  } else {
    mediaWidth = fallbackCanvas.width;
    mediaHeight = fallbackCanvas.height;
    drawFallback(t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fallbackCanvas);
  }

  gl.useProgram(program);
  gl.bindVertexArray(vao);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, videoTex);
  gl.uniform1i(uVideoLoc, 0);
  gl.uniform2f(uResLoc, canvas.width, canvas.height);
  gl.uniform2f(uVidSizeLoc, mediaWidth, mediaHeight);
  gl.uniform1f(uTimeLoc, t);
  gl.uniform4fv(uLobesLoc, lobeData);
  gl.uniform4fv(uHandsLoc, handData);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

requestAnimationFrame(render);
