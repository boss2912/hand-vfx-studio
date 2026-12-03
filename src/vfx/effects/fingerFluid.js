import * as THREE from 'three';
import { COVER_UV_GLSL } from '../../core/cameraSource.js';

const SIM_RES = 128;
const DYE_RES = 256;

const BASE_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position, 1.0);
}
`;

const SPLAT_FRAG = `
uniform sampler2D uTarget;
uniform vec2 uPoint;
uniform vec3 uValue;
uniform float uRadius;
uniform float uAspect;
varying vec2 vUv;

void main() {
  vec4 base = texture2D(uTarget, vUv);
  vec2 diff = vUv - uPoint;
  diff.x *= uAspect;
  float splat = exp(-dot(diff, diff) / max(uRadius, 0.0001));
  gl_FragColor = vec4(base.rgb + splat * uValue, 1.0);
}
`;

const CURL_FRAG = `
uniform sampler2D uVelocity;
uniform vec2 uTexelSize;
varying vec2 vUv;

void main() {
  float L = texture2D(uVelocity, vUv - vec2(uTexelSize.x, 0.0)).y;
  float R = texture2D(uVelocity, vUv + vec2(uTexelSize.x, 0.0)).y;
  float T = texture2D(uVelocity, vUv + vec2(0.0, uTexelSize.y)).x;
  float B = texture2D(uVelocity, vUv - vec2(0.0, uTexelSize.y)).x;
  float vorticity = R - L - T + B;
  gl_FragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
}
`;

const VORTICITY_FRAG = `
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform vec2 uTexelSize;
uniform float uCurlPower;
uniform float uDt;
varying vec2 vUv;

void main() {
  float L = texture2D(uCurl, vUv - vec2(uTexelSize.x, 0.0)).x;
  float R = texture2D(uCurl, vUv + vec2(uTexelSize.x, 0.0)).x;
  float T = texture2D(uCurl, vUv + vec2(0.0, uTexelSize.y)).x;
  float B = texture2D(uCurl, vUv - vec2(0.0, uTexelSize.y)).x;
  float C = texture2D(uCurl, vUv).x;

  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 0.0001;
  force *= uCurlPower * C;
  force.y *= -1.0;

  vec2 vel = texture2D(uVelocity, vUv).xy;
  gl_FragColor = vec4(vel + force * uDt, 0.0, 1.0);
}
`;

const DIVERGENCE_FRAG = `
uniform sampler2D uVelocity;
uniform vec2 uTexelSize;
varying vec2 vUv;

void main() {
  float L = texture2D(uVelocity, vUv - vec2(uTexelSize.x, 0.0)).x;
  float R = texture2D(uVelocity, vUv + vec2(uTexelSize.x, 0.0)).x;
  float T = texture2D(uVelocity, vUv + vec2(0.0, uTexelSize.y)).y;
  float B = texture2D(uVelocity, vUv - vec2(0.0, uTexelSize.y)).y;

  float div = 0.5 * (R - L + T - B);
  gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
}
`;

const CLEAR_FRAG = `
uniform sampler2D uTexture;
uniform float uValue;
varying vec2 vUv;

void main() {
  gl_FragColor = uValue * texture2D(uTexture, vUv);
}
`;

const PRESSURE_FRAG = `
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
uniform vec2 uTexelSize;
varying vec2 vUv;

void main() {
  float L = texture2D(uPressure, vUv - vec2(uTexelSize.x, 0.0)).x;
  float R = texture2D(uPressure, vUv + vec2(uTexelSize.x, 0.0)).x;
  float T = texture2D(uPressure, vUv + vec2(0.0, uTexelSize.y)).x;
  float B = texture2D(uPressure, vUv - vec2(0.0, uTexelSize.y)).x;
  float div = texture2D(uDivergence, vUv).x;
  float pressure = (L + R + B + T - div) * 0.25;
  gl_FragColor = vec4(pressure, 0.0, 0.0, 1.0);
}
`;

const GRADIENT_SUBTRACT_FRAG = `
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
uniform vec2 uTexelSize;
varying vec2 vUv;

void main() {
  float L = texture2D(uPressure, vUv - vec2(uTexelSize.x, 0.0)).x;
  float R = texture2D(uPressure, vUv + vec2(uTexelSize.x, 0.0)).x;
  float T = texture2D(uPressure, vUv + vec2(0.0, uTexelSize.y)).x;
  float B = texture2D(uPressure, vUv - vec2(0.0, uTexelSize.y)).x;
  vec2 vel = texture2D(uVelocity, vUv).xy;
  vel -= vec2(R - L, T - B);
  gl_FragColor = vec4(vel, 0.0, 1.0);
}
`;

const ADVECT_FRAG = `
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 uTexelSize;
uniform float uDt;
uniform float uDissipation;
varying vec2 vUv;

void main() {
  vec2 coord = vUv - uDt * texture2D(uVelocity, vUv).xy * uTexelSize;
  vec4 result = uDissipation * texture2D(uSource, clamp(coord, 0.0, 1.0));
  gl_FragColor = result;
}
`;

const COMPOSITE_FRAG = `
uniform sampler2D tVideo;
uniform sampler2D tFluid;
uniform vec2 uResolution;
uniform vec2 uVideoSize;
varying vec2 vUv;
${COVER_UV_GLSL}

void main() {
  vec2 videoUv = getCoverUv(vUv, uResolution, uVideoSize);
  vec3 bg = texture2D(tVideo, videoUv).rgb;
  vec3 fluid = texture2D(tFluid, vUv).rgb;

  // Soft 4-tap bloom glow around bright fluid core
  vec2 off = vec2(3.5) / max(uResolution, vec2(1.0));
  vec3 bloom = (
    texture2D(tFluid, vUv + vec2(off.x, 0.0)).rgb +
    texture2D(tFluid, vUv - vec2(off.x, 0.0)).rgb +
    texture2D(tFluid, vUv + vec2(0.0, off.y)).rgb +
    texture2D(tFluid, vUv - vec2(0.0, off.y)).rgb
  ) * 0.25;

  float lum = dot(fluid, vec3(0.299, 0.587, 0.114));
  vec3 coreGlow = fluid + bloom * 0.65 + vec3(1.0, 0.92, 0.98) * smoothstep(0.65, 1.6, lum) * 0.6;
  vec3 color = bg * 0.78 + coreGlow;
  gl_FragColor = vec4(color, 1.0);
}
`;

function createDoubleFBO(w, h) {
  const opts = {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
  };
  let read = new THREE.WebGLRenderTarget(w, h, opts);
  let write = new THREE.WebGLRenderTarget(w, h, opts);
  return {
    get read() {
      return read;
    },
    get write() {
      return write;
    },
    swap() {
      const tmp = read;
      read = write;
      write = tmp;
    },
    dispose() {
      read.dispose();
      write.dispose();
    },
  };
}

function createSingleFBO(w, h) {
  return new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    depthBuffer: false,
    stencilBuffer: false,
  });
}

export const fingerFluidEffect = {
  id: 'fingerFluid',

  drawPreview(ctx, width, height, time) {
    ctx.fillStyle = '#0d0d12';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    for (let i = 0; i < 16; i++) {
      const t = time * 2.2 - i * 0.14;
      const x = width * 0.5 + Math.cos(t * 1.1) * width * 0.28;
      const y = height * 0.5 + Math.sin(t * 1.7) * height * 0.24;
      const radius = Math.max(4, 18 - i * 0.85);
      const alpha = (1 - i / 16) * 0.75;
      const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
      grad.addColorStop(0, `rgba(255, 240, 255, ${alpha})`);
      grad.addColorStop(0.45, `rgba(255, 70, 175, ${alpha * 0.8})`);
      grad.addColorStop(1, 'rgba(255, 40, 140, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  },

  mount(renderer, stageEl, cameraSource) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.geometry = new THREE.PlaneGeometry(2, 2);

    this.velocity = createDoubleFBO(SIM_RES, SIM_RES);
    this.dye = createDoubleFBO(DYE_RES, DYE_RES);
    this.pressure = createDoubleFBO(SIM_RES, SIM_RES);
    this.curl = createSingleFBO(SIM_RES, SIM_RES);
    this.divergence = createSingleFBO(SIM_RES, SIM_RES);

    this.simTexel = new THREE.Vector2(1 / SIM_RES, 1 / SIM_RES);
    this.dyeTexel = new THREE.Vector2(1 / DYE_RES, 1 / DYE_RES);

    const makeMat = (fragmentShader, uniforms) =>
      new THREE.ShaderMaterial({
        vertexShader: BASE_VERTEX,
        fragmentShader,
        uniforms,
        depthTest: false,
        depthWrite: false,
      });

    this.materials = {
      splat: makeMat(SPLAT_FRAG, {
        uTarget: { value: null },
        uPoint: { value: new THREE.Vector2(0.5, 0.5) },
        uValue: { value: new THREE.Vector3() },
        uRadius: { value: 0.0025 },
        uAspect: { value: 1.0 },
      }),
      curl: makeMat(CURL_FRAG, {
        uVelocity: { value: null },
        uTexelSize: { value: this.simTexel },
      }),
      vorticity: makeMat(VORTICITY_FRAG, {
        uVelocity: { value: null },
        uCurl: { value: null },
        uTexelSize: { value: this.simTexel },
        uCurlPower: { value: 26.0 },
        uDt: { value: 0.016 },
      }),
      divergence: makeMat(DIVERGENCE_FRAG, {
        uVelocity: { value: null },
        uTexelSize: { value: this.simTexel },
      }),
      clear: makeMat(CLEAR_FRAG, {
        uTexture: { value: null },
        uValue: { value: 0.8 },
      }),
      pressure: makeMat(PRESSURE_FRAG, {
        uPressure: { value: null },
        uDivergence: { value: null },
        uTexelSize: { value: this.simTexel },
      }),
      gradSub: makeMat(GRADIENT_SUBTRACT_FRAG, {
        uPressure: { value: null },
        uVelocity: { value: null },
        uTexelSize: { value: this.simTexel },
      }),
      advect: makeMat(ADVECT_FRAG, {
        uVelocity: { value: null },
        uSource: { value: null },
        uTexelSize: { value: this.simTexel },
        uDt: { value: 0.016 },
        uDissipation: { value: 0.98 },
      }),
      composite: makeMat(COMPOSITE_FRAG, {
        tVideo: { value: cameraSource.activeTexture },
        tFluid: { value: this.dye.read.texture },
        uResolution: { value: new THREE.Vector2(stageEl.clientWidth, stageEl.clientHeight) },
        uVideoSize: { value: new THREE.Vector2(cameraSource.width, cameraSource.height) },
      }),
    };

    this.quad = new THREE.Mesh(this.geometry, this.materials.composite);
    this.scene.add(this.quad);
  },

  runPass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
  },

  splatAt(x, y, vx, vy, color, radius) {
    const aspect = this.materials.composite.uniforms.uResolution.value.x /
      Math.max(this.materials.composite.uniforms.uResolution.value.y, 1);

    const splatMat = this.materials.splat;
    splatMat.uniforms.uPoint.value.set(x, y);
    splatMat.uniforms.uAspect.value = aspect;
    splatMat.uniforms.uRadius.value = radius;

    splatMat.uniforms.uTarget.value = this.velocity.read.texture;
    splatMat.uniforms.uValue.value.set(vx * 550.0, vy * 550.0, 0.0);
    this.runPass(splatMat, this.velocity.write);
    this.velocity.swap();

    splatMat.uniforms.uTarget.value = this.dye.read.texture;
    splatMat.uniforms.uValue.value.set(color.r, color.g, color.b);
    this.runPass(splatMat, this.dye.write);
    this.dye.swap();
  },

  update({ time, dt, hands, stageWidth, stageHeight, cameraSource }) {
    const stepDt = Math.min(dt, 0.033);
    const aspect = stageWidth / Math.max(stageHeight, 1);

    // Inject fluid splats from index & middle fingertips (or idle gentle trail if no hands yet)
    if (hands.length > 0) {
      for (let i = 0; i < hands.length; i++) {
        const hand = hands[i];
        const speed = Math.hypot(hand.stageVel.x, hand.stageVel.y);
        const hue = (time * 0.22 + i * 0.35) % 1.0;
        const c = new THREE.Color().setHSL(0.88 - hue * 0.28, 0.95, 0.62);
        const power = Math.min(1.8, 0.35 + speed * 26.0);
        const tip = hand.stageTips[1]; // index tip

        if (tip.x >= -0.05 && tip.x <= 1.05 && tip.y >= -0.05 && tip.y <= 1.05) {
          this.splatAt(
            tip.x,
            tip.y,
            hand.stageVel.x * 16.0,
            hand.stageVel.y * 16.0,
            c.multiplyScalar(power),
            hand.isPinching ? 0.0042 : 0.0024
          );
        }
      }
    } else {
      const ix = 0.5 + Math.cos(time * 1.4) * 0.24;
      const iy = 0.5 + Math.sin(time * 2.1) * 0.18;
      const vx = -Math.sin(time * 1.4) * 0.015;
      const vy = Math.cos(time * 2.1) * 0.015;
      const c = new THREE.Color().setHSL((time * 0.15) % 1.0, 0.9, 0.6);
      this.splatAt(ix, iy, vx, vy, c.multiplyScalar(0.65), 0.0022);
    }

    // Curl & vorticity
    this.materials.curl.uniforms.uVelocity.value = this.velocity.read.texture;
    this.runPass(this.materials.curl, this.curl);

    this.materials.vorticity.uniforms.uVelocity.value = this.velocity.read.texture;
    this.materials.vorticity.uniforms.uCurl.value = this.curl.texture;
    this.materials.vorticity.uniforms.uDt.value = stepDt;
    this.runPass(this.materials.vorticity, this.velocity.write);
    this.velocity.swap();

    // Divergence
    this.materials.divergence.uniforms.uVelocity.value = this.velocity.read.texture;
    this.runPass(this.materials.divergence, this.divergence);

    // Clear pressure partially for stability
    this.materials.clear.uniforms.uTexture.value = this.pressure.read.texture;
    this.materials.clear.uniforms.uValue.value = 0.78;
    this.runPass(this.materials.clear, this.pressure.write);
    this.pressure.swap();

    // Jacobi pressure solver (16 iterations)
    this.materials.pressure.uniforms.uDivergence.value = this.divergence.texture;
    for (let i = 0; i < 16; i++) {
      this.materials.pressure.uniforms.uPressure.value = this.pressure.read.texture;
      this.runPass(this.materials.pressure, this.pressure.write);
      this.pressure.swap();
    }

    // Subtract pressure gradient from velocity
    this.materials.gradSub.uniforms.uPressure.value = this.pressure.read.texture;
    this.materials.gradSub.uniforms.uVelocity.value = this.velocity.read.texture;
    this.runPass(this.materials.gradSub, this.velocity.write);
    this.velocity.swap();

    // Advect velocity
    this.materials.advect.uniforms.uVelocity.value = this.velocity.read.texture;
    this.materials.advect.uniforms.uSource.value = this.velocity.read.texture;
    this.materials.advect.uniforms.uTexelSize.value.copy(this.simTexel);
    this.materials.advect.uniforms.uDt.value = stepDt;
    this.materials.advect.uniforms.uDissipation.value = 0.975;
    this.runPass(this.materials.advect, this.velocity.write);
    this.velocity.swap();

    // Advect dye
    this.materials.advect.uniforms.uVelocity.value = this.velocity.read.texture;
    this.materials.advect.uniforms.uSource.value = this.dye.read.texture;
    this.materials.advect.uniforms.uTexelSize.value.copy(this.dyeTexel);
    this.materials.advect.uniforms.uDissipation.value = 0.962;
    this.runPass(this.materials.advect, this.dye.write);
    this.dye.swap();

    // Final composite to screen
    const comp = this.materials.composite;
    comp.uniforms.tVideo.value = cameraSource.activeTexture;
    comp.uniforms.tFluid.value = this.dye.read.texture;
    comp.uniforms.uResolution.value.set(stageWidth, stageHeight);
    comp.uniforms.uVideoSize.value.set(cameraSource.width, cameraSource.height);

    this.quad.material = comp;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.scene, this.camera);
    void aspect;
  },

  resize(width, height) {
    if (this.materials?.composite) {
      this.materials.composite.uniforms.uResolution.value.set(width, height);
    }
  },

  dispose() {
    this.velocity?.dispose();
    this.dye?.dispose();
    this.pressure?.dispose();
    this.curl?.dispose();
    this.divergence?.dispose();
    this.geometry?.dispose();
    if (this.materials) {
      const list = Object.values(this.materials);
      for (let i = 0; i < list.length; i++) {
        list[i].dispose();
      }
    }
  },
};
