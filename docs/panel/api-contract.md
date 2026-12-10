# Contrato de API del panel de monitoreo

Documento de trabajo para el rediseño del panel web. Define los endpoints que
consume `web/public/assets/js/` (jQuery + ApexCharts) y la forma exacta de sus
respuestas. Las reglas de autenticación, sesión y CSRF de ADR-0006 se
mantienen sin cambios.

## Convenciones

- Prefijo versionado: `/api/v1`.
- Respuestas JSON con `content-type: application/json`.
- Errores: `{ "error": "<codigo>", "message": "<mensaje legible>" }` con el
  código HTTP correspondiente (`401`, `403`, `404`, `409`, `422`, `429`, `500`,
  `503`).
- Fechas: ISO 8601 UTC con milisegundos, por ejemplo
  `2026-12-09T18:30:00.000Z`.
- Sesión de operador: cookie `chromat_session` (Path `/api/v1/admin`).
  Sesión de productor: cookie `chromat_producer` (Path `/api/v1/producer`).
- Toda mutación administrativa exige la cabecera `x-csrf-token` con el token
  devuelto por el login de operador.
- Los endpoints de lectura no exigen cabecera CSRF; la cookie `SameSite=Strict`
  es la protección de CSRF.
- Límite de rango temporal: `from` y `to` opcionales, por defecto los últimos 7
  días completos; el rango máximo aceptado es de 366 días.

### Parámetros de rango compartidos

| Parámetro | Tipo | Default | Descripción |
|---|---|---|---|
| `from` | ISO 8601 | `now - 7 días` | Inicio inclusivo del rango |
| `to` | ISO 8601 | `now` | Fin inclusivo del rango |
| `bucket` | `auto\|5min\|15min\|hour\|day\|week` | `auto` | Agrupación de series temporales |

`auto` elige: `5min` hasta 6 h, `15min` hasta 48 h, `hour` hasta 14 días,
`day` hasta 120 días y `week` más allá. La respuesta informa el bucket usado.

### Etapas de maduración

Clases posibles: `verde`, `maduro`, `otro`, `uncertain`.

- Orden de progresión del panel: `verde` = 0, `maduro` = 1. `otro` y
  `uncertain` no pertenecen a la línea de progresión, pero se contabilizan en
  la distribución.
- Etiquetas de presentación: `verde` → "Verde (en desarrollo)",
  `maduro` → "Maduro (cosecha)".

### Umbrales de decisión

Configurables por entorno (valores por defecto):

| Variable | Default | Uso |
|---|---|---|
| `PANEL_TEMP_MIN_C` | `18` | Límite inferior de temperatura agronómica |
| `PANEL_TEMP_MAX_C` | `32` | Límite superior de temperatura agronómica |
| `PANEL_HUMIDITY_MIN_RH` | `40` | Límite inferior de humedad relativa (%) |
| `PANEL_HUMIDITY_MAX_RH` | `85` | Límite superior de humedad relativa (%) |

Un evento "fuera de rango" es aquel cuyo `temperature_c` o `humidity_rh` cae
fuera de esos límites. Un evento "válido" es `status = completed`,
`clock_suspect = false` y con resultado oficial; "no válido" agrupa
`pending`, `processing`, `failed` y reloj sospechoso.

---

## Autenticación (existente, sin cambios)

### `POST /api/v1/admin/login`

Cuerpo: `{ "username": "...", "password": "..." }`.
Respuesta `200`:

```json
{ "operator": { "username": "admin" }, "csrf_token": "<token>" }
```

Cookie `chromat_session` HttpOnly/Secure/SameSite=Strict.

### `POST /api/v1/admin/logout`

Requiere `x-csrf-token`; responde `204`.

### `POST /api/v1/producer/login`

Cuerpo: `{ "username": "...", "password": "..." }`.
Respuesta `200`: `{ "producer": { "username": "..." } }`.

### `POST /api/v1/producer/logout`

Responde `204`.

### `GET /api/v1/admin/sources` (existente)

`{ "sources": [{ "source_id", "name", "crop", "is_test", "status", "has_chat_id", "created_at", "revoked_at" }] }`.

### `GET /api/v1/producer/sources` (existente)

`{ "sources": [{ "source_id", "name", "crop", "is_test", "status" }] }`.

---

## 1. Resumen de fuentes (nuevo)

### `GET /api/v1/admin/overview`

### `GET /api/v1/producer/overview`

Mismo esquema; el productor solo ve las fuentes asignadas y activas.
Acepta `from` y `to`.

```json
{
  "generated_at": "2026-12-09T18:35:00.000Z",
  "range": {
    "from": "2026-12-02T18:35:00.000Z",
    "to": "2026-12-09T18:35:00.000Z",
    "days": 7
  },
  "thresholds": {
    "temperature_c": { "min": 18, "max": 32 },
    "humidity_rh": { "min": 40, "max": 85 }
  },
  "totals": {
    "sources": 3,
    "events": 412,
    "valid_events": 388,
    "non_valid_events": 24,
    "out_of_range_events": 37,
    "alerts_pending": 1
  },
  "sources": [
    {
      "source_id": "3f1c...",
      "name": "Parcela Norte",
      "crop": "mango",
      "is_test": false,
      "status": "active",
      "events": 120,
      "valid_events": 114,
      "non_valid_events": 6,
      "out_of_range_events": 9,
      "last_event_at": "2026-12-09T18:20:00.000Z",
      "temperature": {
        "current": 27.4,
        "average": 26.1,
        "minimum": 19.8,
        "maximum": 33.2,
        "status": "high"
      },
      "humidity": {
        "current": 61.2,
        "average": 63.0,
        "minimum": 38.0,
        "maximum": 84.0,
        "status": "in_range"
      },
      "ripeness": {
        "latest_stage": "maduro",
        "latest_confidence": 0.91,
        "latest_at": "2026-12-09T18:20:00.000Z",
        "dominant_stage": "verde"
      },
      "alerts": { "pending": 0, "total": 2 }
    }
  ]
}
```

`temperature.status` / `humidity.status`: `in_range`, `high`, `low` o
`unknown` (sin lecturas). Las fuentes se ordenan por `name`.

---

## 2. Analítica de una fuente (nuevo)

### `GET /api/v1/admin/sources/:sourceId/analytics`

### `GET /api/v1/producer/sources/:sourceId/analytics`

Acepta `from`, `to`, `bucket`. El productor requiere asignación de lectura a la
fuente; si no, `404`.

```json
{
  "source": { "source_id": "...", "name": "Parcela Norte", "crop": "mango", "is_test": false, "status": "active" },
  "generated_at": "2026-12-09T18:35:00.000Z",
  "range": { "from": "...", "to": "...", "days": 7, "bucket": "hour" },
  "thresholds": {
    "temperature_c": { "min": 18, "max": 32 },
    "humidity_rh": { "min": 40, "max": 85 }
  },
  "totals": {
    "events": 120,
    "valid_events": 114,
    "non_valid_events": 6,
    "pending_events": 2,
    "processing_events": 0,
    "failed_events": 1,
    "clock_suspect_events": 3,
    "out_of_range_events": 9,
    "images_available": 118,
    "last_event_at": "2026-12-09T18:20:00.000Z",
    "first_event_at": "2026-12-02T19:00:00.000Z"
  },
  "temperature": {
    "current": 27.4,
    "average": 26.1,
    "minimum": 19.8,
    "maximum": 33.2,
    "stddev": 2.4,
    "count": 118,
    "status": "high",
    "out_of_range_count": 6,
    "out_of_range_share": 0.05,
    "trend": { "direction": "up", "delta": 1.3, "previous_average": 24.8 },
    "series": [
      { "t": "2026-12-02T19:00:00.000Z", "avg": 25.6, "min": 24.1, "max": 27.0, "count": 4 }
    ]
  },
  "humidity": {
    "current": 61.2,
    "average": 63.0,
    "minimum": 38.0,
    "maximum": 84.0,
    "stddev": 5.1,
    "count": 118,
    "status": "in_range",
    "out_of_range_count": 3,
    "out_of_range_share": 0.025,
    "trend": { "direction": "stable", "delta": -0.2, "previous_average": 63.2 },
    "series": [
      { "t": "2026-12-02T19:00:00.000Z", "avg": 64.1, "min": 60.2, "max": 70.1, "count": 4 }
    ]
  },
  "ripeness": {
    "latest": {
      "stage": "maduro",
      "confidence": 0.91,
      "occurred_at": "2026-12-09T18:20:00.000Z",
      "event_id": "..."
    },
    "dominant": { "stage": "verde", "count": 74, "share": 0.65 },
    "distribution": [
      { "stage": "verde", "label": "Verde (en desarrollo)", "count": 74, "share": 0.65 },
      { "stage": "maduro", "label": "Maduro (cosecha)", "count": 32, "share": 0.28 },
      { "stage": "otro", "label": "Otro", "count": 5, "share": 0.04 },
      { "stage": "uncertain", "label": "Incierto", "count": 3, "share": 0.03 }
    ],
    "progression": [
      { "t": "2026-12-02T19:00:00.000Z", "stage": "verde", "stage_index": 0, "confidence": 0.88 }
    ],
    "transitions": [
      { "occurred_at": "2026-12-05T12:00:00.000Z", "from_stage": "verde", "to_stage": "maduro", "classification": "maduro", "confidence": 0.93 }
    ],
    "current_stage": "maduro",
    "current_stage_since": "2026-12-05T12:00:00.000Z",
    "days_in_current_stage": 4.3,
    "episode_seq": 1
  },
  "alerts": {
    "total": 2,
    "pending": 0,
    "sent": 2,
    "failed": 0,
    "recent": [
      {
        "alert_id": 12,
        "from_stage": "verde",
        "to_stage": "maduro",
        "status": "sent",
        "created_at": "2026-12-05T12:00:01.000Z",
        "sent_at": "2026-12-05T12:00:04.000Z"
      }
    ]
  },
  "insights": [
    {
      "id": "temperature_high",
      "severity": "warning",
      "title": "Temperatura por encima del rango",
      "detail": "La lectura más reciente es 33.2 °C, por encima del máximo recomendado de 32 °C.",
      "recommendation": "Revisa la ventilación o el sombreado del lote durante las horas de mayor calor.",
      "metric": "temperature"
    }
  ]
}
```

Notas:

- `temperature.series` / `humidity.series` usan eventos no ignorados por reloj
  (`clock_suspect = false`) con lectura presente, agrupados por bucket. `t` es
  el inicio del bucket.
- `ripeness.progression` contiene como máximo los 400 puntos analizados más
  recientes del rango, en orden ascendente.
- `ripeness.transitions` devuelve como máximo 20 transiciones, de la más
  reciente a la más antigua.
- `dominant` ignora `otro`/`uncertain`; si no hay clases de progresión, es
  `null`.
- `insights` se ordena por severidad (`critical`, `warning`, `info`, `success`)
  y como máximo devuelve 6. `id` es estable para actualizaciones suaves en el
  cliente. `recommendation` puede ser `null`.

---

## 3. Listado de eventos con filtros (extendido)

### `GET /api/v1/admin/sources/:sourceId/events`

### `GET /api/v1/producer/sources/:sourceId/events`

Parámetros:

| Parámetro | Tipo | Default | Notas |
|---|---|---|---|
| `from` | ISO 8601 | sin límite | Filtra por `occurred_at` |
| `to` | ISO 8601 | sin límite | Filtra por `occurred_at` |
| `status` | `pending\|processing\|completed\|failed` | todos | |
| `classification` | `verde\|maduro\|otro\|uncertain` | todas | Resultado oficial |
| `limit` | entero 1..500 | `100` | |
| `offset` | entero >= 0 | `0` | |

Respuesta `200`:

```json
{
  "events": [
    {
      "event_id": "...",
      "occurred_at": "...",
      "received_at": "...",
      "processed_at": "...",
      "clock_suspect": false,
      "status": "completed",
      "crop": "mango",
      "temperature_c": 27.4,
      "humidity_rh": 61.2,
      "classification": "maduro",
      "confidence": 0.91,
      "color": { "hue": 24.1, "saturation": 0.72, "value": 0.81 },
      "analysis_runs_count": 2,
      "has_image": true,
      "raw_file": { "available": true, "media_type": "image/jpeg", "byte_size": 48213, "sha256": "..." },
      "current_result": {
        "run_id": 12,
        "algorithm": "hsv",
        "algorithm_version": "1",
        "model_version": null,
        "model_sha256": null,
        "started_at": "...",
        "completed_at": "...",
        "result": { "...": "objeto original del algoritmo" }
      },
      "image_url": "/api/v1/admin/sources/<sourceId>/events/<eventId>/image"
    }
  ],
  "pagination": { "total": 120, "limit": 100, "offset": 0, "has_more": false },
  "filters": { "from": null, "to": null, "status": null, "classification": null }
}
```

`classification`, `confidence`, `temperature_c`, `humidity_rh`, `color`,
`has_image` e `image_url` pueden ser `null`. `image_url` se calcula para ambos
roles y usa el prefijo de la sesión (`/api/v1/admin` o `/api/v1/producer`), de
modo que el panel puede mostrar la captura en la tabla, en la tarjeta de la
bitácora y en la vista previa. Los eventos se ordenan por `occurred_at DESC`
(desempate `event_id`).

---

## 4. Imagen del evento para vista previa (nuevo)

### `GET /api/v1/admin/sources/:sourceId/events/:eventId/image`

### `GET /api/v1/producer/sources/:sourceId/events/:eventId/image`

- Requieren la sesión correspondiente (cookie). El productor debe tener
  asignación de lectura sobre la fuente; si no, `404`. No requieren CSRF.
- Devuelven la imagen JPEG/PNG en línea, `cache-control: no-store`.
- `404` si no existe el evento, el archivo (por ejemplo, borrado por retención)
  o la asignación de la fuente.
- El productor solo puede ver la imagen en línea: la descarga del archivo crudo
  (`.../raw`) sigue reservada al operador.
- Uso: `<img src="...">` en la captura principal, la bitácora de tarjetas y el
  visor ampliado; también en el diálogo de eliminación del operador.

---

## 5. Eliminación de eventos (nuevo)

Motivo de negocio: la cámara puede desplazarse y capturar fotos basura que
contaminan KPIs, gráficas y decisiones. La eliminación es física para los datos
del evento, con tombstone para idempotencia y auditoría.

### `DELETE /api/v1/admin/sources/:sourceId/events/:eventId`

Requiere `x-csrf-token`. Cuerpo opcional:

```json
{ "reason": "Captura desalineada" }
```

Respuesta `200`:

```json
{
  "deleted": true,
  "event_id": "...",
  "crop": "mango",
  "files_removed": 1,
  "derived_rows_deleted": {
    "analysis_runs": 2,
    "state_history": 1,
    "alerts": 1,
    "jobs": 1,
    "raw_files": 1
  },
  "state_rebuilt": ["mango"],
  "deleted_at": "2026-12-09T18:40:00.000Z"
}
```

Errores: `404` si no existe; `409` (`event_busy`) si el job está `leased`;
`422` si el motivo supera 200 caracteres.

### `POST /api/v1/admin/sources/:sourceId/events/bulk-delete`

Requiere `x-csrf-token`.

```json
{ "event_ids": ["...", "..."], "reason": "Lote de capturas desalineadas" }
```

Máximo 100 identificadores. Respuesta `200`:

```json
{
  "deleted": [{ "event_id": "...", "crop": "mango", "files_removed": 1 }],
  "skipped": [{ "event_id": "...", "reason": "not_found" }],
  "files_removed": 1,
  "state_rebuilt": ["mango"],
  "deleted_at": "..."
}
```

Motivos de `skipped`: `not_found`, `event_busy`, `invalid_id`.

En ambos casos el servidor:

1. Bloquea la fila del evento y verifica que el job no esté en ejecución.
2. Elimina en una transacción: alertas, historial de estado, ejecuciones de
   análisis, jobs, archivo crudo y evento.
3. Registra un tombstone en `monitoring_event_deletions` (identidad, hash de
   imagen, motivo, operador y fecha) para idempotencia de la ingesta.
4. Reconstruye el estado agregado de los cultivos afectados reaplicando el
   historial restante (ADR-0011).
5. Borra del disco los archivos del evento tras confirmar la transacción.
6. Audita `event_deleted` / `events_bulk_deleted` sin incluir datos sensibles.

### Ingesta de un evento eliminado

`POST /api/v1/events` con un `event_id` cuyo tombstone existe:

- Mismo `image_sha256` → `200 { "event_id", "status": "deleted" }` (idempotente,
  no se recrea).
- Distinto `image_sha256` → `409 event_conflict`.

---

## 6. Estado agregado e historial (existente)

### `GET /api/v1/admin/sources/:sourceId/state`

### `GET /api/v1/admin/sources/:sourceId/state/history?crop=&limit=1..100`

### Equivalentes de productor

Se mantienen sin cambios. El panel usa `state` para el episodio actual y
`state/history` como respaldo de la progresión cuando no hay analítica.

---

## Validación y errores esperados del panel

- `401`: sesión vencida o ausente → el cliente muestra el formulario de acceso
  de nuevo y conserva la última vista vacía, sin datos obsoletos.
- `403`: CSRF inválido → mensaje "La sesión expiró, vuelve a iniciar sesión".
- `404`: fuente o evento inexistente → mensaje explícito y recarga de fuentes.
- `409 event_busy`: no se puede eliminar mientras el worker procesa; reintentar.
- `422`: parámetros inválidos (rango invertido, bucket desconocido, motivo
  demasiado largo, ids inválidos).
- `429`: límite de intentos; mostrar tiempo de espera.
- `503`: servicio no listo; reintento con cuenta regresiva visual.

---

## Recursos estáticos locales (sin CDN)

El panel debe funcionar sin internet:

```
web/public/
  index.html
  assets/
    css/app.css            # Tailwind compilado (generado, versionado)
    js/jquery.min.js       # jQuery 3.7.1
    js/apexcharts.min.js   # ApexCharts
    js/api.js              # cliente HTTP jQuery del contrato anterior
    js/charts.js           # opciones y ciclo de vida de ApexCharts
    js/dashboard.js        # estado, vistas, eventos y render
    img/logo.svg           # icono local
```

No se permiten `<script src="https://...">`, `@import url(https://...)` ni
fuentes externas. Las tipografías usan la pila del sistema.
