import { OneEuroFilter2D } from './oneEuroFilter.js';

const DWELL_DURATION_MS = 1000;
const HAND_STALE_MS = 600;

/**
 * Renders the 9 right-rail VFX thumbnail cards from the 3x3 reference grid,
 * receives live fingertip messages from the active demo iframe,
 * smooths cursor coordinates, and handles pinch/dwell selection & edge scrolling.
 */
export class RailSelector {
  constructor({ railEl, cursorCanvas, effects, onSelect }) {
    this.railEl = railEl;
    this.cursorCanvas = cursorCanvas;
    this.cursorCtx = cursorCanvas.getContext('2d');
    this.effects = effects;
    this.onSelect = onSelect;

    this.activeId = effects[0]?.id || null;
    this.hoveredId = null;
    this.hoverStartMs = 0;
    this.dwellProgress = 0;
    this.cooldownUntilMs = 0;
    this.lastPinchByHand = new Map();

    this.filters = [new OneEuroFilter2D(1.3, 0.05, 1.0), new OneEuroFilter2D(1.3, 0.05, 1.0)];
    this.latestHands = [];
    this.lastHandMsgMs = 0;

    this.gridImage = new Image();
    this.gridImageLoaded = false;
    this.gridImage.onload = () => {
      this.gridImageLoaded = true;
    };
    this.gridImage.src = '/demos/shared/grid_3x3.jpg';

    this.cards = [];
    this.buildCards();
    this.resizeCursorCanvas();
    window.addEventListener('resize', () => this.resizeCursorCanvas());
    window.addEventListener('message', (ev) => this.handleMessage(ev));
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

  handleMessage(ev) {
    const data = ev?.data;
    if (!data || data.type !== 'vfx-hand-tips' || !Array.isArray(data.hands)) {
      return;
    }

    const nowMs = performance.now();
    this.lastHandMsgMs = nowMs;

    const smoothed = [];
    for (let i = 0; i < Math.min(data.hands.length, 2); i++) {
      const raw = data.hands[i];
      const filtered = this.filters[i].filter(raw.x, raw.y, nowMs);
      smoothed.push({
        id: raw.id ?? i,
        x: Math.max(0, Math.min(1, filtered.x)),
        y: Math.max(0, Math.min(1, filtered.y)),
        isPinching: Boolean(raw.isPinching),
      });
    }

    for (let i = data.hands.length; i < 2; i++) {
      this.filters[i].reset();
    }

    this.latestHands = smoothed;
  }

  resizeCursorCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.cursorCanvas.width = Math.floor(window.innerWidth * dpr);
    this.cursorCanvas.height = Math.floor(window.innerHeight * dpr);
    this.cursorCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  selectEffect(id) {
    if (!id) return;
    const changed = this.activeId !== id;
    this.activeId = id;
    for (let i = 0; i < this.cards.length; i++) {
      this.cards[i].el.classList.toggle('is-active', this.cards[i].effect.id === id);
    }
    if (changed) {
      this.latestHands = [];
      this.hoveredId = null;
      this.dwellProgress = 0;
      this.onSelect(id);
    }
  }

  drawCardPreview(item, timeSec) {
    const ctx = item.ctx;
    const w = item.canvas.width;
    const h = item.canvas.height;

    if (!this.gridImageLoaded) {
      ctx.fillStyle = '#141418';
      ctx.fillRect(0, 0, w, h);
      return;
    }

    const idx = item.effect.gridIndex;
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const cellW = this.gridImage.naturalWidth / 3;
    const cellH = this.gridImage.naturalHeight / 3;

    // Inset 3px inside each grid cell to avoid border bleed from neighbors
    const inset = 3;
    const sx = col * cellW + inset;
    const sy = row * cellH + inset;
    const sw = cellW - inset * 2;
    const sh = cellH - inset * 2;

    const isActive = item.effect.id === this.activeId;
    const isHovered = item.effect.id === this.hoveredId;
    const pulse = isActive
      ? 1.04 + Math.sin(timeSec * 3.0) * 0.02
      : isHovered
      ? 1.06
      : 1.0;

    ctx.save();
    ctx.fillStyle = '#111111';
    ctx.fillRect(0, 0, w, h);
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(pulse, pulse);
    ctx.drawImage(this.gridImage, sx, sy, sw, sh, -w * 0.5, -h * 0.5, w, h);
    ctx.restore();
  }

  update(nowMs, timeSec) {
    for (let i = 0; i < this.cards.length; i++) {
      this.drawCardPreview(this.cards[i], timeSec);
    }

    if (nowMs - this.lastHandMsgMs > HAND_STALE_MS) {
      this.latestHands = [];
    }

    this.updateHandSelection(nowMs, this.latestHands);
    this.drawCursors(this.latestHands);
  }

  updateHandSelection(nowMs, hands) {
    const railRect = this.railEl.getBoundingClientRect();
    let foundHoverId = null;
    let triggerPinch = false;

    for (let i = 0; i < hands.length; i++) {
      const hand = hands[i];
      const px = hand.x * window.innerWidth;
      const py = hand.y * window.innerHeight;
      const wasPinching = this.lastPinchByHand.get(hand.id) || false;
      const pinchJustStarted = hand.isPinching && !wasPinching;
      this.lastPinchByHand.set(hand.id, hand.isPinching);

      if (px >= railRect.left && px <= railRect.right && py >= railRect.top && py <= railRect.bottom) {
        const relY = (py - railRect.top) / Math.max(railRect.height, 1);
        if (relY < 0.15) {
          this.railEl.scrollTop -= 5;
        } else if (relY > 0.85) {
          this.railEl.scrollTop += 5;
        }

        for (let c = 0; c < this.cards.length; c++) {
          const rect = this.cards[c].el.getBoundingClientRect();
          if (px >= rect.left && px <= rect.right && py >= rect.top && py <= rect.bottom) {
            foundHoverId = this.cards[c].effect.id;
            if (pinchJustStarted) {
              triggerPinch = true;
            }
            break;
          }
        }
      }
    }

    for (let c = 0; c < this.cards.length; c++) {
      this.cards[c].el.classList.toggle('is-hovered', this.cards[c].effect.id === foundHoverId);
    }

    if (!foundHoverId || nowMs < this.cooldownUntilMs) {
      this.hoveredId = null;
      this.dwellProgress = 0;
      return;
    }

    if (triggerPinch) {
      this.selectEffect(foundHoverId);
      this.cooldownUntilMs = nowMs + 600;
      return;
    }

    if (foundHoverId !== this.hoveredId) {
      this.hoveredId = foundHoverId;
      this.hoverStartMs = nowMs;
      this.dwellProgress = 0;
      return;
    }

    if (foundHoverId === this.activeId) {
      this.dwellProgress = 0;
      return;
    }

    this.dwellProgress = Math.min((nowMs - this.hoverStartMs) / DWELL_DURATION_MS, 1.0);
    if (this.dwellProgress >= 1.0) {
      this.selectEffect(foundHoverId);
      this.cooldownUntilMs = nowMs + 700;
    }
  }

  drawCursors(hands) {
    const ctx = this.cursorCtx;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    const railRect = this.railEl.getBoundingClientRect();

    for (let i = 0; i < hands.length; i++) {
      const hand = hands[i];
      const px = hand.x * window.innerWidth;
      const py = hand.y * window.innerHeight;
      const overRail =
        px >= railRect.left && px <= railRect.right && py >= railRect.top && py <= railRect.bottom;

      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, hand.isPinching ? 6 : 9, 0, Math.PI * 2);
      ctx.fillStyle = hand.isPinching ? '#000000' : 'rgba(255, 255, 255, 0.85)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#000000';
      ctx.stroke();

      if (overRail && this.dwellProgress > 0) {
        ctx.beginPath();
        ctx.arc(
          px,
          py,
          17,
          -Math.PI * 0.5,
          -Math.PI * 0.5 + this.dwellProgress * Math.PI * 2
        );
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#000000';
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}
