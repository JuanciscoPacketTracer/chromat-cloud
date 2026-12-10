import test from "node:test";
import assert from "node:assert/strict";
import { replayAggregatedState } from "../src/state-rebuild.js";

const config = {
  ruleVersion: "1",
  confidenceThreshold: 0.8,
  consecutiveEvents: 2,
  maximumAgeMs: 7 * 24 * 60 * 60 * 1000,
  minimumAlertIntervalMs: 0,
};

function history(...entries) {
  return entries.map(([occurredAt, classification, confidence = 0.9]) => ({
    occurred_at: occurredAt,
    classification,
    confidence,
  }));
}

test("replays accepted history into the aggregated state", () => {
  const state = replayAggregatedState(history(
    ["2026-12-01 10:00:00.000", "verde"],
    ["2026-12-01 10:10:00.000", "verde"],
    ["2026-12-02 10:00:00.000", "maduro"],
    ["2026-12-02 10:10:00.000", "maduro"],
  ), config);
  assert.equal(state.currentStage, "maduro");
  assert.equal(state.episodeSeq, 2);
  assert.equal(state.consecutiveStage, "maduro");
  assert.equal(state.consecutiveCount, 2);
});

test("removing a junk capture rolls the aggregated state back", () => {
  const before = history(
    ["2026-12-01 10:00:00.000", "verde"],
    ["2026-12-01 10:10:00.000", "verde"],
    ["2026-12-02 10:00:00.000", "maduro"],
    ["2026-12-02 10:10:00.000", "maduro"],
  );
  const afterDeletion = before.filter(
    (_, index) => index !== 2 && index !== 3,
  );
  const state = replayAggregatedState(afterDeletion, config);
  assert.equal(state.currentStage, "verde");
  assert.equal(state.episodeSeq, 1);
  assert.equal(state.consecutiveStage, "verde");
  assert.equal(state.consecutiveCount, 2);
});

test("replay keeps the previous stage when a single confirmation remains", () => {
  const state = replayAggregatedState(history(
    ["2026-12-01 10:00:00.000", "verde"],
    ["2026-12-01 10:10:00.000", "verde"],
    ["2026-12-02 10:00:00.000", "maduro"],
  ), config);
  assert.equal(state.currentStage, "verde");
  assert.equal(state.episodeSeq, 1);
  assert.equal(state.consecutiveStage, "maduro");
  assert.equal(state.consecutiveCount, 1);
});

test("replay ignores rows with unparseable timestamps", () => {
  const state = replayAggregatedState([
    { occurred_at: "not-a-date", classification: "verde", confidence: 0.9 },
  ], config);
  assert.deepEqual(state, {});
});

test("empty history produces an empty state", () => {
  assert.deepEqual(replayAggregatedState([], config), {});
});
