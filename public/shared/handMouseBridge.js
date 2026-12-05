(function initHandMouseBridge() {
  if (typeof BroadcastChannel === 'undefined') return;

  var CHANNEL_NAME = 'hand-vfx-bridge';
  var PINCH_ON = 0.055;
  var PINCH_OFF = 0.075;
  var CLICK_COOLDOWN_MS = 350;

  var channel = new BroadcastChannel(CHANNEL_NAME);
  var enabled = true;
  var lastFrameMs = 0;
  var smoothX = 0.5;
  var smoothY = 0.5;
  var hasPos = false;
  var wasPinching = false;
  var lastClientX = 0;
  var lastClientY = 0;
  var lastClickMs = 0;
  var standaloneCursor = null;

  function ensureStandaloneCursor() {
    if (window.parent && window.parent !== window) return null;
    if (standaloneCursor) return standaloneCursor;
    var el = document.createElement('div');
    el.id = 'bridge-hand-cursor';
    el.style.cssText =
      'position:fixed;top:0;left:0;width:20px;height:20px;border-radius:50%;' +
      'border:2.5px solid #41ffb9;background:rgba(18,20,25,0.35);pointer-events:none;' +
      'z-index:2147483647;opacity:0;transform:translate3d(-100px,-100px,0);';
    document.body.appendChild(el);
    standaloneCursor = el;
    return el;
  }

  function hideStandaloneCursor() {
    if (standaloneCursor) standaloneCursor.style.opacity = '0';
  }

  function dispatchPointer(type, target, clientX, clientY, buttons, isPrimary) {
    var init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: clientX,
      clientY: clientY,
      screenX: clientX,
      screenY: clientY,
      button: 0,
      buttons: buttons,
      pointerId: 42,
      pointerType: 'mouse',
      isPrimary: isPrimary !== false,
      pressure: buttons ? 0.6 : 0,
    };
    try {
      if (typeof PointerEvent === 'function') {
        target.dispatchEvent(new PointerEvent(type, init));
      }
    } catch (e) {}
  }

  function dispatchMouse(type, target, clientX, clientY, buttons) {
    var init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: clientX,
      clientY: clientY,
      screenX: clientX,
      screenY: clientY,
      button: 0,
      buttons: buttons,
    };
    try {
      target.dispatchEvent(new MouseEvent(type, init));
    } catch (e) {}
  }

  function findEventTarget(clientX, clientY) {
    var hit = document.elementFromPoint(clientX, clientY);
    if (hit) return hit;
    return document.querySelector('canvas') || document.body || document.documentElement;
  }

  function emitRelease(clientX, clientY) {
    if (!wasPinching) return;
    wasPinching = false;
    var target = findEventTarget(clientX, clientY);
    dispatchPointer('pointerup', target, clientX, clientY, 0, true);
    dispatchMouse('mouseup', target, clientX, clientY, 0);
    window.dispatchEvent(
      new MouseEvent('mouseup', { clientX: clientX, clientY: clientY, button: 0, buttons: 0 })
    );
  }

  channel.onmessage = function (ev) {
    var msg = ev.data;
    if (!msg) return;

    if (msg.type === 'hand-cursor-toggle') {
      enabled = Boolean(msg.enabled);
      document.documentElement.dataset.handCursor = enabled ? 'on' : 'off';
      if (!enabled) {
        emitRelease(lastClientX, lastClientY);
        hasPos = false;
        hideStandaloneCursor();
      }
      return;
    }

    if (msg.type !== 'hand-frame') return;

    var now = performance.now();
    lastFrameMs = now;
    document.documentElement.dataset.handBridge = 'live';

    if (!enabled || document.hidden || !Array.isArray(msg.hands) || msg.hands.length === 0) {
      emitRelease(lastClientX, lastClientY);
      hasPos = false;
      hideStandaloneCursor();
      return;
    }

    var primary = msg.hands[0];
    var idx = primary.idx || (primary.landmarks && primary.landmarks[8]);
    if (!idx) {
      emitRelease(lastClientX, lastClientY);
      hasPos = false;
      hideStandaloneCursor();
      return;
    }

    var th = primary.th || (primary.landmarks && primary.landmarks[4]);
    var targetX = msg.mirror !== false ? 1 - idx.x : idx.x;
    var targetY = idx.y;

    if (!hasPos) {
      smoothX = targetX;
      smoothY = targetY;
      hasPos = true;
    } else {
      smoothX += 0.55 * (targetX - smoothX);
      smoothY += 0.55 * (targetY - smoothY);
    }

    var vw = Math.max(window.innerWidth, 1);
    var vh = Math.max(window.innerHeight, 1);
    var clientX = Math.max(0, Math.min(vw - 1, smoothX * vw));
    var clientY = Math.max(0, Math.min(vh - 1, smoothY * vh));
    lastClientX = clientX;
    lastClientY = clientY;

    var pinchDist = Infinity;
    if (th) {
      pinchDist = Math.hypot(idx.x - th.x, idx.y - th.y);
    }
    var pinching = wasPinching ? pinchDist < PINCH_OFF : pinchDist < PINCH_ON;

    var cursor = ensureStandaloneCursor();
    if (cursor) {
      cursor.style.opacity = '1';
      cursor.style.borderColor = primary.handedness === 'Left' ? '#41ffb9' : '#d2a0ff';
      cursor.style.background = pinching ? 'rgba(65, 255, 185, 0.5)' : 'rgba(18, 20, 25, 0.35)';
      cursor.style.transform =
        'translate3d(' + (clientX - 10).toFixed(1) + 'px,' + (clientY - 10).toFixed(1) + 'px,0)';
    }

    var target = findEventTarget(clientX, clientY);
    var nativeHandMode = document.documentElement.getAttribute('data-hand') === '1';

    if (!nativeHandMode || pinching) {
      var btns = pinching ? 1 : 0;
      dispatchPointer('pointermove', target, clientX, clientY, btns, true);
      dispatchMouse('mousemove', target, clientX, clientY, btns);
    }

    if (pinching && !wasPinching) {
      dispatchPointer('pointerdown', target, clientX, clientY, 1, true);
      dispatchMouse('mousedown', target, clientX, clientY, 1);
      if (now - lastClickMs >= CLICK_COOLDOWN_MS) {
        var interactive = target && target.closest ? target.closest('button, a, [role="button"]') : null;
        if (interactive && typeof interactive.click === 'function') {
          lastClickMs = now;
          interactive.click();
        }
      }
    } else if (!pinching && wasPinching) {
      dispatchPointer('pointerup', target, clientX, clientY, 0, true);
      dispatchMouse('mouseup', target, clientX, clientY, 0);
      if (now - lastClickMs >= CLICK_COOLDOWN_MS && target && typeof target.click === 'function') {
        lastClickMs = now;
        dispatchMouse('click', target, clientX, clientY, 0);
      }
    }

    wasPinching = pinching;
  };

  setInterval(function () {
    var now = performance.now();
    if (lastFrameMs > 0 && now - lastFrameMs > 2500) {
      document.documentElement.dataset.handBridge = 'idle';
    }
    try {
      channel.postMessage({ type: 'bridge-pong', ts: now });
    } catch (e) {}
  }, 1200);

  window.addEventListener('beforeunload', function () {
    try {
      channel.close();
    } catch (e) {}
  });
})();
