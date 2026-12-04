import { LandmarkSmoother } from './oneEuroFilter.js';

export const SMOOTHING_PRESETS = {
  0: { label: 'Off', minCutoff: 999, beta: 0 },
  1: { label: 'Fast', minCutoff: 2.2, beta: 0.35 },
  2: { label: 'Balanced', minCutoff: 1.2, beta: 0.16 },
  3: { label: 'Steady', minCutoff: 0.65, beta: 0.08 },
};

const HOLD_MS = 160;
const MATCH_MAX_DIST = 0.28;
const MIN_HAND_SPAN = 0.03;

function computeAnchor(landmarks) {
  const wrist = landmarks[0];
  const midMcp = landmarks[9];
  return {
    x: (wrist.x + midMcp.x) * 0.5,
    y: (wrist.y + midMcp.y) * 0.5,
  };
}

function isValidHandSpan(landmarks) {
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (let i = 0; i < landmarks.length; i++) {
    const p = landmarks[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return Math.max(maxX - minX, maxY - minY) >= MIN_HAND_SPAN;
}

/**
 * Maintains up to 2 spatial hand slots across frames, applies adaptive One-Euro smoothing,
 * rejects sub-noise false positives, and coasts briefly across 1-3 dropped blur frames.
 */
export class HandTrackStabilizer {
  constructor(smoothingLevel = 2) {
    this.smoothingLevel = smoothingLevel;
    const preset = SMOOTHING_PRESETS[smoothingLevel] || SMOOTHING_PRESETS[2];
    this.slots = [0, 1].map((slotId) => ({
      slotId,
      active: false,
      lastSeenMs: 0,
      anchor: { x: 0, y: 0 },
      handedness: null,
      score: 0,
      landmarks: null,
      smoother: new LandmarkSmoother(preset),
    }));
  }

  setSmoothingLevel(level) {
    this.smoothingLevel = level;
    const preset = SMOOTHING_PRESETS[level] || SMOOTHING_PRESETS[2];
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].smoother.setParams(preset);
    }
  }

  reset() {
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
      this.slots[i].landmarks = null;
      this.slots[i].smoother.reset();
    }
  }

  updateDetections(rawHands, nowMs) {
    const valid = [];
    for (let i = 0; i < rawHands.length; i++) {
      const h = rawHands[i];
      if (h?.landmarks?.length === 21 && isValidHandSpan(h.landmarks)) {
        valid.push({
          ...h,
          anchor: computeAnchor(h.landmarks),
        });
      }
    }

    const usedDetections = new Set();
    const matchedSlots = new Set();

    // Greedy nearest-neighbor matching against recently active slots
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (!slot.active || nowMs - slot.lastSeenMs > HOLD_MS * 2) continue;

      let bestIdx = -1;
      let bestCost = MATCH_MAX_DIST;
      for (let d = 0; d < valid.length; d++) {
        if (usedDetections.has(d)) continue;
        const det = valid[d];
        let dist = Math.hypot(det.anchor.x - slot.anchor.x, det.anchor.y - slot.anchor.y);
        if (slot.handedness && det.handedness && slot.handedness === det.handedness) {
          dist *= 0.85;
        }
        if (dist < bestCost) {
          bestCost = dist;
          bestIdx = d;
        }
      }

      if (bestIdx !== -1) {
        usedDetections.add(bestIdx);
        matchedSlots.add(s);
        this.applyToSlot(slot, valid[bestIdx], nowMs);
      }
    }

    // Assign remaining detections to free slots
    for (let d = 0; d < valid.length; d++) {
      if (usedDetections.has(d)) continue;
      for (let s = 0; s < this.slots.length; s++) {
        if (matchedSlots.has(s)) continue;
        const slot = this.slots[s];
        slot.smoother.reset();
        matchedSlots.add(s);
        this.applyToSlot(slot, valid[d], nowMs);
        break;
      }
    }
  }

  applyToSlot(slot, det, nowMs) {
    const dtSec = slot.lastSeenMs > 0 ? (nowMs - slot.lastSeenMs) / 1000 : 1 / 60;
    const filtered =
      this.smoothingLevel === 0 ? det.landmarks : slot.smoother.filter(det.landmarks, dtSec);

    slot.active = true;
    slot.lastSeenMs = nowMs;
    slot.anchor = det.anchor;
    slot.handedness = det.handedness;
    slot.score = det.score;
    slot.landmarks = filtered;
  }

  getRenderHands(nowMs) {
    const out = [];
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active || !slot.landmarks) continue;

      const ageMs = Math.max(0, nowMs - slot.lastSeenMs);
      if (ageMs > HOLD_MS) {
        slot.active = false;
        slot.landmarks = null;
        continue;
      }

      const isHolding = ageMs > 48;
      const alpha = isHolding ? Math.max(0.32, 1.0 - (ageMs / HOLD_MS) * 0.65) : 1.0;

      out.push({
        slotId: slot.slotId,
        handedness: slot.handedness,
        score: slot.score,
        landmarks: slot.landmarks,
        alpha,
        isHolding,
      });
    }
    return out;
  }
}
