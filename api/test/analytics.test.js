import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDistribution,
  buildInsights,
  DEFAULT_THRESHOLDS,
  InputError,
  parseThresholds,
  readingStatus,
  resolveBucket,
  resolveRange,
  trendDirection,
} from "../src/analytics.js";

function params(values = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) search.set(key, value);
  return search;
}

const NOW = new Date("2026-12-09T18:00:00.000Z");

test("resolveRange defaults to the last seven days", () => {
  const range = resolveRange(params(), NOW);
  assert.equal(range.to.toISOString(), NOW.toISOString());
  assert.equal(range.days, 7);
  assert.equal(
    range.from.toISOString(),
    "2026-12-02T18:00:00.000Z",
  );
});

test("resolveRange accepts ISO timestamps and computes the span", () => {
  const range = resolveRange(params({
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-03T12:00:00.000Z",
  }), NOW);
  assert.equal(range.days, 2.5);
});

test("resolveRange rejects inverted and excessive ranges", () => {
  assert.throws(
    () => resolveRange(params({
      from: "2026-12-03T00:00:00.000Z",
      to: "2026-12-01T00:00:00.000Z",
    }), NOW),
    (error) => error instanceof InputError && error.apiCode === "invalid_range",
  );
  assert.throws(
    () => resolveRange(params({
      from: "2024-01-01T00:00:00.000Z",
      to: "2026-12-01T00:00:00.000Z",
    }), NOW),
    (error) => error instanceof InputError && error.statusCode === 422,
  );
});

test("resolveBucket picks automatic granularity and accepts valid buckets", () => {
  const from = (hours) => new Date(NOW.getTime() - hours * 3_600_000);
  assert.equal(resolveBucket(null, from(2), NOW), "5min");
  assert.equal(resolveBucket("auto", from(24), NOW), "15min");
  assert.equal(resolveBucket("auto", from(72), NOW), "hour");
  assert.equal(resolveBucket("auto", from(24 * 30), NOW), "day");
  assert.equal(resolveBucket("auto", from(24 * 200), NOW), "week");
  assert.equal(resolveBucket("hour", from(24), NOW), "hour");
  assert.throws(
    () => resolveBucket("second", from(1), NOW),
    (error) => error instanceof InputError && error.apiCode === "invalid_bucket",
  );
});

test("readingStatus classifies against agronomic thresholds", () => {
  assert.equal(readingStatus(null, DEFAULT_THRESHOLDS.temperature_c), "unknown");
  assert.equal(readingStatus(12, DEFAULT_THRESHOLDS.temperature_c), "low");
  assert.equal(readingStatus(25, DEFAULT_THRESHOLDS.temperature_c), "in_range");
  assert.equal(readingStatus(34, DEFAULT_THRESHOLDS.temperature_c), "high");
});

test("trendDirection ignores small changes", () => {
  assert.equal(trendDirection(2), "up");
  assert.equal(trendDirection(-2), "down");
  assert.equal(trendDirection(0.2), "stable");
  assert.equal(trendDirection(null), "stable");
});

test("parseThresholds reads environment overrides and validates order", () => {
  const thresholds = parseThresholds({
    PANEL_TEMP_MIN_C: "15",
    PANEL_TEMP_MAX_C: "35",
    PANEL_HUMIDITY_MIN_RH: "35",
    PANEL_HUMIDITY_MAX_RH: "90",
  });
  assert.deepEqual(thresholds.temperature_c, { min: 15, max: 35 });
  assert.deepEqual(thresholds.humidity_rh, { min: 35, max: 90 });
  assert.deepEqual(parseThresholds({}), DEFAULT_THRESHOLDS);
  assert.throws(() => parseThresholds({
    PANEL_TEMP_MIN_C: "40",
    PANEL_TEMP_MAX_C: "10",
  }));
  assert.throws(() => parseThresholds({ PANEL_TEMP_MIN_C: "caliente" }));
});

test("buildDistribution keeps known stages and computes shares", () => {
  const distribution = buildDistribution([
    { stage: "verde", count: 6 },
    { stage: "maduro", count: 3 },
    { stage: "otro", count: 1 },
  ]);
  assert.deepEqual(
    distribution.map((entry) => entry.stage),
    ["verde", "maduro", "otro", "uncertain"],
  );
  assert.equal(distribution[0].count, 6);
  assert.equal(distribution[0].share, 0.6);
  assert.equal(distribution[0].label, "Verde (en desarrollo)");
  assert.equal(distribution[3].count, 0);
});

test("buildInsights explains missing data", () => {
  const insights = buildInsights({
    totals: { events: 0 },
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.equal(insights.length, 1);
  assert.equal(insights[0].id, "no_data");
  assert.equal(insights[0].severity, "warning");
  assert.ok(insights[0].recommendation);
});

test("buildInsights flags high temperature with a practical recommendation", () => {
  const insights = buildInsights({
    totals: { events: 10, valid_events: 10 },
    temperature: { current: 35, trend: { direction: "up", delta: 2.1 } },
    humidity: { current: 60 },
    ripeness: { latest: { stage: "verde" } },
    alerts: { pending: 0 },
    thresholds: DEFAULT_THRESHOLDS,
  });
  const risk = insights.find((entry) => entry.id === "temperature_high");
  assert.ok(risk);
  assert.equal(risk.severity, "warning");
  assert.match(risk.detail, /35/);
  assert.ok(risk.recommendation.includes("ventilación"));
  assert.ok(insights.some((entry) => entry.id === "temperature_trend_up"));
});

test("buildInsights celebrates harvest readiness", () => {
  const insights = buildInsights({
    totals: { events: 10, valid_events: 10 },
    temperature: { current: 24 },
    humidity: { current: 60 },
    ripeness: { latest: { stage: "maduro", confidence: 0.91 } },
    alerts: { pending: 0 },
    thresholds: DEFAULT_THRESHOLDS,
  });
  const harvest = insights.find((entry) => entry.id === "harvest_ready");
  assert.ok(harvest);
  assert.equal(harvest.severity, "success");
  assert.match(harvest.detail, /0.91/);
});

test("buildInsights prioritizes risks and caps the list at six", () => {
  const insights = buildInsights({
    totals: {
      events: 100,
      valid_events: 80,
      pending_events: 5,
      failed_events: 2,
      clock_suspect_events: 4,
    },
    temperature: {
      current: 40,
      out_of_range_share: 0.5,
      trend: { direction: "up", delta: 3 },
    },
    humidity: { current: 20 },
    ripeness: {
      latest: { stage: "maduro", confidence: 0.91 },
      current_stage: "verde",
      days_in_current_stage: 20,
    },
    alerts: { pending: 2 },
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.ok(insights.some((entry) => entry.id === "unprocessed_events"));
  assert.ok(insights.some((entry) => entry.id === "temperature_high"));
  assert.equal(insights.length, 6);
  const order = { critical: 0, warning: 1, info: 2, success: 3 };
  for (let index = 1; index < insights.length; index += 1) {
    assert.ok(order[insights[index - 1].severity] <= order[insights[index].severity]);
  }
});

test("buildInsights reports stable conditions when nothing is wrong", () => {
  const insights = buildInsights({
    totals: { events: 10, valid_events: 10 },
    temperature: { current: 24 },
    humidity: { current: 60 },
    ripeness: { latest: { stage: "verde" } },
    alerts: { pending: 0 },
    thresholds: DEFAULT_THRESHOLDS,
  });
  assert.deepEqual(insights.map((entry) => entry.id), ["conditions_stable"]);
});
