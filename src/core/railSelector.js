const DWELL_DURATION_MS = 1000;

/**
 * Manages the right-side scrollable VFX rail, lightweight 2D canvas previews,
 * dwell/pinch hand selection, mouse click selection, and the fingertip cursor overlay.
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
    this.lastPinchByHand = new Map();
    this.cooldownUntilMs = 0;

    this.cards = [];
    this.buildCards();
    this.resizeCursorCanvas();
    window.addEventListener('resize', () => this.resizeCursorCanvas());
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
      this.onSelect(id);
    }
  }

  update(nowMs, timeSec, hands) {
    // 1. Render lightweight 2D miniature animations inside each card
    for (let i = 0; i < this.cards.length; i++) {
      const item = this.cards[i];
      item.effect.drawPreview(item.ctx, item.canvas.width, item.canvas.height, timeSec);
    }

    // 2. Process real-hand hover/dwell/pinch selection over the right rail
    this.updateHandSelection(nowMs, hands);

    // 3. Draw fingertip cursor and dwell ring on the transparent overlay
    this.drawCursors(hands);
  }

  updateHandSelection(nowMs, hands) {
    const realHands = hands.filter((h) => !h.isSynthetic);
    const railRect = this.railEl.getBoundingClientRect();

    let foundHoverId = null;
    let triggerPinch = false;

    for (let i = 0; i < realHands.length; i++) {
      const hand = realHands[i];
      const px = hand.indexTip.x * window.innerWidth;
      const py = hand.indexTip.y * window.innerHeight;
      const wasPinching = this.lastPinchByHand.get(hand.id) || false;
      const pinchJustStarted = hand.isPinching && !wasPinching;
      this.lastPinchByHand.set(hand.id, hand.isPinching);

      if (px >= railRect.left && px <= railRect.right && py >= railRect.top && py <= railRect.bottom) {
        // Auto-scroll rail when hand nears top or bottom 15%
        const relY = (py - railRect.top) / Math.max(railRect.height, 1);
        if (relY < 0.15) {
          this.railEl.scrollTop -= 4;
        } else if (relY > 0.85) {
          this.railEl.scrollTop += 4;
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
      this.hoveredId = null;
      this.dwellProgress = 0;
      this.cooldownUntilMs = nowMs + 500;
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
      this.hoveredId = null;
      this.dwellProgress = 0;
      this.cooldownUntilMs = nowMs + 700;
    }
  }

  drawCursors(hands) {
    const ctx = this.cursorCtx;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

    const railRect = this.railEl.getBoundingClientRect();

    for (let i = 0; i < hands.length; i++) {
      const hand = hands[i];
      const px = hand.indexTip.x * window.innerWidth;
      const py = hand.indexTip.y * window.innerHeight;
      const overRail =
        px >= railRect.left && px <= railRect.right && py >= railRect.top && py <= railRect.bottom;

      // Keep stage clean; show bold cursor over rail or subtle ring on stage for real hands
      if (hand.isSynthetic && !overRail) {
        continue;
      }

      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, hand.isPinching ? 6 : 9, 0, Math.PI * 2);
      ctx.fillStyle = hand.isPinching ? '#000000' : 'rgba(255, 255, 255, 0.85)';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#000000';
      ctx.stroke();

      if (!hand.isSynthetic && overRail && this.dwellProgress > 0) {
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
