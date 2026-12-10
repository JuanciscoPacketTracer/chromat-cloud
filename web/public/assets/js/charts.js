/*!
 * CHROMAT · Gráficas del panel (ApexCharts).
 *
 * Ciclo de vida centralizado: crear, actualizar sin re-render completo
 * (updateSeries/updateOptions), destruir al cambiar de vista o de Fuente.
 * Todos los ejes de tiempo usan epoch en milisegundos y datetimeUTC:false
 * para mostrar la hora local del navegador.
 */
(function (window, $) {
    "use strict";

    var KINDS = ["temperature", "humidity", "ripeness", "distribution"];
    var registry = {};

    var STAGE_SHORT_LABELS = {
        verde: "Verde",
        maduro: "Maduro",
        otro: "Otro",
        uncertain: "Incierto"
    };
    var STAGE_COLORS = {
        verde: "#10b981",
        maduro: "#f97316",
        otro: "#64748b",
        uncertain: "#fbbf24"
    };
    var STAGE_ORDER = ["verde", "maduro", "otro", "uncertain"];

    // ------------------------------------------------------------------
    // Utilidades puras
    // ------------------------------------------------------------------

    function getApexConstructor() {
        var Apex = window.ApexCharts;
        return typeof Apex === "function" ? Apex : null;
    }

    function isAvailable() {
        return getApexConstructor() !== null;
    }

    function toTimestamp(value) {
        if (value === null || value === undefined || value === "") {
            return null;
        }
        if (typeof value === "number") {
            return isFinite(value) ? value : null;
        }
        var parsed = new Date(value);
        var time = parsed.getTime();
        return isNaN(time) ? null : time;
    }

    function toFiniteNumber(value) {
        if (value === null || value === undefined || value === "") {
            return null;
        }
        var num = Number(value);
        return isFinite(num) ? num : null;
    }

    function pad2(value) {
        return value < 10 ? "0" + value : String(value);
    }

    var MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

    function formatLocalDateTime(timestamp) {
        var date = new Date(timestamp);
        if (isNaN(date.getTime())) {
            return "—";
        }
        return pad2(date.getDate()) + " " + MONTHS_SHORT[date.getMonth()] + " " + date.getFullYear() +
            ", " + pad2(date.getHours()) + ":" + pad2(date.getMinutes());
    }

    function formatDecimal(value, decimals) {
        var num = toFiniteNumber(value);
        if (num === null) {
            return "—";
        }
        return num.toFixed(decimals);
    }

    function formatInteger(value) {
        var num = toFiniteNumber(value);
        if (num === null) {
            return "—";
        }
        return String(Math.round(num));
    }

    function pointSpanDays(points) {
        if (!points.length) {
            return 0;
        }
        var span = (points[points.length - 1].x - points[0].x) / 86400000;
        return span > 0 ? span : 0;
    }

    function pickXAxisFormat(spanDays) {
        if (spanDays > 120) {
            return "MMM yy";
        }
        if (spanDays > 14) {
            return "dd MMM";
        }
        return "dd MMM HH:mm";
    }

    function dedupeSort(points) {
        points.sort(function (a, b) {
            return a.x - b.x;
        });
        var out = [];
        var lastX = null;
        points.forEach(function (point) {
            if (lastX !== null && point.x === lastX) {
                out[out.length - 1] = point;
                return;
            }
            out.push(point);
            lastX = point.x;
        });
        return out;
    }

    function seriesToPoints(series, field) {
        if (!Array.isArray(series)) {
            return [];
        }
        var points = [];
        series.forEach(function (row) {
            if (!row || typeof row !== "object") {
                return;
            }
            var time = toTimestamp(row.t);
            var value = toFiniteNumber(row[field]);
            if (time === null || value === null) {
                return;
            }
            points.push({ x: time, y: value });
        });
        return dedupeSort(points);
    }

    // ------------------------------------------------------------------
    // Opciones base
    // ------------------------------------------------------------------

    function toolbarOptions() {
        return {
            show: true,
            tools: {
                download: true,
                selection: true,
                zoom: true,
                pan: true,
                reset: true
            },
            autoSelected: "zoom"
        };
    }

    function animationsOptions() {
        return {
            enabled: true,
            easing: "easeinout",
            speed: 600,
            animateGradually: { enabled: true, delay: 80 },
            dynamicAnimation: { enabled: true, speed: 800 }
        };
    }

    function thresholdAnnotations(thresholds, unit) {
        var list = [];
        if (!thresholds) {
            return list;
        }
        var min = toFiniteNumber(thresholds.min);
        var max = toFiniteNumber(thresholds.max);
        if (min !== null) {
            list.push({
                y: min,
                borderColor: "rgba(16,185,129,0.65)",
                strokeDashArray: 5,
                label: {
                    text: "Mín " + formatDecimal(min, 1) + unit,
                    position: "left",
                    textAnchor: "start",
                    offsetX: 6,
                    style: {
                        background: "rgba(236,253,245,0.97)",
                        color: "#047857",
                        fontSize: "10px",
                        fontWeight: 600,
                        padding: { left: 4, right: 4, top: 1, bottom: 1 }
                    }
                }
            });
        }
        if (max !== null) {
            list.push({
                y: max,
                borderColor: "rgba(249,115,22,0.7)",
                strokeDashArray: 5,
                label: {
                    text: "Máx " + formatDecimal(max, 1) + unit,
                    position: "left",
                    textAnchor: "start",
                    offsetX: 6,
                    style: {
                        background: "rgba(255,247,237,0.97)",
                        color: "#c2410c",
                        fontSize: "10px",
                        fontWeight: 600,
                        padding: { left: 4, right: 4, top: 1, bottom: 1 }
                    }
                }
            });
        }
        return list;
    }

    function areaOptions(cfg) {
        var spanDays = cfg.spanDays || 0;
        return {
            chart: {
                type: "area",
                height: 300,
                background: "transparent",
                foreColor: "#64748b",
                fontFamily: "inherit",
                toolbar: toolbarOptions(),
                zoom: { enabled: true },
                animations: animationsOptions()
            },
            theme: { mode: "light" },
            colors: [cfg.color],
            dataLabels: { enabled: false },
            stroke: { curve: "smooth", width: 2.5 },
            fill: {
                type: "gradient",
                gradient: {
                    shadeIntensity: 1,
                    inverseColors: false,
                    opacityFrom: 0.35,
                    opacityTo: 0.02,
                    stops: [0, 90]
                }
            },
            markers: {
                size: 0,
                strokeColors: "#ffffff",
                strokeWidth: 2,
                hover: { size: 6 }
            },
            grid: {
                borderColor: "rgba(226,232,240,0.9)",
                strokeDashArray: 3,
                xaxis: { lines: { show: false } },
                yaxis: { lines: { show: true } },
                padding: { top: 8, right: 12, bottom: 0, left: 8 }
            },
            legend: { show: false },
            xaxis: {
                type: "datetime",
                labels: {
                    datetimeUTC: false,
                    format: pickXAxisFormat(spanDays),
                    style: { colors: "#64748b", fontSize: "11px" }
                },
                axisBorder: { show: false },
                axisTicks: { show: false },
                tooltip: { enabled: false },
                crosshairs: { show: true, stroke: { color: "#cbd5e1", width: 1, dashArray: 4 } }
            },
            yaxis: {
                labels: {
                    style: { colors: "#64748b", fontSize: "11px" },
                    formatter: function (value) {
                        return formatDecimal(value, 1) + cfg.unit;
                    }
                },
                forceNiceScale: true
            },
            annotations: { yaxis: thresholdAnnotations(cfg.thresholds, cfg.unit) },
            tooltip: {
                theme: "light",
                shared: false,
                intersect: false,
                x: {
                    formatter: function (value) {
                        return formatLocalDateTime(value);
                    }
                },
                y: {
                    formatter: function (value) {
                        return formatDecimal(value, 1) + " " + cfg.unitLong;
                    }
                },
                style: { fontSize: "12px", fontFamily: "inherit" }
            },
            noData: {
                text: "Sin datos",
                align: "center",
                verticalAlign: "middle",
                style: { color: "#64748b", fontSize: "13px" }
            },
            responsive: [
                {
                    breakpoint: 640,
                    options: {
                        chart: { height: 250 },
                        xaxis: { labels: { style: { fontSize: "10px" } } }
                    }
                }
            ]
        };
    }

    function ripenessAxisFormatter(value) {
        var num = toFiniteNumber(value);
        if (num === null) {
            return "";
        }
        if (num <= 0.25) {
            return "Verde";
        }
        if (num >= 0.75) {
            return "Maduro";
        }
        return "";
    }

    function stageTooltipLabel(value) {
        var num = toFiniteNumber(value);
        if (num === null) {
            return "—";
        }
        if (num <= 0.25) {
            return "Verde (en desarrollo)";
        }
        if (num >= 0.75) {
            return "Maduro (cosecha)";
        }
        return "—";
    }

    function lineOptions(cfg) {
        return {
            chart: {
                type: "line",
                height: 300,
                background: "transparent",
                foreColor: "#64748b",
                fontFamily: "inherit",
                toolbar: toolbarOptions(),
                zoom: { enabled: true },
                animations: animationsOptions()
            },
            theme: { mode: "light" },
            colors: [cfg.color],
            dataLabels: { enabled: false },
            stroke: { curve: "stepline", width: 2.5 },
            markers: {
                size: 3,
                colors: [cfg.color],
                strokeColors: "#ffffff",
                strokeWidth: 2,
                hover: { size: 6 }
            },
            grid: {
                borderColor: "rgba(226,232,240,0.9)",
                strokeDashArray: 3,
                xaxis: { lines: { show: false } },
                yaxis: { lines: { show: true } },
                padding: { top: 8, right: 12, bottom: 0, left: 8 }
            },
            legend: { show: false },
            xaxis: {
                type: "datetime",
                labels: {
                    datetimeUTC: false,
                    format: pickXAxisFormat(cfg.spanDays || 0),
                    style: { colors: "#64748b", fontSize: "11px" }
                },
                axisBorder: { show: false },
                axisTicks: { show: false },
                tooltip: { enabled: false },
                crosshairs: { show: true, stroke: { color: "#cbd5e1", width: 1, dashArray: 4 } }
            },
            yaxis: {
                min: -0.15,
                max: 1.15,
                tickAmount: 2,
                labels: {
                    style: { colors: "#64748b", fontSize: "11px", fontWeight: 600 },
                    formatter: ripenessAxisFormatter
                }
            },
            tooltip: {
                theme: "light",
                shared: false,
                intersect: false,
                x: {
                    formatter: function (value) {
                        return formatLocalDateTime(value);
                    }
                },
                y: {
                    formatter: function (value) {
                        return stageTooltipLabel(value);
                    }
                },
                style: { fontSize: "12px", fontFamily: "inherit" }
            },
            noData: {
                text: "Sin clasificaciones",
                align: "center",
                verticalAlign: "middle",
                style: { color: "#64748b", fontSize: "13px" }
            },
            responsive: [
                {
                    breakpoint: 640,
                    options: {
                        chart: { height: 250 },
                        xaxis: { labels: { style: { fontSize: "10px" } } }
                    }
                }
            ]
        };
    }

    // ------------------------------------------------------------------
    // Constructores por tipo de gráfica
    // ------------------------------------------------------------------

    function buildTemperature(analytics) {
        var temperature = analytics && analytics.temperature ? analytics.temperature : null;
        if (!temperature) {
            return { empty: true };
        }
        var points = seriesToPoints(temperature.series, "avg");
        if (!points.length) {
            return { empty: true };
        }
        var thresholds = analytics.thresholds ? analytics.thresholds.temperature_c : null;
        var spanDays = pointSpanDays(points);
        return {
            series: [{ name: "Temperatura promedio", data: points }],
            options: areaOptions({
                color: "#f97316",
                unit: "°C",
                unitLong: "°C",
                thresholds: thresholds,
                spanDays: spanDays
            })
        };
    }

    function buildHumidity(analytics) {
        var humidity = analytics && analytics.humidity ? analytics.humidity : null;
        if (!humidity) {
            return { empty: true };
        }
        var points = seriesToPoints(humidity.series, "avg");
        if (!points.length) {
            return { empty: true };
        }
        var thresholds = analytics.thresholds ? analytics.thresholds.humidity_rh : null;
        var spanDays = pointSpanDays(points);
        return {
            series: [{ name: "Humedad relativa", data: points }],
            options: areaOptions({
                color: "#10b981",
                unit: "%",
                unitLong: "% HR",
                thresholds: thresholds,
                spanDays: spanDays
            })
        };
    }

    function buildRipeness(analytics) {
        var ripeness = analytics && analytics.ripeness ? analytics.ripeness : null;
        var progression = ripeness && Array.isArray(ripeness.progression) ? ripeness.progression : [];
        var points = [];
        progression.forEach(function (row) {
            if (!row || typeof row !== "object") {
                return;
            }
            var time = toTimestamp(row.t);
            var index = toFiniteNumber(row.stage_index);
            if (time === null || index === null || (index !== 0 && index !== 1)) {
                return;
            }
            points.push({ x: time, y: index });
        });
        points = dedupeSort(points);
        if (!points.length) {
            return { empty: true };
        }
        return {
            series: [{ name: "Etapa", data: points }],
            options: lineOptions({ color: "#10b981", spanDays: pointSpanDays(points) })
        };
    }

    function buildDistribution(analytics) {
        var ripeness = analytics && analytics.ripeness ? analytics.ripeness : null;
        var distribution = ripeness && Array.isArray(ripeness.distribution) ? ripeness.distribution : [];
        var byStage = {};
        distribution.forEach(function (row) {
            if (!row || typeof row !== "object" || !row.stage) {
                return;
            }
            var stage = String(row.stage);
            var count = toFiniteNumber(row.count);
            if (count === null || count <= 0) {
                return;
            }
            byStage[stage] = (byStage[stage] || 0) + count;
        });
        var labels = [];
        var counts = [];
        var colors = [];
        var total = 0;
        STAGE_ORDER.forEach(function (stage) {
            var count = byStage[stage];
            if (!count) {
                return;
            }
            labels.push(STAGE_SHORT_LABELS[stage] || stage);
            counts.push(count);
            colors.push(STAGE_COLORS[stage] || "#64748b");
            total += count;
        });
        if (!counts.length) {
            return { empty: true };
        }
        return {
            series: counts,
            options: {
                chart: {
                    type: "donut",
                    height: 290,
                    background: "transparent",
                    foreColor: "#64748b",
                    fontFamily: "inherit",
                    toolbar: { show: false },
                    animations: animationsOptions()
                },
                theme: { mode: "light" },
                labels: labels,
                colors: colors,
                stroke: { width: 2, colors: ["#ffffff"] },
                dataLabels: {
                    enabled: true,
                    style: { fontSize: "10px", fontWeight: 600, colors: ["#ffffff"] },
                    formatter: function (value) {
                        return Math.round(value) + "%";
                    }
                },
                plotOptions: {
                    pie: {
                        donut: {
                            size: "62%",
                            labels: {
                                show: true,
                                name: { fontSize: "11px", color: "#64748b" },
                                value: { fontSize: "22px", fontWeight: 800, color: "#0f172a" },
                                total: {
                                    show: true,
                                    showAlways: true,
                                    label: "Eventos",
                                    fontSize: "11px",
                                    color: "#64748b",
                                    formatter: function (w) {
                                        var totals = w && w.globals && Array.isArray(w.globals.seriesTotals) ? w.globals.seriesTotals : [];
                                        var sum = totals.reduce(function (acc, item) {
                                            return acc + (toFiniteNumber(item) || 0);
                                        }, 0);
                                        return formatInteger(sum);
                                    }
                                }
                            }
                        }
                    }
                },
                legend: {
                    show: true,
                    position: "bottom",
                    horizontalAlign: "center",
                    labels: { colors: "#64748b" },
                    fontSize: "11px",
                    fontFamily: "inherit",
                    markers: { size: 7 },
                    itemMargin: { horizontal: 8, vertical: 2 }
                },
                tooltip: {
                    theme: "light",
                    y: {
                        formatter: function (value) {
                            return formatInteger(value) + (value === 1 ? " Evento" : " Eventos");
                        }
                    },
                    style: { fontSize: "12px", fontFamily: "inherit" }
                },
                responsive: [
                    {
                        breakpoint: 480,
                        options: {
                            chart: { height: 250 },
                            legend: { fontSize: "10px", itemMargin: { horizontal: 5, vertical: 1 } }
                        }
                    }
                ]
            }
        };
    }

    var BUILDERS = {
        temperature: buildTemperature,
        humidity: buildHumidity,
        ripeness: buildRipeness,
        distribution: buildDistribution
    };

    // ------------------------------------------------------------------
    // Registro / ciclo de vida
    // ------------------------------------------------------------------

    function record(kind) {
        if (!registry[kind]) {
            registry[kind] = { el: null, chart: null };
        }
        return registry[kind];
    }

    function init(elements) {
        if (!elements) {
            return;
        }
        Object.keys(elements).forEach(function (kind) {
            if (KINDS.indexOf(kind) === -1) {
                return;
            }
            record(kind).el = elements[kind] || null;
        });
    }

    function destroy(kind) {
        var current = registry[kind];
        if (!current || !current.chart) {
            return;
        }
        try {
            current.chart.destroy();
        } catch (err) {
            // La gráfica pudo haber sido removida del DOM; el registro se limpia igual.
        }
        current.chart = null;
    }

    function destroyAll() {
        KINDS.forEach(destroy);
    }

    function mount(kind, built) {
        var current = record(kind);
        var Apex = getApexConstructor();
        if (!current.el || !Apex) {
            return false;
        }
        var options = built.options;
        options.series = built.series;
        current.chart = new Apex(current.el, options);
        current.chart.render();
        return true;
    }

    function optionPatch(kind, options) {
        var patch = {};
        if (kind === "distribution") {
            if (options.labels) {
                patch.labels = options.labels;
            }
            if (options.colors) {
                patch.colors = options.colors;
            }
        } else if (options.xaxis && options.xaxis.labels) {
            patch.xaxis = { labels: { format: options.xaxis.labels.format } };
            if (options.annotations) {
                patch.annotations = options.annotations;
            }
        }
        return patch;
    }

    function apply(kind, built) {
        var current = record(kind);
        if (!current.chart) {
            return mount(kind, built);
        }
        try {
            var patch = optionPatch(kind, built.options);
            if (Object.keys(patch).length) {
                current.chart.updateOptions(patch, false, false);
            }
            current.chart.updateSeries(built.series, true);
            return true;
        } catch (err) {
            destroy(kind);
            return false;
        }
    }

    /**
     * Actualiza una gráfica con la respuesta de analítica. Devuelve true si hay
     * datos representados; false si el estado es vacío o ApexCharts no cargó.
     */
    function update(kind, analytics) {
        var builder = BUILDERS[kind];
        if (!builder) {
            return false;
        }
        var built = null;
        try {
            built = builder(analytics);
        } catch (err) {
            built = null;
        }
        if (!built || built.empty) {
            destroy(kind);
            return false;
        }
        if (!isAvailable()) {
            destroy(kind);
            return false;
        }
        return apply(kind, built);
    }

    window.ChromatCharts = {
        init: init,
        update: update,
        destroy: destroy,
        destroyAll: destroyAll,
        isAvailable: isAvailable
    };
})(window, jQuery);
