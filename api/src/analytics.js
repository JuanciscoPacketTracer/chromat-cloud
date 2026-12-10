// Lógica pura de analítica del panel: rangos, buckets, KPIs derivados e
// insights de apoyo a la decisión. Sin acceso a base de datos ni a HTTP para
// mantenerla comprobable con pruebas unitarias.

export const DEFAULT_THRESHOLDS = Object.freeze({
  temperature_c: Object.freeze({ min: 18, max: 32 }),
  humidity_rh: Object.freeze({ min: 40, max: 85 }),
});

export const RIPENESS_STAGE_ORDER = Object.freeze({ verde: 0, maduro: 1 });
export const RIPENESS_STAGE_LABELS = Object.freeze({
  verde: "Verde (en desarrollo)",
  maduro: "Maduro (cosecha)",
  otro: "Otro",
  uncertain: "Incierto",
});
export const RIPENESS_DISTRIBUTION_STAGES = Object.freeze([
  "verde",
  "maduro",
  "otro",
  "uncertain",
]);
export const PROGRESSION_STAGES = Object.freeze(["verde", "maduro"]);

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;
const DEFAULT_RANGE_DAYS = 7;
const VALID_BUCKETS = new Set(["auto", "5min", "15min", "hour", "day", "week"]);
const SEVERITY_ORDER = Object.freeze({ critical: 0, warning: 1, info: 2, success: 3 });

export class InputError extends Error {
  constructor(apiCode, message, statusCode = 422) {
    super(message);
    this.name = "InputError";
    this.apiCode = apiCode;
    this.apiMessage = message;
    this.statusCode = statusCode;
  }
}

export function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function round(value, digits = 1) {
  const parsed = toNumber(value);
  if (parsed === null) return null;
  const factor = 10 ** digits;
  return Math.round(parsed * factor) / factor;
}

export function parseThresholds(env = {}) {
  const definitions = [
    ["PANEL_TEMP_MIN_C", "temperature_c", "min", DEFAULT_THRESHOLDS.temperature_c.min],
    ["PANEL_TEMP_MAX_C", "temperature_c", "max", DEFAULT_THRESHOLDS.temperature_c.max],
    ["PANEL_HUMIDITY_MIN_RH", "humidity_rh", "min", DEFAULT_THRESHOLDS.humidity_rh.min],
    ["PANEL_HUMIDITY_MAX_RH", "humidity_rh", "max", DEFAULT_THRESHOLDS.humidity_rh.max],
  ];
  const thresholds = {
    temperature_c: { ...DEFAULT_THRESHOLDS.temperature_c },
    humidity_rh: { ...DEFAULT_THRESHOLDS.humidity_rh },
  };
  for (const [variable, metric, bound, fallback] of definitions) {
    const raw = env[variable];
    if (raw === undefined || raw === "") continue;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${variable} must be a number`);
    }
    thresholds[metric][bound] = parsed;
  }
  for (const [metric, limits] of Object.entries(thresholds)) {
    if (limits.min >= limits.max) {
      throw new Error(`Invalid panel thresholds for ${metric}: min must be below max`);
    }
  }
  return thresholds;
}

export function parseIsoTimestamp(value, fieldName) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new InputError("invalid_range", `${fieldName} must be an ISO 8601 timestamp`);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new InputError("invalid_range", `${fieldName} must be an ISO 8601 timestamp`);
  }
  return parsed;
}

export function resolveRange(searchParams, now = new Date()) {
  const rawFrom = searchParams.get("from");
  const rawTo = searchParams.get("to");
  let to = rawTo ? parseIsoTimestamp(rawTo, "to") : now;
  let from = rawFrom
    ? parseIsoTimestamp(rawFrom, "from")
    : new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
  if (!rawFrom && rawTo) {
    from = new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
  }
  if (from.getTime() > to.getTime()) {
    throw new InputError("invalid_range", "from must be before to");
  }
  const spanMs = to.getTime() - from.getTime();
  if (spanMs > MAX_RANGE_DAYS * DAY_MS) {
    throw new InputError("invalid_range", `The maximum range is ${MAX_RANGE_DAYS} days`);
  }
  return {
    from,
    to,
    days: round(spanMs / DAY_MS, 1),
  };
}

export function resolveBucket(requested, from, to) {
  if (requested !== undefined && requested !== null && requested !== "") {
    if (!VALID_BUCKETS.has(requested)) {
      throw new InputError(
        "invalid_bucket",
        "bucket must be one of auto, 5min, 15min, hour, day, week",
      );
    }
    if (requested !== "auto") return requested;
  }
  const hours = (to.getTime() - from.getTime()) / (60 * 60 * 1000);
  if (hours <= 6) return "5min";
  if (hours <= 48) return "15min";
  if (hours <= 14 * 24) return "hour";
  if (hours <= 120 * 24) return "day";
  return "week";
}

export function readingStatus(value, thresholds) {
  const parsed = toNumber(value);
  if (parsed === null) return "unknown";
  if (parsed < thresholds.min) return "low";
  if (parsed > thresholds.max) return "high";
  return "in_range";
}

export function trendDirection(delta, threshold = 0.5) {
  const parsed = toNumber(delta);
  if (parsed === null) return "stable";
  if (parsed >= threshold) return "up";
  if (parsed <= -threshold) return "down";
  return "stable";
}

export function stageLabel(stage) {
  return RIPENESS_STAGE_LABELS[stage] ?? (stage ? String(stage) : "Sin dato");
}

export function stageIndex(stage) {
  return typeof stage === "string" && stage in RIPENESS_STAGE_ORDER
    ? RIPENESS_STAGE_ORDER[stage]
    : null;
}

export function buildDistribution(rows = []) {
  const counts = new Map();
  for (const row of rows) {
    const stage = typeof row.stage === "string" ? row.stage : "otro";
    counts.set(stage, (counts.get(stage) ?? 0) + Number(row.count ?? 0));
  }
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const known = new Set(RIPENESS_DISTRIBUTION_STAGES);
  const stages = [
    ...RIPENESS_DISTRIBUTION_STAGES,
    ...[...counts.keys()].filter((stage) => !known.has(stage)).sort(),
  ];
  return stages.map((stage) => {
    const count = counts.get(stage) ?? 0;
    return {
      stage,
      label: stageLabel(stage),
      count,
      share: total > 0 ? round(count / total, 4) : 0,
    };
  });
}

export function dominantStage(distribution = []) {
  const progression = distribution.filter((entry) =>
    PROGRESSION_STAGES.includes(entry.stage),
  );
  const candidates = progression.length > 0 ? progression : distribution;
  const best = candidates.reduce(
    (current, entry) => (entry.count > (current?.count ?? 0) ? entry : current),
    null,
  );
  if (!best || best.count === 0) return null;
  return { stage: best.stage, count: best.count, share: best.share };
}

function insight(id, severity, title, detail, recommendation, metric) {
  return { id, severity, title, detail, recommendation: recommendation ?? null, metric: metric ?? null };
}

export function buildInsights({
  totals = {},
  temperature = {},
  humidity = {},
  ripeness = {},
  alerts = {},
  thresholds = DEFAULT_THRESHOLDS,
}) {
  const insights = [];
  const events = Number(totals.events ?? 0);
  if (events === 0) {
    insights.push(insight(
      "no_data",
      "warning",
      "Sin eventos en el periodo",
      "No hay Eventos de monitoreo registrados en el rango seleccionado.",
      "Amplía el rango de fechas o verifica que la Fuente de monitoreo esté encendida y conectada.",
      "events",
    ));
    return insights;
  }

  const latestTemperature = toNumber(temperature.current);
  const latestHumidity = toNumber(humidity.current);
  if (latestTemperature !== null && latestTemperature > thresholds.temperature_c.max) {
    insights.push(insight(
      "temperature_high",
      "warning",
      "Temperatura por encima del rango",
      `La lectura más reciente es ${round(latestTemperature)} °C, por encima del máximo recomendado de ${thresholds.temperature_c.max} °C.`,
      "Revisa ventilación o sombreado del lote y evita labores de campo en las horas de mayor calor.",
      "temperature",
    ));
  } else if (latestTemperature !== null && latestTemperature < thresholds.temperature_c.min) {
    insights.push(insight(
      "temperature_low",
      "info",
      "Temperatura por debajo del rango",
      `La lectura más reciente es ${round(latestTemperature)} °C, por debajo del mínimo de ${thresholds.temperature_c.min} °C.`,
      "Verifica el resguardo del sensor y si la caída nocturna es normal para el cultivo.",
      "temperature",
    ));
  }
  if (latestHumidity !== null && latestHumidity < thresholds.humidity_rh.min) {
    insights.push(insight(
      "humidity_low",
      "warning",
      "Humedad relativa baja",
      `La lectura más reciente es ${round(latestHumidity)} %, por debajo del mínimo de ${thresholds.humidity_rh.min} %.`,
      "Evalúa riego o cobertura del suelo; la humedad baja puede afectar el desarrollo del fruto.",
      "humidity",
    ));
  } else if (latestHumidity !== null && latestHumidity > thresholds.humidity_rh.max) {
    insights.push(insight(
      "humidity_high",
      "warning",
      "Humedad relativa alta",
      `La lectura más reciente es ${round(latestHumidity)} %, por encima del máximo de ${thresholds.humidity_rh.max} %.`,
      "Vigila la aparición de hongos y mejora la ventilación del cultivo.",
      "humidity",
    ));
  }
  if (
    temperature.trend?.direction === "up" &&
    toNumber(temperature.trend.delta) !== null &&
    toNumber(temperature.trend.delta) >= 1.5
  ) {
    insights.push(insight(
      "temperature_trend_up",
      "info",
      "Tendencia de temperatura al alza",
      `El promedio del periodo subió ${round(temperature.trend.delta)} °C frente al periodo anterior.`,
      "Anticipa riego o sombreado si la tendencia continúa durante los próximos días.",
      "temperature",
    ));
  }
  if (ripeness.latest?.stage === "maduro") {
    insights.push(insight(
      "harvest_ready",
      "success",
      "Lote en punto de cosecha",
      `La última clasificación es maduro con confianza ${round(toNumber(ripeness.latest.confidence), 2)}.`,
      "Coordina la cosecha y prioriza este lote en la planeación de corte.",
      "ripeness",
    ));
  }
  if (
    ripeness.current_stage &&
    ripeness.current_stage !== "maduro" &&
    toNumber(ripeness.days_in_current_stage) !== null &&
    toNumber(ripeness.days_in_current_stage) >= 14
  ) {
    insights.push(insight(
      "stage_stalled",
      "info",
      "Maduración sin cambio de etapa",
      `El estado agregado permanece en "${stageLabel(ripeness.current_stage)}" desde hace ${round(ripeness.days_in_current_stage)} días.`,
      "Programa una inspección visual del lote y revisa la posición de la cámara.",
      "ripeness",
    ));
  }
  const unprocessed = Number(totals.pending_events ?? 0) +
    Number(totals.processing_events ?? 0) +
    Number(totals.failed_events ?? 0);
  if (unprocessed > 0) {
    insights.push(insight(
      "unprocessed_events",
      "warning",
      "Eventos sin analizar",
      `${unprocessed} de ${events} eventos del periodo no tienen clasificación disponible.`,
      "Revisa la conectividad de la fuente y reintenta el procesamiento desde administración.",
      "events",
    ));
  }
  if (Number(totals.clock_suspect_events ?? 0) > 0) {
    insights.push(insight(
      "clock_suspect",
      "warning",
      "Reloj de la fuente sospechoso",
      `${Number(totals.clock_suspect_events)} eventos no se usaron en el estado agregado por diferencias de reloj.`,
      "Sincroniza la hora de la Raspberry Pi con NTP para mantener el orden temporal de las lecturas.",
      "events",
    ));
  }
  const outOfRangeShare = toNumber(temperature.out_of_range_share);
  if (outOfRangeShare !== null && outOfRangeShare >= 0.3) {
    insights.push(insight(
      "out_of_range_share",
      "warning",
      "Lecturas fuera de rango frecuentes",
      `${round(outOfRangeShare * 100, 0)} % de los Eventos válidos está fuera de los umbrales de temperatura o humedad.`,
      "Revisa la ubicación del sensor y contrasta las lecturas con una medición manual.",
      "temperature",
    ));
  }
  if (Number(alerts.pending ?? 0) > 0) {
    insights.push(insight(
      "alerts_pending",
      "info",
      "Alertas pendientes de entrega",
      `${Number(alerts.pending)} alertas todavía no se han entregado al productor.`,
      "Verifica la configuración de Telegram o la conectividad del worker de alertas.",
      "alerts",
    ));
  }

  const hasRisk = insights.some(
    (entry) => entry.severity === "critical" || entry.severity === "warning",
  );
  if (!hasRisk && Number(totals.valid_events ?? 0) > 0) {
    insights.push(insight(
      "conditions_stable",
      "success",
      "Condiciones dentro de rango",
      "Las lecturas recientes y la maduración se mantienen dentro de los umbrales configurados.",
      "Mantén el monitoreo continuo y conserva el registro fotográfico para trazabilidad.",
      "temperature",
    ));
  }

  return insights
    .sort((left, right) => (SEVERITY_ORDER[left.severity] ?? 9) - (SEVERITY_ORDER[right.severity] ?? 9))
    .slice(0, 6);
}
