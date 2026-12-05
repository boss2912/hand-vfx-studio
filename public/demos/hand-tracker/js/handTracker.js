import { LandmarkSmoother } from './oneEuroFilter.js';
import { validateAndAnalyzeHand } from './handValidator.js';

export const SMOOTHING_PRESETS = {
  0: { label: 'Raw', minCutoff: 999, beta: 0, dCutoff: 6.0 },
  1: { label: 'Snap', minCutoff: 14.0, beta: 6.0, dCutoff: 5.0 },
  2: { label: 'Balanced', minCutoff: 5.5, beta: 2.2, dCutoff: 4.5 },
  3: { label: 'Steady', minCutoff: 2.0, beta: 0.6, dCutoff: 3.5 },
};

const CONFIRM_REQUIRED = 1;
const MATCH_MAX_DIST = 0.55;
const SINGLE_HAND_MATCH_DIST = 0.8;
const ORPHAN_HOLD_MS = 95;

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

function computeTemporalScore(prevAnchor, nextAnchor) {
  if (!prevAnchor || !nextAnchor) return 1.0;
  const jump = Math.hypot(nextAnchor.x - prevAnchor.x, nextAnchor.y - prevAnchor.y);
  if (jump <= 0.45) return 1.0;
  if (jump >= 0.8) return 0.25;
  return 1.0 - ((jump - 0.45) / 0.35) * 0.75;
}

/**
 * Maintains up to 2 spatially matched hand slots with 5-layer anatomical + RGB validation,
 * One-Euro adaptive filtering, velocity lead prediction, and adaptive anti-flicker hold.
 */
export class HandTrackStabilizer {
  constructor(smoothingLevel = 1, predictLead = true, useRgbFilter = true) {
    this.smoothingLevel = smoothingLevel;
    this.predictLead = predictLead;
    this.useRgbFilter = useRgbFilter;
    this.lastInferMs = 0;
    this.rejectedCount = 0;
    this.lastRejectReason = null;

    const preset = SMOOTHING_PRESETS[smoothingLevel] || SMOOTHING_PRESETS[1];
    this.slots = [0, 1].map((slotId) => ({
      slotId,
      active: false,
      confirmFrames: 0,
      lastSeenMs: 0,
      orphaned: false,
      reversalDamp: 1,
      anchor: { x: 0, y: 0 },
      handedness: null,
      score: 0,
      realScore: 0,
      layers: null,
      rgbMetrics: null,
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

  setUseRgbFilter(enabled) {
    this.useRgbFilter = Boolean(enabled);
  }

  getRejectedCount() {
    return this.rejectedCount;
  }

  getLastRejectReason() {
    return this.lastRejectReason;
  }

  reset() {
    this.rejectedCount = 0;
    this.lastRejectReason = null;
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
      this.slots[i].confirmFrames = 0;
      this.slots[i].orphaned = false;
      this.slots[i].reversalDamp = 1;
      this.slots[i].landmarks = null;
      this.slots[i].velocities = null;
      this.slots[i].layers = null;
      this.slots[i].rgbMetrics = null;
      this.slots[i].smoother.reset();
    }
  }

  getEffectiveHoldMs() {
    return Math.min(650, Math.max(360, this.lastInferMs * 2.4));
  }

  getFadeStartMs() {
    return Math.min(400, Math.max(200, this.lastInferMs * 1.45));
  }

  updateDetections(rawHands, nowMs, inferMs = 0, aspect = 16 / 9) {
    this.lastInferMs = inferMs;
    const holdWindow = this.getEffectiveHoldMs();

    const candidates = [];
    for (let i = 0; i < rawHands.length; i++) {
      const h = rawHands[i];
      if (!h?.landmarks || h.landmarks.length < 21) continue;
      candidates.push({
        hand: h,
        anchor: computeAnchor(h.landmarks),
      });
    }

    const usedCandidates = new Set();
    const matchedSlots = new Set();
    let activeSlotCount = 0;
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (slot.active && nowMs - slot.lastSeenMs <= holdWindow) {
        activeSlotCount++;
      }
    }
    const maxMatchDist =
      candidates.length === 1 && activeSlotCount === 1 ? SINGLE_HAND_MATCH_DIST : MATCH_MAX_DIST;

    // 1. Match active/pending slots first with hysteresis + L5 temporal continuity
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (!slot.active || nowMs - slot.lastSeenMs > holdWindow) continue;

      let bestIdx = -1;
      let bestCost = maxMatchDist;
      for (let d = 0; d < candidates.length; d++) {
        if (usedCandidates.has(d)) continue;
        const cand = candidates[d];
        let dist = Math.hypot(cand.anchor.x - slot.anchor.x, cand.anchor.y - slot.anchor.y);
        if (slot.handedness && cand.hand.handedness && slot.handedness === cand.hand.handedness) {
          dist *= 0.85;
        }
        if (dist < bestCost) {
          bestCost = dist;
          bestIdx = d;
        }
      }

      if (bestIdx !== -1) {
        usedCandidates.add(bestIdx);
        const temporalScore = computeTemporalScore(slot.anchor, candidates[bestIdx].anchor);
        const analysis = validateAndAnalyzeHand(candidates[bestIdx].hand, aspect, {
          isAlreadyTracked: true,
          useRgbFilter: this.useRgbFilter,
          temporalScore,
        });
        if (analysis.isRealHand) {
          matchedSlots.add(s);
          slot.orphaned = false;
          this.applyToSlot(slot, candidates[bestIdx], analysis, nowMs);
        } else {
          this.rejectedCount++;
          this.lastRejectReason = analysis.reason;
        }
      }
    }

    // 2. Assign remaining detections to free slots with strict birth validation
    let spawnedNewSlot = false;
    for (let d = 0; d < candidates.length; d++) {
      if (usedCandidates.has(d)) continue;
      const analysis = validateAndAnalyzeHand(candidates[d].hand, aspect, {
        isAlreadyTracked: false,
        useRgbFilter: this.useRgbFilter,
        temporalScore: 1.0,
      });
      if (!analysis.isRealHand) {
        this.rejectedCount++;
        this.lastRejectReason = analysis.reason;
        continue;
      }

      for (let s = 0; s < this.slots.length; s++) {
        if (matchedSlots.has(s)) continue;
        const slot = this.slots[s];
        slot.confirmFrames = 0;
        slot.orphaned = false;
        slot.reversalDamp = 1;
        slot.velocities = null;
        slot.smoother.reset();
        matchedSlots.add(s);
        spawnedNewSlot = true;
        this.applyToSlot(slot, candidates[d], analysis, nowMs);
        break;
      }
    }

    // 3. Fast-expire unmatched slots when fewer hands are detected or another slot spawned
    if (candidates.length > 0 || spawnedNewSlot) {
      for (let s = 0; s < this.slots.length; s++) {
        const slot = this.slots[s];
        if (!slot.active || matchedSlots.has(s)) continue;
        if (spawnedNewSlot) {
          slot.active = false;
          slot.confirmFrames = 0;
          slot.orphaned = false;
          slot.landmarks = null;
          slot.velocities = null;
        } else if (candidates.length < activeSlotCount) {
          slot.orphaned = true;
        }
      }
    }
  }

  applyToSlot(slot, candidate, analysis, nowMs) {
    const { hand, anchor } = candidate;
    const rawDtSec = slot.lastSeenMs > 0 ? (nowMs - slot.lastSeenMs) / 1000 : 1 / 60;
    const dtSec = Math.min(Math.max(rawDtSec, 0.008), 0.25);
    const prevLandmarks = slot.landmarks;

    const filtered =
      this.smoothingLevel === 0 ? hand.landmarks : slot.smoother.filter(hand.landmarks, dtSec);

    const velocities = new Array(21);
    let anyReversal = false;
    if (prevLandmarks && slot.active) {
      for (let i = 0; i < 21; i++) {
        const instVx = (filtered[i].x - prevLandmarks[i].x) / dtSec;
        const instVy = (filtered[i].y - prevLandmarks[i].y) / dtSec;
        const prevV = slot.velocities?.[i];
        if (!prevV) {
          velocities[i] = { vx: instVx, vy: instVy };
        } else {
          const revX = instVx * prevV.vx < 0;
          const revY = instVy * prevV.vy < 0;
          if ((i === 0 || i === 9) && (revX || revY)) {
            anyReversal = true;
          }
          velocities[i] = {
            vx: revX ? instVx : 0.75 * instVx + 0.25 * prevV.vx,
            vy: revY ? instVy : 0.75 * instVy + 0.25 * prevV.vy,
          };
        }
      }
      slot.reversalDamp = anyReversal ? 0.2 : Math.min(1, (slot.reversalDamp ?? 1) + 0.45);
    } else {
      for (let i = 0; i < 21; i++) {
        velocities[i] = { vx: 0, vy: 0 };
      }
      slot.reversalDamp = 1;
    }

    slot.confirmFrames = slot.active ? slot.confirmFrames + 1 : 1;
    slot.active = true;
    slot.orphaned = false;
    slot.lastSeenMs = nowMs;
    slot.anchor = anchor;
    slot.handedness = hand.handedness;
    slot.score = hand.score;
    slot.realScore = analysis.realScore;
    slot.layers = analysis.layers;
    slot.rgbMetrics = analysis.rgbMetrics;
    slot.fingerStates = analysis.fingerStates;
    slot.extendedCount = analysis.extendedCount;
    slot.gesture = analysis.gesture;
    slot.landmarks = filtered;
    slot.velocities = velocities;
  }

  getRenderHands(nowMs) {
    const holdMs = this.getEffectiveHoldMs();
    const fadeStartMs = this.getFadeStartMs();
    const fadeSpanMs = Math.max(holdMs - fadeStartMs, 1);
    const out = [];

    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i];
      if (!slot.active || !slot.landmarks) continue;

      const ageMs = Math.max(0, nowMs - slot.lastSeenMs);
      const effectiveHoldMs = slot.orphaned ? Math.min(holdMs, ORPHAN_HOLD_MS) : holdMs;
      if (ageMs > effectiveHoldMs) {
        slot.active = false;
        slot.confirmFrames = 0;
        slot.orphaned = false;
        slot.landmarks = null;
        slot.velocities = null;
        continue;
      }

      if (slot.confirmFrames < CONFIRM_REQUIRED) {
        continue;
      }

      const isHolding = ageMs > fadeStartMs;
      const alpha = isHolding
        ? Math.max(0.25, 1.0 - ((ageMs - fadeStartMs) / fadeSpanMs) * 0.75)
        : 1.0;

      let renderLandmarks = slot.landmarks;
      if (this.predictLead && slot.velocities) {
        const baseLeadSec = Math.min(this.lastInferMs * 0.35, 14) / 1000;
        const interFrameSec = Math.min(ageMs, 24) / 1000;
        const leadSec = Math.min(baseLeadSec + interFrameSec, 0.026) * (slot.reversalDamp ?? 1);
        if (leadSec > 0.001) {
          const predicted = new Array(21);
          for (let k = 0; k < 21; k++) {
            const p = slot.landmarks[k];
            const v = slot.velocities[k];
            const spd = Math.hypot(v.vx, v.vy);
            const speedGate = spd <= 0.05 ? 0 : Math.min(1, (spd - 0.05) / 0.18);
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
        layers: slot.layers,
        rgbMetrics: slot.rgbMetrics,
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
