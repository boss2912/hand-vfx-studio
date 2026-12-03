const PREVIEW_INTERVAL_MS = 33; // ~30 FPS for lightweight 9-card live previews
const BUF_W = 128;
const BUF_H = 80;

/**
 * Renders 9 simultaneous live camera previews on the right rail
 * and switches the active demo on mouse click.
 */
export class RailSelector {
  constructor({ railEl, stageFrame, effects, onSelect }) {
    this.railEl = railEl;
    this.stageFrame = stageFrame;
    this.effects = effects;
    this.onSelect = onSelect;

    this.activeId = effects[0]?.id || null;
    this.videoAspect = 16 / 9;
    this.lastPreviewMs = 0;

    // Shared 128x80 offscreen buffer holding mirrored live camera (or animated fallback)
    this.bufCanvas = document.createElement('canvas');
    this.bufCanvas.width = BUF_W;
    this.bufCanvas.height = BUF_H;
    this.bufCtx = this.bufCanvas.getContext('2d', { willReadFrequently: true });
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
    try {
      const doc = this.stageFrame?.contentDocument;
      if (!doc) return null;
      const videos = doc.querySelectorAll('video');
      for (let i = 0; i < videos.length; i++) {
        const v = videos[i];
        if (v.srcObject && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
          return v;
        }
      }
    } catch {
      return null;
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

      const dstAspect = BUF_W / BUF_H;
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
      ctx.translate(BUF_W, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(v, sx, sy, sw, sh, 0, 0, BUF_W, BUF_H);
      ctx.restore();
    } else {
      const grad = ctx.createLinearGradient(0, 0, BUF_W, BUF_H);
      grad.addColorStop(0, '#131d2d');
      grad.addColorStop(0.5, '#26384e');
      grad.addColorStop(1, '#3b2042');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, BUF_W, BUF_H);

      const ox = BUF_W * 0.5 + Math.cos(timeSec * 1.1) * 30;
      const oy = BUF_H * 0.5 + Math.sin(timeSec * 1.4) * 18;
      const orb = ctx.createRadialGradient(ox, oy, 2, ox, oy, 32);
      orb.addColorStop(0, '#ff85b3');
      orb.addColorStop(0.5, 'rgba(0, 220, 255, 0.55)');
      orb.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = orb;
      ctx.beginPath();
      ctx.arc(ox, oy, 32, 0, Math.PI * 2);
      ctx.fill();
    }

    this.cachedFramePixels = ctx.getImageData(0, 0, BUF_W, BUF_H).data;
  }

  drawLiveCardEffect(item, timeSec) {
    const ctx = item.ctx;
    const w = item.canvas.width;
    const h = item.canvas.height;
    const id = item.effect.id;

    ctx.drawImage(this.bufCanvas, 0, 0, w, h);

    if (id === '069') {
      ctx.fillStyle = '#161616';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 6; i++) {
        const a = timeSec * 2.4 - i * 0.35;
        const px = w * 0.5 + Math.cos(a) * w * 0.25;
        const py = h * 0.5 + Math.sin(a * 1.4) * h * 0.22;
        const r = Math.max(4, 16 - i * 2);
        const g = ctx.createRadialGradient(px, py, 1, px, py, r);
        g.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
        g.addColorStop(0.45, 'rgba(255, 65, 195, 0.72)');
        g.addColorStop(1, 'rgba(255, 40, 150, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    if (id === '077') {
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(-0.18 + Math.sin(timeSec * 0.8) * 0.08);
      const bw = w * 0.74;
      const bh = h * 0.42;
      ctx.fillStyle = 'rgba(4, 10, 7, 0.88)';
      ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);

      const cols = 14;
      const rows = 5;
      const pixels = this.cachedFramePixels;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const sx = Math.floor(((c + 0.5) / cols) * (BUF_W - 1));
          const sy = Math.floor((0.3 + ((r + 0.5) / rows) * 0.4) * (BUF_H - 1));
          const pIdx = (sy * BUF_W + sx) * 4;
          const lum = pixels
            ? (pixels[pIdx] * 0.3 + pixels[pIdx + 1] * 0.59 + pixels[pIdx + 2] * 0.11) / 255
            : 0.5;
          const sz = 1.5 + lum * 4.5;
          ctx.fillStyle = `rgba(25, 235, 130, ${0.35 + lum * 0.65})`;
          ctx.fillRect(
            -bw * 0.5 + (c + 0.5) * (bw / cols) - sz * 0.5,
            -bh * 0.5 + (r + 0.5) * (bh / rows) - sz * 0.5,
            sz,
            sz
          );
        }
      }
      ctx.strokeStyle = '#ff3b7f';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);
      ctx.restore();
      return;
    }

    if (id === '081') {
      const cols = 4;
      const rows = 3;
      const cw = w / cols;
      const ch = h / rows;
      const swapT = Math.sin(timeSec * 2.0) * 0.5 + 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.strokeRect(c * cw, r * ch, cw, ch);
        }
      }
      const sx = (1 + swapT) * cw;
      ctx.drawImage(this.bufCanvas, BUF_W * 0.25, BUF_H * 0.33, BUF_W * 0.25, BUF_H * 0.33, sx, ch, cw, ch);
      ctx.strokeStyle = '#ff66cc';
      ctx.lineWidth = 2;
      ctx.strokeRect(sx, ch, cw, ch);
      return;
    }

    if (id === '079') {
      const cols = 6;
      const rows = 4;
      const cw = w / cols;
      const ch = h / rows;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const wave = Math.sin(timeSec * 3.0 - (c + r) * 0.65);
          if (wave > 0.35) {
            ctx.fillStyle = `rgba(120, 210, 255, ${(wave - 0.35) * 0.55})`;
            ctx.fillRect(c * cw + 1, r * ch + 1, cw - 2, ch - 2);
          }
          ctx.strokeRect(c * cw, r * ch, cw, ch);
        }
      }
      return;
    }

    if (id === '070') {
      const cx = w * 0.5;
      const cy = h * 0.5;
      for (let r = 42; r >= 14; r -= 10) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.translate(cx, cy);
        ctx.rotate(Math.sin(timeSec * 1.4 + r * 0.08) * 0.38);
        ctx.drawImage(this.bufCanvas, -w * 0.5, -h * 0.5, w, h);
        ctx.restore();

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      return;
    }

    if (id === '078') {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const radius = 34;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(this.bufCanvas, BUF_W * 0.18, BUF_H * 0.14, BUF_W * 0.64, BUF_H * 0.72, cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.restore();

      const rim = ctx.createRadialGradient(cx, cy, radius * 0.7, cx, cy, radius);
      rim.addColorStop(0, 'rgba(255, 255, 255, 0)');
      rim.addColorStop(0.85, 'rgba(180, 235, 255, 0.45)');
      rim.addColorStop(1, 'rgba(255, 255, 255, 0.95)');
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (id === '076') {
      const bx = w * 0.25;
      const by = h * 0.12;
      const bw = w * 0.5;
      const bh = h * 0.76;
      const strips = 10;
      const sh = bh / strips;
      for (let i = 0; i < strips; i++) {
        const shift = Math.sin(timeSec * 2.5 + i * 0.9) * 8;
        ctx.drawImage(
          this.bufCanvas,
          (bx / w) * BUF_W,
          ((by + i * sh) / h) * BUF_H,
          (bw / w) * BUF_W,
          (sh / h) * BUF_H,
          bx + shift,
          by + i * sh,
          bw,
          sh + 0.5
        );
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx, by, bw, bh);
      return;
    }

    if (id === '080') {
      const centers = [w * 0.36, w * 0.64];
      for (let c = 0; c < centers.length; c++) {
        const phase = (timeSec * 0.8 + c * 0.5) % 1.0;
        const r = 6 + phase * 26;
        const a = (1.0 - phase) * 0.9;
        ctx.lineWidth = 2;
        ctx.strokeStyle = `rgba(255, 80, 100, ${a})`;
        ctx.beginPath();
        ctx.arc(centers[c] - 2, h * 0.5, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = `rgba(80, 240, 255, ${a})`;
        ctx.beginPath();
        ctx.arc(centers[c] + 2, h * 0.5, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      return;
    }

    if (id === '073') {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const wobble = Math.sin(timeSec * 2.3) * 5;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx - 8, cy, 24 + wobble * 0.4, 28 - wobble * 0.4, 0.25, 0, Math.PI * 2);
      ctx.ellipse(cx + 12, cy + 4, 20 - wobble * 0.4, 22 + wobble * 0.4, -0.3, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(this.bufCanvas, BUF_W * 0.22, BUF_H * 0.16, BUF_W * 0.56, BUF_H * 0.68, cx - 34, cy - 32, 68, 64);
      ctx.restore();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 31 + wobble * 0.3, 25 - wobble * 0.3, Math.sin(timeSec) * 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  update(nowMs, timeSec) {
    if (nowMs - this.lastPreviewMs >= PREVIEW_INTERVAL_MS) {
      this.lastPreviewMs = nowMs;
      this.captureSharedCameraFrame(timeSec);
      for (let i = 0; i < this.cards.length; i++) {
        this.drawLiveCardEffect(this.cards[i], timeSec);
      }
    }
  }
}
