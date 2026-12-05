const CHANNEL_NAME = 'hand-vfx-bridge';
const LINK_TIMEOUT_MS = 3000;
const PINCH_ON_DIST = 0.055;
const PINCH_OFF_DIST = 0.075;
const CLICK_COOLDOWN_MS = 350;

/**
 * Links Screen 2 (VFX Studio UI + iframes) with Screen 1 (/tracker/) over BroadcastChannel,
 * renders the unified Mint/Violet hand pointer, and turns pinches into UI clicks on Studio chrome.
 */
export class HandBridgeService {
  constructor({ linkBadgeEl, handCursorBtnEl, cursorEl, stageFrameEl }) {
    this.linkBadgeEl = linkBadgeEl;
    this.handCursorBtnEl = handCursorBtnEl;
    this.cursorEl = cursorEl;
    this.stageFrameEl = stageFrameEl;

    this.channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;
    this.handCursorEnabled = true;
    this.lastPeerMsgMs = 0;
    this.lastHandMs = 0;
    this.wasPinching = false;
    this.lastClickMs = 0;
    this.smoothX = 0.5;
    this.smoothY = 0.5;
    this.hasPos = false;
    this.isLinked = false;

    this.bindChannel();
    this.updateLinkUI();
    this.updateToggleUI();

    this.pingTimer = setInterval(() => {
      this.sendPing();
      this.updateLinkUI();
      if (this.hasPos && performance.now() - this.lastHandMs > 600) {
        this.hideCursor();
      }
    }, 1000);
  }

  bindChannel() {
    if (!this.channel) return;
    this.channel.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg) return;
      const now = performance.now();

      if (msg.type === 'bridge-alive') {
        this.lastPeerMsgMs = now;
        this.updateLinkUI(now);
        return;
      }

      if (msg.type === 'hand-frame') {
        this.lastPeerMsgMs = now;
        this.lastHandMs = now;
        this.updateLinkUI(now);
        this.handleHandFrame(msg, now);
      }
    };
    this.sendPing();
  }

  sendPing() {
    if (!this.channel) return;
    try {
      this.channel.postMessage({ type: 'bridge-ping', ts: performance.now() });
    } catch {
      // ignore closed channel
    }
  }

  setHandCursorEnabled(enabled) {
    this.handCursorEnabled = Boolean(enabled);
    if (!this.handCursorEnabled) {
      this.wasPinching = false;
      this.hideCursor();
    }
    this.updateToggleUI();
    if (this.channel) {
      try {
        this.channel.postMessage({ type: 'hand-cursor-toggle', enabled: this.handCursorEnabled });
      } catch {
        // ignore channel error
      }
    }
  }

  toggleHandCursor() {
    this.setHandCursorEnabled(!this.handCursorEnabled);
  }

  updateToggleUI() {
    if (!this.handCursorBtnEl) return;
    this.handCursorBtnEl.textContent = this.handCursorEnabled ? 'Hand Mouse: ON' : 'Hand Mouse: OFF';
    this.handCursorBtnEl.classList.toggle('is-connected', this.handCursorEnabled);
    document.documentElement.dataset.handCursor = this.handCursorEnabled ? 'on' : 'off';
  }

  updateLinkUI(now = performance.now()) {
    const linked = this.lastPeerMsgMs > 0 && now - this.lastPeerMsgMs < LINK_TIMEOUT_MS;
    this.isLinked = linked;
    if (this.linkBadgeEl) {
      this.linkBadgeEl.textContent = linked ? 'Linked' : 'Local';
      this.linkBadgeEl.classList.toggle('is-linked', linked);
    }
    document.documentElement.dataset.trackerLink = linked ? 'linked' : 'local';
  }

  hideCursor() {
    this.hasPos = false;
    if (this.cursorEl) {
      this.cursorEl.style.opacity = '0';
    }
  }

  handleHandFrame(msg, now) {
    if (!this.handCursorEnabled || !Array.isArray(msg.hands) || msg.hands.length === 0) {
      this.wasPinching = false;
      this.hideCursor();
      return;
    }

    const primary = msg.hands[0];
    const idx = primary.idx || primary.landmarks?.[8];
    if (!idx) {
      this.wasPinching = false;
      this.hideCursor();
      return;
    }

    const th = primary.th || primary.landmarks?.[4];
    const targetX = msg.mirror !== false ? 1 - idx.x : idx.x;
    const targetY = idx.y;

    if (!this.hasPos) {
      this.smoothX = targetX;
      this.smoothY = targetY;
      this.hasPos = true;
    } else {
      this.smoothX += 0.55 * (targetX - this.smoothX);
      this.smoothY += 0.55 * (targetY - this.smoothY);
    }

    const px = Math.max(0, Math.min(window.innerWidth - 1, this.smoothX * window.innerWidth));
    const py = Math.max(0, Math.min(window.innerHeight - 1, this.smoothY * window.innerHeight));

    let pinchDist = Infinity;
    if (th) {
      pinchDist = Math.hypot(idx.x - th.x, idx.y - th.y);
    }
    const pinching = this.wasPinching ? pinchDist < PINCH_OFF_DIST : pinchDist < PINCH_ON_DIST;

    if (this.cursorEl) {
      const scale = pinching ? 0.72 : 1;
      this.cursorEl.style.opacity = '1';
      this.cursorEl.style.transform = `translate3d(${(px - 11).toFixed(1)}px, ${(py - 11).toFixed(1)}px, 0) scale(${scale})`;
      this.cursorEl.classList.toggle('is-right', primary.handedness !== 'Left');
      this.cursorEl.classList.toggle('is-pinching', pinching);
    }

    // Trigger Studio shell UI clicks when pinching outside #stage-frame
    if (pinching && !this.wasPinching && now - this.lastClickMs >= CLICK_COOLDOWN_MS) {
      const el = document.elementFromPoint(px, py);
      if (el && el !== this.stageFrameEl && (!this.stageFrameEl || !this.stageFrameEl.contains(el))) {
        const clickable = el.closest('button, .vfx-card, a, [role="button"]');
        if (clickable && typeof clickable.click === 'function') {
          this.lastClickMs = now;
          clickable.click();
        }
      }
    }

    this.wasPinching = pinching;
  }

  dispose() {
    clearInterval(this.pingTimer);
    try {
      this.channel?.close?.();
    } catch {
      // ignore close error
    }
  }
}
