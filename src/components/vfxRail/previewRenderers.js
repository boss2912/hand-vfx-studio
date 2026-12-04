export const PREVIEW_BUF_W = 128;
export const PREVIEW_BUF_H = 80;

const RENDERERS = {
  '069'(ctx, w, h, _buf, _pixels, timeSec) {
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
  },

  '077'(ctx, w, h, _buf, pixels, timeSec) {
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.rotate(-0.18 + Math.sin(timeSec * 0.8) * 0.08);
    const bw = w * 0.74;
    const bh = h * 0.42;
    ctx.fillStyle = 'rgba(4, 10, 7, 0.88)';
    ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);

    const cols = 14;
    const rows = 5;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const pIdx = (r * cols + c) * 4;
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
  },

  '081'(ctx, w, h, bufCanvas, _pixels, timeSec) {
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
    ctx.drawImage(
      bufCanvas,
      PREVIEW_BUF_W * 0.25,
      PREVIEW_BUF_H * 0.33,
      PREVIEW_BUF_W * 0.25,
      PREVIEW_BUF_H * 0.33,
      sx,
      ch,
      cw,
      ch
    );
    ctx.strokeStyle = '#ff66cc';
    ctx.lineWidth = 2;
    ctx.strokeRect(sx, ch, cw, ch);
  },

  '079'(ctx, w, h, _buf, _pixels, timeSec) {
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
  },

  '070'(ctx, w, h, bufCanvas, _pixels, timeSec) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    for (let r = 42; r >= 14; r -= 10) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.translate(cx, cy);
      ctx.rotate(Math.sin(timeSec * 1.4 + r * 0.08) * 0.38);
      ctx.drawImage(bufCanvas, -w * 0.5, -h * 0.5, w, h);
      ctx.restore();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  },

  '078'(ctx, w, h, bufCanvas) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const radius = 34;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(
      bufCanvas,
      PREVIEW_BUF_W * 0.18,
      PREVIEW_BUF_H * 0.14,
      PREVIEW_BUF_W * 0.64,
      PREVIEW_BUF_H * 0.72,
      cx - radius,
      cy - radius,
      radius * 2,
      radius * 2
    );
    ctx.restore();

    const rim = ctx.createRadialGradient(cx, cy, radius * 0.7, cx, cy, radius);
    rim.addColorStop(0, 'rgba(255, 255, 255, 0)');
    rim.addColorStop(0.85, 'rgba(180, 235, 255, 0.45)');
    rim.addColorStop(1, 'rgba(255, 255, 255, 0.95)');
    ctx.fillStyle = rim;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  },

  '076'(ctx, w, h, bufCanvas, _pixels, timeSec) {
    const bx = w * 0.25;
    const by = h * 0.12;
    const bw = w * 0.5;
    const bh = h * 0.76;
    const strips = 10;
    const sh = bh / strips;
    for (let i = 0; i < strips; i++) {
      const shift = Math.sin(timeSec * 2.5 + i * 0.9) * 8;
      ctx.drawImage(
        bufCanvas,
        (bx / w) * PREVIEW_BUF_W,
        ((by + i * sh) / h) * PREVIEW_BUF_H,
        (bw / w) * PREVIEW_BUF_W,
        (sh / h) * PREVIEW_BUF_H,
        bx + shift,
        by + i * sh,
        bw,
        sh + 0.5
      );
    }
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx, by, bw, bh);
  },

  '080'(ctx, w, h, _buf, _pixels, timeSec) {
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
  },

  '073'(ctx, w, h, bufCanvas, _pixels, timeSec) {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const wobble = Math.sin(timeSec * 2.3) * 5;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx - 8, cy, 24 + wobble * 0.4, 28 - wobble * 0.4, 0.25, 0, Math.PI * 2);
    ctx.ellipse(cx + 12, cy + 4, 20 - wobble * 0.4, 22 + wobble * 0.4, -0.3, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(
      bufCanvas,
      PREVIEW_BUF_W * 0.22,
      PREVIEW_BUF_H * 0.16,
      PREVIEW_BUF_W * 0.56,
      PREVIEW_BUF_H * 0.68,
      cx - 34,
      cy - 32,
      68,
      64
    );
    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 31 + wobble * 0.3, 25 - wobble * 0.3, Math.sin(timeSec) * 0.2, 0, Math.PI * 2);
    ctx.stroke();
  },

  'hand-tracker'(ctx, w, h, _buf, _pixels, timeSec) {
    const midX = w * 0.5;
    // Right half: dark skeleton canvas
    ctx.fillStyle = '#0e1116';
    ctx.fillRect(midX, 0, w - midX, h);

    // Center divider
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(midX, 0);
    ctx.lineTo(midX, h);
    ctx.stroke();

    // Miniature glowing 5-finger skeleton on the right dark pane
    const wx = midX + (w - midX) * 0.5;
    const wy = h * 0.78;
    const sway = Math.sin(timeSec * 2.2) * 3;
    const fingers = [
      { dx: -16, dy: -22, color: '#f6c453' },
      { dx: -9, dy: -40, color: '#38e8ff' },
      { dx: 0, dy: -44, color: '#39e58c' },
      { dx: 9, dy: -39, color: '#b388ff' },
      { dx: 16, dy: -30, color: '#ff6b9d' },
    ];

    ctx.lineWidth = 2;
    for (let i = 0; i < fingers.length; i++) {
      const f = fingers[i];
      const tx = wx + f.dx + sway * 0.4;
      const ty = wy + f.dy;
      ctx.strokeStyle = f.color;
      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(tx, ty, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(wx, wy, 3, 0, Math.PI * 2);
    ctx.fill();
  },
};

/**
 * Draws a live 2D mini preview frame onto one rail card canvas.
 */
export function drawCardPreviewEffect(item, bufCanvas, cachedFramePixels, timeSec) {
  const ctx = item.ctx;
  const w = item.canvas.width;
  const h = item.canvas.height;
  ctx.drawImage(bufCanvas, 0, 0, w, h);

  const renderer = RENDERERS[item.effect.id];
  if (renderer) {
    renderer(ctx, w, h, bufCanvas, cachedFramePixels, timeSec);
  }
}
