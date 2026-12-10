# ADR-0011: Eliminación de eventos y analítica del panel

- **Estado:** Aceptada
- **Fecha:** 2026-12-09
- **Alcance:** panel web, API de analítica y eliminación operativa de Eventos de monitoreo

## Contexto

El panel web de CHROMAT debe resumir el estado de las Fuentes de monitoreo y
apoyar decisiones agronómicas: totales, KPIs de temperatura y humedad, series
temporales, maduración, alertas e insights. La analítica es de solo lectura y
puede calcularse por consulta, pero hoy no existe una operación para corregir
datos de entrada incorrectos.

La cámara puede desalinearse y producir capturas basura que contaminan KPIs,
gráficas y decisiones de apoyo. El operador necesita descartarlas desde el
panel, con confirmación y auditoría.

[ADR-0005](0005-persistencia-de-datos-crudos-y-derivados.md) reserva el
borrado al job de retención ("Solo el job de retención puede borrar") y
[ADR-0006](0006-autenticacion-autorizacion-y-exposicion.md)
limita al operador a consulta, reprocesamiento y operación de
retención/alertas. La eliminación operativa de Eventos contradice literalmente
ambos documentos, por lo que debe decidirse de forma explícita.

La petición original describía endpoints en PHP. Este repositorio no tiene
runtime PHP: la API es Node.js, se publica solo por el proxy `/api` de Nginx
sobre el mismo origen y MariaDB queda detrás. Reintroducir PHP añadiría un
servicio, una cadena de despliegue y superficie de ataque sin aportar al flujo
de ingesta, autenticación o CSRF ya implementado.

Restricción adicional: el panel debe funcionar sin Internet en la red local
(laboratorio y VM), sin CDN ni fuentes externas.

## Decisión

### Eliminación operativa de eventos

- Solo el rol de operador puede eliminar Eventos de monitoreo, desde el panel,
  con confirmación explícita y token CSRF. El productor permanece de solo
  lectura y no adquiere ninguna escritura.
- El motivo es de negocio: capturas desalineadas o basura contaminan KPIs,
  gráficas, alertas y decisiones. La operación se limita a esos casos.
- Los endpoints son `DELETE /api/v1/admin/sources/:sourceId/events/:eventId` y
  `POST /api/v1/admin/sources/:sourceId/events/bulk-delete` (máximo 100
  identificadores). El contrato autoritativo es
  [docs/panel/api-contract.md](../panel/api-contract.md).
- El borrado es físico y transaccional: Evento, imagen cruda, ejecuciones de
  análisis, jobs, historial de estado y alertas asociadas. Los archivos se
  retiran del disco después de confirmar la transacción.
- Se conserva un tombstone en `monitoring_event_deletions` con `source_id`,
  `event_id`, `occurred_at`, `image_sha256`, motivo, operador y fecha. Ese
  registro mantiene la idempotencia de la ingesta: el mismo hash responde
  `200 deleted` sin recrear el Evento y un hash distinto responde
  `409 event_conflict`.
- Un job en ejecución (`leased`) bloquea el borrado con `409 event_busy`; un
  motivo de más de 200 caracteres responde `422`. El panel muestra una vista
  previa de la imagen antes de confirmar.
- Tras el borrado se reconstruye el estado agregado de cada cultivo afectado
  reaplicando el historial restante. Esa reconstrucción puede cambiar episodios
  o transiciones; las alertas cuya referencia era el Evento eliminado se
  descartan y las de otras transiciones permanecen como registro histórico. La
  migración `017_event_deletion_analytics.sql` agrega los índices y el tombstone
  que soportan las consultas posteriores.
- Se audita `event_deleted` y `events_bulk_deleted` sin datos sensibles.

### Relación con ADR-0005 y ADR-0006

- Esta decisión **extiende y sustituye parcialmente** [ADR-0005](0005-persistencia-de-datos-crudos-y-derivados.md):
  el job de retención sigue siendo el único borrado automático por plazo y
  conserva su comportamiento, sus `retention_hold` y su tombstone de
  retención. La eliminación operativa se agrega como una excepción explícita,
  individual o en lote, auditada y ejecutada por un operador.
- **Extiende** [ADR-0006](0006-autenticacion-autorizacion-y-exposicion.md): el
  operador conserva consulta, retry/reprocesamiento y operación de
  retención/alertas, y ahora puede eliminar capturas basura auditadas. El
  productor no cambia: solo lectura sobre sus fuentes. Las Fuentes de
  monitoreo no pueden borrar ni modificar.
- Motivo de la excepción: un dato de entrada incorrecto no se corrige editando
  resultados; se descarta el Evento completo y se audita. Sin esta operación,
  la única vía de limpieza sería esperar la retención.

### Analítica y apoyo a la decisión

- Los endpoints nuevos son `GET /api/v1/{admin|producer}/overview`,
  `GET /api/v1/{admin|producer}/sources/:sourceId/analytics`, el listado
  extendido `GET .../sources/:sourceId/events` con `from`, `to`, `status`,
  `classification`, `limit` y `offset`,
  `GET /api/v1/{admin|producer}/sources/:sourceId/events/:eventId/image` y los
  dos endpoints de borrado. `state` y `state/history` no cambian.
- El panel muestra la captura más reciente en una tarjeta principal y conserva
  las capturas anteriores en una bitácora de tarjetas, además del modo tabla.
  Ambos roles pueden ver las imágenes en línea de sus fuentes; para el productor
  es una lectura visual de solo lectura, mientras que la descarga del archivo
  crudo y la eliminación siguen reservadas al operador. Esto **extiende
  ADR-0006** sin otorgar escritura al productor.
- La analítica calcula KPIs, series por `bucket`, tendencias, distribución y
  progresión de maduración, alertas e insights ordenados por severidad. Los
  nombres, formas y parámetros exactos del contrato son autoritativos.
- Los umbrales agronómicos son configurables por entorno: `PANEL_TEMP_MIN_C`
  (18), `PANEL_TEMP_MAX_C` (32), `PANEL_HUMIDITY_MIN_RH` (40) y
  `PANEL_HUMIDITY_MAX_RH` (85). El servidor los devuelve en las respuestas de
  resumen y analítica; cambiarlos no requiere recompilar el panel.
- Un Evento válido es `status = completed`, sin reloj sospechoso y con
  resultado oficial; "fuera de rango" significa temperatura o humedad fuera de
  los umbrales. La analítica es de solo lectura y no añade tablas de agregados.

### Panel y activos locales

- El frontend usa HTML y JavaScript propio con jQuery 3.7.1 para AJAX y DOM,
  ApexCharts 8.10.0 para las gráficas y Tailwind CSS 4.3.5 compilado a
  `web/public/assets/css/app.css`. Todos los activos se sirven desde
  `web/public`, versionados en Git; Nginx los publica bajo `/panel/` desde el
  mismo origen que `/api`.
- No se usan CDN, fuentes externas ni dependencias de red en el navegador: la
  tipografía es la pila del sistema y el panel funciona sin Internet. El
  proyecto de build `web/tailwind` queda fuera del runtime; `node_modules` está
  ignorado por Git y los artefactos compilados se versionan. El procedimiento
  está en [docs/panel/offline-assets.md](../panel/offline-assets.md).
- La API permanece en Node.js y no se introduce PHP: jQuery consume los
  endpoints JSON del mismo origen. Es una desviación deliberada de la pila de
  referencia descrita en la petición original; los requisitos funcionales
  (resumen, analítica, filtros y borrado auditado) y la restricción de activos
  locales se cumplen sin agregar servicios ni rehacer autenticación, CSRF o
  ingesta.

## Consecuencias

- El panel queda alineado con una sola fuente de verdad: KPIs y gráficas se
  calculan sobre los Eventos vigentes y las capturas basura dejan de
  distorsionarlos.
- La eliminación es irreversible para la imagen cruda: el tombstone conserva
  identidad y hash, no el contenido, y no sustituye un backup. La operación
  exige cuidado operativo.
- La reconstrucción del estado agregado puede alterar episodios y alertas
  derivadas de Eventos eliminados; esos cambios deben quedar auditados y
  visibles para operación.
- El estado agregado y la retención siguen siendo responsabilidad de la API,
  el worker y el job de retención; el operador no adquiere capacidad de
  edición de resultados ni de modificar Datos crudos.
- Los activos locales hacen reproducible la operación offline, a costa de
  versionar CSS/JS generados y de reconstruirlos al actualizar dependencias.
- El [contrato de API](../panel/api-contract.md) es autoritativo sobre nombres,
  formas y parámetros; este ADR no detalla campos.

## Fuera de alcance

Eliminación por productores, restauración o deshacer de Eventos eliminados,
edición de resultados, borrado automático por reglas de calidad o machine
learning, lotes de más de 100 identificadores, reemisión de alertas, agregados
persistidos y autenticación de la futura aplicación móvil.
