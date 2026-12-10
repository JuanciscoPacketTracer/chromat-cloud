import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  normalizeEventIds,
  normalizeReason,
  safeRawPath,
  summarizeDeletion,
} from "../src/event-deletion.js";
import { InputError } from "../src/analytics.js";

const ID_ONE = "3f1c2a4e-1111-4222-8333-444455556666";
const ID_TWO = "9a8b7c6d-aaaa-4bbb-8ccc-ddddeeeeffff";

test("normalizeEventIds deduplicates and lowercases valid identifiers", () => {
  const ids = normalizeEventIds([ID_ONE.toUpperCase(), ` ${ID_TWO} `, ID_ONE]);
  assert.deepEqual(ids, [ID_ONE, ID_TWO]);
});

test("normalizeEventIds rejects invalid payloads", () => {
  const invalidCases = [
    undefined,
    [],
    ["not-a-uuid"],
    [ID_ONE, 42],
    Array.from({ length: 101 }, () => ID_ONE),
  ];
  for (const value of invalidCases) {
    assert.throws(
      () => normalizeEventIds(value),
      (error) => error instanceof InputError && error.statusCode === 422,
    );
  }
});

test("normalizeReason trims and enforces the 200 character limit", () => {
  assert.equal(normalizeReason(undefined), null);
  assert.equal(normalizeReason("   "), null);
  assert.equal(normalizeReason("  captura movida  "), "captura movida");
  assert.throws(
    () => normalizeReason("x".repeat(201)),
    (error) => error.apiCode === "invalid_reason",
  );
  assert.throws(
    () => normalizeReason(12),
    (error) => error.apiCode === "invalid_reason",
  );
});

test("safeRawPath prevents path traversal outside the raw volume", () => {
  const root = path.resolve("/app/uploads");
  assert.equal(
    safeRawPath(root, "raw/source/event.jpg"),
    path.resolve("/app/uploads/raw/source/event.jpg"),
  );
  assert.throws(() => safeRawPath(root, "../../etc/passwd"));
  assert.throws(() => safeRawPath(root, "/etc/passwd"));
  assert.equal(safeRawPath(root, ""), null);
});

test("summarizeDeletion reports deleted and skipped events", () => {
  const summary = summarizeDeletion({
    deleted: [{ event_id: ID_ONE }, { event_id: ID_TWO }],
    skipped: [{ event_id: "x", reason: "not_found" }],
    files_removed: 3,
  });
  assert.equal(summary.deleted_events, 2);
  assert.equal(summary.skipped_events, 1);
  assert.equal(summary.files_removed, 3);
  assert.equal(summary.image_ratio, 1.5);
});
