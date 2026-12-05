const MINT = '#41ffb9';
const VIOLET = '#d2a0ff';
const DARK = '#121419';
const WHITE = '#f5f7fa';

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

/**
 * Computes aspect-ratio-preserving Contain rect inside canvasW x canvasH
 * so 100% of the camera FOV fits cleanly without edge cropping.
 */
export function computeContainRect(canvasW, canvasH, mediaW, mediaH) {
  const mw = Math.max(mediaW || 16, 1);
  const mh = Math.max(mediaH || 9, 1);
  const scale = Math.min(canvasW / mw, canvasH / mh);
  const w = mw * scale;
  const h = mh * scale;
  return {
    x: (canvasW - w) * 0.5,
    y: (canvasH - h) * 0.5,
    w,
    h,
  };
}

function mapLandmark(lm, rect, mirror) {
  const nx = mirror ? 1 - lm.x : lm.x;
  return {
    x: rect.x + nx * rect.w,
    y: rect.y + lm.y * rect.h,
  };
}

function drawChip(ctx, text, x, y, color, rect) {
  ctx.font = '700 11px system-ui, -apple-system, sans-serif';
  const tw = ctx.measureText(text).width;
  const w = Math.round(tw + 20);
  const h = 22;
  const cx = Math.max(rect.x + 6, Math.min(Math.round(x), rect.x + rect.w - w - 6));
  const cy = Math.max(rect.y + 6, Math.min(Math.round(y), rect.y + rect.h - h - 6));

  ctx.fillStyle = 'rgba(18, 20, 25, 0.84)';
  ctx.fillRect(cx, cy, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(cx, cy, 3, h);

  ctx.fillStyle = WHITE;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, cx + 10, cy + h * 0.5 + 0.5);
}

function drawSkeleton(ctx, rect, hand, mirror, { showLabels = true } = {}) {
  const pts = new Array(21);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < 21; i++) {
    const pt = mapLandmark(hand.landmarks[i], rect, mirror);
    pts[i] = pt;
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  const baseAlpha = hand.alpha ?? 1.0;
  const color = hand.handedness === 'Left' ? MINT : VIOLET;
  const loX = Math.max(rect.x + 2, minX - 22);
  const loY = Math.max(rect.y + 2, minY - 22);
  const hiX = Math.min(rect.x + rect.w - 2, maxX + 22);
  const hiY = Math.min(rect.y + rect.h - 2, maxY + 22);
  const bLen = Math.min(16, Math.max(8, (hiX - loX) * 0.22, (hiY - loY) * 0.22));

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowBlur = 0;

  // 1px bounding box + 3px L-shaped corner brackets (chrisoh.zip style, zero glow)
  ctx.globalAlpha = baseAlpha * 0.72;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.strokeRect(loX, loY, Math.max(2, hiX - loX), Math.max(2, hiY - loY));

  ctx.globalAlpha = baseAlpha;
  ctx.lineWidth = 3;
  ctx.beginPath();
  const corners = [
    [loX, loY, 1, 1],
    [hiX, loY, -1, 1],
    [loX, hiY, 1, -1],
    [hiX, hiY, -1, -1],
  ];
  for (let c = 0; c < corners.length; c++) {
    const [cx, cy, dx, dy] = corners[c];
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + dx * bLen, cy);
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + dy * bLen);
  }
  ctx.stroke();

  // Outlined skeletal bones (7px dark outline -> 3px Mint/Violet stroke)
  ctx.beginPath();
  for (let e = 0; e < CONNECTIONS.length; e++) {
    const [a, b] = CONNECTIONS[e];
    ctx.moveTo(pts[a].x, pts[a].y);
    ctx.lineTo(pts[b].x, pts[b].y);
  }
  ctx.strokeStyle = DARK;
  ctx.lineWidth = 7;
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();

  // 3-layer concentric bullseye landmarks (5px dark -> 3px color -> 1.2px white)
  ctx.fillStyle = DARK;
  ctx.beginPath();
  for (let i = 0; i < 21; i++) {
    ctx.moveTo(pts[i].x + 5, pts[i].y);
    ctx.arc(pts[i].x, pts[i].y, 5, 0, Math.PI * 2);
  }
  ctx.fill();

  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 21; i++) {
    ctx.moveTo(pts[i].x + 3, pts[i].y);
    ctx.arc(pts[i].x, pts[i].y, 3, 0, Math.PI * 2);
  }
  ctx.fill();

  ctx.fillStyle = WHITE;
  ctx.beginPath();
  for (let i = 0; i < 21; i++) {
    ctx.moveTo(pts[i].x + 1.2, pts[i].y);
    ctx.arc(pts[i].x, pts[i].y, 1.2, 0, Math.PI * 2);
  }
  ctx.fill();

  // Crisp handedness + gesture + real confidence HUD chip
  if (showLabels) {
    const realPct = Math.round((hand.realScore ?? hand.score ?? 0) * 100);
    const side = hand.handedness || 'Hand';
    const label = `${side}  /  ${hand.gesture || '...'}  ·  ${realPct}%`;
    const chipY = loY - 30 >= rect.y + 8 ? loY - 30 : hiY + 8;
    drawChip(ctx, label, loX, chipY, color, rect);
  }

  ctx.restore();
}

export function renderCameraPane(ctx, canvasW, canvasH, videoEl, mediaW, mediaH, hands, opts) {
  ctx.fillStyle = '#090b0f';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const rect = computeContainRect(canvasW, canvasH, mediaW, mediaH);
  const frameSource = opts.syncedFrame || videoEl;
  const hasSource = Boolean(
    opts.syncedFrame || (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0)
  );

  if (hasSource) {
    ctx.save();
    if (opts.lightBoost > 1.02) {
      const contrast = 1 + (opts.lightBoost - 1) * 0.45;
      ctx.filter = `brightness(${opts.lightBoost.toFixed(2)}) contrast(${contrast.toFixed(2)})`;
    }
    if (opts.mirror) {
      ctx.translate(rect.x + rect.w, rect.y);
      ctx.scale(-1, 1);
      ctx.drawImage(frameSource, 0, 0, rect.w, rect.h);
    } else {
      ctx.drawImage(frameSource, rect.x, rect.y, rect.w, rect.h);
    }
    ctx.restore();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1;
  ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, Math.max(0, rect.w - 1), Math.max(0, rect.h - 1));

  for (let i = 0; i < hands.length; i++) {
    drawSkeleton(ctx, rect, hands[i], opts.mirror, { showLabels: true });
  }
}

export function renderSkeletonPane(ctx, canvasW, canvasH, mediaW, mediaH, hands, opts) {
  ctx.fillStyle = '#0e1116';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const rect = computeContainRect(canvasW, canvasH, mediaW, mediaH);

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.lineWidth = 1;
  const cols = 6;
  const rows = 4;
  ctx.beginPath();
  for (let c = 1; c < cols; c++) {
    const gx = rect.x + (rect.w * c) / cols;
    ctx.moveTo(gx, rect.y);
    ctx.lineTo(gx, rect.y + rect.h);
  }
  for (let r = 1; r < rows; r++) {
    const gy = rect.y + (rect.h * r) / rows;
    ctx.moveTo(rect.x, gy);
    ctx.lineTo(rect.x + rect.w, gy);
  }
  ctx.stroke();

  ctx.strokeStyle = 'rgba(216, 222, 233, 0.2)';
  ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, Math.max(0, rect.w - 1), Math.max(0, rect.h - 1));
  ctx.restore();

  if (hands.length === 0) {
    ctx.save();
    ctx.fillStyle = 'rgba(154, 161, 174, 0.65)';
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Show 1 or 2 hands inside the camera frame', canvasW * 0.5, canvasH * 0.5);
    ctx.restore();
    return;
  }

  for (let i = 0; i < hands.length; i++) {
    drawSkeleton(ctx, rect, hands[i], opts.mirror, { showLabels: true });
  }

  drawLayerPanel(ctx, canvasW, hands[0], opts.useRgbFilter);
}

function drawLayerPanel(ctx, canvasW, hand, useRgbFilter) {
  if (!hand?.layers) return;

  const panelW = 164;
  const panelH = 98;
  const px = Math.max(10, canvasW - panelW - 10);
  const py = 10;

  ctx.save();
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(14, 17, 22, 0.86)';
  ctx.strokeStyle = 'rgba(216, 222, 233, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(px, py, panelW, panelH, 8);
  ctx.fill();
  ctx.stroke();

  const rows = [
    { key: 'L1 Model', val: hand.layers.model, color: '#4ea8de' },
    { key: useRgbFilter ? 'L2 RGB' : 'L2 RGB OFF', val: hand.layers.rgb, color: '#d9a441' },
    { key: 'L3 Palm', val: hand.layers.palm, color: '#52b788' },
    { key: 'L4 Joints', val: hand.layers.joints, color: '#9d7cd8' },
    { key: 'L5 Motion', val: hand.layers.temporal, color: '#e06c75' },
  ];

  ctx.font = '600 10px system-ui, -apple-system, sans-serif';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < rows.length; i++) {
    const ry = py + 12 + i * 17;
    const barX = px + 68;
    const barW = 54;
    const pct = Math.round((rows[i].val || 0) * 100);

    ctx.fillStyle = '#9aa1ae';
    ctx.textAlign = 'left';
    ctx.fillText(rows[i].key, px + 8, ry);

    ctx.fillStyle = '#252b36';
    ctx.fillRect(barX, ry - 3, barW, 6);
    ctx.fillStyle = rows[i].color;
    ctx.fillRect(barX, ry - 3, Math.round(barW * Math.min(1, Math.max(0, rows[i].val || 0))), 6);

    ctx.fillStyle = '#eceff4';
    ctx.textAlign = 'right';
    ctx.fillText(`${pct}%`, px + panelW - 8, ry);
  }

  // Live sampled RGB skin color swatch inside top-right corner
  const rgb = hand.rgbMetrics?.meanRgb;
  if (rgb && useRgbFilter) {
    ctx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    ctx.strokeStyle = '#d8dee9';
    ctx.lineWidth = 1;
    ctx.fillRect(px + 54, py + 24, 9, 9);
    ctx.strokeRect(px + 54, py + 24, 9, 9);
  }

  ctx.restore();
}
