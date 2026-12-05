import { GestureLatch } from './gestureClassifier.js';
import { validateAndAnalyzeHand } from './handValidator.js';

export const SMOOTHING_PRESETS = {
  0: { label: 'Raw', tauStill: 0.0001, tauMove: 0.0001, motionThreshold: 0.025 },
  1: { label: 'Snap', tauStill: 0.025, tauMove: 0.004, motionThreshold: 0.025 },
  2: { label: 'Balanced', tauStill: 0.045, tauMove: 0.008, motionThreshold: 0.025 },
  3: { label: 'Steady', tauStill: 0.08, tauMove: 0.018, motionThreshold: 0.03 },
};

const CONFIRM_REQUIRED = 1;
const MATCH_MAX_DIST = 0.55;
const SINGLE_HAND_MATCH_DIST = 0.8;
const ORPHAN_HOLD_MS = 95;
const PALM_ANCHOR_INDICES = [0, 5, 9, 17];

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Computes 4-point palm centroid ([0, 5, 9, 17]) matching chrisoh.zip/hand-tracking-model
 * so cross-hand assignment stays rock-steady when fingers flex.
 */
function computeAnchor(landmarks) {
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < PALM_ANCHOR_INDICES.length; i++) {
    const p = landmarks[PALM_ANCHOR_INDICES[i]];
    sx += p.x;
    sy += p.y;
  }
  return {
    x: sx * 0.25,
    y: sy * 0.25,
  };
}

function computeTemporalScore(prevAnchor, nextAnchor) {
  if (!prevAnchor || !nextAnchor) return 1.0;
  const jump = Math.hypot(nextAnchor.x - prevAnchor.x, nextAnchor.y - prevAnchor.y);
  if (jump <= 0.45) return 1.0;
  if (jump >= 0.8) return 0.25;
  return 1.0 - ((jump - 0.45) / 0.35) * 0.75;
}

function pairCost(slot, candidate, maxMatchDist) {
  let dist = Math.hypot(candidate.anchor.x - slot.anchor.x, candidate.anchor.y - slot.anchor.y);
  if (slot.handedness && candidate.hand.handedness && slot.handedness === candidate.hand.handedness) {
    dist *= 0.85;
  }
  return dist < maxMatchDist ? dist : Infinity;
}

/**
 * Maintains up to 2 spatially matched hand slots with 5-layer anatomical + RGB validation,
 * two-regime exponential smoothing (tauStill=0.025s vs tauMove=0.004s), GestureLatch,
 * optimal permutation slot assignment, and optional velocity lead.
 */
export class HandTrackStabilizer {
  constructor(smoothingLevel = 1, predictLead = false, useRgbFilter = true) {
    this.smoothingLevel = smoothingLevel;
    this.predictLead = predictLead;
    this.useRgbFilter = useRgbFilter;
    this.lastInferMs = 0;
    this.rejectedCount = 0;
    this.lastRejectReason = null;

    this.slots = [0, 1].map((slotId) => ({
      slotId,
      active: false,
      confirmFrames: 0,
      lastSeenMs: 0,
      orphaned: false,
      reversalDamp: 1,
      anchor: { x: 0, y: 0 },
      handedness: null,
      pendingHandedness: null,
      pendingHandednessFrames: 0,
      score: 0,
      realScore: 0,
      layers: null,
      rgbMetrics: null,
      fingerStates: null,
      extendedCount: 0,
      gesture: '',
      gestureLatch: new GestureLatch(160, 350),
      landmarks: null,
      velocities: null,
    }));
  }

  setSmoothingLevel(level) {
    this.smoothingLevel = level;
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
      this.slots[i].handedness = null;
      this.slots[i].pendingHandedness = null;
      this.slots[i].pendingHandednessFrames = 0;
      this.slots[i].landmarks = null;
      this.slots[i].velocities = null;
      this.slots[i].layers = null;
      this.slots[i].rgbMetrics = null;
      this.slots[i].gesture = '';
      this.slots[i].gestureLatch.reset();
    }
  }

  getEffectiveHoldMs() {
    return Math.min(750, Math.max(420, this.lastInferMs * 3.0));
  }

  getFadeStartMs() {
    return Math.min(480, Math.max(280, this.lastInferMs * 2.0));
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

    const activeSlotIndices = [];
    for (let s = 0; s < this.slots.length; s++) {
      const slot = this.slots[s];
      if (slot.active && nowMs - slot.lastSeenMs <= holdWindow) {
        activeSlotIndices.push(s);
      }
    }

    const maxMatchDist =
      candidates.length === 1 && activeSlotIndices.length === 1 ? SINGLE_HAND_MATCH_DIST : MATCH_MAX_DIST;

    // 1. Optimal global 1-to-1 permutation assignment across active slots (prevents L/R swaps)
    const assignedSlotForCand = new Array(candidates.length).fill(-1);
    if (candidates.length > 0 && activeSlotIndices.length > 0) {
      let bestCost = Infinity;
      let bestAssign = new Array(candidates.length).fill(-1);

      if (candidates.length === 1) {
        for (let a = 0; a < activeSlotIndices.length; a++) {
          const sIdx = activeSlotIndices[a];
          const cost = pairCost(this.slots[sIdx], candidates[0], maxMatchDist);
          if (cost < bestCost) {
            bestCost = cost;
            bestAssign = [sIdx];
          }
        }
      } else {
        // Up to 2 candidates vs up to 2 active slots: test all valid permutations + unmatched fallback
        const slotOptions = [-1, ...activeSlotIndices];
        for (let i = 0; i < slotOptions.length; i++) {
          for (let j = 0; j < slotOptions.length; j++) {
            const s0 = slotOptions[i];
            const s1 = slotOptions[j];
            if (s0 !== -1 && s0 === s1) continue;
            const c0 = s0 === -1 ? maxMatchDist : pairCost(this.slots[s0], candidates[0], maxMatchDist);
            const c1 = s1 === -1 ? maxMatchDist : pairCost(this.slots[s1], candidates[1], maxMatchDist);
            if (!Number.isFinite(c0) || !Number.isFinite(c1)) continue;
            const total = c0 + c1;
            if (total < bestCost) {
              bestCost = total;
              bestAssign = [s0, s1];
            }
          }
        }
      }

      for (let d = 0; d < candidates.length; d++) {
        assignedSlotForCand[d] = bestAssign[d] ?? -1;
      }
    }

    const matchedSlots = new Set();
    const usedCandidates = new Set();

    for (let d = 0; d < candidates.length; d++) {
      const sIdx = assignedSlotForCand[d];
      if (sIdx === -1) continue;
      usedCandidates.add(d);
      const slot = this.slots[sIdx];
      const temporalScore = computeTemporalScore(slot.anchor, candidates[d].anchor);
      const analysis = validateAndAnalyzeHand(candidates[d].hand, aspect, {
        isAlreadyTracked: true,
        useRgbFilter: this.useRgbFilter,
        temporalScore,
      });
      if (analysis.isRealHand) {
        matchedSlots.add(sIdx);
        slot.orphaned = false;
        this.applyToSlot(slot, candidates[d], analysis, nowMs);
      } else {
        this.rejectedCount++;
        this.lastRejectReason = analysis.reason;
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
        slot.handedness = null;
        slot.pendingHandedness = null;
        slot.pendingHandednessFrames = 0;
        slot.velocities = null;
        slot.gestureLatch.reset();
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
          slot.handedness = null;
          slot.pendingHandedness = null;
          slot.pendingHandednessFrames = 0;
          slot.landmarks = null;
          slot.velocities = null;
          slot.gestureLatch.reset();
        } else if (candidates.length < activeSlotIndices.length) {
          slot.orphaned = true;
        }
      }
    }
  }

  applyToSlot(slot, candidate, analysis, nowMs) {
    const { hand, anchor } = candidate;
    const rawDtSec = slot.lastSeenMs > 0 ? (nowMs - slot.lastSeenMs) / 1000 : 1 / 60;
    const dtSec = Math.min(Math.max(rawDtSec, 0.001), 0.25);
    const prevLandmarks = slot.landmarks;

    // Two-regime adaptive exponential smoothing from chrisoh.zip/hand-tracking-model:
    // silky smooth on static jitter (tauStill=0.025s), ~99.97% instant lock on motion (tauMove=0.004s)
    const preset = SMOOTHING_PRESETS[this.smoothingLevel] || SMOOTHING_PRESETS[1];
    let filtered;
    if (!prevLandmarks || this.smoothingLevel === 0) {
      filtered = hand.landmarks.map((p) => ({ x: p.x, y: p.y, z: p.z ?? 0 }));
    } else {
      let motionSum = 0;
      for (let i = 0; i < 21; i++) {
        motionSum += Math.hypot(hand.landmarks[i].x - prevLandmarks[i].x, hand.landmarks[i].y - prevLandmarks[i].y);
      }
      const motion = motionSum / 21;
      const tau = motion < preset.motionThreshold ? preset.tauStill : preset.tauMove;
      const alpha = 1 - Math.exp(-dtSec / Math.max(tau, 1e-4));

      filtered = new Array(21);
      for (let i = 0; i < 21; i++) {
        const p = hand.landmarks[i];
        const prev = prevLandmarks[i];
        filtered[i] = {
          x: prev.x + alpha * (p.x - prev.x),
          y: prev.y + alpha * (p.y - prev.y),
          z: prev.z + alpha * ((p.z ?? 0) - prev.z),
        };
      }
    }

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

    const latchedGesture = slot.gestureLatch.update(analysis.gesture, nowMs);

    if (!slot.active || !slot.handedness) {
      slot.handedness = hand.handedness;
      slot.pendingHandedness = null;
      slot.pendingHandednessFrames = 0;
    } else if (hand.handedness && hand.handedness !== slot.handedness) {
      if (hand.score >= 0.75) {
        if (slot.pendingHandedness === hand.handedness) {
          slot.pendingHandednessFrames++;
        } else {
          slot.pendingHandedness = hand.handedness;
          slot.pendingHandednessFrames = 1;
        }
        if (slot.pendingHandednessFrames >= 4) {
          slot.handedness = hand.handedness;
          slot.pendingHandedness = null;
          slot.pendingHandednessFrames = 0;
        }
      }
    } else {
      slot.pendingHandedness = null;
      slot.pendingHandednessFrames = 0;
    }

    slot.confirmFrames = slot.active ? slot.confirmFrames + 1 : 1;
    slot.active = true;
    slot.orphaned = false;
    slot.lastSeenMs = nowMs;
    slot.anchor = anchor;
    slot.score = hand.score;
    slot.realScore = analysis.realScore;
    slot.layers = analysis.layers;
    slot.rgbMetrics = analysis.rgbMetrics;
    slot.fingerStates = analysis.fingerStates;
    slot.extendedCount = analysis.extendedCount;
    slot.gesture = latchedGesture || analysis.gesture || '';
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
        slot.handedness = null;
        slot.pendingHandedness = null;
        slot.pendingHandednessFrames = 0;
        slot.landmarks = null;
        slot.velocities = null;
        slot.gestureLatch.reset();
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
