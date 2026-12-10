// Eliminación auditada de Eventos de monitoreo (capturas basura o
// desalineadas). Mantiene la separación de responsabilidades: recibe el pool,
// las rutas de archivos y un callback de auditoría; no conoce sesiones HTTP.

import fsp from "node:fs/promises";
import path from "node:path";
import { InputError, round } from "./analytics.js";
import { rebuildAggregatedState } from "./state-rebuild.js";
import { mysqlToIso } from "./time.js";

const MAX_BULK_EVENTS = 100;
const MAX_REASON_LENGTH = 200;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEPENDENT_TABLES = [
  ["monitoring_alerts", "alerts"],
  ["monitoring_state_history", "state_history"],
  ["analysis_runs", "analysis_runs"],
  ["jobs", "jobs"],
  ["raw_files", "raw_files"],
];

export function normalizeEventIds(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new InputError("invalid_event_ids", "event_ids must be a non-empty array");
  }
  if (value.length > MAX_BULK_EVENTS) {
    throw new InputError(
      "invalid_event_ids",
      `A maximum of ${MAX_BULK_EVENTS} events can be deleted per request`,
    );
  }
  const ids = [];
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== "string" || !UUID_V4.test(entry.trim())) {
      throw new InputError("invalid_event_ids", "each event id must be a UUID v4");
    }
    const id = entry.trim().toLowerCase();
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export function normalizeReason(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new InputError("invalid_reason", "reason must be a string");
  }
  const reason = value.trim();
  if (reason.length > MAX_REASON_LENGTH) {
    throw new InputError(
      "invalid_reason",
      `reason must be at most ${MAX_REASON_LENGTH} characters`,
    );
  }
  return reason === "" ? null : reason;
}

export function safeRawPath(rawRoot, storagePath) {
  if (typeof storagePath !== "string" || storagePath.trim() === "") return null;
  const resolvedRoot = path.resolve(rawRoot);
  const resolvedPath = path.resolve(resolvedRoot, storagePath);
  if (!resolvedPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("invalid_storage_path");
  }
  return resolvedPath;
}

async function removeStoredFiles(rawRoot, rows) {
  let filesRemoved = 0;
  const fileErrors = [];
  for (const row of rows) {
    let removedForEvent = 0;
    for (const storagePath of [row.storage_path, row.staged_path]) {
      if (!storagePath) continue;
      let absolutePath;
      try {
        absolutePath = safeRawPath(rawRoot, storagePath);
      } catch {
        fileErrors.push({ event_id: row.event_id, reason: "invalid_storage_path" });
        continue;
      }
      if (!absolutePath) continue;
      try {
        await fsp.unlink(absolutePath);
        removedForEvent += 1;
        filesRemoved += 1;
      } catch (error) {
        if (error.code !== "ENOENT") {
          fileErrors.push({ event_id: row.event_id, reason: error.code ?? "unlink_failed" });
        }
      }
    }
    row.files_removed = removedForEvent;
  }
  return { filesRemoved, fileErrors };
}

/**
 * @returns {Promise<{deleted: Array, skipped: Array, files_removed: number,
 *   derived_rows_deleted: object, state_rebuilt: string[], deleted_at: string,
 *   file_errors: Array}>}
 */
export async function deleteEvents({
  pool,
  rawRoot,
  sourceId,
  eventIds,
  reason,
  operatorId,
  writeAudit,
  rebuildStates = true,
}) {
  const connection = await pool.getConnection();
  let deletable = [];
  const skipped = [];
  const derivedRowsDeleted = {
    alerts: 0,
    state_history: 0,
    analysis_runs: 0,
    jobs: 0,
    raw_files: 0,
    events: 0,
  };
  let stateRebuilt = [];
  try {
    await connection.beginTransaction();
    const [sourceRows] = await connection.query(
      "SELECT source_id FROM monitoring_sources WHERE source_id = ? LIMIT 1",
      [sourceId],
    );
    if (sourceRows.length === 0) {
      await connection.rollback();
      throw new InputError("not_found", "Source not found", 404);
    }
    const [rows] = await connection.query(
      `SELECT e.event_id, e.crop, e.occurred_at, e.image_sha256,
              r.storage_path, r.staged_path, j.state AS job_state
         FROM monitoring_events e
         LEFT JOIN raw_files r
           ON r.source_id = e.source_id AND r.event_id = e.event_id
         LEFT JOIN jobs j
           ON j.source_id = e.source_id AND j.event_id = e.event_id
        WHERE e.source_id = ? AND e.event_id IN (?)
        FOR UPDATE`,
      [sourceId, eventIds],
    );
    const found = new Map(rows.map((row) => [row.event_id, row]));
    for (const eventId of eventIds) {
      if (!found.has(eventId)) {
        skipped.push({ event_id: eventId, reason: "not_found" });
      }
    }
    for (const row of rows) {
      if (row.job_state === "leased") {
        skipped.push({ event_id: row.event_id, reason: "event_busy" });
      } else {
        deletable.push(row);
      }
    }

    if (deletable.length > 0) {
      const ids = deletable.map((row) => row.event_id);
      for (const [table, key] of DEPENDENT_TABLES) {
        const [result] = await connection.query(
          `DELETE FROM ${table} WHERE source_id = ? AND event_id IN (?)`,
          [sourceId, ids],
        );
        derivedRowsDeleted[key] = result.affectedRows;
      }
      const placeholder = "(?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))";
      const values = deletable.flatMap((row) => [
        sourceId,
        row.event_id,
        row.occurred_at ?? null,
        row.image_sha256 ?? null,
        reason,
        operatorId ?? null,
      ]);
      await connection.query(
        `INSERT INTO monitoring_event_deletions
          (source_id, event_id, occurred_at, image_sha256, reason, deleted_by,
           deleted_at)
         VALUES ${deletable.map(() => placeholder).join(", ")}
         ON DUPLICATE KEY UPDATE
           reason = VALUES(reason),
           deleted_by = VALUES(deleted_by),
           deleted_at = UTC_TIMESTAMP(3)`,
        values,
      );
      const [eventDelete] = await connection.query(
        "DELETE FROM monitoring_events WHERE source_id = ? AND event_id IN (?)",
        [sourceId, ids],
      );
      derivedRowsDeleted.events = eventDelete.affectedRows;
      const crops = [...new Set(deletable.map((row) => row.crop).filter(Boolean))];
      if (rebuildStates) {
        for (const crop of crops) {
          await rebuildAggregatedState(connection, sourceId, crop);
        }
        stateRebuilt = crops;
      }
      if (writeAudit) {
        await writeAudit(
          connection,
          deletable.length === 1 ? "event_deleted" : "events_bulk_deleted",
          {
            source_id: sourceId,
            event_ids: ids,
            crops,
            reason,
            files_expected: deletable.reduce(
              (sum, row) =>
                sum +
                (row.storage_path ? 1 : 0) +
                (row.staged_path ? 1 : 0),
              0,
            ),
          },
        );
      }
    } else if (writeAudit) {
      await writeAudit(connection, "events_deletion_skipped", {
        source_id: sourceId,
        event_ids: eventIds,
        skipped,
      });
    }
    await connection.commit();
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // La transacción ya pudo haberse cerrado; se propaga el error original.
    }
    throw error;
  } finally {
    connection.release();
  }

  const { filesRemoved, fileErrors } = await removeStoredFiles(rawRoot, deletable);
  const deletedAt = new Date().toISOString();
  return {
    deleted: deletable.map((row) => ({
      event_id: row.event_id,
      crop: row.crop,
      files_removed: row.files_removed,
      occurred_at: row.occurred_at ? mysqlToIso(row.occurred_at) : null,
    })),
    skipped,
    files_removed: filesRemoved,
    derived_rows_deleted: derivedRowsDeleted,
    state_rebuilt: stateRebuilt,
    deleted_at: deletedAt,
    file_errors: fileErrors,
    reason,
  };
}

export function summarizeDeletion(result) {
  const deleted = result.deleted.length;
  const failed = result.skipped.length;
  return {
    deleted_events: deleted,
    skipped_events: failed,
    files_removed: result.files_removed,
    image_ratio: deleted > 0 ? round(result.files_removed / deleted, 2) : 0,
  };
}
