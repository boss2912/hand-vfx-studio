export const FINGER_GROUPS = [
  {
    name: 'palm',
    color: '#d8dee9',
    edges: [
      [0, 1],
      [0, 5],
      [5, 9],
      [9, 13],
      [13, 17],
      [0, 17],
    ],
  },
  {
    name: 'thumb',
    color: '#d9a441',
    edges: [
      [1, 2],
      [2, 3],
      [3, 4],
    ],
    joints: [1, 2, 3, 4],
  },
  {
    name: 'index',
    color: '#4ea8de',
    edges: [
      [5, 6],
      [6, 7],
      [7, 8],
    ],
    joints: [5, 6, 7, 8],
  },
  {
    name: 'middle',
    color: '#52b788',
    edges: [
      [9, 10],
      [10, 11],
      [11, 12],
    ],
    joints: [9, 10, 11, 12],
  },
  {
    name: 'ring',
    color: '#9d7cd8',
    edges: [
      [13, 14],
      [14, 15],
      [15, 16],
    ],
    joints: [13, 14, 15, 16],
  },
  {
    name: 'pinky',
    color: '#e06c75',
    edges: [
      [17, 18],
      [18, 19],
      [19, 20],
    ],
    joints: [17, 18, 19, 20],
  },
];

const TIPS = new Set([4, 8, 12, 16, 20]);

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

function drawSkeleton(ctx, rect, hand, mirror, { showLabels = true } = {}) {
  const pts = new Array(21);
  for (let i = 0; i < 21; i++) {
    pts[i] = mapLandmark(hand.landmarks[i], rect, mirror);
  }

  ctx.save();
  ctx.globalAlpha = hand.alpha ?? 1.0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowBlur = 0;

  // Solid crisp bones grouped by palm & each finger
  for (let g = 0; g < FINGER_GROUPS.length; g++) {
    const grp = FINGER_GROUPS[g];
    ctx.strokeStyle = grp.color;
    ctx.lineWidth = grp.name === 'palm' ? 2.2 : 2.5;

    ctx.beginPath();
    for (let e = 0; e < grp.edges.length; e++) {
      const [a, b] = grp.edges[e];
      ctx.moveTo(pts[a].x, pts[a].y);
      ctx.lineTo(pts[b].x, pts[b].y);
    }
    ctx.stroke();
  }

  // Pinch connector between Thumb tip (4) and Index tip (8)
  const pinchNormDist = Math.hypot(
    hand.landmarks[4].x - hand.landmarks[8].x,
    hand.landmarks[4].y - hand.landmarks[8].y
  );
  if (pinchNormDist < 0.06) {
    ctx.save();
    ctx.strokeStyle = '#eceff4';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(pts[4].x, pts[4].y);
    ctx.lineTo(pts[8].x, pts[8].y);
    ctx.stroke();
    ctx.restore();
  }

  // Wrist ring (0)
  ctx.fillStyle = '#0e1116';
  ctx.strokeStyle = '#d8dee9';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(pts[0].x, pts[0].y, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Solid finger joints & fingertips without glow
  for (let g = 1; g < FINGER_GROUPS.length; g++) {
    const grp = FINGER_GROUPS[g];
    for (let j = 0; j < grp.joints.length; j++) {
      const idx = grp.joints[j];
      const isTip = TIPS.has(idx);
      const r = isTip ? 4.2 : 3;

      ctx.fillStyle = grp.color;
      ctx.beginPath();
      ctx.arc(pts[idx].x, pts[idx].y, r, 0, Math.PI * 2);
      ctx.fill();

      if (isTip) {
        ctx.strokeStyle = '#0e1116';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  }

  // Steady confidence + gesture badge near wrist
  if (showLabels) {
    const realPct = Math.round((hand.realScore ?? hand.score ?? 0) * 100);
    const side = hand.handedness ? hand.handedness[0] : 'H';
    const gestureTxt = hand.gesture ? ` · ${hand.gesture}` : '';
    const tag = `${side} · REAL ${realPct}%${gestureTxt}`;
    ctx.font = '700 11px system-ui, -apple-system, sans-serif';
    const tw = ctx.measureText(tag).width + 14;
    const lx = Math.max(rect.x + 6, Math.min(pts[0].x - tw * 0.5, rect.x + rect.w - tw - 6));
    const ly = Math.min(pts[0].y + 14, rect.y + rect.h - 24);

    ctx.fillStyle = 'rgba(14, 17, 22, 0.85)';
    ctx.strokeStyle = 'rgba(216, 222, 233, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(lx, ly, tw, 18, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#eceff4';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, lx + 7, ly + 9.5);
  }

  ctx.restore();
}

export function renderCameraPane(ctx, canvasW, canvasH, videoEl, mediaW, mediaH, hands, opts) {
  ctx.fillStyle = '#090b0f';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const rect = computeContainRect(canvasW, canvasH, mediaW, mediaH);

  if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
    ctx.save();
    if (opts.lightBoost > 1.02) {
      const contrast = 1 + (opts.lightBoost - 1) * 0.45;
      ctx.filter = `brightness(${opts.lightBoost.toFixed(2)}) contrast(${contrast.toFixed(2)})`;
    }
    if (opts.mirror) {
      ctx.translate(rect.x + rect.w, rect.y);
      ctx.scale(-1, 1);
      ctx.drawImage(videoEl, 0, 0, rect.w, rect.h);
    } else {
      ctx.drawImage(videoEl, rect.x, rect.y, rect.w, rect.h);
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
