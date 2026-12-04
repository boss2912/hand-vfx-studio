/**
 * Coordinates GPU-composited left and right drawer open/collapse transitions
 * and pauses heavy preview updates during slide animation.
 */
export class DrawerController {
  constructor({ leftSlotEl, rightSlotEl, toggleLeftBtn, toggleRightBtn, onBeforeOpenRight, onAfterOpenLeft }) {
    this.leftSlotEl = leftSlotEl;
    this.rightSlotEl = rightSlotEl;
    this.toggleLeftBtn = toggleLeftBtn;
    this.toggleRightBtn = toggleRightBtn;
    this.onBeforeOpenRight = onBeforeOpenRight || null;
    this.onAfterOpenLeft = onAfterOpenLeft || null;

    this.slidePauseUntilMs = 0;
    this.refreshDevicesTimerId = null;

    this.toggleLeftBtn.addEventListener('click', () => {
      const isOpen = !this.leftSlotEl.classList.contains('is-collapsed');
      this.setOpen('left', !isOpen);
    });

    this.toggleRightBtn.addEventListener('click', () => {
      const isOpen = !this.rightSlotEl.classList.contains('is-collapsed');
      this.setOpen('right', !isOpen);
    });
  }

  setOpen(side, open) {
    const isLeft = side === 'left';
    const slotEl = isLeft ? this.leftSlotEl : this.rightSlotEl;
    const toggleBtn = isLeft ? this.toggleLeftBtn : this.toggleRightBtn;
    const now = performance.now();

    if (!isLeft && open) {
      this.onBeforeOpenRight?.(now);
    }

    this.slidePauseUntilMs = now + 300;
    slotEl.classList.toggle('is-collapsed', !open);
    slotEl.setAttribute('aria-hidden', open ? 'false' : 'true');
    toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');

    if (isLeft) {
      toggleBtn.textContent = open ? '<' : '>';
      if (this.refreshDevicesTimerId !== null) {
        clearTimeout(this.refreshDevicesTimerId);
        this.refreshDevicesTimerId = null;
      }
      if (open) {
        this.refreshDevicesTimerId = setTimeout(() => {
          this.refreshDevicesTimerId = null;
          this.onAfterOpenLeft?.();
        }, 310);
      }
    } else {
      toggleBtn.textContent = open ? '>' : '<';
    }
  }

  isRightOpen() {
    return !this.rightSlotEl.classList.contains('is-collapsed');
  }

  isSlidePaused(nowMs) {
    return nowMs < this.slidePauseUntilMs;
  }
}
