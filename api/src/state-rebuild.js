// Reconstrucción del estado agregado tras eliminar Eventos de monitoreo.
//
// El estado agregado es una función del historial aceptado. Al eliminar una
// captura basura se borran sus filas de monitoring_state_history y se reaplica
// el historial restante con la misma regla configurada (ADR-0011). No se
// reescriben las transiciones históricas ya registradas.

import { applyObservation, DEFAULT_AGGREGATION_CONFIG } from "./aggregation.js";
import { mysqlToIso, toMysqlTimestamp } from "./time.js";

const MAX_AGE_OVERRIDE = Number.MAX_SAFE_INTEGER;

function parseStoredConfig(value) {
  if (!value) return {};
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export function replayAggregatedState(historyRows, config = {}) {
  const effectiveConfig = {
    ...DEFAULT_AGGREGATION_CONFIG,
    ...config,
    // El historial ya contiene observaciones que fueron aceptadas por la regla
    // vigente; al reconstruir no se descartan por confianza ni por antigüedad.
    confidenceThreshold: 0,
    maximumAgeMs: MAX_AGE_OVERRIDE,
  };
  let state = {};
  for (const row of historyRows) {
    const occurredAt = typeof row.occurred_at === "string"
      ? mysqlToIso(row.occurred_at)
      : row.occurred_at;
    if (!occurredAt || Number.isNaN(Date.parse(occurredAt))) continue;
    const result = applyObservation(
      state,
      {
        classification: row.classification,
        confidence: Number(row.confidence ?? 0),
        occurredAt,
      },
      { ...effectiveConfig, now: occurredAt },
    );
    if (result.accepted) state = result.state;
  }
  return state;
}

export async function rebuildAggregatedState(connection, sourceId, crop, fallbackConfig = {}) {
  const [stateRows] = await connection.query(
    `SELECT aggregation_rule_version, aggregation_config
       FROM monitoring_states
      WHERE source_id = ? AND crop = ?
      FOR UPDATE`,
    [sourceId, crop],
  );
  const stored = stateRows[0];
  const config = stored
    ? {
        ...parseStoredConfig(stored.aggregation_config),
        ruleVersion: stored.aggregation_rule_version ?? DEFAULT_AGGREGATION_CONFIG.ruleVersion,
      }
    : { ...DEFAULT_AGGREGATION_CONFIG, ...fallbackConfig };
  const [history] = await connection.query(
    `SELECT occurred_at, classification, confidence
       FROM monitoring_state_history
      WHERE source_id = ? AND crop = ?
      ORDER BY occurred_at, history_id`,
    [sourceId, crop],
  );
  if (history.length === 0) {
    await connection.query(
      "DELETE FROM monitoring_states WHERE source_id = ? AND crop = ?",
      [sourceId, crop],
    );
    return null;
  }
  const state = replayAggregatedState(history, config);
  await connection.query(
    `INSERT INTO monitoring_states
      (source_id, crop, current_stage, episode_seq, consecutive_stage,
       consecutive_count, last_occurred_at, last_confidence,
       aggregation_rule_version, aggregation_config, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))
     ON DUPLICATE KEY UPDATE
       current_stage = VALUES(current_stage),
       episode_seq = VALUES(episode_seq),
       consecutive_stage = VALUES(consecutive_stage),
       consecutive_count = VALUES(consecutive_count),
       last_occurred_at = VALUES(last_occurred_at),
       last_confidence = VALUES(last_confidence),
       aggregation_rule_version = VALUES(aggregation_rule_version),
       aggregation_config = VALUES(aggregation_config),
       updated_at = VALUES(updated_at)`,
    [
      sourceId,
      crop,
      state.currentStage ?? null,
      state.episodeSeq ?? 0,
      state.consecutiveStage ?? null,
      state.consecutiveCount ?? 0,
      state.lastOccurredAt
        ? toMysqlTimestamp(new Date(state.lastOccurredAt))
        : null,
      state.lastConfidence ?? null,
      config.ruleVersion ?? DEFAULT_AGGREGATION_CONFIG.ruleVersion,
      JSON.stringify(config),
    ],
  );
  return state;
}
