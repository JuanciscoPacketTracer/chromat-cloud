import test from "node:test";
import assert from "node:assert/strict";
import { bucketExpression, parseEventListFilters } from "../src/dashboard.js";
import { InputError } from "../src/analytics.js";

function params(values = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) search.set(key, value);
  return search;
}

test("parseEventListFilters applies safe defaults", () => {
  const filters = parseEventListFilters(params());
  assert.equal(filters.from, null);
  assert.equal(filters.to, null);
  assert.equal(filters.status, null);
  assert.equal(filters.classification, null);
  assert.equal(filters.limit, 100);
  assert.equal(filters.offset, 0);
});

test("parseEventListFilters parses dates and filters", () => {
  const filters = parseEventListFilters(params({
    from: "2026-12-01T00:00:00.000Z",
    to: "2026-12-08T00:00:00.000Z",
    status: "completed",
    classification: "maduro",
    limit: "25",
    offset: "50",
  }));
  assert.equal(filters.from.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(filters.to.toISOString(), "2026-12-08T00:00:00.000Z");
  assert.equal(filters.status, "completed");
  assert.equal(filters.classification, "maduro");
  assert.equal(filters.limit, 25);
  assert.equal(filters.offset, 50);
});

test("parseEventListFilters rejects unsupported values and ranges", () => {
  const invalidCases = [
    { status: "done" },
    { classification: "podrido" },
    { limit: "0" },
    { limit: "501" },
    { limit: "abc" },
    { offset: "-1" },
    { from: "2026-12-08T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z" },
    { from: "ayer" },
  ];
  for (const value of invalidCases) {
    assert.throws(
      () => parseEventListFilters(params(value)),
      (error) => error instanceof InputError && error.statusCode === 422,
    );
  }
});

test("bucketExpression builds safe SQL fragments for every supported bucket", () => {
  for (const bucket of ["5min", "15min", "hour", "day", "week"]) {
    const expression = bucketExpression(bucket);
    assert.equal(typeof expression, "string");
    assert.ok(expression.includes("DATE_FORMAT"));
  }
  assert.throws(() => bucketExpression("second"), InputError);
});
