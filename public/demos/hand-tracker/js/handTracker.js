import { LandmarkSmoother } from './oneEuroFilter.js';
import { validateAndAnalyzeHand } from './handValidator.js';

export const SMOOTHING_PRESETS = {
  0: { label: 'Raw', minCutoff: 999, beta: 0 },
  1: { label: 'Snap', minCutoff: 3.5, beta: 0.75 },
  2: { label: 'Balanced', minCutoff: 2.2, beta: 0.45 },
  3: { label: 'Steady', minCutoff: 1.0, beta: 0.16 },
};

const HOLD_MS = 140;
const CONFIRM_REQUIRED = 2;
const MATCH_MAX_DIST = 0.28;
const MAX_LEAD_SEC = 0.032;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function computeAnchor(landmarks) {
  const wrist = landmarks[0];
  const midMcp = landmarks[9];
  return {
    x: (wrist.x + midMcp.x) * 0.5,
    y: (wrist.y + midMcp.y) * 0.5,
  };
}

/**
 * Maintains up to 2 spatially matched hand slots with anatomical validation,
 * 2-frame birth confirmation, One-Euro adaptive filtering, velocity lead prediction,
 * and 140ms persistence hold across motion-blur dropouts.
 */
export class HandTrackStabilizer {
  constructor(smoothingLevel = 1, predictLead = true) {
    this.smoothingLevel = smoothingLevel;
    this.predictLead = predictLead;
    this.lastInferMs = 0;
    this.rejectedCount = 0;

    const preset = SMOOTHING_PRESETS[smoothingLevel] || SMOOTHING_PRESETS[1];
    this.slots = [0, 1].map((slotId) => ({
      slotId,
      active: false,
      confirmFrames: 0,
      lastSeenMs: 0,
      anchor: { x: 0, y: 0 },
      handedness: null,
      score: 0,
      realScore: 0,
      anatomyScore: 0,
      fingerStates: null,
      extendedCount: 0,
      gesture: '',
      landmarks: null,
      velocities: null,
      smoother: new LandmarkSmoother(preset),
    }));
  }

  setSmoothingLevel(level) {
    this.smoothingLevel = level;
    const preset = SMOOTHING_PRESETS[level] || SMOOTHING_PRESETS[1];
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].smoother.setParams(preset);
    }
  }

  setPredictLead(enabled) {
    this.predictLead = Boolean(enabled);
  }

  getRejectedCount() {
    return this.rejectedCount;
  }

  reset() {
    this.rejectedCount = 0;
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
      this.slots[i].confirmFrames = 0;
      this.slots[i].landmarks = null;
      this.slots[i].velocities = null;
      this.slots[i].smoother.reset();
    }
  }

  updateDetections(rawHands, nowMs, inferMs = 0) {
    this.lastInferMs = inferMs;
    const valid = [];

    for (let i = 0; i < rawHands.length; i++) {
      const h = rawHands[i];
      const analysis = validateAndAnalyzeHand(h);
      if (!analysis.isRealHand) {
        this.rejectedCount++;
        continue;
      }
      valid.push({
        hand: h,
        analysis,
        anchor: computeAnchor(h.landmarks),
      });
    }

    const usedDetections = new Set();
    const matchedSlots = new Set();

    // Greedy nearest-neighbor matching against active or pending slots
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (!slot.active || nowMs - slot.lastSeenMs > HOLD_MS * 2) continue;

      let bestIdx = -1;
      let bestCost = MATCH_MAX_DIST;
      for (let d = 0; d < valid.length; d++) {
        if (usedDetections.has(d)) continue;
        const det = valid[d];
        let dist = Math.hypot(det.anchor.x - slot.anchor.x, det.anchor.y - slot.anchor.y);
        if (slot.handedness && det.hand.handedness && slot.handedness === det.hand.handedness) {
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

    // Assign newly entered hands to free slots
    for (let d = 0; d < valid.length; d++) {
      if (usedDetections.has(d)) continue;
      for (let s = 0; s < this.slots.length; s++) {
        if (matchedSlots.has(s)) continue;
        const slot = this.slots[s];
        slot.confirmFrames = 0;
        slot.velocities = null;
        slot.smoother.reset();
        matchedSlots.add(s);
        this.applyToSlot(slot, valid[d], nowMs);
        break;
      }
    }
  }

  applyToSlot(slot, candidate, nowMs) {
    const { hand, analysis, anchor } = candidate;
    const rawDtSec = slot.lastSeenMs > 0 ? (nowMs - slot.lastSeenMs) / 1000 : 1 / 60;
    const dtSec = Math.min(Math.max(rawDtSec, 0.008), 0.12);
    const prevLandmarks = slot.landmarks;

    const filtered =
      this.smoothingLevel === 0 ? hand.landmarks : slot.smoother.filter(hand.landmarks, dtSec);

    const velocities = new Array(21);
    if (prevLandmarks && slot.active) {
      for (let i = 0; i < 21; i++) {
        const instVx = (filtered[i].x - prevLandmarks[i].x) / dtSec;
        const instVy = (filtered[i].y - prevLandmarks[i].y) / dtSec;
        const prevV = slot.velocities?.[i];
        velocities[i] = prevV
          ? { vx: 0.65 * instVx + 0.35 * prevV.vx, vy: 0.65 * instVy + 0.35 * prevV.vy }
          : { vx: instVx, vy: instVy };
      }
    } else {
      for (let i = 0; i < 21; i++) {
        velocities[i] = { vx: 0, vy: 0 };
      }
    }

    slot.confirmFrames = slot.active ? slot.confirmFrames + 1 : 1;
    slot.active = true;
    slot.lastSeenMs = nowMs;
    slot.anchor = anchor;
    slot.handedness = hand.handedness;
    slot.score = hand.score;
    slot.realScore = analysis.realScore;
    slot.anatomyScore = analysis.anatomyScore;
    slot.fingerStates = analysis.fingerStates;
    slot.extendedCount = analysis.extendedCount;
    slot.gesture = analysis.gesture;
    slot.landmarks = filtered;
    slot.velocities = velocities;
  }

  getRenderHands(nowMs) {
    const out = [];
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active || !slot.landmarks) continue;

      const ageMs = Math.max(0, nowMs - slot.lastSeenMs);
      if (ageMs > HOLD_MS) {
        slot.active = false;
        slot.confirmFrames = 0;
        slot.landmarks = null;
        slot.velocities = null;
        continue;
      }

      if (slot.confirmFrames < CONFIRM_REQUIRED) {
        continue;
      }

      const isHolding = ageMs > 48;
      const alpha = isHolding ? Math.max(0.32, 1.0 - (ageMs / HOLD_MS) * 0.65) : 1.0;

      let renderLandmarks = slot.landmarks;
      if (this.predictLead && !isHolding && slot.velocities) {
        const leadSec = Math.min(Math.max((ageMs + this.lastInferMs * 0.55) / 1000, 0), MAX_LEAD_SEC);
        if (leadSec > 0.001) {
          const predicted = new Array(21);
          for (let k = 0; k < 21; k++) {
            const p = slot.landmarks[k];
            const v = slot.velocities[k];
            const spd = Math.hypot(v.vx, v.vy);
            const speedGate = spd <= 0.04 ? 0 : Math.min(1, (spd - 0.04) / 0.16);
            predicted[k] = {
              x: clamp01(p.x + v.vx * leadSec * speedGate),
              y: clamp01(p.y + v.vy * leadSec * speedGate),
              z: p.z,
            };
          }
          renderLandmarks = predicted;
        }
      }

      out.push({
        slotId: slot.slotId,
        handedness: slot.handedness,
        score: slot.score,
        realScore: slot.realScore,
        anatomyScore: slot.anatomyScore,
        fingerStates: slot.fingerStates,
        extendedCount: slot.extendedCount,
        gesture: slot.gesture,
        landmarks: renderLandmarks,
        alpha,
        isHolding,
      });
    }
    return out;
  }
}
