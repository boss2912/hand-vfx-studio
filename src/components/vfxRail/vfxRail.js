import { drawCardPreviewEffect, PREVIEW_BUF_H, PREVIEW_BUF_W } from './previewRenderers.js';

const PREVIEW_INTERVAL_MS = 33; // ~30 FPS for lightweight 9-card live previews

/**
 * Renders 9 simultaneous live camera previews on the right rail
 * and switches the active demo on mouse click.
 */
export class VfxRail {
  constructor({ railEl, cameraService, effects, onSelect }) {
    this.railEl = railEl;
    this.cameraService = cameraService;
    this.effects = effects;
    this.onSelect = onSelect;

    this.activeId = effects[0]?.id || null;
    this.videoAspect = 16 / 9;
    this.lastPreviewMs = 0;

    // Shared 128x80 offscreen GPU canvas holding mirrored live camera (or animated fallback)
    this.bufCanvas = document.createElement('canvas');
    this.bufCanvas.width = PREVIEW_BUF_W;
    this.bufCanvas.height = PREVIEW_BUF_H;
    this.bufCtx = this.bufCanvas.getContext('2d');

    // Tiny 14x5 readback buffer strictly for ASCII card luminance sampling (70 px vs 10,240 px)
    this.asciiCanvas = document.createElement('canvas');
    this.asciiCanvas.width = 14;
    this.asciiCanvas.height = 5;
    this.asciiCtx = this.asciiCanvas.getContext('2d', { willReadFrequently: true });
    this.cachedFramePixels = null;

    this.cards = [];
    this.buildCards();
  }

  buildCards() {
    this.railEl.innerHTML = '';
    this.cards = [];

    for (let i = 0; i < this.effects.length; i++) {
      const effect = this.effects[i];
      const card = document.createElement('div');
      card.className = 'vfx-card';
      card.dataset.vfxId = effect.id;
      if (effect.id === this.activeId) {
        card.classList.add('is-active');
      }

      const previewCanvas = document.createElement('canvas');
      previewCanvas.width = 160;
      previewCanvas.height = 100;
      card.appendChild(previewCanvas);

      card.addEventListener('click', () => {
        this.selectEffect(effect.id);
      });

      this.railEl.appendChild(card);
      this.cards.push({
        effect,
        el: card,
        canvas: previewCanvas,
        ctx: previewCanvas.getContext('2d'),
      });
    }
  }

  selectEffect(id) {
    if (!id) return;
    const changed = this.activeId !== id;
    this.activeId = id;
    for (let i = 0; i < this.cards.length; i++) {
      this.cards[i].el.classList.toggle('is-active', this.cards[i].effect.id === id);
    }
    if (changed) {
      this.onSelect(id);
    }
  }

  findLiveVideoElement() {
    const v = this.cameraService?.videoEl;
    if (v && v.srcObject && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
      return v;
    }
    return null;
  }

  captureSharedCameraFrame(timeSec) {
    const ctx = this.bufCtx;
    const v = this.findLiveVideoElement();

    if (v) {
      const vw = v.videoWidth;
      const vh = v.videoHeight;
      this.videoAspect = vw / Math.max(vh, 1);

      const dstAspect = PREVIEW_BUF_W / PREVIEW_BUF_H;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      if (this.videoAspect > dstAspect) {
        sw = vh * dstAspect;
        sx = (vw - sw) * 0.5;
      } else {
        sh = vw / dstAspect;
        sy = (vh - sh) * 0.5;
      }

      ctx.save();
      ctx.translate(PREVIEW_BUF_W, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(v, sx, sy, sw, sh, 0, 0, PREVIEW_BUF_W, PREVIEW_BUF_H);
      ctx.restore();
    } else {
      const grad = ctx.createLinearGradient(0, 0, PREVIEW_BUF_W, PREVIEW_BUF_H);
      grad.addColorStop(0, '#131d2d');
      grad.addColorStop(0.5, '#26384e');
      grad.addColorStop(1, '#3b2042');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, PREVIEW_BUF_W, PREVIEW_BUF_H);

      const ox = PREVIEW_BUF_W * 0.5 + Math.cos(timeSec * 1.1) * 30;
      const oy = PREVIEW_BUF_H * 0.5 + Math.sin(timeSec * 1.4) * 18;
      const orb = ctx.createRadialGradient(ox, oy, 2, ox, oy, 32);
      orb.addColorStop(0, '#ff85b3');
      orb.addColorStop(0.5, 'rgba(0, 220, 255, 0.55)');
      orb.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = orb;
      ctx.beginPath();
      ctx.arc(ox, oy, 32, 0, Math.PI * 2);
      ctx.fill();
    }

    this.asciiCtx.drawImage(
      this.bufCanvas,
      0,
      PREVIEW_BUF_H * 0.3,
      PREVIEW_BUF_W,
      PREVIEW_BUF_H * 0.4,
      0,
      0,
      14,
      5
    );
    this.cachedFramePixels = this.asciiCtx.getImageData(0, 0, 14, 5).data;
  }

  update(nowMs, timeSec) {
    if (nowMs - this.lastPreviewMs >= PREVIEW_INTERVAL_MS) {
      this.lastPreviewMs = nowMs;
      this.captureSharedCameraFrame(timeSec);
      for (let i = 0; i < this.cards.length; i++) {
        drawCardPreviewEffect(this.cards[i], this.bufCanvas, this.cachedFramePixels, timeSec);
      }
    }
  }
}
