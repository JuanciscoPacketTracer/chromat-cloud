// Capa de consultas del panel: listado filtrado de Eventos de monitoreo,
// resumen por Fuente de monitoreo y analítica (series, KPIs e insights).
// No conoce sesiones ni HTTP: recibe el pool y parámetros ya validados de
// rango/bucket desde server.js.

import {
  buildDistribution,
  buildInsights,
  dominantStage,
  InputError,
  PROGRESSION_STAGES,
  readingStatus,
  round,
  stageIndex,
  stageLabel,
  toNumber,
  trendDirection,
} from "./analytics.js";
import { mysqlToIso, toMysqlTimestamp } from "./time.js";

const EVENT_STATUSES = new Set(["pending", "processing", "completed", "failed"]);
const EVENT_CLASSIFICATIONS = new Set(["verde", "maduro", "otro", "uncertain"]);
const MAX_EVENT_LIMIT = 500;
const DEFAULT_EVENT_LIMIT = 100;
const MAX_PROGRESSION_POINTS = 400;
const MAX_TRANSITIONS = 20;
const MAX_RECENT_ALERTS = 10;

const CLASSIFICATION_SQL =
  "JSON_UNQUOTE(JSON_EXTRACT(ar.result, '$.classification'))";
const CONFIDENCE_SQL =
  "CAST(JSON_UNQUOTE(JSON_EXTRACT(ar.result, '$.confidence')) AS DECIMAL(8,4))";

function parseJsonValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function asInteger(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseFilterDate(searchParams, name) {
  const raw = searchParams.get(name);
  if (raw === null || raw === "") return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new InputError("invalid_filter", `${name} must be an ISO 8601 timestamp`);
  }
  return parsed;
}

export function parseEventListFilters(searchParams) {
  const from = parseFilterDate(searchParams, "from");
  const to = parseFilterDate(searchParams, "to");
  if (from && to && from.getTime() > to.getTime()) {
    throw new InputError("invalid_filter", "from must be before to");
  }
  const rawStatus = searchParams.get("status");
  const status = rawStatus === null || rawStatus === "" ? null : rawStatus;
  if (status !== null && !EVENT_STATUSES.has(status)) {
    throw new InputError("invalid_filter", "status filter is not supported");
  }
  const rawClassification = searchParams.get("classification");
  const classification =
    rawClassification === null || rawClassification === ""
      ? null
      : rawClassification;
  if (classification !== null && !EVENT_CLASSIFICATIONS.has(classification)) {
    throw new InputError("invalid_filter", "classification filter is not supported");
  }
  const rawLimit = searchParams.get("limit");
  const limit = rawLimit === null || rawLimit === ""
    ? DEFAULT_EVENT_LIMIT
    : Number.parseInt(rawLimit, 10);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_EVENT_LIMIT) {
    throw new InputError("invalid_filter", `limit must be 1..${MAX_EVENT_LIMIT}`);
  }
  const rawOffset = searchParams.get("offset");
  const offset = rawOffset === null || rawOffset === ""
    ? 0
    : Number.parseInt(rawOffset, 10);
  if (!Number.isInteger(offset) || offset < 0) {
    throw new InputError("invalid_filter", "offset must be a non-negative integer");
  }
  return { from, to, status, classification, limit, offset };
}

export function bucketExpression(bucket) {
  switch (bucket) {
    case "5min":
      return "DATE_FORMAT(DATE_SUB(occurred_at, INTERVAL MOD(MINUTE(occurred_at), 5) MINUTE), '%Y-%m-%d %H:%i:00')";
    case "15min":
      return "DATE_FORMAT(DATE_SUB(occurred_at, INTERVAL MOD(MINUTE(occurred_at), 15) MINUTE), '%Y-%m-%d %H:%i:00')";
    case "hour":
      return "DATE_FORMAT(occurred_at, '%Y-%m-%d %H:00:00')";
    case "day":
      return "DATE_FORMAT(occurred_at, '%Y-%m-%d 00:00:00')";
    case "week":
      return "DATE_FORMAT(DATE_SUB(occurred_at, INTERVAL WEEKDAY(occurred_at) DAY), '%Y-%m-%d 00:00:00')";
    default:
      throw new InputError("invalid_bucket", "bucket is not supported");
  }
}

function eventConditions(sourceId, filters) {
  const conditions = ["e.source_id = ?"];
  const values = [sourceId];
  if (filters.from) {
    conditions.push("e.occurred_at >= ?");
    values.push(toMysqlTimestamp(filters.from));
  }
  if (filters.to) {
    conditions.push("e.occurred_at <= ?");
    values.push(toMysqlTimestamp(filters.to));
  }
  if (filters.status) {
    conditions.push("e.status = ?");
    values.push(filters.status);
  }
  if (filters.classification) {
    conditions.push(`${CLASSIFICATION_SQL} = ?`);
    values.push(filters.classification);
  }
  return { conditions, values };
}

function mapEventRow(row, { includeImage, imagePathPrefix }) {
  const result = parseJsonValue(row.result);
  const classification =
    result && typeof result.classification === "string"
      ? result.classification
      : null;
  const confidence = result ? toNumber(result.confidence) : null;
  const color =
    result &&
    toNumber(result.hue) !== null &&
    toNumber(result.saturation) !== null &&
    toNumber(result.value) !== null
      ? {
          hue: round(result.hue, 2),
          saturation: round(result.saturation, 4),
          value: round(result.value, 4),
        }
      : null;
  const hasImage = Boolean(row.storage_path);
  const eventId = row.event_id;
  return {
    event_id: eventId,
    occurred_at: mysqlToIso(row.occurred_at),
    received_at: mysqlToIso(row.received_at),
    processed_at: row.processed_at ? mysqlToIso(row.processed_at) : null,
    clock_suspect: Boolean(row.clock_suspect),
    status: row.status,
    crop: row.crop,
    temperature_c: toNumber(row.temperature_c),
    humidity_rh: toNumber(row.humidity_rh),
    classification,
    confidence,
    color,
    analysis_runs_count: asInteger(row.analysis_runs_count),
    has_image: hasImage,
    raw_file: row.sha256
      ? {
          available: hasImage,
          media_type: row.media_type,
          byte_size: asInteger(row.byte_size),
          sha256: row.sha256,
        }
      : null,
    current_result: row.run_id
      ? {
          run_id: Number(row.run_id),
          algorithm: row.algorithm,
          algorithm_version: row.algorithm_version,
          model_version: row.model_version,
          model_sha256: row.model_sha256,
          started_at: mysqlToIso(row.started_at),
          completed_at: row.completed_at ? mysqlToIso(row.completed_at) : null,
          result,
        }
      : null,
    image_url:
      includeImage && hasImage
        ? `${imagePathPrefix}/sources/${sourceIdPath(row.source_id)}/events/${eventId}/image`
        : null,
  };
}

function sourceIdPath(sourceId) {
  return encodeURIComponent(sourceId);
}

export async function getSourceRow(pool, sourceId) {
  const [rows] = await pool.query(
    `SELECT source_id, name, crop, is_test, status
       FROM monitoring_sources WHERE source_id = ? LIMIT 1`,
    [sourceId],
  );
  return rows[0] ?? null;
}

export async function listSourceEvents(
  pool,
  sourceId,
  filters,
  { includeImage = false, imagePathPrefix = "/api/v1/admin" } = {},
) {
  const { conditions, values } = eventConditions(sourceId, filters);
  const where = conditions.join(" AND ");
  const [countRows] = await pool.query(
    `SELECT COUNT(*) AS total
       FROM monitoring_events e
       LEFT JOIN analysis_runs ar ON ar.run_id = e.current_result_run_id
      WHERE ${where}`,
    values,
  );
  const [rows] = await pool.query(
    `SELECT e.source_id, e.event_id, e.occurred_at, e.received_at,
            e.processed_at, e.clock_suspect, e.status, e.crop,
            e.temperature_c, e.humidity_rh,
            ar.run_id, ar.algorithm, ar.algorithm_version, ar.model_version,
            ar.model_sha256, ar.started_at, ar.completed_at, ar.result,
            (SELECT COUNT(*) FROM analysis_runs ar_count
              WHERE ar_count.source_id = e.source_id
                AND ar_count.event_id = e.event_id) AS analysis_runs_count,
            rf.storage_path, rf.media_type, rf.byte_size, rf.sha256
       FROM monitoring_events e
       LEFT JOIN analysis_runs ar ON ar.run_id = e.current_result_run_id
       LEFT JOIN raw_files rf
         ON rf.source_id = e.source_id AND rf.event_id = e.event_id
      WHERE ${where}
      ORDER BY e.occurred_at DESC, e.event_id DESC
      LIMIT ? OFFSET ?`,
    [...values, filters.limit, filters.offset],
  );
  const total = asInteger(countRows[0]?.total);
  return {
    events: rows.map((row) =>
      mapEventRow(row, { includeImage, imagePathPrefix })),
    pagination: {
      total,
      limit: filters.limit,
      offset: filters.offset,
      has_more: filters.offset + rows.length < total,
    },
    filters: {
      from: filters.from ? filters.from.toISOString() : null,
      to: filters.to ? filters.to.toISOString() : null,
      status: filters.status,
      classification: filters.classification,
    },
  };
}

function metricStatus(thresholds, current) {
  return readingStatus(current, thresholds);
}

function buildReadingMetric({
  stats,
  current,
  previousAverage,
  thresholds,
  digits,
}) {
  const average = round(stats?.average, digits);
  const minimum = round(stats?.minimum, digits);
  const maximum = round(stats?.maximum, digits);
  const count = asInteger(stats?.count);
  const outOfRangeCount = asInteger(stats?.out_of_range_count);
  const delta =
    average === null || previousAverage === null
      ? null
      : round(average - previousAverage, digits);
  return {
    current: round(current, digits),
    average,
    minimum,
    maximum,
    stddev: round(stats?.stddev, digits + 1),
    count,
    status: metricStatus(thresholds, current),
    out_of_range_count: outOfRangeCount,
    out_of_range_share: count > 0 ? round(outOfRangeCount / count, 4) : 0,
    trend: {
      direction: trendDirection(delta),
      delta,
      previous_average: round(previousAverage, digits),
    },
  };
}

function mapSeries(rows) {
  return rows.map((row) => ({
    t: mysqlToIso(row.bucket),
    avg: round(row.average, 1),
    min: round(row.minimum, 1),
    max: round(row.maximum, 1),
    count: asInteger(row.count),
  }));
}

async function readSeries(pool, sourceId, range, bucket, column) {
  const [rows] = await pool.query(
    `SELECT ${bucketExpression(bucket)} AS bucket,
            AVG(${column}) AS average,
            MIN(${column}) AS minimum,
            MAX(${column}) AS maximum,
            COUNT(*) AS count
       FROM monitoring_events
      WHERE source_id = ? AND occurred_at BETWEEN ? AND ?
        AND ${column} IS NOT NULL AND clock_suspect = FALSE
      GROUP BY bucket
      ORDER BY bucket`,
    [sourceId, toMysqlTimestamp(range.from), toMysqlTimestamp(range.to)],
  );
  return mapSeries(rows);
}

async function readMetricStats(pool, sourceId, range, column, thresholds) {
  const [rows] = await pool.query(
    `SELECT AVG(${column}) AS average, MIN(${column}) AS minimum,
            MAX(${column}) AS maximum, STDDEV_POP(${column}) AS stddev,
            COUNT(*) AS count,
            SUM(CASE WHEN ${column} < ? OR ${column} > ? THEN 1 ELSE 0 END)
              AS out_of_range_count
       FROM monitoring_events
      WHERE source_id = ? AND occurred_at BETWEEN ? AND ?
        AND ${column} IS NOT NULL AND clock_suspect = FALSE`,
    [
      thresholds.min,
      thresholds.max,
      sourceId,
      toMysqlTimestamp(range.from),
      toMysqlTimestamp(range.to),
    ],
  );
  return rows[0] ?? {};
}

async function readCurrentReading(pool, sourceId, to, column) {
  const [rows] = await pool.query(
    `SELECT ${column} AS value
       FROM monitoring_events
      WHERE source_id = ? AND occurred_at <= ?
        AND ${column} IS NOT NULL AND clock_suspect = FALSE
      ORDER BY occurred_at DESC, event_id DESC
      LIMIT 1`,
    [sourceId, toMysqlTimestamp(to)],
  );
  return rows[0] ? toNumber(rows[0].value) : null;
}

async function readPreviousAverage(pool, sourceId, from, to, column) {
  const span = to.getTime() - from.getTime();
  const previousFrom = new Date(from.getTime() - span);
  const [rows] = await pool.query(
    `SELECT AVG(${column}) AS average
       FROM monitoring_events
      WHERE source_id = ? AND occurred_at >= ? AND occurred_at < ?
        AND ${column} IS NOT NULL AND clock_suspect = FALSE`,
    [sourceId, toMysqlTimestamp(previousFrom), toMysqlTimestamp(from)],
  );
  return rows[0] ? toNumber(rows[0].average) : null;
}

async function readTotals(pool, sourceId, range, thresholds) {
  const [rows] = await pool.query(
    `SELECT COUNT(*) AS events,
            SUM(CASE WHEN e.status = 'completed' AND e.clock_suspect = FALSE
                      AND e.current_result_run_id IS NOT NULL
                     THEN 1 ELSE 0 END) AS valid_events,
            SUM(CASE WHEN e.status = 'pending' THEN 1 ELSE 0 END) AS pending_events,
            SUM(CASE WHEN e.status = 'processing' THEN 1 ELSE 0 END) AS processing_events,
            SUM(CASE WHEN e.status = 'failed' THEN 1 ELSE 0 END) AS failed_events,
            SUM(CASE WHEN e.clock_suspect = TRUE THEN 1 ELSE 0 END) AS clock_suspect_events,
            SUM(CASE WHEN (e.temperature_c IS NOT NULL
                           AND (e.temperature_c < ? OR e.temperature_c > ?))
                       OR (e.humidity_rh IS NOT NULL
                           AND (e.humidity_rh < ? OR e.humidity_rh > ?))
                     THEN 1 ELSE 0 END) AS out_of_range_events,
            SUM(CASE WHEN rf.storage_path IS NOT NULL THEN 1 ELSE 0 END) AS images_available,
            MIN(e.occurred_at) AS first_event_at,
            MAX(e.occurred_at) AS last_event_at
       FROM monitoring_events e
       LEFT JOIN raw_files rf
         ON rf.source_id = e.source_id AND rf.event_id = e.event_id
      WHERE e.source_id = ? AND e.occurred_at BETWEEN ? AND ?`,
    [
      thresholds.temperature_c.min,
      thresholds.temperature_c.max,
      thresholds.humidity_rh.min,
      thresholds.humidity_rh.max,
      sourceId,
      toMysqlTimestamp(range.from),
      toMysqlTimestamp(range.to),
    ],
  );
  const row = rows[0] ?? {};
  const events = asInteger(row.events);
  const validEvents = asInteger(row.valid_events);
  return {
    events,
    valid_events: validEvents,
    non_valid_events: Math.max(0, events - validEvents),
    pending_events: asInteger(row.pending_events),
    processing_events: asInteger(row.processing_events),
    failed_events: asInteger(row.failed_events),
    clock_suspect_events: asInteger(row.clock_suspect_events),
    out_of_range_events: asInteger(row.out_of_range_events),
    images_available: asInteger(row.images_available),
    first_event_at: row.first_event_at ? mysqlToIso(row.first_event_at) : null,
    last_event_at: row.last_event_at ? mysqlToIso(row.last_event_at) : null,
  };
}

async function readRipeness(pool, sourceId, crop, range) {
  const [distributionRows] = await pool.query(
    `SELECT ${CLASSIFICATION_SQL} AS stage,
            COUNT(*) AS count,
            AVG(${CONFIDENCE_SQL}) AS average_confidence
       FROM monitoring_events e
       JOIN analysis_runs ar ON ar.run_id = e.current_result_run_id
      WHERE e.source_id = ? AND e.occurred_at BETWEEN ? AND ?
        AND e.status = 'completed' AND e.clock_suspect = FALSE
        AND ${CLASSIFICATION_SQL} IS NOT NULL
      GROUP BY stage`,
    [sourceId, toMysqlTimestamp(range.from), toMysqlTimestamp(range.to)],
  );
  const distribution = buildDistribution(
    distributionRows.map((row) => ({
      stage: row.stage,
      count: asInteger(row.count),
    })),
  );
  const [progressionRows] = await pool.query(
    `SELECT e.event_id, e.occurred_at, ${CLASSIFICATION_SQL} AS stage,
            ${CONFIDENCE_SQL} AS confidence
       FROM monitoring_events e
       JOIN analysis_runs ar ON ar.run_id = e.current_result_run_id
      WHERE e.source_id = ? AND e.occurred_at BETWEEN ? AND ?
        AND e.status = 'completed' AND e.clock_suspect = FALSE
        AND ${CLASSIFICATION_SQL} IS NOT NULL
      ORDER BY e.occurred_at DESC, e.event_id DESC
      LIMIT ?`,
    [
      sourceId,
      toMysqlTimestamp(range.from),
      toMysqlTimestamp(range.to),
      MAX_PROGRESSION_POINTS,
    ],
  );
  const latestRow = progressionRows[0] ?? null;
  const progression = progressionRows
    .slice()
    .reverse()
    .map((row) => ({
      t: mysqlToIso(row.occurred_at),
      stage: row.stage,
      stage_index: stageIndex(row.stage),
      confidence: round(row.confidence, 4),
      event_id: row.event_id,
    }))
    .filter((point) => point.stage_index !== null);
  const [stateRows] = await pool.query(
    `SELECT current_stage, episode_seq, updated_at
       FROM monitoring_states WHERE source_id = ? AND crop = ? LIMIT 1`,
    [sourceId, crop],
  );
  const state = stateRows[0] ?? null;
  const [transitions] = await pool.query(
    `SELECT occurred_at, transition, classification, confidence
       FROM monitoring_state_history
      WHERE source_id = ? AND crop = ?
        AND occurred_at BETWEEN ? AND ? AND transition IS NOT NULL
      ORDER BY occurred_at DESC, history_id DESC
      LIMIT ?`,
    [
      sourceId,
      crop,
      toMysqlTimestamp(range.from),
      toMysqlTimestamp(range.to),
      MAX_TRANSITIONS,
    ],
  );
  const mappedTransitions = transitions
    .map((row) => {
      const transition = parseJsonValue(row.transition);
      if (!transition) return null;
      return {
        occurred_at: mysqlToIso(row.occurred_at),
        from_stage: transition.fromStage ?? null,
        to_stage: transition.toStage ?? row.classification,
        classification: row.classification,
        confidence: round(row.confidence, 4),
      };
    })
    .filter(Boolean);
  const currentStage = state?.current_stage ?? latestRow?.stage ?? null;
  let currentStageSince = null;
  if (currentStage) {
    const [sinceRows] = await pool.query(
      `SELECT occurred_at
         FROM monitoring_state_history
        WHERE source_id = ? AND crop = ? AND transition IS NOT NULL
          AND JSON_UNQUOTE(JSON_EXTRACT(transition, '$.toStage')) = ?
        ORDER BY occurred_at DESC, history_id DESC
        LIMIT 1`,
      [sourceId, crop, currentStage],
    );
    currentStageSince = sinceRows[0] ? mysqlToIso(sinceRows[0].occurred_at) : null;
  }
  const daysInCurrentStage = currentStageSince
    ? round((Date.now() - Date.parse(currentStageSince)) / (24 * 60 * 60 * 1000), 1)
    : null;
  const latest = latestRow
    ? {
        stage: latestRow.stage,
        confidence: round(latestRow.confidence, 4),
        occurred_at: mysqlToIso(latestRow.occurred_at),
        event_id: latestRow.event_id,
      }
    : null;
  return {
    latest,
    dominant: dominantStage(distribution),
    distribution,
    progression,
    transitions: mappedTransitions,
    current_stage: currentStage,
    current_stage_since: currentStageSince,
    days_in_current_stage: daysInCurrentStage,
    episode_seq: state ? asInteger(state.episode_seq) : 0,
    progression_stages: [...PROGRESSION_STAGES].map((stage) => ({
      stage,
      label: stageLabel(stage),
    })),
  };
}

async function readAlerts(pool, sourceId, range) {
  const [countRows] = await pool.query(
    `SELECT status, COUNT(*) AS count
       FROM monitoring_alerts
      WHERE source_id = ? AND created_at BETWEEN ? AND ?
      GROUP BY status`,
    [sourceId, toMysqlTimestamp(range.from), toMysqlTimestamp(range.to)],
  );
  const counts = { pending: 0, sent: 0, failed: 0 };
  for (const row of countRows) {
    if (row.status in counts) counts[row.status] = asInteger(row.count);
  }
  const [recent] = await pool.query(
    `SELECT alert_id, from_stage, to_stage, status, created_at, sent_at
       FROM monitoring_alerts
      WHERE source_id = ? AND created_at BETWEEN ? AND ?
      ORDER BY alert_id DESC
      LIMIT ?`,
    [
      sourceId,
      toMysqlTimestamp(range.from),
      toMysqlTimestamp(range.to),
      MAX_RECENT_ALERTS,
    ],
  );
  return {
    total: counts.pending + counts.sent + counts.failed,
    pending: counts.pending,
    sent: counts.sent,
    failed: counts.failed,
    recent: recent.map((row) => ({
      alert_id: Number(row.alert_id),
      from_stage: row.from_stage,
      to_stage: row.to_stage,
      status: row.status,
      created_at: mysqlToIso(row.created_at),
      sent_at: row.sent_at ? mysqlToIso(row.sent_at) : null,
    })),
  };
}

function sourceSummary(source) {
  return {
    source_id: source.source_id,
    name: source.name,
    crop: source.crop,
    is_test: Boolean(source.is_test),
    status: source.status,
  };
}

export async function getSourceAnalytics(pool, { source, range, bucket, thresholds }) {
  const sourceId = source.source_id;
  const totals = await readTotals(pool, sourceId, range, thresholds);
  const [
    temperatureStats,
    temperatureCurrent,
    temperaturePrevious,
    humidityStats,
    humidityCurrent,
    humidityPrevious,
    temperatureSeries,
    humiditySeries,
    ripeness,
    alerts,
  ] = await Promise.all([
    readMetricStats(pool, sourceId, range, "temperature_c", thresholds.temperature_c),
    readCurrentReading(pool, sourceId, range.to, "temperature_c"),
    readPreviousAverage(pool, sourceId, range.from, range.to, "temperature_c"),
    readMetricStats(pool, sourceId, range, "humidity_rh", thresholds.humidity_rh),
    readCurrentReading(pool, sourceId, range.to, "humidity_rh"),
    readPreviousAverage(pool, sourceId, range.from, range.to, "humidity_rh"),
    readSeries(pool, sourceId, range, bucket, "temperature_c"),
    readSeries(pool, sourceId, range, bucket, "humidity_rh"),
    readRipeness(pool, sourceId, source.crop, range),
    readAlerts(pool, sourceId, range),
  ]);
  const temperature = {
    ...buildReadingMetric({
      stats: temperatureStats,
      current: temperatureCurrent,
      previousAverage: temperaturePrevious,
      thresholds: thresholds.temperature_c,
      digits: 1,
    }),
    series: temperatureSeries,
  };
  const humidity = {
    ...buildReadingMetric({
      stats: humidityStats,
      current: humidityCurrent,
      previousAverage: humidityPrevious,
      thresholds: thresholds.humidity_rh,
      digits: 1,
    }),
    series: humiditySeries,
  };
  const insights = buildInsights({
    totals,
    temperature,
    humidity,
    ripeness,
    alerts,
    thresholds,
  });
  return {
    source: sourceSummary(source),
    generated_at: new Date().toISOString(),
    range: {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      days: range.days,
      bucket,
    },
    thresholds,
    totals,
    temperature,
    humidity,
    ripeness,
    alerts,
    insights,
  };
}

export async function getOverview(
  pool,
  { role, producerId, range, thresholds },
) {
  let sources;
  if (role === "producer") {
    const [rows] = await pool.query(
      `SELECT s.source_id, s.name, s.crop, s.is_test, s.status
         FROM producer_source_assignments a
         JOIN monitoring_sources s ON s.source_id = a.source_id
        WHERE a.producer_id = ? AND s.status = 'active'
        ORDER BY s.name`,
      [producerId],
    );
    sources = rows;
  } else {
    const [rows] = await pool.query(
      `SELECT source_id, name, crop, is_test, status
         FROM monitoring_sources
        ORDER BY name`,
    );
    sources = rows;
  }
  const sourceIds = sources.map((source) => source.source_id);
  const emptyOverview = {
    generated_at: new Date().toISOString(),
    range: {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      days: range.days,
    },
    thresholds,
    totals: {
      sources: 0,
      events: 0,
      valid_events: 0,
      non_valid_events: 0,
      out_of_range_events: 0,
      alerts_pending: 0,
    },
    sources: [],
  };
  if (sourceIds.length === 0) return emptyOverview;

  const [statsRows] = await pool.query(
    `SELECT e.source_id,
            COUNT(*) AS events,
            SUM(CASE WHEN e.status = 'completed' AND e.clock_suspect = FALSE
                      AND e.current_result_run_id IS NOT NULL
                     THEN 1 ELSE 0 END) AS valid_events,
            SUM(CASE WHEN (e.temperature_c IS NOT NULL
                           AND (e.temperature_c < ? OR e.temperature_c > ?))
                       OR (e.humidity_rh IS NOT NULL
                           AND (e.humidity_rh < ? OR e.humidity_rh > ?))
                     THEN 1 ELSE 0 END) AS out_of_range_events,
            AVG(e.temperature_c) AS average_temperature,
            MIN(e.temperature_c) AS minimum_temperature,
            MAX(e.temperature_c) AS maximum_temperature,
            AVG(e.humidity_rh) AS average_humidity,
            MIN(e.humidity_rh) AS minimum_humidity,
            MAX(e.humidity_rh) AS maximum_humidity,
            MAX(e.occurred_at) AS last_event_at
       FROM monitoring_events e
      WHERE e.occurred_at BETWEEN ? AND ? AND e.source_id IN (?)
      GROUP BY e.source_id`,
    [
      thresholds.temperature_c.min,
      thresholds.temperature_c.max,
      thresholds.humidity_rh.min,
      thresholds.humidity_rh.max,
      toMysqlTimestamp(range.from),
      toMysqlTimestamp(range.to),
      sourceIds,
    ],
  );
  const [latestRows] = await pool.query(
    `SELECT source_id, occurred_at, temperature_c, humidity_rh
       FROM (
         SELECT e.source_id, e.occurred_at, e.temperature_c, e.humidity_rh,
                ROW_NUMBER() OVER (
                  PARTITION BY e.source_id
                  ORDER BY e.occurred_at DESC, e.event_id DESC
                ) AS rn
           FROM monitoring_events e
          WHERE e.occurred_at <= ? AND e.source_id IN (?)
       ) ranked
      WHERE ranked.rn = 1`,
    [toMysqlTimestamp(range.to), sourceIds],
  );
  const [latestRipenessRows] = await pool.query(
    `SELECT source_id, occurred_at, result
       FROM (
         SELECT e.source_id, e.occurred_at, ar.result,
                ROW_NUMBER() OVER (
                  PARTITION BY e.source_id
                  ORDER BY e.occurred_at DESC, e.event_id DESC
                ) AS rn
           FROM monitoring_events e
           JOIN analysis_runs ar ON ar.run_id = e.current_result_run_id
          WHERE e.status = 'completed' AND e.clock_suspect = FALSE
            AND e.occurred_at <= ? AND e.source_id IN (?)
       ) ranked
      WHERE ranked.rn = 1`,
    [toMysqlTimestamp(range.to), sourceIds],
  );
  const [dominantRows] = await pool.query(
    `SELECT e.source_id, ${CLASSIFICATION_SQL} AS stage, COUNT(*) AS count
       FROM monitoring_events e
       JOIN analysis_runs ar ON ar.run_id = e.current_result_run_id
      WHERE e.status = 'completed' AND e.clock_suspect = FALSE
        AND e.occurred_at BETWEEN ? AND ? AND e.source_id IN (?)
        AND ${CLASSIFICATION_SQL} IS NOT NULL
      GROUP BY e.source_id, stage`,
    [
      toMysqlTimestamp(range.from),
      toMysqlTimestamp(range.to),
      sourceIds,
    ],
  );
  const [alertRows] = await pool.query(
    `SELECT source_id,
            COUNT(*) AS total,
            SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending
       FROM monitoring_alerts
      WHERE source_id IN (?)
      GROUP BY source_id`,
    [sourceIds],
  );

  const statsBySource = new Map(statsRows.map((row) => [row.source_id, row]));
  const latestBySource = new Map(latestRows.map((row) => [row.source_id, row]));
  const ripenessBySource = new Map(
    latestRipenessRows.map((row) => [row.source_id, row]),
  );
  const dominantBySource = new Map();
  for (const row of dominantRows) {
    const stages = dominantBySource.get(row.source_id) ?? [];
    stages.push({ stage: row.stage, count: asInteger(row.count) });
    dominantBySource.set(row.source_id, stages);
  }
  const alertsBySource = new Map(alertRows.map((row) => [row.source_id, row]));
  const summaries = sources.map((source) => {
    const stats = statsBySource.get(source.source_id) ?? {};
    const latest = latestBySource.get(source.source_id) ?? {};
    const latestRipenessRow = ripenessBySource.get(source.source_id);
    const latestResult = latestRipenessRow
      ? parseJsonValue(latestRipenessRow.result)
      : null;
    const distribution = buildDistribution(dominantBySource.get(source.source_id) ?? []);
    const dominant = dominantStage(distribution);
    const events = asInteger(stats.events);
    const validEvents = asInteger(stats.valid_events);
    const alerts = alertsBySource.get(source.source_id) ?? {};
    const temperatureCurrent = toNumber(latest.temperature_c);
    const humidityCurrent = toNumber(latest.humidity_rh);
    return {
      ...sourceSummary(source),
      events,
      valid_events: validEvents,
      non_valid_events: Math.max(0, events - validEvents),
      out_of_range_events: asInteger(stats.out_of_range_events),
      last_event_at: stats.last_event_at
        ? mysqlToIso(stats.last_event_at)
        : null,
      temperature: {
        current: round(temperatureCurrent, 1),
        average: round(stats.average_temperature, 1),
        minimum: round(stats.minimum_temperature, 1),
        maximum: round(stats.maximum_temperature, 1),
        status: metricStatus(thresholds.temperature_c, temperatureCurrent),
      },
      humidity: {
        current: round(humidityCurrent, 1),
        average: round(stats.average_humidity, 1),
        minimum: round(stats.minimum_humidity, 1),
        maximum: round(stats.maximum_humidity, 1),
        status: metricStatus(thresholds.humidity_rh, humidityCurrent),
      },
      ripeness: {
        latest_stage:
          latestResult && typeof latestResult.classification === "string"
            ? latestResult.classification
            : null,
        latest_confidence: latestResult ? round(latestResult.confidence, 4) : null,
        latest_at: latestRipenessRow
          ? mysqlToIso(latestRipenessRow.occurred_at)
          : null,
        dominant_stage: dominant?.stage ?? null,
      },
      alerts: {
        pending: asInteger(alerts.pending),
        total: asInteger(alerts.total),
      },
    };
  });

  return {
    generated_at: new Date().toISOString(),
    range: {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      days: range.days,
    },
    thresholds,
    totals: {
      sources: summaries.length,
      events: summaries.reduce((sum, item) => sum + item.events, 0),
      valid_events: summaries.reduce((sum, item) => sum + item.valid_events, 0),
      non_valid_events: summaries.reduce((sum, item) => sum + item.non_valid_events, 0),
      out_of_range_events: summaries.reduce(
        (sum, item) => sum + item.out_of_range_events,
        0,
      ),
      alerts_pending: summaries.reduce((sum, item) => sum + item.alerts.pending, 0),
    },
    sources: summaries,
  };
}
