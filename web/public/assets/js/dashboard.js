/*!
 * CHROMAT · Panel de monitoreo (jQuery + ApexCharts).
 *
 * Estructura del archivo:
 *   1. Constantes y utilidades puras (fechas, números, iconos, DOM seguro)
 *   2. Estado global de la aplicación
 *   3. Caché de nodos del DOM
 *   4. Sesión: login, logout y expiración (401/403)
 *   5. Vistas y barra superior
 *   6. Resumen de Fuentes
 *   7. Panel de una Fuente: filtros, KPIs, gráficas, observaciones y Eventos
 *   8. Eliminación de Eventos (modal, individual y masiva)
 *   9. Visor de imágenes, notificaciones y aviso de servicio
 *  10. Inicialización y enlace de eventos
 *
 * Ningún dato del servidor se inserta con html()/innerHTML: todo el texto
 * dinámico se asigna con textContent o .text().
 */
(function (window, document, $) {
    "use strict";

    if (!window.jQuery || !window.ChromatApi || !window.ChromatCharts) {
        return;
    }

    var api = window.ChromatApi;
    var charts = window.ChromatCharts;

    // =====================================================================
    // 1. Constantes y utilidades puras
    // =====================================================================

    var STORAGE_KEYS = {
        lastSource: "chromat.panel.lastSourceId",
        autoRefresh: "chromat.panel.autoRefresh",
        eventsView: "chromat.panel.eventsView"
    };
    var AUTO_REFRESH_MS = 20000;
    var EVENTS_PAGE_SIZE = 25;
    var MAX_REASON_LENGTH = 200;
    var BULK_DELETE_LIMIT = 100;
    var RANGE_MAX_DAYS = 366;
    var SVG_NS = "http://www.w3.org/2000/svg";

    var PRESETS = {
        "24h": { label: "Últimas 24 horas", short: "24 h", hours: 24 },
        "7d": { label: "Últimos 7 días", short: "7 días", hours: 24 * 7 },
        "30d": { label: "Últimos 30 días", short: "30 días", hours: 24 * 30 },
        "90d": { label: "Últimos 90 días", short: "90 días", hours: 24 * 90 }
    };

    var BUCKET_LABELS = {
        auto: "Automática",
        "5min": "5 minutos",
        "15min": "15 minutos",
        hour: "1 hora",
        day: "1 día",
        week: "1 semana"
    };
    var BUCKET_SHORT = {
        auto: "auto",
        "5min": "5 min",
        "15min": "15 min",
        hour: "1 h",
        day: "1 día",
        week: "1 sem"
    };

    var STATUS_LABELS = {
        completed: "Completado",
        pending: "Pendiente",
        processing: "En proceso",
        failed: "Fallido"
    };
    var STATUS_BADGE = {
        completed: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600",
        pending: "border-orange-500/30 bg-orange-500/10 text-orange-700",
        processing: "border-orange-500/30 bg-orange-500/10 text-orange-600",
        failed: "border-rose-500/30 bg-rose-500/10 text-rose-600"
    };

    var STAGE_LABELS = {
        verde: "Verde",
        maduro: "Maduro",
        otro: "Otro",
        uncertain: "Incierto"
    };
    var STAGE_LONG_LABELS = {
        verde: "Verde (en desarrollo)",
        maduro: "Maduro (cosecha)",
        otro: "Otro",
        uncertain: "Incierto"
    };
    var STAGE_BADGE = {
        verde: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600",
        maduro: "border-orange-500/30 bg-orange-500/10 text-orange-700",
        otro: "border-slate-300 bg-slate-100 text-slate-600",
        uncertain: "border-orange-500/30 bg-orange-500/10 text-orange-600"
    };

    var MEASURE_MOOD = {
        in_range: { textClass: "text-emerald-600", label: "En rango", badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600", iconClass: "text-emerald-600" },
        high: { textClass: "text-rose-600", label: "Alta", badge: "border-rose-500/30 bg-rose-500/10 text-rose-600", iconClass: "text-rose-500" },
        low: { textClass: "text-emerald-600", label: "Baja", badge: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600", iconClass: "text-emerald-600" },
        unknown: { textClass: "text-slate-500", label: "Sin datos", badge: "border-slate-300 bg-slate-100 text-slate-500", iconClass: "text-slate-500" }
    };

    var SOURCE_STATUS = {
        active: { label: "Activa", tone: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600" },
        revoked: { label: "Revocada", tone: "border-rose-500/30 bg-rose-500/10 text-rose-600" },
        inactive: { label: "Inactiva", tone: "border-slate-300 bg-slate-100 text-slate-600" }
    };

    var SEVERITY = {
        critical: { label: "Crítico", card: "border-rose-500/40 bg-rose-500/5", iconTone: "text-rose-600", iconWrap: "bg-rose-500/15", chip: "border-rose-500/40 bg-rose-500/15 text-rose-800", icon: "alert-triangle" },
        warning: { label: "Advertencia", card: "border-orange-500/40 bg-orange-500/5", iconTone: "text-orange-700", iconWrap: "bg-orange-500/15", chip: "border-orange-500/40 bg-orange-500/15 text-orange-800", icon: "alert-triangle" },
        info: { label: "Información", card: "border-slate-300 bg-slate-50/80", iconTone: "text-orange-600", iconWrap: "bg-orange-500/15", chip: "border-orange-500/40 bg-orange-500/15 text-orange-700", icon: "info" },
        success: { label: "Correcto", card: "border-emerald-500/40 bg-emerald-500/5", iconTone: "text-emerald-600", iconWrap: "bg-emerald-500/15", chip: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700", icon: "check-circle" }
    };

    var TOAST_STYLES = {
        success: { wrap: "border-emerald-300 bg-emerald-50", title: "text-emerald-800", icon: "check-circle", iconTone: "text-emerald-600", bar: "bg-emerald-500" },
        error: { wrap: "border-rose-300 bg-rose-50", title: "text-rose-800", icon: "alert-triangle", iconTone: "text-rose-500", bar: "bg-rose-500" },
        warning: { wrap: "border-orange-300 bg-orange-50", title: "text-orange-800", icon: "alert-triangle", iconTone: "text-orange-600", bar: "bg-orange-500" },
        info: { wrap: "border-slate-300 bg-white", title: "text-slate-800", icon: "info", iconTone: "text-orange-500", bar: "bg-orange-400" }
    };

    var ICONS = {
        thermometer: { paths: ["M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a6 6 0 1 0 5 0Z"] },
        droplet: { paths: ["M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0Z"] },
        leaf: { paths: ["M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z", "M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"] },
        "check-circle": { paths: ["M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"] },
        "alert-triangle": { paths: ["M12 9v3.75m0 3.75h.008v.008H12v-.008ZM10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"] },
        bell: { paths: ["M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0"] },
        clock: { paths: ["M12 8v4l3 3m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"] },
        image: { paths: ["m2.25 15.75 5.159-5.159a2.25 2.25 0 0 1 3.182 0l5.159 5.159m-1.5-1.5 1.409-1.409a2.25 2.25 0 0 1 3.182 0l2.909 2.909M3.75 21h16.5A2.25 2.25 0 0 0 22.5 18.75V5.25A2.25 2.25 0 0 0 20.25 3H3.75A2.25 2.25 0 0 0 1.5 5.25v13.5A2.25 2.25 0 0 0 3.75 21Z"] },
        "chevron-right": { paths: ["m9 5 7 7-7 7"] },
        trash: { paths: ["m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L5.16 6.79m13.84 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"] },
        eye: { paths: ["M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.964-7.178Z", "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"] },
        x: { paths: ["M6 18 18 6M6 6l12 12"] },
        "arrow-up": { paths: ["M8 7l4-4 4 4M12 3v18"] },
        "arrow-down": { paths: ["M16 17l-4 4-4-4M12 21V3"] },
        bulb: { paths: ["M12 18v-5.25m0 0a6.01 6.01 0 0 0 1.5-.189m-1.5.189a6.01 6.01 0 0 1-1.5-.189m3.75 7.478a12.06 12.06 0 0 1-4.5 0m3.75 2.383a14.406 14.406 0 0 1-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 1 0-7.517 0c.85.493 1.509 1.333 1.509 2.316V18"] },
        info: { paths: ["M11.25 11.25l.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z"] },
        "wifi-off": { paths: ["M8.288 15.038a5.25 5.25 0 0 1 7.424 0M5.106 11.856c3.807-3.808 9.98-3.808 13.788 0M1.924 8.674c5.565-5.565 14.587-5.565 20.152 0M12.53 18.22l-.53.53-.53-.53a.75.75 0 0 1 1.06 0Z"] },
        server: { paths: ["M21.75 17.25v-.228a4.5 4.5 0 0 0-.12-1.03l-2.268-9.64a3.375 3.375 0 0 0-3.285-2.602H7.923a3.375 3.375 0 0 0-3.285 2.602l-2.268 9.64a4.5 4.5 0 0 0-.12 1.03v.228m19.5 0a3 3 0 0 1-3 3H5.25a3 3 0 0 1-3-3m19.5 0a3 3 0 0 0-3-3H5.25a3 3 0 0 0-3 3m16.5 0h.008v.008h-.008v-.008Zm-3 0h.008v.008h-.008v-.008Z"] }
    };

    // ---------- DOM seguro ----------

    function $el(target) {
        if (!target) {
            return $();
        }
        return target.jquery ? target : $(target);
    }

    function setText(target, value) {
        $el(target).text(value === null || value === undefined ? "" : String(value));
    }

    function setHidden(target, hidden) {
        $el(target).prop("hidden", !!hidden);
    }

    function clearEl(target) {
        $el(target).empty();
    }

    function el(tag, className, children) {
        var node = document.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (children !== undefined && children !== null) {
            if (typeof children === "string" || typeof children === "number") {
                node.textContent = String(children);
            } else if (Array.isArray(children)) {
                children.forEach(function (child) {
                    if (child === null || child === undefined) {
                        return;
                    }
                    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
                });
            }
        }
        return node;
    }

    function icon(name, className) {
        var def = ICONS[name];
        var svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        if (className) {
            svg.setAttribute("class", className);
        }
        if (def && Array.isArray(def.paths)) {
            def.paths.forEach(function (d) {
                var path = document.createElementNS(SVG_NS, "path");
                path.setAttribute("d", d);
                svg.appendChild(path);
            });
        }
        return svg;
    }

    function badgeNode(text, toneClasses) {
        return el("span", "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold " + (toneClasses || "border-slate-300 bg-slate-100 text-slate-600"), text);
    }

    function chipNode(text, toneClasses) {
        return el("span", "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold " + toneClasses, text);
    }

    // ---------- Formato de fechas y números ----------

    function pad2(value) {
        return value < 10 ? "0" + value : String(value);
    }

    function parseDate(value) {
        if (!value) {
            return null;
        }
        var date = value instanceof Date ? value : new Date(value);
        return isNaN(date.getTime()) ? null : date;
    }

    function toFiniteNumber(value) {
        if (value === null || value === undefined || value === "") {
            return null;
        }
        var num = Number(value);
        return isFinite(num) ? num : null;
    }

    function formatNumber(value, decimals) {
        var num = toFiniteNumber(value);
        if (num === null) {
            return "—";
        }
        return num.toFixed(decimals === undefined ? 1 : decimals);
    }

    function formatInteger(value) {
        var num = toFiniteNumber(value);
        if (num === null) {
            return "—";
        }
        try {
            return Math.round(num).toLocaleString("es-MX");
        } catch (err) {
            return String(Math.round(num));
        }
    }

    function formatPercent(share, decimals) {
        var num = toFiniteNumber(share);
        if (num === null) {
            return "—";
        }
        return (num * 100).toFixed(decimals === undefined ? 0 : decimals) + "%";
    }

    function formatTime(value) {
        var date = parseDate(value);
        if (!date) {
            return "—";
        }
        return date.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    }

    function formatDateTime(value) {
        var date = parseDate(value);
        if (!date) {
            return "—";
        }
        return date.toLocaleString("es-MX", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false
        });
    }

    function formatDateShort(value) {
        var date = parseDate(value);
        if (!date) {
            return "—";
        }
        return date.toLocaleDateString("es-MX", { day: "2-digit", month: "short", year: "numeric" });
    }

    function formatRelative(value) {
        var date = parseDate(value);
        if (!date) {
            return "—";
        }
        var diff = Date.now() - date.getTime();
        var future = diff < 0;
        diff = Math.abs(diff);
        var minutes = Math.round(diff / 60000);
        var text;
        if (minutes < 1) {
            text = "hace un momento";
        } else if (minutes < 60) {
            text = "hace " + minutes + " min";
        } else {
            var hours = Math.round(minutes / 60);
            if (hours < 24) {
                text = "hace " + hours + " h";
            } else {
                var days = Math.round(hours / 24);
                if (days < 30) {
                    text = "hace " + days + (days === 1 ? " día" : " días");
                } else {
                    var months = Math.round(days / 30);
                    text = "hace " + months + (months === 1 ? " mes" : " meses");
                }
            }
        }
        if (future) {
            text = text.replace("hace ", "en ");
        }
        return text;
    }

    function toDateTimeLocalValue(date) {
        if (!date) {
            return "";
        }
        return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate()) + "T" + pad2(date.getHours()) + ":" + pad2(date.getMinutes());
    }

    function shortId(value) {
        var text = value === null || value === undefined ? "" : String(value);
        return text.length > 8 ? text.slice(0, 8) : text || "—";
    }

    function capitalize(value) {
        var text = String(value || "");
        return text ? text.charAt(0).toUpperCase() + text.slice(1) : "";
    }

    function stageLabel(stage) {
        if (!stage) {
            return "—";
        }
        return STAGE_LABELS[stage] || capitalize(stage);
    }

    function stageLongLabel(stage) {
        if (!stage) {
            return "—";
        }
        return STAGE_LONG_LABELS[stage] || capitalize(stage);
    }

    function statusLabel(status) {
        if (!status) {
            return "—";
        }
        return STATUS_LABELS[status] || capitalize(status);
    }

    function sourceStatus(status) {
        return SOURCE_STATUS[status] || { label: capitalize(status || "Desconocida"), tone: "border-slate-300 bg-slate-100 text-slate-600" };
    }

    function measureMood(status) {
        return MEASURE_MOOD[status] || MEASURE_MOOD.unknown;
    }

    function measureBadge(status) {
        var mood = measureMood(status);
        return badgeNode(mood.label, mood.badge);
    }

    function stageBadge(stage) {
        if (!stage) {
            return el("span", "text-xs text-slate-500", "—");
        }
        return badgeNode(stageLabel(stage), STAGE_BADGE[stage] || "border-slate-300 bg-slate-100 text-slate-600");
    }

    function statusBadge(status) {
        if (!status) {
            return el("span", "text-xs text-slate-500", "—");
        }
        return badgeNode(statusLabel(status), STATUS_BADGE[status] || "border-slate-300 bg-slate-100 text-slate-600");
    }

    function trendNode(trend, unit) {
        if (!trend || !trend.direction || trend.direction === "stable") {
            return badgeNode("Sin cambio significativo", "border-slate-300 bg-slate-100 text-slate-500");
        }
        var delta = toFiniteNumber(trend.delta);
        var up = trend.direction === "up";
        var node = el(
            "span",
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold " +
                (up ? "border-orange-500/30 bg-orange-500/10 text-orange-700" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-600")
        );
        node.appendChild(icon(up ? "arrow-up" : "arrow-down", "h-3 w-3"));
        var amount = delta === null ? (up ? "Alza" : "Baja") : (delta > 0 ? "+" : "") + formatNumber(delta, 1);
        node.appendChild(document.createTextNode(amount + (unit ? " " + unit : "")));
        var previous = toFiniteNumber(trend.previous_average);
        if (previous !== null) {
            node.title = "Promedio del periodo anterior: " + formatNumber(previous, 1) + (unit ? " " + unit : "");
        }
        return node;
    }

    function formatThresholds(threshold, unit) {
        if (!threshold) {
            return "—";
        }
        var min = toFiniteNumber(threshold.min);
        var max = toFiniteNumber(threshold.max);
        if (min === null && max === null) {
            return "—";
        }
        if (min !== null && max !== null) {
            return formatNumber(min, 0) + " – " + formatNumber(max, 0) + " " + unit;
        }
        return formatNumber(min !== null ? min : max, 0) + " " + unit;
    }

    function bucketLabel(bucket) {
        return BUCKET_LABELS[bucket] || bucket || "Automática";
    }

    function bucketShortLabel(bucket) {
        return BUCKET_SHORT[bucket] || bucket || "auto";
    }

    function presetRange(preset) {
        var config = PRESETS[preset] || PRESETS["7d"];
        var to = new Date();
        return { from: new Date(to.getTime() - config.hours * 3600000), to: to };
    }

    function currentRange() {
        if (state.range.preset === "custom") {
            return {
                from: state.range.customFrom || presetRange("7d").from,
                to: state.range.customTo || new Date()
            };
        }
        return presetRange(state.range.preset || "7d");
    }

    function formatRangeShort(range) {
        if (!range) {
            return "—";
        }
        return formatDateShort(range.from) + " – " + formatDateShort(range.to);
    }

    // ---------- Almacenamiento local seguro ----------

    function storageGet(key) {
        try {
            return window.localStorage.getItem(key);
        } catch (err) {
            return null;
        }
    }

    function storageSet(key, value) {
        try {
            window.localStorage.setItem(key, value);
            return true;
        } catch (err) {
            return false;
        }
    }

    function readLastSourcePref() {
        return storageGet(STORAGE_KEYS.lastSource) || null;
    }

    function saveLastSourcePref(sourceId) {
        if (sourceId) {
            storageSet(STORAGE_KEYS.lastSource, String(sourceId));
        }
    }

    function readAutoRefreshPref() {
        return storageGet(STORAGE_KEYS.autoRefresh) === "1";
    }

    function readEventsViewPref() {
        return storageGet(STORAGE_KEYS.eventsView) === "table" ? "table" : "cards";
    }

    function saveEventsViewPref(view) {
        storageSet(STORAGE_KEYS.eventsView, view === "table" ? "table" : "cards");
    }

    function saveAutoRefreshPref(enabled) {
        storageSet(STORAGE_KEYS.autoRefresh, enabled ? "1" : "0");
    }

    // =====================================================================
    // 2. Estado global
    // =====================================================================

    function freshEventsState() {
        return { items: [], total: 0, limit: EVENTS_PAGE_SIZE, offset: 0, hasMore: false, loading: false };
    }

    var state = {
        role: "operator",
        username: "",
        csrfToken: null,
        view: "login",
        overview: null,
        sources: [],
        thresholdDefaults: null,
        thresholds: null,
        selectedSourceId: null,
        analytics: null,
        range: { preset: "7d", customFrom: null, customTo: null, bucket: "auto", bucketUsed: "auto" },
        filters: { status: "", classification: "" },
        events: freshEventsState(),
        eventsView: "cards",
        latestEvent: null,
        selected: new Map(),
        autoRefresh: false,
        autoRefreshTimer: null,
        clockTimer: null,
        loginBusy: false,
        loginLocked: false,
        loggingOut: false,
        refreshing: false,
        sourceLoading: false,
        overviewLoading: false,
        seq: { overview: 0, source: 0, events: 0 },
        modal: null,
        lastFocus: null,
        pendingDelete: null,
        bannerTimer: null,
        bannerRetry: null,
        bannerSeconds: 0,
        restoreLastSourceId: null,
        warnedCharts: false
    };

    var ui = null;
    var lastAuthResetAt = 0;

    // =====================================================================
    // 3. Caché de nodos del DOM
    // =====================================================================

    function cacheUi() {
        ui = {
            viewLogin: $("#view-login"),
            appShell: $("#app-shell"),

            loginForm: $("#login-form"),
            loginUsername: $("#login-username"),
            loginPassword: $("#login-password"),
            loginError: $("#login-error"),
            loginSubmit: $("#login-submit"),
            loginSubmitLabel: $("#login-submit-label"),
            loginSpinner: $("#login-spinner"),
            loginTabs: $(".login-tab"),
            loginRoleNote: $("#login-role-note"),
            loginTogglePassword: $("#login-toggle-password"),
            loginEyeOpen: $("#login-eye-open"),
            loginEyeOff: $("#login-eye-off"),

            navHome: $("#nav-home"),
            navBack: $("#nav-back"),
            navSourceContext: $("#nav-source-context"),
            navSourceSelect: $("#nav-source-select"),
            navUsername: $("#nav-username"),
            navRole: $("#nav-role"),
            liveBadge: $("#live-badge"),
            liveDot: $("#live-dot"),
            liveText: $("#live-text"),
            navClock: $("#nav-clock"),
            navLogout: $("#nav-logout"),

            viewOverview: $("#view-overview"),
            overviewSubtitle: $("#overview-subtitle"),
            overviewUpdated: $("#overview-updated"),
            overviewRefresh: $("#overview-refresh"),
            overviewRefreshIcon: $("#overview-refresh-icon"),
            overviewError: $("#overview-error"),
            overviewErrorText: $("#overview-error-text"),
            overviewRetry: $("#overview-retry"),
            overviewTotals: $("#overview-totals"),
            overviewLoading: $("#overview-loading"),
            overviewEmpty: $("#overview-empty"),
            overviewEmptyDetail: $("#overview-empty-detail"),
            overviewSources: $("#overview-sources"),

            viewSource: $("#view-source"),
            sourceTitle: $("#source-title"),
            sourceSubtitle: $("#source-subtitle"),
            rangeBadge: $("#range-badge"),
            sourceUpdated: $("#source-updated"),
            sourceRefresh: $("#source-refresh"),
            sourceRefreshIcon: $("#source-refresh-icon"),

            presetButtons: $("#preset-buttons"),
            rangeFrom: $("#range-from"),
            rangeTo: $("#range-to"),
            rangeApply: $("#range-apply"),
            bucketSelect: $("#bucket-select"),
            filterStatus: $("#filter-status"),
            filterClassification: $("#filter-classification"),
            autoRefresh: $("#auto-refresh"),
            autoRefreshKnob: $("#auto-refresh-knob"),
            autoRefreshLabel: $("#auto-refresh-label"),
            filterRefresh: $("#filter-refresh"),
            filterRefreshIcon: $("#filter-refresh-icon"),
            rangeSummary: $("#range-summary"),

            analyticsError: $("#analytics-error"),
            analyticsErrorText: $("#analytics-error-text"),
            analyticsRetry: $("#analytics-retry"),
            kpiGrid: $("#kpi-grid"),

            chartLoading: {
                temperature: $("#chart-temperature-loading"),
                humidity: $("#chart-humidity-loading"),
                ripeness: $("#chart-ripeness-loading"),
                distribution: $("#chart-distribution-loading")
            },
            chartEmpty: {
                temperature: $("#chart-temperature-empty"),
                humidity: $("#chart-humidity-empty"),
                ripeness: $("#chart-ripeness-empty"),
                distribution: $("#chart-distribution-empty")
            },
            distributionTotal: $("#distribution-total"),

            insightsLoading: $("#insights-loading"),
            insightsEmpty: $("#insights-empty"),
            insightsList: $("#insights-list"),
            insightsCount: $("#insights-count"),

            eventsModeBadge: $("#events-mode-badge"),
            eventsTotal: $("#events-total"),
            eventsBulkBar: $("#events-bulk-bar"),
            eventsBulkCount: $("#events-bulk-count"),
            eventsBulkClear: $("#events-bulk-clear"),
            eventsBulkDelete: $("#events-bulk-delete"),
            eventsError: $("#events-error"),
            eventsErrorText: $("#events-error-text"),
            eventsRetry: $("#events-retry"),
            eventsLoading: $("#events-loading"),
            eventsEmpty: $("#events-empty"),
            eventsEmptyDetail: $("#events-empty-detail"),
            eventsClearFilters: $("#events-clear-filters"),
            eventsTableWrap: $("#events-table-wrap"),
            eventsThead: $("#events-thead"),
            eventsTbody: $("#events-tbody"),
            eventsCards: $("#events-cards"),
            eventsViewCards: $("#events-view-cards"),
            eventsViewTable: $("#events-view-table"),
            eventsPagination: $("#events-pagination"),
            eventsPageInfo: $("#events-page-info"),
            eventsPrev: $("#events-prev"),
            eventsNext: $("#events-next"),

            latestCapture: $("#latest-capture"),
            latestCaptureImg: $("#latest-capture-img"),
            latestCaptureLoading: $("#latest-capture-loading"),
            latestCaptureEmpty: $("#latest-capture-empty"),
            latestCaptureOpen: $("#latest-capture-open"),
            latestCaptureOpenSecondary: $("#latest-capture-open-secondary"),
            latestCaptureGallery: $("#latest-capture-gallery"),
            latestCaptureDelete: $("#latest-capture-delete"),
            latestCaptureStage: $("#latest-capture-stage"),
            latestCaptureTime: $("#latest-capture-time"),
            latestCaptureStatus: $("#latest-capture-status"),
            latestCaptureTemp: $("#latest-capture-temp"),
            latestCaptureHumidity: $("#latest-capture-humidity"),
            latestCaptureConfidence: $("#latest-capture-confidence"),
            latestCaptureId: $("#latest-capture-id"),

            serviceBanner: $("#service-banner"),
            serviceBannerText: $("#service-banner-text"),
            serviceBannerDetail: $("#service-banner-detail"),
            serviceBannerRetry: $("#service-banner-retry"),
            serviceBannerClose: $("#service-banner-close"),

            modalDelete: $("#modal-delete"),
            deleteTitle: $("#delete-title"),
            deleteDesc: $("#delete-desc"),
            deleteSummary: $("#delete-summary"),
            deleteImageWrap: $("#delete-image-wrap"),
            deleteImage: $("#delete-image"),
            deleteImageLoading: $("#delete-image-loading"),
            deleteImageFallback: $("#delete-image-fallback"),
            deleteReason: $("#delete-reason"),
            deleteCounter: $("#delete-counter"),
            deleteError: $("#delete-error"),
            deleteConfirm: $("#delete-confirm"),
            deleteConfirmLabel: $("#delete-confirm-label"),
            deleteConfirmSpinner: $("#delete-confirm-spinner"),
            deleteClose: $("#delete-close"),
            deleteCancel: $("#delete-cancel"),

            modalLightbox: $("#modal-lightbox"),
            lightboxImg: $("#lightbox-img"),
            lightboxTitle: $("#lightbox-title"),
            lightboxCaption: $("#lightbox-caption"),
            lightboxFallback: $("#lightbox-fallback"),
            lightboxClose: $("#lightbox-close"),

            toastRegion: $("#toast-region"),
            tzLabel: $("#tz-label")
        };
    }

    // =====================================================================
    // 4. Sesión: login, logout y expiración
    // =====================================================================

    function setLoginRole(role) {
        state.role = role === "producer" ? "producer" : "operator";
        api.setRole(state.role);
        ui.loginTabs.each(function () {
            var tab = $(this);
            var active = tab.data("role") === state.role;
            tab.attr("aria-selected", active ? "true" : "false");
            tab.toggleClass("bg-emerald-500/15 text-emerald-700 border border-emerald-500/30", active);
            tab.toggleClass("text-slate-500 hover:text-slate-800", !active);
        });
        setText(ui.loginRoleNote, state.role === "operator" ? "Operador" : "Productor");
        state.loginLocked = false;
        hideLoginError();
    }

    function showLoginError(message) {
        setText(ui.loginError, message || "No fue posible iniciar sesión.");
        setHidden(ui.loginError, false);
    }

    function hideLoginError() {
        setHidden(ui.loginError, true);
    }

    function setLoginBusy(busy) {
        state.loginBusy = !!busy;
        ui.loginSubmit.prop("disabled", state.loginBusy || state.loginLocked);
        setHidden(ui.loginSpinner, !state.loginBusy);
        if (state.loginBusy) {
            setText(ui.loginSubmitLabel, "Ingresando…");
        } else if (!state.loginLocked) {
            setText(ui.loginSubmitLabel, "Iniciar sesión");
        }
    }

    function lockLoginButton(seconds) {
        var remaining = Math.max(1, Math.min(120, Math.floor(seconds || 20)));
        state.loginLocked = true;
        ui.loginSubmit.prop("disabled", true);
        setText(ui.loginSubmitLabel, "Espera " + remaining + " s");
        var timer = window.setInterval(function () {
            remaining -= 1;
            if (remaining <= 0) {
                window.clearInterval(timer);
                state.loginLocked = false;
                ui.loginSubmit.prop("disabled", state.loginBusy);
                setText(ui.loginSubmitLabel, state.loginBusy ? "Ingresando…" : "Iniciar sesión");
                return;
            }
            setText(ui.loginSubmitLabel, "Espera " + remaining + " s");
        }, 1000);
    }

    async function handleLoginSubmit(event) {
        if (event && typeof event.preventDefault === "function") {
            event.preventDefault();
        }
        if (state.loginBusy || state.loginLocked) {
            return;
        }
        var username = String(ui.loginUsername.val() || "").trim();
        var password = ui.loginPassword.val() || "";
        hideLoginError();
        if (!username || !password) {
            showLoginError("Ingresa tu usuario y contraseña.");
            return;
        }
        setLoginBusy(true);
        try {
            var session = await api.login(state.role, username, password);
            state.username = session.username;
            state.csrfToken = session.csrfToken;
            state.analytics = null;
            state.overview = null;
            state.sources = [];
            state.events = freshEventsState();
            state.selected.clear();
            state.range.preset = "7d";
            state.range.customFrom = null;
            state.range.customTo = null;
            state.range.bucket = "auto";
            state.range.bucketUsed = "auto";
            state.filters = { status: "", classification: "" };
            ui.loginPassword.val("");
            hideLoginError();
            updateNavUser();
            updateNavSourceSelect();
            showView("overview");
            state.restoreLastSourceId = readLastSourcePref();
            state.autoRefresh = readAutoRefreshPref();
            applyAutoRefreshUi();
            await loadOverview({ silent: false });
            maybeRestoreLastSource();
            if (state.autoRefresh) {
                startAutoRefreshTimer();
            }
            toast("success", "Sesión iniciada", "Bienvenido, " + session.username + ".");
        } catch (err) {
            showLoginError(err && err.message ? err.message : "No fue posible iniciar sesión.");
            if (err && (err.status === 429 || err.status === 503)) {
                lockLoginButton(err.retryAfterSeconds || 20);
            }
        } finally {
            setLoginBusy(false);
        }
    }

    function updateNavUser() {
        setText(ui.navUsername, state.username || "—");
        setText(ui.navRole, state.role === "operator" ? "Operador" : "Productor");
    }

    function teardownSession() {
        stopAutoRefreshTimer();
        forceCloseModal(ui.modalDelete);
        forceCloseModal(ui.modalLightbox);
        charts.destroyAll();
        hideServiceBanner();
        state.username = "";
        state.csrfToken = null;
        api.setCsrfToken(null);
        state.overview = null;
        state.sources = [];
        state.thresholds = null;
        state.analytics = null;
        state.selectedSourceId = null;
        state.selected.clear();
        state.events = freshEventsState();
        state.pendingDelete = null;
        state.overviewLoading = false;
        state.sourceLoading = false;
        state.refreshing = false;
        state.seq = { overview: 0, source: 0, events: 0 };
        state.restoreLastSourceId = null;
        state.loginBusy = false;
        state.loggingOut = false;
        setText(ui.navUsername, "—");
        setHidden(ui.navSourceContext, true);
        ui.navSourceSelect.empty();
        updateLiveBadge();
        setLoginBusy(false);
        ui.loginPassword.val("");
        hideLoginError();
    }

    function resetToLogin(message) {
        var now = Date.now();
        if (state.view === "login" && !state.username) {
            return;
        }
        if (now - lastAuthResetAt < 1500) {
            return;
        }
        lastAuthResetAt = now;
        var role = state.role;
        teardownSession();
        state.role = role;
        showView("login");
        setLoginRole(role);
        toast("error", "Sesión finalizada", message || "Vuelve a iniciar sesión para continuar.", { duration: 9000 });
        window.setTimeout(function () {
            ui.loginUsername.trigger("focus");
        }, 80);
    }

    async function handleLogout() {
        if (state.loggingOut) {
            return;
        }
        state.loggingOut = true;
        ui.navLogout.prop("disabled", true);
        try {
            await api.logout();
        } catch (err) {
            // La sesión local se limpia aunque el servidor no confirme la salida.
        }
        ui.navLogout.prop("disabled", false);
        var role = state.role;
        teardownSession();
        state.loggingOut = false;
        state.role = role;
        showView("login");
        setLoginRole(role);
        toast("info", "Sesión cerrada", "Has salido del panel de monitoreo.", { duration: 3500 });
        window.setTimeout(function () {
            ui.loginUsername.trigger("focus");
        }, 80);
    }

    // =====================================================================
    // 5. Vistas y barra superior
    // =====================================================================

    function showView(name) {
        state.view = name;
        setHidden(ui.viewLogin, name !== "login");
        setHidden(ui.appShell, name === "login");
        setHidden(ui.viewOverview, name !== "overview");
        setHidden(ui.viewSource, name !== "source");
        setHidden(ui.navSourceContext, name !== "source");
        updateLiveBadge();
        if (name === "login") {
            hideServiceBanner();
        }
        try {
            window.scrollTo(0, 0);
        } catch (err) {
            // Navegadores sin scrollTo programático.
        }
    }

    function updateLiveBadge() {
        var live = !!state.autoRefresh && state.view !== "login";
        setText(ui.liveText, live ? "En vivo" : "Pausado");
        ui.liveBadge.attr("title", live ? "Actualización automática cada 20 segundos" : "Actualización automática desactivada");
        if (live) {
            ui.liveBadge.removeClass("border-orange-500/25 bg-orange-500/10 text-orange-600").addClass("border-emerald-500/25 bg-emerald-500/10 text-emerald-600");
            ui.liveDot.removeClass("bg-orange-500").addClass("bg-emerald-400 animate-pulse");
        } else {
            ui.liveBadge.removeClass("border-emerald-500/25 bg-emerald-500/10 text-emerald-600").addClass("border-orange-500/25 bg-orange-500/10 text-orange-600");
            ui.liveDot.removeClass("bg-emerald-400 animate-pulse").addClass("bg-orange-500");
        }
    }

    function applyAutoRefreshUi() {
        var on = !!state.autoRefresh;
        ui.autoRefresh.attr("aria-checked", on ? "true" : "false");
        ui.autoRefresh.attr("title", on ? "Desactivar actualización automática" : "Activar actualización automática cada 20 segundos");
        setText(ui.autoRefreshLabel, on ? "En vivo" : "Pausado");
        if (on) {
            ui.autoRefresh.removeClass("border-slate-300 bg-slate-100 text-slate-600 hover:border-emerald-500/40 hover:text-emerald-700").addClass("border-emerald-500/40 bg-emerald-500/10 text-emerald-600");
            ui.autoRefreshKnob.removeClass("bg-slate-300").addClass("translate-x-3 bg-emerald-400");
        } else {
            ui.autoRefresh.removeClass("border-emerald-500/40 bg-emerald-500/10 text-emerald-600").addClass("border-slate-300 bg-slate-100 text-slate-600 hover:border-emerald-500/40 hover:text-emerald-700");
            ui.autoRefreshKnob.removeClass("translate-x-3 bg-emerald-400").addClass("bg-slate-300");
        }
        updateLiveBadge();
    }

    function initClock() {
        function tick() {
            var now = new Date();
            setText(ui.navClock, pad2(now.getHours()) + ":" + pad2(now.getMinutes()) + ":" + pad2(now.getSeconds()));
        }
        tick();
        if (state.clockTimer) {
            window.clearInterval(state.clockTimer);
        }
        state.clockTimer = window.setInterval(tick, 1000);
    }

    function renderTimezoneLabel() {
        var timezone = "hora local";
        try {
            timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || timezone;
        } catch (err) {
            timezone = "hora local";
        }
        setText(ui.tzLabel, timezone);
    }

    function updateNavSourceSelect() {
        clearEl(ui.navSourceSelect);
        var selected = state.selectedSourceId;
        state.sources.forEach(function (source) {
            var option = document.createElement("option");
            option.value = source.source_id;
            option.textContent = source.name || source.source_id;
            if (source.source_id === selected) {
                option.selected = true;
            }
            ui.navSourceSelect.append(option);
        });
        if (!state.sources.length) {
            var placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = "Sin Fuentes";
            ui.navSourceSelect.append(placeholder);
        }
    }

    function findSource(sourceId) {
        if (!sourceId) {
            return null;
        }
        return state.sources.filter(function (source) {
            return source.source_id === sourceId;
        })[0] || null;
    }

    function sourceNameForCurrent() {
        var source = state.analytics && state.analytics.source ? state.analytics.source : findSource(state.selectedSourceId);
        return source && source.name ? source.name : "Fuente de monitoreo";
    }

    function setRefreshing(active) {
        state.refreshing = !!active;
        [ui.sourceRefreshIcon, ui.filterRefreshIcon, ui.overviewRefreshIcon].forEach(function (iconNode) {
            iconNode.removeClass("animate-spin");
            if (active) {
                iconNode.addClass("animate-spin");
            }
        });
    }

    function retryCurrentView(options) {
        var silent = !!(options && options.silent);
        if (state.view === "source" && state.selectedSourceId) {
            loadSource({ silent: silent });
        } else if (state.view === "overview") {
            loadOverview({ silent: silent });
        }
    }

    // =====================================================================
    // 6. Resumen de Fuentes
    // =====================================================================

    function buildOverviewParams() {
        var range = currentRange();
        return { from: range.from.toISOString(), to: range.to.toISOString() };
    }

    function fillOverviewSkeletons() {
        clearEl(ui.overviewLoading);
        for (var index = 0; index < 3; index += 1) {
            var card = el("div", "rounded-2xl border border-slate-200 bg-white p-4");
            card.appendChild(el("div", "mb-3 h-5 w-2/3 rounded skeleton-shimmer"));
            card.appendChild(el("div", "mb-4 h-3 w-1/3 rounded skeleton-shimmer"));
            var grid = el("div", "grid grid-cols-2 gap-2");
            grid.appendChild(el("div", "h-16 rounded-xl skeleton-shimmer opacity-60"));
            grid.appendChild(el("div", "h-16 rounded-xl skeleton-shimmer opacity-60"));
            card.appendChild(grid);
            card.appendChild(el("div", "mt-3 h-3 w-full rounded skeleton-shimmer opacity-60"));
            card.appendChild(el("div", "mt-2 h-3 w-4/5 rounded skeleton-shimmer opacity-60"));
            ui.overviewLoading.append(card);
        }
    }

    function setOverviewLoading(loading) {
        if (loading) {
            setHidden(ui.overviewLoading, false);
            setHidden(ui.overviewSources, true);
            setHidden(ui.overviewEmpty, true);
            setHidden(ui.overviewTotals, true);
        } else {
            setHidden(ui.overviewLoading, true);
            setHidden(ui.overviewTotals, false);
        }
    }

    function setOverviewError(message) {
        setText(ui.overviewErrorText, message || "No fue posible cargar el resumen de Fuentes.");
        setHidden(ui.overviewError, false);
    }

    function hideOverviewError() {
        setHidden(ui.overviewError, true);
    }

    function overviewStat(label, value, valueClass) {
        var card = el("div", "rounded-2xl border border-slate-200 bg-white px-3 py-2.5 backdrop-blur-md");
        card.appendChild(el("p", "text-[9px] font-bold uppercase tracking-widest text-slate-500", label));
        card.appendChild(el("p", "mt-0.5 text-xl font-black leading-none tabular-nums " + (valueClass || "text-slate-900"), formatInteger(value)));
        return card;
    }

    function measureTile(label, value, unit, status) {
        var mood = measureMood(status);
        var tile = el("div", "min-w-0 rounded-xl border border-slate-200/80 bg-slate-50/80 px-2.5 py-2");
        tile.appendChild(el("p", "text-[9px] font-bold uppercase tracking-wider text-slate-500", label));
        var valueRow = el("p", "mt-0.5 text-lg font-black leading-none tabular-nums " + mood.textClass);
        valueRow.appendChild(document.createTextNode(formatNumber(value, 1)));
        valueRow.appendChild(el("span", "ml-0.5 text-[10px] font-semibold text-slate-500", unit));
        tile.appendChild(valueRow);
        tile.appendChild(el("p", "mt-0.5 text-[9px] font-semibold text-slate-500", mood.label));
        return tile;
    }

    function createSourceCard(source) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "group relative flex h-full w-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 text-left backdrop-blur-md transition-all duration-300 hover:-translate-y-0.5 hover:border-emerald-500/40 hover:bg-slate-50 hover:glow-emerald focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60";
        button.setAttribute("aria-label", "Abrir panel de la Fuente de monitoreo " + (source.name || ""));
        button.appendChild(el("span", "absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-emerald-400/40 to-transparent"));

        var head = el("div", "flex items-start justify-between gap-2");
        var headText = el("div", "min-w-0");
        headText.appendChild(el("p", "truncate text-base font-bold text-slate-900", source.name || "Fuente de monitoreo"));
        var meta = el("div", "mt-1 flex flex-wrap items-center gap-1.5");
        if (source.crop) {
            meta.appendChild(chipNode(source.crop, "border-slate-300 bg-white/90 text-slate-600"));
        }
        var statusInfo = sourceStatus(source.status);
        meta.appendChild(chipNode(statusInfo.label, statusInfo.tone));
        if (source.is_test) {
            meta.appendChild(chipNode("Prueba", "border-orange-500/30 bg-orange-500/10 text-orange-700"));
        }
        headText.appendChild(meta);
        head.appendChild(headText);
        var chevron = el("span", "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500 transition-colors duration-200 group-hover:border-emerald-500/40 group-hover:text-emerald-600");
        chevron.appendChild(icon("chevron-right", "h-4 w-4"));
        head.appendChild(chevron);
        button.appendChild(head);

        var measures = el("div", "mt-3 grid grid-cols-2 gap-2");
        measures.appendChild(measureTile("Temperatura", source.temperature ? source.temperature.current : null, "°C", source.temperature ? source.temperature.status : "unknown"));
        measures.appendChild(measureTile("Humedad", source.humidity ? source.humidity.current : null, "%", source.humidity ? source.humidity.status : "unknown"));
        button.appendChild(measures);

        var stats = el("dl", "mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]");
        function appendStat(label, value) {
            var row = el("div", "flex items-center justify-between gap-2");
            row.appendChild(el("dt", "text-slate-500", label));
            row.appendChild(el("dd", "font-semibold tabular-nums text-slate-800", formatInteger(value)));
            stats.appendChild(row);
        }
        appendStat("Eventos", source.events);
        appendStat("Válidos", source.valid_events);
        appendStat("Fuera de rango", source.out_of_range_events);
        appendStat("Alertas pendientes", source.alerts ? source.alerts.pending : 0);
        button.appendChild(stats);

        var foot = el("div", "mt-auto flex flex-wrap items-center justify-between gap-1 border-t border-slate-200/80 pt-2.5 text-[10px] text-slate-500");
        var ripeness = source.ripeness && source.ripeness.latest_stage ? stageLongLabel(source.ripeness.latest_stage) : "Sin clasificar";
        foot.appendChild(el("span", "truncate", "Maduración: " + ripeness));
        foot.appendChild(el("span", "shrink-0", "Último: " + (source.last_event_at ? formatRelative(source.last_event_at) : "—")));
        button.appendChild(foot);

        $(button).on("click", function () {
            openSource(source.source_id);
        });
        return button;
    }

    function renderOverview() {
        var data = state.overview;
        if (!data) {
            return;
        }
        setOverviewLoading(false);
        hideOverviewError();
        var range = data.range || {};
        var fromDate = parseDate(range.from);
        var toDate = parseDate(range.to);
        if (fromDate && toDate) {
            setText(ui.overviewSubtitle, "Del " + formatDateShort(fromDate) + " al " + formatDateShort(toDate) + " · " + formatInteger(state.sources.length) + (state.sources.length === 1 ? " Fuente de monitoreo" : " Fuentes de monitoreo"));
        } else {
            setText(ui.overviewSubtitle, "Estatus operativo de las Fuentes asignadas.");
        }
        if (data.generated_at) {
            setText(ui.overviewUpdated, "Actualizado " + formatTime(data.generated_at));
            setHidden(ui.overviewUpdated, false);
        } else {
            setHidden(ui.overviewUpdated, true);
        }

        var totals = data.totals || {};
        clearEl(ui.overviewTotals);
        ui.overviewTotals.append(
            overviewStat("Fuentes", totals.sources, "text-slate-900"),
            overviewStat("Eventos", totals.events, "text-orange-600"),
            overviewStat("Válidos", totals.valid_events, "text-emerald-600"),
            overviewStat("Fuera de rango", totals.out_of_range_events, "text-rose-600"),
            overviewStat("Alertas pendientes", totals.alerts_pending, "text-orange-700")
        );

        clearEl(ui.overviewSources);
        if (!state.sources.length) {
            setHidden(ui.overviewSources, true);
            setHidden(ui.overviewEmpty, false);
            setText(
                ui.overviewEmptyDetail,
                isOperator()
                    ? "No hay Fuentes de monitoreo registradas o asignadas al operador."
                    : "Aún no tienes Fuentes de monitoreo asignadas. Contacta al operador de CHROMAT."
            );
            return;
        }
        setHidden(ui.overviewEmpty, true);
        setHidden(ui.overviewSources, false);
        var fragment = document.createDocumentFragment();
        state.sources.forEach(function (source) {
            fragment.appendChild(createSourceCard(source));
        });
        ui.overviewSources.append(fragment);
    }

    async function loadOverview(options) {
        options = options || {};
        var silent = !!options.silent;
        state.seq.overview += 1;
        var seq = state.seq.overview;
        state.overviewLoading = true;
        if (!silent || !state.overview) {
            setOverviewLoading(true);
        }
        if (!silent) {
            setRefreshing(true);
            hideOverviewError();
        }
        try {
            var data = await api.getOverview(buildOverviewParams(), state.role);
            if (seq !== state.seq.overview) {
                return;
            }
            state.overview = data;
            state.sources = data && Array.isArray(data.sources) ? data.sources : [];
            if (data && data.thresholds) {
                state.thresholds = data.thresholds;
            }
            renderOverview();
            updateNavSourceSelect();
            hideOverviewError();
            if (maybeRestoreLastSource()) {
                return;
            }
        } catch (err) {
            if (seq !== state.seq.overview) {
                return;
            }
            setOverviewLoading(false);
            handleSectionError("overview", err);
        } finally {
            if (seq === state.seq.overview) {
                state.overviewLoading = false;
                setOverviewLoading(false);
                setRefreshing(false);
            }
        }
    }

    function showOverview() {
        if (state.view === "source") {
            state.selectedSourceId = null;
            state.analytics = null;
            state.selected.clear();
            charts.destroyAll();
            hideAnalyticsError();
            hideEventsError();
            clearEl(ui.kpiGrid);
        }
        state.restoreLastSourceId = null;
        showView("overview");
        if (state.overview) {
            renderOverview();
        }
        loadOverview({ silent: !!state.overview });
    }

    function maybeRestoreLastSource() {
        var sourceId = state.restoreLastSourceId;
        if (!sourceId || state.view !== "overview") {
            return false;
        }
        state.restoreLastSourceId = null;
        var exists = state.sources.some(function (source) {
            return source.source_id === sourceId;
        });
        if (!exists) {
            return false;
        }
        openSource(sourceId);
        return true;
    }

    // =====================================================================
    // 7. Panel de una Fuente
    // =====================================================================

    function buildRangeParams() {
        var range = currentRange();
        return { from: range.from.toISOString(), to: range.to.toISOString(), bucket: state.range.bucket };
    }

    function buildEventsParams() {
        var range = currentRange();
        var params = {
            from: range.from.toISOString(),
            to: range.to.toISOString(),
            limit: state.events.limit,
            offset: state.events.offset
        };
        if (state.filters.status) {
            params.status = state.filters.status;
        }
        if (state.filters.classification) {
            params.classification = state.filters.classification;
        }
        return params;
    }

    function syncFilterInputs() {
        var range = currentRange();
        ui.rangeFrom.val(toDateTimeLocalValue(range.from));
        ui.rangeTo.val(toDateTimeLocalValue(range.to));
        ui.bucketSelect.val(state.range.bucket);
        ui.filterStatus.val(state.filters.status);
        ui.filterClassification.val(state.filters.classification);
        markPresetActive();
        renderRangeBadge();
        renderRangeSummary();
    }

    function markPresetActive() {
        ui.presetButtons.find("button[data-preset]").each(function () {
            var button = $(this);
            var active = button.data("preset") === state.range.preset;
            button.toggleClass("preset-btn-active", active);
            button.attr("aria-pressed", active ? "true" : "false");
        });
    }

    function renderRangeBadge() {
        var presetShort = PRESETS[state.range.preset] ? PRESETS[state.range.preset].short : "Personalizado";
        var bucket =
            (state.analytics && state.analytics.range && state.analytics.range.bucket) ||
            state.range.bucketUsed ||
            state.range.bucket ||
            "auto";
        setText(ui.rangeBadge, presetShort + " · " + bucketShortLabel(bucket));
    }

    function renderRangeSummary() {
        var range = currentRange();
        var bucket =
            (state.analytics && state.analytics.range && state.analytics.range.bucket) ||
            state.range.bucketUsed ||
            state.range.bucket ||
            "auto";
        var intervals = null;
        if (state.analytics && state.analytics.temperature && Array.isArray(state.analytics.temperature.series)) {
            intervals = state.analytics.temperature.series.length;
        }
        var parts = [
            "Del " + formatDateTime(range.from) + " al " + formatDateTime(range.to),
            "Agrupación: " + bucketLabel(bucket)
        ];
        if (intervals !== null) {
            parts.push(formatInteger(intervals) + " intervalos");
        }
        setText(ui.rangeSummary, parts.join(" · "));
    }

    function renderSourceHeader(sourceOverride) {
        var source = sourceOverride || (state.analytics && state.analytics.source) || findSource(state.selectedSourceId) || {};
        setText(ui.sourceTitle, source.name || "Fuente de monitoreo");
        var parts = [];
        if (source.crop) {
            parts.push(source.crop);
        }
        if (source.status) {
            parts.push(sourceStatus(source.status).label);
        }
        if (source.is_test) {
            parts.push("Fuente de prueba");
        }
        parts.push(formatRangeShort(currentRange()));
        setText(ui.sourceSubtitle, parts.join(" · "));
        if (state.analytics && state.analytics.generated_at) {
            setText(ui.sourceUpdated, "Actualizado " + formatTime(state.analytics.generated_at));
            setHidden(ui.sourceUpdated, false);
        } else {
            setHidden(ui.sourceUpdated, true);
        }
        renderRangeBadge();
        renderRangeSummary();
    }

    function applyAnalytics(data) {
        if (!data || typeof data !== "object") {
            return;
        }
        state.analytics = data;
        if (data.thresholds) {
            state.thresholds = data.thresholds;
        }
        if (data.range && data.range.bucket) {
            state.range.bucketUsed = data.range.bucket;
        }
        renderSourceHeader();
        renderKpis();
        renderInsights();
        updateCharts();
        hideAnalyticsError();
        renderRangeBadge();
        renderRangeSummary();
        setAnalyticsLoading(false);
    }

    function applyEvents(data) {
        var pagination = data && data.pagination ? data.pagination : {};
        state.events.items = data && Array.isArray(data.events) ? data.events : [];
        state.events.total = Math.max(0, toFiniteNumber(pagination.total) || 0);
        var limit = toFiniteNumber(pagination.limit);
        if (limit && limit > 0) {
            state.events.limit = limit;
        }
        state.events.offset = Math.max(0, toFiniteNumber(pagination.offset) || 0);
        state.events.hasMore = !!pagination.has_more;
        state.events.loading = false;
        renderEvents();
        hideEventsError();
    }

    function ensureValidOffset() {
        var events = state.events;
        if (events.total > 0 && events.offset >= events.total) {
            events.offset = Math.max(0, (Math.ceil(events.total / events.limit) - 1) * events.limit);
            loadEventsOnly();
            return true;
        }
        if (events.total === 0) {
            events.offset = 0;
        }
        return false;
    }

    function setKpiSkeletons() {
        clearEl(ui.kpiGrid);
        for (var index = 0; index < 8; index += 1) {
            var card = el("div", "relative h-[122px] overflow-hidden rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4");
            card.appendChild(el("div", "h-2.5 w-2/3 rounded skeleton-shimmer"));
            card.appendChild(el("div", "mt-3 h-7 w-1/2 rounded skeleton-shimmer"));
            card.appendChild(el("div", "mt-2.5 h-2 w-3/4 rounded skeleton-shimmer opacity-60"));
            card.appendChild(el("div", "mt-2 h-2 w-2/3 rounded skeleton-shimmer opacity-40"));
            ui.kpiGrid.append(card);
        }
    }

    function setKpiUnavailable() {
        clearEl(ui.kpiGrid);
        var card = el("div", "col-span-full rounded-2xl border border-slate-200 bg-white px-4 py-8 text-center backdrop-blur-md");
        card.appendChild(el("p", "text-sm font-semibold text-slate-600", "Analítica no disponible"));
        card.appendChild(el("p", "mt-1 text-xs text-slate-500", "Revisa el aviso superior y reintenta la carga de la Fuente."));
        ui.kpiGrid.append(card);
    }

    function setChartsLoading(loading) {
        Object.keys(ui.chartLoading).forEach(function (kind) {
            setHidden(ui.chartLoading[kind], !loading);
            if (loading) {
                setHidden(ui.chartEmpty[kind], true);
            }
        });
    }

    function markChartsEmpty() {
        Object.keys(ui.chartEmpty).forEach(function (kind) {
            setHidden(ui.chartEmpty[kind], false);
        });
    }

    function setInsightsLoading(loading) {
        setHidden(ui.insightsLoading, !loading);
        if (loading) {
            setHidden(ui.insightsEmpty, true);
            clearEl(ui.insightsList);
            setHidden(ui.insightsCount, true);
        }
    }

    function setAnalyticsLoading(loading) {
        if (loading) {
            setKpiSkeletons();
            setInsightsLoading(true);
            setChartsLoading(true);
        } else {
            setInsightsLoading(false);
        }
    }

    function setEventsLoading(loading) {
        state.events.loading = !!loading;
        if (loading) {
            if (!state.events.items.length) {
                setHidden(ui.eventsLoading, false);
                setHidden(ui.eventsTableWrap, true);
                setHidden(ui.eventsCards, true);
                setHidden(ui.eventsEmpty, true);
            } else {
                ui.eventsTableWrap.addClass("opacity-50");
                ui.eventsCards.addClass("opacity-50");
            }
        } else {
            setHidden(ui.eventsLoading, true);
            ui.eventsTableWrap.removeClass("opacity-50");
            ui.eventsCards.removeClass("opacity-50");
        }
    }

    function setAnalyticsError(message) {
        setText(ui.analyticsErrorText, message || "No fue posible cargar la analítica de la Fuente.");
        setHidden(ui.analyticsError, false);
    }

    function hideAnalyticsError() {
        setHidden(ui.analyticsError, true);
    }

    function setEventsError(message) {
        setText(ui.eventsErrorText, message || "No fue posible cargar los Eventos.");
        setHidden(ui.eventsError, false);
        setHidden(ui.latestCaptureLoading, true);
        setHidden(ui.latestCaptureEmpty, false);
    }

    function hideEventsError() {
        setHidden(ui.eventsError, true);
    }

    function handleAnalyticsError(err) {
        setAnalyticsLoading(false);
        if (!state.analytics) {
            setChartsLoading(false);
            markChartsEmpty();
            setKpiUnavailable();
            clearEl(ui.insightsList);
            setHidden(ui.insightsLoading, true);
            setHidden(ui.insightsEmpty, true);
            setHidden(ui.insightsCount, true);
            setText(ui.distributionTotal, "—");
        }
        handleSectionError("analytics", err);
    }

    function handleSectionError(kind, err) {
        if (!err) {
            return;
        }
        if (err.status === 401 || err.status === 403) {
            return;
        }
        var message = err.message || "No fue posible completar la solicitud.";
        if (kind === "analytics") {
            setAnalyticsError(message);
        } else if (kind === "events") {
            setEventsError(message);
        } else if (kind === "overview") {
            setOverviewError(message);
        }
        if (err.status === 404) {
            toast("warning", "Recurso no disponible", message);
            window.setTimeout(function () {
                loadOverview({ silent: true });
                if (state.view === "source") {
                    showOverview();
                }
            }, 400);
            return;
        }
        handleApiError(err, { retry: retryFor(kind) });
    }

    function retryFor(kind) {
        if (kind === "events") {
            return function () {
                loadEventsOnly();
            };
        }
        if (kind === "analytics") {
            return function () {
                loadSource({ silent: false });
            };
        }
        return function () {
            loadOverview({ silent: false });
        };
    }

    async function loadSource(options) {
        options = options || {};
        var sourceId = state.selectedSourceId;
        if (!sourceId) {
            return;
        }
        var silent = !!options.silent;
        var firstLoad = !state.analytics;
        if (!silent) {
            setRefreshing(true);
            clearSelection();
        }
        state.sourceLoading = true;
        state.seq.source += 1;
        var sourceSeq = state.seq.source;
        state.seq.events += 1;
        if (firstLoad) {
            setAnalyticsLoading(true);
            setEventsLoading(true);
        }
        hideAnalyticsError();
        hideEventsError();
        var results;
        try {
            results = await Promise.allSettled([
                api.getAnalytics(sourceId, buildRangeParams(), state.role),
                api.getEvents(sourceId, buildEventsParams(), state.role)
            ]);
        } catch (err) {
            results = [{ status: "rejected", reason: err }, { status: "rejected", reason: err }];
        }
        if (sourceSeq !== state.seq.source) {
            return;
        }
        state.sourceLoading = false;
        var analyticsResult = results[0];
        var eventsResult = results[1];
        if (analyticsResult.status === "fulfilled") {
            applyAnalytics(analyticsResult.value);
        } else {
            handleAnalyticsError(analyticsResult.reason);
        }
        if (eventsResult.status === "fulfilled") {
            applyEvents(eventsResult.value);
            var adjusting = ensureValidOffset();
            if (!adjusting) {
                setEventsLoading(false);
            }
        } else {
            setEventsLoading(false);
            handleSectionError("events", eventsResult.reason);
        }
        setRefreshing(false);
    }

    async function loadEventsOnly() {
        var sourceId = state.selectedSourceId;
        if (!sourceId) {
            return;
        }
        state.seq.events += 1;
        var seq = state.seq.events;
        setEventsLoading(true);
        try {
            var data = await api.getEvents(sourceId, buildEventsParams(), state.role);
            if (seq !== state.seq.events || sourceId !== state.selectedSourceId) {
                return;
            }
            applyEvents(data);
            if (!ensureValidOffset()) {
                setEventsLoading(false);
            }
        } catch (err) {
            if (seq !== state.seq.events) {
                return;
            }
            setEventsLoading(false);
            handleSectionError("events", err);
        }
    }

    function openSource(sourceId) {
        var source = findSource(sourceId);
        if (!source) {
            toast("warning", "Fuente no disponible", "La Fuente seleccionada ya no está asignada a tu usuario.");
            return;
        }
        if (state.modal) {
            return;
        }
        state.selectedSourceId = sourceId;
        state.analytics = null;
        state.latestEvent = null;
        state.events = freshEventsState();
        state.selected.clear();
        setHidden(ui.latestCaptureLoading, false);
        setHidden(ui.latestCaptureEmpty, true);
        setHidden(ui.latestCaptureImg, true);
        state.range.bucketUsed = state.range.bucket;
        charts.destroyAll();
        hideAnalyticsError();
        hideEventsError();
        setHidden(ui.eventsEmpty, true);
        setHidden(ui.eventsTableWrap, true);
        setHidden(ui.eventsError, true);
        setEventsLoading(true);
        setAnalyticsLoading(true);
        renderSourceHeader(source);
        syncFilterInputs();
        saveLastSourcePref(sourceId);
        showView("source");
        updateNavSourceSelect();
        ui.navSourceSelect.val(sourceId);
        updateEventsModeBadge();
        loadSource({ silent: false });
    }

    function updateEventsModeBadge() {
        if (isOperator()) {
            setText(ui.eventsModeBadge, "Modo operador");
            ui.eventsModeBadge
                .removeClass("border-slate-300 bg-slate-50 text-slate-500")
                .addClass("border-emerald-500/25 bg-emerald-500/10 text-emerald-600");
        } else {
            setText(ui.eventsModeBadge, "Solo lectura");
            ui.eventsModeBadge
                .removeClass("border-emerald-500/25 bg-emerald-500/10 text-emerald-600")
                .addClass("border-slate-300 bg-slate-50 text-slate-500");
        }
    }

    function isOperator() {
        return state.role === "operator";
    }

    // ---------- KPIs ----------

    function kpiCard(options) {
        var card = el("article", "relative flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-3.5 backdrop-blur-md transition-colors duration-200 hover:border-slate-400 sm:p-4");
        card.appendChild(el("div", "absolute inset-x-0 top-0 h-px bg-linear-to-r from-transparent via-slate-300/60 to-transparent"));
        var head = el("div", "flex items-start justify-between gap-2");
        head.appendChild(el("p", "text-[10px] font-bold uppercase tracking-widest text-slate-500", options.label));
        head.appendChild(icon(options.iconName, "h-3.5 w-3.5 shrink-0 " + (options.iconTone || "text-slate-500")));
        card.appendChild(head);

        var valueRow = el("div", "mt-1.5 flex flex-wrap items-baseline gap-1.5");
        valueRow.appendChild(el("p", "text-2xl font-black leading-none tabular-nums text-slate-900 sm:text-3xl", options.value));
        if (options.unit) {
            valueRow.appendChild(el("span", "text-xs font-semibold text-slate-500", options.unit));
        }
        card.appendChild(valueRow);

        var badges = (options.badges || []).filter(function (node) {
            return !!node;
        });
        if (badges.length) {
            var badgeRow = el("div", "mt-2 flex flex-wrap items-center gap-1.5");
            badges.forEach(function (node) {
                badgeRow.appendChild(node);
            });
            card.appendChild(badgeRow);
        }

        var rows = (options.rows || []).filter(function (row) {
            return !!row;
        });
        if (rows.length) {
            var grid = el("div", "mt-2.5 grid grid-cols-3 gap-1 border-t border-slate-200/80 pt-2");
            rows.forEach(function (row) {
                var cell = el("div", "min-w-0");
                cell.appendChild(el("p", "text-[9px] font-bold uppercase tracking-wider text-slate-400", row.label));
                cell.appendChild(el("p", "mt-0.5 truncate text-xs font-bold tabular-nums " + (row.tone || "text-slate-800"), row.value));
                grid.appendChild(cell);
            });
            card.appendChild(grid);
        }

        if (options.note) {
            card.appendChild(el("p", "mt-2 text-[10px] leading-snug text-slate-500", options.note));
        }
        return card;
    }

    function renderKpis() {
        var analytics = state.analytics;
        clearEl(ui.kpiGrid);
        if (!analytics) {
            setKpiSkeletons();
            return;
        }
        var totals = analytics.totals || {};
        var thresholds = analytics.thresholds || state.thresholds || {};
        var temperature = analytics.temperature || {};
        var humidity = analytics.humidity || {};
        var ripeness = analytics.ripeness || {};
        var latest = ripeness.latest || {};
        var alerts = analytics.alerts || {};
        var eventTotal = toFiniteNumber(totals.events) || 0;
        var validShare = eventTotal ? (toFiniteNumber(totals.valid_events) || 0) / eventTotal : null;
        var outShare = eventTotal ? (toFiniteNumber(totals.out_of_range_events) || 0) / eventTotal : null;
        var imagesAvailable = toFiniteNumber(totals.images_available) || 0;
        var imageCoverage = eventTotal ? imagesAvailable / eventTotal : null;
        var temperatureMood = measureMood(temperature.status);
        var humidityMood = measureMood(humidity.status);
        var latestStage = latest.stage || ripeness.current_stage || null;
        var recentAlert = alerts.recent && alerts.recent[0] ? alerts.recent[0] : null;
        var cards = [];

        cards.push(
            kpiCard({
                label: "Temperatura actual",
                iconName: "thermometer",
                iconTone: temperatureMood.iconClass,
                value: formatNumber(temperature.current, 1),
                unit: "°C",
                badges: [measureBadge(temperature.status), trendNode(temperature.trend, "°C")],
                rows: [
                    { label: "Mín", value: formatNumber(temperature.minimum, 1) + " °C", tone: "text-emerald-600" },
                    { label: "Prom", value: formatNumber(temperature.average, 1) + " °C", tone: "text-slate-900" },
                    { label: "Máx", value: formatNumber(temperature.maximum, 1) + " °C", tone: "text-rose-600" }
                ],
                note: "Desviación " + formatNumber(temperature.stddev, 1) + " °C · " + formatInteger(temperature.count) + " lecturas"
            })
        );

        cards.push(
            kpiCard({
                label: "Humedad actual",
                iconName: "droplet",
                iconTone: humidityMood.iconClass,
                value: formatNumber(humidity.current, 1),
                unit: "% HR",
                badges: [measureBadge(humidity.status), trendNode(humidity.trend, "%")],
                rows: [
                    { label: "Mín", value: formatNumber(humidity.minimum, 1) + " %", tone: "text-emerald-600" },
                    { label: "Prom", value: formatNumber(humidity.average, 1) + " %", tone: "text-slate-900" },
                    { label: "Máx", value: formatNumber(humidity.maximum, 1) + " %", tone: "text-rose-600" }
                ],
                note: "Desviación " + formatNumber(humidity.stddev, 1) + " % · " + formatInteger(humidity.count) + " lecturas"
            })
        );

        cards.push(
            kpiCard({
                label: "Maduración actual",
                iconName: "leaf",
                iconTone: "text-emerald-600",
                value: latestStage ? stageLabel(latestStage) : "—",
                unit: "",
                badges: [
                    latestStage ? stageBadge(latestStage) : null,
                    latest.confidence !== null && latest.confidence !== undefined
                        ? badgeNode("Confianza " + formatPercent(latest.confidence, 0), "border-orange-500/30 bg-orange-500/10 text-orange-600")
                        : null,
                    ripeness.days_in_current_stage !== null && ripeness.days_in_current_stage !== undefined
                        ? badgeNode(formatNumber(ripeness.days_in_current_stage, 1) + " días en etapa", "border-slate-300 bg-slate-100 text-slate-600")
                        : null
                ],
                rows: [
                    { label: "Dominante", value: ripeness.dominant && ripeness.dominant.stage ? stageLabel(ripeness.dominant.stage) : "—" },
                    { label: "Episodio", value: ripeness.episode_seq !== null && ripeness.episode_seq !== undefined ? "#" + formatInteger(ripeness.episode_seq) : "—" },
                    { label: "Desde", value: formatDateShort(ripeness.current_stage_since) }
                ],
                note: latest.occurred_at ? "Última clasificación " + formatRelative(latest.occurred_at) : "Sin clasificaciones recientes"
            })
        );

        cards.push(
            kpiCard({
                label: "Eventos válidos",
                iconName: "check-circle",
                iconTone: "text-emerald-600",
                value: formatInteger(totals.valid_events),
                unit: "Eventos",
                badges: [
                    validShare !== null ? badgeNode(formatPercent(validShare, 0) + " del total", "border-emerald-500/30 bg-emerald-500/10 text-emerald-600") : null,
                    toFiniteNumber(totals.clock_suspect_events)
                        ? badgeNode(formatInteger(totals.clock_suspect_events) + " reloj sospechoso", "border-orange-500/30 bg-orange-500/10 text-orange-700")
                        : null
                ],
                rows: [
                    { label: "Total", value: formatInteger(totals.events) },
                    { label: "No válidos", value: formatInteger(totals.non_valid_events), tone: "text-orange-700" },
                    { label: "Pendientes", value: formatInteger(totals.pending_events) }
                ],
                note: "En proceso " + formatInteger(totals.processing_events) + " · Fallidos " + formatInteger(totals.failed_events)
            })
        );

        cards.push(
            kpiCard({
                label: "Fuera de rango",
                iconName: "alert-triangle",
                iconTone: "text-rose-500",
                value: formatInteger(totals.out_of_range_events),
                unit: "Eventos",
                badges: [
                    outShare !== null ? badgeNode(formatPercent(outShare, 1) + " del total", "border-rose-500/30 bg-rose-500/10 text-rose-600") : null,
                    badgeNode("Temp. " + formatInteger(temperature.out_of_range_count), "border-emerald-500/25 bg-emerald-500/10 text-emerald-600"),
                    badgeNode("Humedad " + formatInteger(humidity.out_of_range_count), "border-teal-500/25 bg-emerald-500/10 text-emerald-600")
                ],
                rows: [
                    { label: "Temp.", value: formatThresholds(thresholds.temperature_c, "°C") },
                    { label: "Humedad", value: formatThresholds(thresholds.humidity_rh, "%") },
                    { label: "Proporción", value: outShare !== null ? formatPercent(outShare, 1) : "—" }
                ],
                note: "Umbrales agronómicos configurados por el operador"
            })
        );

        cards.push(
            kpiCard({
                label: "Alertas pendientes",
                iconName: "bell",
                iconTone: "text-orange-600",
                value: formatInteger(alerts.pending),
                unit: "pendientes",
                badges: [
                    badgeNode(formatInteger(alerts.total) + " totales", "border-slate-300 bg-slate-100 text-slate-600"),
                    toFiniteNumber(alerts.failed) ? badgeNode(formatInteger(alerts.failed) + " fallidas", "border-rose-500/30 bg-rose-500/10 text-rose-600") : null
                ],
                rows: [
                    { label: "Enviadas", value: formatInteger(alerts.sent), tone: "text-emerald-600" },
                    { label: "Fallidas", value: formatInteger(alerts.failed), tone: toFiniteNumber(alerts.failed) ? "text-rose-600" : "text-slate-800" },
                    { label: "Total", value: formatInteger(alerts.total) }
                ],
                note: recentAlert && recentAlert.created_at ? "Última alerta " + formatRelative(recentAlert.created_at) : "Sin alertas registradas en el rango"
            })
        );

        cards.push(
            kpiCard({
                label: "Último Evento",
                iconName: "clock",
                iconTone: "text-orange-500",
                value: totals.last_event_at ? formatTime(totals.last_event_at) : "—",
                unit: "",
                badges: [
                    totals.last_event_at
                        ? badgeNode(formatRelative(totals.last_event_at), "border-orange-500/30 bg-orange-500/10 text-orange-600")
                        : badgeNode("Sin Eventos", "border-slate-300 bg-slate-100 text-slate-500")
                ],
                rows: [
                    { label: "Fecha", value: formatDateShort(totals.last_event_at) },
                    { label: "Primer Evento", value: formatDateShort(totals.first_event_at) },
                    { label: "Generado", value: formatTime(analytics.generated_at) }
                ],
                note: ripeness.current_stage_since ? "Etapa actual desde " + formatRelative(ripeness.current_stage_since) : ""
            })
        );

        cards.push(
            kpiCard({
                label: "Imágenes disponibles",
                iconName: "image",
                iconTone: "text-orange-500",
                value: formatInteger(imagesAvailable),
                unit: "imágenes",
                badges: [
                    imageCoverage !== null ? badgeNode(formatPercent(imageCoverage, 0) + " cobertura", "border-orange-500/30 bg-orange-500/10 text-orange-600") : null
                ],
                rows: [
                    { label: "Eventos", value: formatInteger(totals.events) },
                    { label: "Con imagen", value: formatInteger(imagesAvailable) },
                    { label: "Sin imagen", value: formatInteger(Math.max(0, eventTotal - imagesAvailable)) }
                ],
                note: isOperator()
                    ? "Disponibles para vista previa y eliminación de capturas basura."
                    : "Reservadas para el operador de CHROMAT."
            })
        );

        var fragment = document.createDocumentFragment();
        cards.forEach(function (card) {
            fragment.appendChild(card);
        });
        ui.kpiGrid.append(fragment);
    }

    function updateCharts() {
        if (!state.analytics) {
            setChartsLoading(true);
            return;
        }
        if (!charts.isAvailable() && !state.warnedCharts) {
            state.warnedCharts = true;
            toast("warning", "Gráficas no disponibles", "No se pudo cargar ApexCharts desde los recursos locales.", { duration: 8000 });
        }
        var analytics = state.analytics;
        var hasTemperature = charts.update("temperature", analytics);
        var hasHumidity = charts.update("humidity", analytics);
        var hasRipeness = charts.update("ripeness", analytics);
        var hasDistribution = charts.update("distribution", analytics);
        setHidden(ui.chartEmpty.temperature, hasTemperature);
        setHidden(ui.chartEmpty.humidity, hasHumidity);
        setHidden(ui.chartEmpty.ripeness, hasRipeness);
        setHidden(ui.chartEmpty.distribution, hasDistribution);
        setChartsLoading(false);
        var distribution = analytics.ripeness && Array.isArray(analytics.ripeness.distribution) ? analytics.ripeness.distribution : [];
        var distributionTotal = distribution.reduce(function (acc, item) {
            var count = toFiniteNumber(item && item.count);
            return acc + (count || 0);
        }, 0);
        setText(ui.distributionTotal, distributionTotal ? formatInteger(distributionTotal) + " Eventos" : "—");
    }

    function renderInsights() {
        var analytics = state.analytics;
        clearEl(ui.insightsList);
        setHidden(ui.insightsLoading, true);
        var insights = analytics && Array.isArray(analytics.insights) ? analytics.insights : [];
        if (!insights.length) {
            setHidden(ui.insightsEmpty, false);
            setHidden(ui.insightsCount, true);
            return;
        }
        setHidden(ui.insightsEmpty, true);
        setHidden(ui.insightsCount, false);
        setText(ui.insightsCount, String(insights.length));
        insights.forEach(function (insight) {
            var severity = SEVERITY[insight.severity] || SEVERITY.info;
            var card = el("article", "flex gap-3 rounded-xl border p-3.5 " + severity.card);
            var iconWrap = el("div", "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg " + severity.iconWrap);
            iconWrap.appendChild(icon(severity.icon, "h-4 w-4 " + severity.iconTone));
            card.appendChild(iconWrap);
            var body = el("div", "min-w-0");
            var titleRow = el("div", "flex flex-wrap items-center gap-2");
            titleRow.appendChild(el("h3", "text-sm font-bold text-slate-900", insight.title || "Observación"));
            titleRow.appendChild(el("span", "rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide " + severity.chip, severity.label));
            body.appendChild(titleRow);
            if (insight.detail) {
                body.appendChild(el("p", "mt-1 text-xs leading-relaxed text-slate-500", insight.detail));
            }
            if (insight.recommendation) {
                var recommendation = el("p", "mt-1.5 flex items-start gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50/80 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-600");
                recommendation.appendChild(icon("bulb", "mt-0.5 h-3.5 w-3.5 shrink-0 text-orange-700"));
                recommendation.appendChild(el("span", "min-w-0", "Recomendación: " + insight.recommendation));
                body.appendChild(recommendation);
            }
            card.appendChild(body);
            ui.insightsList.append(card);
        });
    }

    // ---------- Tabla de Eventos ----------

    function resolveEventImageUrl(event) {
        if (!event) {
            return null;
        }
        if (typeof event.image_url === "string" && event.image_url) {
            return event.image_url;
        }
        if (!state.selectedSourceId || !event.event_id) {
            return null;
        }
        return api.imageUrl(state.role, state.selectedSourceId, event.event_id);
    }

    function createThumbFallback() {
        var fallback = el("span", "thumb-fallback flex h-full w-full items-center justify-center text-slate-400");
        fallback.appendChild(icon("image", "h-4 w-4"));
        return fallback;
    }

    function iconButton(iconName, label, toneClass, onClick) {
        var button = document.createElement("button");
        button.type = "button";
        button.className = "inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500 transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-orange-400/60 " + (toneClass || "");
        button.setAttribute("aria-label", label);
        button.title = label;
        button.appendChild(icon(iconName, "h-3.5 w-3.5"));
        $(button).on("click", onClick);
        return button;
    }

    function measureCell(value, threshold, unit) {
        var num = toFiniteNumber(value);
        if (num === null) {
            return el("span", "text-xs text-slate-500", "—");
        }
        var tone = "text-slate-800";
        if (threshold) {
            var min = toFiniteNumber(threshold.min);
            var max = toFiniteNumber(threshold.max);
            if (min !== null && num < min) {
                tone = "text-emerald-600";
            } else if (max !== null && num > max) {
                tone = "text-rose-600";
            } else {
                tone = "text-emerald-700";
            }
        }
        return el("span", "whitespace-nowrap text-xs font-semibold tabular-nums " + tone, formatNumber(num, 1) + unit);
    }

    function confidenceBar(value) {
        var wrap = el("div", "flex min-w-[80px] items-center gap-2");
        var num = toFiniteNumber(value);
        if (num === null) {
            wrap.appendChild(el("span", "text-xs text-slate-500", "—"));
            return wrap;
        }
        var percent = Math.max(0, Math.min(1, num)) * 100;
        var track = el("div", "h-1.5 w-12 overflow-hidden rounded-full bg-slate-200");
        var fill = el("div", "h-full rounded-full bg-linear-to-r from-emerald-400 to-orange-400");
        fill.style.width = percent.toFixed(0) + "%";
        track.appendChild(fill);
        wrap.appendChild(track);
        wrap.appendChild(el("span", "text-[10px] font-semibold tabular-nums text-slate-500", percent.toFixed(0) + "%"));
        return wrap;
    }

    function createEventRow(event) {
        var row = document.createElement("tr");
        row.className = "transition-colors duration-150 hover:bg-slate-50/70";
        row.setAttribute("data-event-id", event.event_id || "");
        var thresholds = state.thresholds || (state.analytics && state.analytics.thresholds) || null;

        if (isOperator()) {
            var selectCell = el("td", "px-3 py-2 align-middle");
            var checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.className = "h-4 w-4 cursor-pointer rounded border-slate-300 bg-white accent-emerald-500 focus:ring-2 focus:ring-emerald-400/40";
            checkbox.setAttribute("aria-label", "Seleccionar Evento " + shortId(event.event_id));
            checkbox.checked = state.selected.has(event.event_id);
            row.classList.toggle("bg-emerald-500/5", checkbox.checked);
            $(checkbox).on("change", function () {
                if (checkbox.checked) {
                    state.selected.set(event.event_id, event);
                } else {
                    state.selected.delete(event.event_id);
                }
                row.classList.toggle("bg-emerald-500/5", checkbox.checked);
                updateSelectionUi();
            });
            selectCell.appendChild(checkbox);
            row.appendChild(selectCell);
        }

        var imageCell = el("td", "hidden px-2 py-2 align-middle md:table-cell");
            var imageUrl = resolveEventImageUrl(event);
            if (imageUrl) {
                var thumb = document.createElement("button");
                thumb.type = "button";
                thumb.className = "group/thumb relative flex h-10 w-14 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white/90 transition-colors duration-200 hover:border-orange-400/50 focus-visible:ring-2 focus-visible:ring-orange-400/60";
                thumb.setAttribute("aria-label", "Ver imagen del Evento " + shortId(event.event_id));
                var img = document.createElement("img");
                img.className = "h-full w-full object-cover";
                img.loading = "lazy";
                img.decoding = "async";
                img.alt = "Miniatura del Evento " + shortId(event.event_id);
                img.src = imageUrl;
                $(img).on("error", function () {
                    $(img).remove();
                    if (!thumb.querySelector(".thumb-fallback")) {
                        thumb.appendChild(createThumbFallback());
                    }
                });
                thumb.appendChild(img);
                $(thumb).on("click", function () {
                    openLightbox(event);
                });
                imageCell.appendChild(thumb);
            } else {
                imageCell.appendChild(createThumbFallback());
            }
            row.appendChild(imageCell);

        var idCell = el("td", "px-3 py-2 align-middle");
        var idWrap = el("div", "flex flex-col");
        var idSpan = el("span", "font-mono text-[11px] font-semibold text-slate-600", shortId(event.event_id));
        idSpan.title = event.event_id || "";
        idWrap.appendChild(idSpan);
        if (event.crop) {
            idWrap.appendChild(el("span", "text-[10px] text-slate-400", event.crop));
        }
        idCell.appendChild(idWrap);
        row.appendChild(idCell);

        var timeCell = el("td", "px-3 py-2 align-middle");
        var timeWrap = el("div", "flex flex-col");
        timeWrap.appendChild(el("span", "whitespace-nowrap text-xs text-slate-800", formatDateTime(event.occurred_at)));
        var timeSub = el("span", "mt-0.5 flex items-center gap-1 text-[10px] text-slate-500");
        timeSub.appendChild(el("span", "whitespace-nowrap", formatRelative(event.occurred_at)));
        if (event.clock_suspect) {
            var clockWarn = el("span", "inline-flex items-center gap-0.5 rounded bg-orange-500/10 px-1 py-0.5 text-[9px] font-bold text-orange-700");
            clockWarn.title = "Reloj sospechoso: el Evento no se usa para el estado agregado";
            clockWarn.appendChild(icon("clock", "h-2.5 w-2.5"));
            clockWarn.appendChild(el("span", "", "reloj"));
            timeSub.appendChild(clockWarn);
        }
        timeWrap.appendChild(timeSub);
        timeCell.appendChild(timeWrap);
        row.appendChild(timeCell);

        var statusCell = el("td", "px-3 py-2 align-middle");
        statusCell.appendChild(statusBadge(event.status));
        row.appendChild(statusCell);

        var stageCell = el("td", "hidden px-3 py-2 align-middle sm:table-cell");
        if (event.classification) {
            stageCell.appendChild(stageBadge(event.classification));
        } else {
            stageCell.appendChild(el("span", "text-xs text-slate-500", "—"));
        }
        row.appendChild(stageCell);

        var temperatureCell = el("td", "px-3 py-2 align-middle");
        temperatureCell.appendChild(measureCell(event.temperature_c, thresholds ? thresholds.temperature_c : null, " °C"));
        row.appendChild(temperatureCell);

        var humidityCell = el("td", "px-3 py-2 align-middle");
        humidityCell.appendChild(measureCell(event.humidity_rh, thresholds ? thresholds.humidity_rh : null, " %"));
        row.appendChild(humidityCell);

        var confidenceCell = el("td", "hidden px-3 py-2 align-middle lg:table-cell");
        confidenceCell.appendChild(confidenceBar(event.confidence));
        row.appendChild(confidenceCell);

        if (isOperator()) {
            var actionsCell = el("td", "px-3 py-2 align-middle");
            var actions = el("div", "flex items-center justify-end gap-1");
            var viewButton = iconButton("eye", "Ver imagen del Evento " + shortId(event.event_id), "hover:border-orange-400/50 hover:text-orange-600", function () {
                openLightbox(event);
            });
            if (!resolveEventImageUrl(event)) {
                viewButton.disabled = true;
                viewButton.classList.add("cursor-not-allowed", "opacity-40");
                viewButton.title = "Este Evento no tiene imagen disponible";
            }
            var deleteButton = iconButton("trash", "Eliminar Evento " + shortId(event.event_id), "hover:border-rose-400/50 hover:text-rose-600", function () {
                openDeleteModal([event], "single");
            });
            actions.appendChild(viewButton);
            actions.appendChild(deleteButton);
            actionsCell.appendChild(actions);
            row.appendChild(actionsCell);
        }
        return row;
    }

    function renderEventsHeader() {
        var row = document.createElement("tr");
        function headerCell(text, className) {
            var cell = el("th", "px-3 py-2.5 text-left font-semibold " + (className || ""), text);
            row.appendChild(cell);
            return cell;
        }
        if (isOperator()) {
            var checkCell = el("th", "px-3 py-2.5");
            var selectAll = document.createElement("input");
            selectAll.type = "checkbox";
            selectAll.className = "h-4 w-4 cursor-pointer rounded border-slate-300 bg-white accent-emerald-500 focus:ring-2 focus:ring-emerald-400/40";
            selectAll.setAttribute("aria-label", "Seleccionar todos los Eventos de esta página");
            $(selectAll).on("change", onSelectAllChange);
            checkCell.appendChild(selectAll);
            row.appendChild(checkCell);
            headerCell("Imagen", "hidden md:table-cell");
        }
        headerCell("Evento");
        headerCell("Ocurrido");
        headerCell("Estado");
        headerCell("Etapa", "hidden sm:table-cell");
        headerCell("Temp.");
        headerCell("Humedad");
        headerCell("Confianza", "hidden lg:table-cell");
        if (isOperator()) {
            headerCell("Acciones", "text-right");
        }
        clearEl(ui.eventsThead);
        ui.eventsThead.append(row);
    }

    function onSelectAllChange(event) {
        var checked = event.target.checked;
        state.events.items.forEach(function (item) {
            if (checked) {
                state.selected.set(item.event_id, item);
            } else {
                state.selected.delete(item.event_id);
            }
        });
        syncSelectionCheckboxes();
        updateSelectionUi();
    }

    function syncSelectionCheckboxes() {
        ui.eventsTbody.children("tr").each(function () {
            var row = this;
            var eventId = row.getAttribute("data-event-id");
            var checkbox = row.querySelector('input[type="checkbox"]');
            if (!checkbox) {
                return;
            }
            var checked = state.selected.has(eventId);
            checkbox.checked = checked;
            row.classList.toggle("bg-emerald-500/5", checked);
        });
    }

    function updateSelectionUi() {
        var count = state.selected.size;
        setText(ui.eventsBulkCount, String(count));
        setHidden(ui.eventsBulkBar, !(isOperator() && count > 0));
        ui.eventsBulkDelete.prop("disabled", count === 0);
        ui.eventsBulkClear.prop("disabled", count === 0);
        var items = state.events.items;
        var allSelected = items.length > 0 && items.every(function (item) {
            return state.selected.has(item.event_id);
        });
        var selectAll = ui.eventsThead.find('input[type="checkbox"]').get(0);
        if (selectAll) {
            selectAll.checked = allSelected;
            selectAll.indeterminate = count > 0 && !allSelected;
        }
    }

    function clearSelection() {
        state.selected.clear();
        syncSelectionCheckboxes();
        updateSelectionUi();
    }

    function renderPagination() {
        var events = state.events;
        if (!events.items.length) {
            setText(ui.eventsPageInfo, "Sin Eventos");
            ui.eventsPrev.prop("disabled", true);
            ui.eventsNext.prop("disabled", true);
            return;
        }
        var from = events.offset + 1;
        var to = Math.min(events.offset + events.items.length, events.total);
        setText(ui.eventsPageInfo, "Mostrando " + formatInteger(from) + "–" + formatInteger(to) + " de " + formatInteger(events.total));
        ui.eventsPrev.prop("disabled", events.offset <= 0 || events.loading);
        var hasMore = events.offset + events.limit < events.total;
        ui.eventsNext.prop("disabled", !hasMore || events.loading);
    }

    function applyEventsView() {
        var cards = state.eventsView === "cards";
        ui.eventsViewCards
            .attr("aria-pressed", cards ? "true" : "false")
            .toggleClass("bg-white text-emerald-700 shadow-sm", cards)
            .toggleClass("text-slate-500", !cards);
        ui.eventsViewTable
            .attr("aria-pressed", cards ? "false" : "true")
            .toggleClass("bg-white text-emerald-700 shadow-sm", !cards)
            .toggleClass("text-slate-500", cards);
        if (!state.events.items.length) {
            return;
        }
        setHidden(ui.eventsTableWrap, cards);
        setHidden(ui.eventsCards, !cards);
    }

    function setEventsView(view) {
        var next = view === "table" ? "table" : "cards";
        if (state.eventsView === next) {
            return;
        }
        state.eventsView = next;
        saveEventsViewPref(next);
        applyEventsView();
    }

    function openLatestCapture() {
        if (state.latestEvent) {
            openLightbox(state.latestEvent);
        }
    }

    function focusEventsLog() {
        var target = document.getElementById("events-total");
        if (target && typeof target.scrollIntoView === "function") {
            target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    }

    function createEventCard(event) {
        var thresholds = state.thresholds || (state.analytics && state.analytics.thresholds) || null;
        var card = el("article", "group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-400/60 hover:shadow-md");
        var media = document.createElement("button");
        media.type = "button";
        media.className = "relative block aspect-[4/3] w-full overflow-hidden bg-slate-100 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60";
        var imageUrl = resolveEventImageUrl(event);
        if (imageUrl) {
            var img = document.createElement("img");
            img.className = "h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]";
            img.loading = "lazy";
            img.decoding = "async";
            img.alt = "Captura del Evento " + shortId(event.event_id);
            img.src = imageUrl;
            $(img).on("error", function () {
                $(img).remove();
                if (!media.querySelector(".thumb-fallback")) {
                    media.insertBefore(createThumbFallback(), media.firstChild);
                }
            });
            media.appendChild(img);
            media.setAttribute("aria-label", "Ampliar imagen del Evento " + shortId(event.event_id));
            $(media).on("click", function () {
                openLightbox(event);
            });
        } else {
            media.appendChild(createThumbFallback());
            media.disabled = true;
            media.setAttribute("aria-label", "Evento sin imagen disponible " + shortId(event.event_id));
        }
        var badges = el("div", "pointer-events-none absolute inset-x-2 top-2 flex items-start justify-between gap-1");
        badges.appendChild(statusBadge(event.status));
        if (event.classification) {
            badges.appendChild(stageBadge(event.classification));
        }
        media.appendChild(badges);
        var timeBar = el("div", "pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-slate-900/75 to-transparent px-2.5 pb-1.5 pt-6 text-[10px] font-medium text-white");
        timeBar.textContent = formatDateTime(event.occurred_at);
        media.appendChild(timeBar);
        card.appendChild(media);

        var body = el("div", "flex flex-1 flex-col gap-2 p-3");
        var head = el("div", "flex items-start justify-between gap-2");
        var identity = el("div", "min-w-0");
        var idLine = el("p", "truncate font-mono text-[11px] font-semibold text-slate-700", shortId(event.event_id));
        idLine.title = event.event_id || "";
        identity.appendChild(idLine);
        identity.appendChild(el("p", "mt-0.5 text-[10px] text-slate-400", (event.crop || "Cultivo") + " · " + formatRelative(event.occurred_at)));
        head.appendChild(identity);
        body.appendChild(head);
        var measures = el("div", "grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1.5");
        measures.appendChild(measureCell(event.temperature_c, thresholds ? thresholds.temperature_c : null, " °C"));
        measures.appendChild(measureCell(event.humidity_rh, thresholds ? thresholds.humidity_rh : null, " %"));
        body.appendChild(measures);
        var footer = el("div", "mt-auto flex items-center justify-between gap-2 pt-0.5");
        footer.appendChild(confidenceBar(event.confidence));
        var actions = el("div", "flex items-center gap-1");
        var viewBtn = iconButton("eye", "Ver imagen del Evento " + shortId(event.event_id), "hover:border-orange-400/50 hover:text-orange-600", function () {
            openLightbox(event);
        });
        if (!imageUrl) {
            viewBtn.disabled = true;
            viewBtn.classList.add("cursor-not-allowed", "opacity-40");
        }
        actions.appendChild(viewBtn);
        if (isOperator()) {
            actions.appendChild(iconButton("trash", "Eliminar Evento " + shortId(event.event_id), "hover:border-rose-400/50 hover:text-rose-600", function () {
                openDeleteModal([event], "single");
            }));
        }
        footer.appendChild(actions);
        body.appendChild(footer);
        card.appendChild(body);
        return card;
    }

    function renderCards() {
        clearEl(ui.eventsCards);
        var fragment = document.createDocumentFragment();
        state.events.items.forEach(function (event) {
            fragment.appendChild(createEventCard(event));
        });
        ui.eventsCards.append(fragment);
    }

    function renderLatestCapture() {
        if (state.events.offset !== 0 && state.latestEvent) {
            return;
        }
        setHidden(ui.latestCaptureLoading, true);
        var items = state.events.items || [];
        var latest = items.find(function (event) {
            return Boolean(resolveEventImageUrl(event));
        }) || items[0] || null;
        state.latestEvent = latest;
        if (!latest) {
            setHidden(ui.latestCaptureImg, true);
            setHidden(ui.latestCaptureEmpty, false);
            setHidden(ui.latestCaptureOpen, true);
            setHidden(ui.latestCaptureDelete, true);
            ui.latestCaptureOpenSecondary.prop("disabled", true).addClass("cursor-not-allowed opacity-50");
            setText(ui.latestCaptureStage, "Sin capturas");
            setText(ui.latestCaptureTime, "No hay Eventos de monitoreo en el rango seleccionado.");
            setText(ui.latestCaptureTemp, "—");
            setText(ui.latestCaptureHumidity, "—");
            setText(ui.latestCaptureConfidence, "—");
            setText(ui.latestCaptureId, "—");
            ui.latestCaptureStatus.attr("class", "shrink-0 rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600").text("Sin datos");
            return;
        }
        var imageUrl = resolveEventImageUrl(latest);
        ui.latestCaptureImg.off(".latestCapture");
        if (imageUrl) {
            if (ui.latestCaptureImg.attr("src") !== imageUrl) {
                ui.latestCaptureImg.attr("src", imageUrl);
            }
            setHidden(ui.latestCaptureImg, false);
            setHidden(ui.latestCaptureEmpty, true);
            setHidden(ui.latestCaptureOpen, false);
            ui.latestCaptureOpenSecondary.prop("disabled", false).removeClass("cursor-not-allowed opacity-50");
            ui.latestCaptureImg.on("error.latestCapture", function () {
                setHidden(ui.latestCaptureImg, true);
                setHidden(ui.latestCaptureEmpty, false);
                setHidden(ui.latestCaptureOpen, true);
                ui.latestCaptureOpenSecondary.prop("disabled", true).addClass("cursor-not-allowed opacity-50");
            });
        } else {
            ui.latestCaptureImg.attr("src", "");
            setHidden(ui.latestCaptureImg, true);
            setHidden(ui.latestCaptureEmpty, false);
            setHidden(ui.latestCaptureOpen, true);
            ui.latestCaptureOpenSecondary.prop("disabled", true).addClass("cursor-not-allowed opacity-50");
        }
        var stageText = latest.classification
            ? stageLongLabel(latest.classification)
            : (STATUS_LABELS[latest.status] || "Sin clasificar");
        setText(ui.latestCaptureStage, stageText);
        setText(ui.latestCaptureTime, formatDateTime(latest.occurred_at) + " · " + formatRelative(latest.occurred_at));
        setText(ui.latestCaptureTemp, latest.temperature_c === null || latest.temperature_c === undefined ? "—" : formatNumber(latest.temperature_c, 1) + " °C");
        setText(ui.latestCaptureHumidity, latest.humidity_rh === null || latest.humidity_rh === undefined ? "—" : formatNumber(latest.humidity_rh, 1) + " %");
        setText(ui.latestCaptureConfidence, latest.confidence === null || latest.confidence === undefined ? "—" : Math.round(latest.confidence * 100) + " %");
        setText(ui.latestCaptureId, latest.event_id || "—");
        var statusNode = statusBadge(latest.status);
        ui.latestCaptureStatus.attr("class", "shrink-0 " + statusNode.className).text(statusNode.textContent);
        setHidden(ui.latestCaptureDelete, !isOperator());
    }

    function renderEvents() {
        updateEventsModeBadge();
        var events = state.events;
        var filtersActive = !!(state.filters.status || state.filters.classification);
        if (events.total > 0) {
            setText(ui.eventsTotal, formatInteger(events.total) + " Eventos" + (filtersActive ? " con filtros aplicados" : " en el rango"));
        } else {
            setText(ui.eventsTotal, filtersActive ? "Sin resultados para los filtros" : "Sin Eventos en el rango");
        }
        setHidden(ui.eventsLoading, true);
        if (!events.items.length) {
            setHidden(ui.eventsTableWrap, true);
            setHidden(ui.eventsCards, true);
            setHidden(ui.eventsEmpty, false);
            setHidden(ui.eventsPagination, true);
            setText(
                ui.eventsEmptyDetail,
                filtersActive
                    ? "No hay Eventos que coincidan con los filtros de estado o etapa."
                    : "Todavía no hay Eventos de monitoreo registrados en el rango seleccionado."
            );
            renderEventsHeader();
            renderLatestCapture();
            updateSelectionUi();
            return;
        }
        setHidden(ui.eventsEmpty, true);
        setHidden(ui.eventsPagination, false);
        renderEventsHeader();
        var fragment = document.createDocumentFragment();
        events.items.forEach(function (event) {
            fragment.appendChild(createEventRow(event));
        });
        ui.eventsTbody.empty();
        ui.eventsTbody.append(fragment);
        renderCards();
        applyEventsView();
        renderLatestCapture();
        renderPagination();
        updateSelectionUi();
    }

    // =====================================================================
    // 8. Filtros, rangos y actualización automática
    // =====================================================================

    function applyPreset(preset) {
        if (!PRESETS[preset]) {
            return;
        }
        state.range.preset = preset;
        state.range.customFrom = null;
        state.range.customTo = null;
        syncFilterInputs();
        if (state.view === "source" && state.selectedSourceId) {
            loadSource({ silent: false });
        } else if (state.view === "overview") {
            loadOverview({ silent: false });
        }
    }

    function applyCustomRange() {
        var from = parseDate(ui.rangeFrom.val());
        var to = parseDate(ui.rangeTo.val());
        if (!from || !to) {
            toast("error", "Rango inválido", "Selecciona una fecha y hora de inicio y de fin válidas.");
            return;
        }
        if (from.getTime() >= to.getTime()) {
            toast("error", "Rango inválido", "La fecha de inicio debe ser anterior a la fecha de fin.");
            return;
        }
        var spanDays = (to.getTime() - from.getTime()) / 86400000;
        if (spanDays > RANGE_MAX_DAYS) {
            toast("error", "Rango demasiado amplio", "El rango máximo aceptado es de 366 días.");
            return;
        }
        state.range.preset = "custom";
        state.range.customFrom = from;
        state.range.customTo = to;
        syncFilterInputs();
        if (state.view === "source" && state.selectedSourceId) {
            loadSource({ silent: false });
        } else if (state.view === "overview") {
            loadOverview({ silent: false });
        }
    }

    function handleBucketChange() {
        state.range.bucket = ui.bucketSelect.val() || "auto";
        if (state.view === "source" && state.selectedSourceId) {
            loadSource({ silent: false });
        }
    }

    function handleEventFilterChange() {
        state.filters.status = ui.filterStatus.val() || "";
        state.filters.classification = ui.filterClassification.val() || "";
        state.events.offset = 0;
        clearSelection();
        if (state.selectedSourceId) {
            loadEventsOnly();
        }
    }

    function clearEventFilters() {
        state.filters.status = "";
        state.filters.classification = "";
        state.events.offset = 0;
        ui.filterStatus.val("");
        ui.filterClassification.val("");
        clearSelection();
        if (state.selectedSourceId) {
            loadEventsOnly();
        }
    }

    function changePage(direction) {
        var nextOffset = state.events.offset + direction * state.events.limit;
        if (nextOffset < 0) {
            nextOffset = 0;
        }
        state.events.offset = nextOffset;
        clearSelection();
        loadEventsOnly();
    }

    function manualRefreshSource() {
        if (!state.selectedSourceId) {
            return;
        }
        loadSource({ silent: false });
        loadOverview({ silent: true });
    }

    function toggleAutoRefresh() {
        state.autoRefresh = !state.autoRefresh;
        saveAutoRefreshPref(state.autoRefresh);
        applyAutoRefreshUi();
        if (state.autoRefresh) {
            startAutoRefreshTimer();
            toast("info", "Modo en vivo activado", "Los datos se actualizarán cada 20 segundos mientras la pestaña esté visible.", { duration: 3500 });
            if (state.view === "source" && state.selectedSourceId) {
                loadSource({ silent: true });
            } else if (state.view === "overview") {
                loadOverview({ silent: true });
            }
        } else {
            stopAutoRefreshTimer();
            toast("info", "Modo en vivo desactivado", "Puedes actualizar manualmente cuando lo necesites.", { duration: 3000 });
        }
    }

    function startAutoRefreshTimer() {
        stopAutoRefreshTimer();
        if (!state.autoRefresh) {
            return;
        }
        state.autoRefreshTimer = window.setInterval(autoRefreshTick, AUTO_REFRESH_MS);
    }

    function stopAutoRefreshTimer() {
        if (state.autoRefreshTimer) {
            window.clearInterval(state.autoRefreshTimer);
            state.autoRefreshTimer = null;
        }
    }

    function autoRefreshTick() {
        if (!state.autoRefresh || document.hidden || state.modal) {
            return;
        }
        if (state.view === "source" && state.selectedSourceId) {
            if (state.sourceLoading) {
                return;
            }
            loadSource({ silent: true });
        } else if (state.view === "overview") {
            if (state.overviewLoading) {
                return;
            }
            loadOverview({ silent: true });
        }
    }

    function handleVisibilityChange() {
        if (document.hidden) {
            return;
        }
        if (!state.autoRefresh || state.view === "login" || state.modal) {
            return;
        }
        if (state.sourceLoading || state.overviewLoading) {
            return;
        }
        retryCurrentView({ silent: true });
    }

    // =====================================================================
    // 9. Eliminación de Eventos
    // =====================================================================

    function summaryRow(label, value, valueClass) {
        var row = el("div", "flex items-start justify-between gap-3 border-b border-slate-200/80 py-1.5 last:border-0");
        row.appendChild(el("span", "shrink-0 text-[10px] font-bold uppercase tracking-wide text-slate-500", label));
        row.appendChild(el("span", "min-w-0 break-words text-right text-xs font-semibold " + (valueClass || "text-slate-800"), value));
        return row;
    }

    function buildDeleteSummary(events, mode) {
        clearEl(ui.deleteSummary);
        if (mode === "single") {
            var event = events[0];
            var box = el("div", "rounded-xl border border-slate-200 bg-slate-100/70 p-3");
            box.appendChild(summaryRow("Fuente", sourceNameForCurrent()));
            box.appendChild(summaryRow("Evento", shortId(event.event_id), "font-mono text-slate-800"));
            box.appendChild(summaryRow("Ocurrido", formatDateTime(event.occurred_at)));
            box.appendChild(summaryRow("Estado", statusLabel(event.status)));
            box.appendChild(summaryRow("Etapa", event.classification ? stageLongLabel(event.classification) : "Sin clasificar"));
            box.appendChild(summaryRow("Temperatura", event.temperature_c !== null && event.temperature_c !== undefined ? formatNumber(event.temperature_c, 1) + " °C" : "—"));
            box.appendChild(summaryRow("Humedad", event.humidity_rh !== null && event.humidity_rh !== undefined ? formatNumber(event.humidity_rh, 1) + " %" : "—"));
            ui.deleteSummary.append(box);
            return;
        }
        var bulkBox = el("div", "rounded-xl border border-slate-200 bg-slate-100/70 p-3");
        bulkBox.appendChild(el("p", "text-xs font-semibold text-slate-800", "Se eliminarán " + events.length + (events.length === 1 ? " Evento" : " Eventos") + ":"));
        var list = el("ul", "mt-2 space-y-1");
        events.slice(0, 6).forEach(function (item) {
            var row = el("li", "flex items-center justify-between gap-2 text-[11px] text-slate-500");
            row.appendChild(el("span", "font-mono text-slate-600", shortId(item.event_id)));
            row.appendChild(el("span", "shrink-0", formatDateTime(item.occurred_at)));
            list.appendChild(row);
        });
        if (events.length > 6) {
            list.appendChild(el("li", "text-[11px] text-slate-500", "y " + (events.length - 6) + " más…"));
        }
        bulkBox.appendChild(list);
        ui.deleteSummary.append(bulkBox);
        ui.deleteSummary.append(
            el("p", "mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[10px] leading-relaxed text-rose-800", "La eliminación es permanente e incluye imagen, análisis, historial y alertas vinculadas.")
        );
    }

    function prepareDeleteImage(event) {
        ui.deleteImage.off(".chromatDeleteImage");
        ui.deleteImage.addClass("hidden").removeAttr("src");
        setHidden(ui.deleteImageFallback, true);
        setHidden(ui.deleteImageLoading, false);
        var url = resolveEventImageUrl(event);
        if (!url) {
            setHidden(ui.deleteImageLoading, true);
            setHidden(ui.deleteImageFallback, false);
            return;
        }
        ui.deleteImage
            .attr("alt", "Vista previa del Evento " + shortId(event.event_id))
            .on("load.chromatDeleteImage", function () {
                setHidden(ui.deleteImageLoading, true);
                ui.deleteImage.removeClass("hidden");
            })
            .on("error.chromatDeleteImage", function () {
                setHidden(ui.deleteImageLoading, true);
                setHidden(ui.deleteImageFallback, false);
            })
            .attr("src", url);
    }

    function openDeleteModal(events, mode) {
        if (!isOperator()) {
            toast("warning", "Acción no permitida", "El rol Productor es de solo lectura.");
            return;
        }
        if (!events || !events.length || state.modal) {
            return;
        }
        var normalizedMode = mode === "bulk" ? "bulk" : "single";
        state.pendingDelete = {
            mode: normalizedMode,
            events: events.slice(0, BULK_DELETE_LIMIT),
            submitting: false
        };
        var isBulk = normalizedMode === "bulk";
        setText(ui.deleteTitle, isBulk ? "Eliminar " + events.length + " Eventos" : "Eliminar Evento");
        setText(
            ui.deleteDesc,
            isBulk
                ? "Se eliminarán permanentemente los Eventos seleccionados y sus datos derivados. Esta acción no se puede deshacer."
                : "Se eliminará permanentemente el Evento, su imagen y sus datos derivados. Esta acción no se puede deshacer."
        );
        setText(ui.deleteConfirmLabel, isBulk ? "Eliminar " + events.length + " Eventos" : "Eliminar Evento");
        buildDeleteSummary(events, normalizedMode);
        ui.deleteReason.val("");
        updateDeleteCounter();
        setDeleteError("");
        setDeleteBusy(false);
        if (isBulk) {
            setHidden(ui.deleteImageWrap, true);
        } else {
            setHidden(ui.deleteImageWrap, false);
            prepareDeleteImage(events[0]);
        }
        openModal(ui.modalDelete);
        window.setTimeout(function () {
            ui.deleteCancel.trigger("focus");
        }, 30);
    }

    function closeDeleteModal() {
        if (state.pendingDelete && state.pendingDelete.submitting) {
            return;
        }
        state.pendingDelete = null;
        closeModal(ui.modalDelete);
    }

    function updateDeleteCounter() {
        var value = String(ui.deleteReason.val() || "");
        setText(ui.deleteCounter, value.length + "/" + MAX_REASON_LENGTH);
    }

    function setDeleteError(message) {
        setText(ui.deleteError, message || "");
        setHidden(ui.deleteError, !message);
    }

    function setDeleteBusy(busy) {
        ui.deleteConfirm.prop("disabled", !!busy);
        ui.deleteCancel.prop("disabled", !!busy);
        ui.deleteClose.prop("disabled", !!busy);
        ui.deleteReason.prop("disabled", !!busy);
        setHidden(ui.deleteConfirmSpinner, !busy);
        ui.modalDelete.attr("aria-busy", busy ? "true" : "false");
    }

    function readDeleteReason() {
        var reason = String(ui.deleteReason.val() || "").trim();
        if (reason.length > MAX_REASON_LENGTH) {
            reason = reason.slice(0, MAX_REASON_LENGTH);
        }
        return reason || null;
    }

    function skippedReasonText(skipped) {
        var labels = [];
        skipped.forEach(function (item) {
            var reason = item && item.reason ? String(item.reason) : "";
            var label = reason === "not_found" ? "no encontrado" : reason === "event_busy" ? "en proceso" : reason === "invalid_id" ? "identificador inválido" : reason || "omitido";
            if (labels.indexOf(label) === -1) {
                labels.push(label);
            }
        });
        return labels.join(", ");
    }

    function finishDeleteSuccess(info) {
        var pending = state.pendingDelete;
        var wasBulk = pending && pending.mode === "bulk";
        if (pending) {
            pending.events.forEach(function (item) {
                state.selected.delete(item.event_id);
            });
        }
        state.pendingDelete = null;
        setDeleteBusy(false);
        closeModal(ui.modalDelete);
        if (wasBulk) {
            var skipped = info.skipped || [];
            if (skipped.length) {
                toast(
                    "warning",
                    "Eliminación parcial",
                    (info.deleted || 0) + " Eventos eliminados · " + skipped.length + " omitidos (" + skippedReasonText(skipped) + ").",
                    { duration: 9000 }
                );
            } else {
                toast("success", "Eventos eliminados", (info.deleted || 0) + (info.deleted === 1 ? " Evento eliminado." : " Eventos eliminados."));
            }
        } else {
            toast("success", "Evento eliminado", "El Evento y sus datos derivados se eliminaron permanentemente.");
        }
        refreshAfterMutation();
    }

    async function confirmDelete() {
        var pending = state.pendingDelete;
        if (!pending || pending.submitting) {
            return;
        }
        var sourceId = state.selectedSourceId;
        if (!sourceId) {
            setDeleteError("No hay una Fuente de monitoreo seleccionada.");
            return;
        }
        var reason = readDeleteReason();
        pending.submitting = true;
        setDeleteBusy(true);
        setDeleteError("");
        try {
            if (pending.mode === "single") {
                var result = await api.deleteEvent(sourceId, pending.events[0].event_id, reason, state.role);
                finishDeleteSuccess({ deleted: 1, skipped: [], result: result });
            } else {
                var ids = pending.events.map(function (item) {
                    return item.event_id;
                });
                var bulkResult = await api.bulkDeleteEvents(sourceId, ids, reason, state.role);
                var deleted = bulkResult && Array.isArray(bulkResult.deleted) ? bulkResult.deleted.length : 0;
                var skipped = bulkResult && Array.isArray(bulkResult.skipped) ? bulkResult.skipped : [];
                finishDeleteSuccess({ deleted: deleted, skipped: skipped, result: bulkResult });
            }
        } catch (err) {
            if (pending) {
                pending.submitting = false;
            }
            setDeleteBusy(false);
            if (err && (err.status === 401 || err.status === 403)) {
                return;
            }
            if (err && err.status === 409) {
                setDeleteError(err.message);
                return;
            }
            if (err && err.status === 404) {
                setDeleteError("El Evento ya no existe. Se actualizarán los datos de la Fuente.");
                state.pendingDelete = null;
                closeModal(ui.modalDelete);
                refreshAfterMutation();
                return;
            }
            setDeleteError(err && err.message ? err.message : "No se pudo eliminar el Evento.");
            if (err && (err.status === 503 || err.status === 429 || err.network)) {
                handleApiError(err, { retry: function () {} });
            }
        }
    }

    function refreshAfterMutation() {
        if (state.view === "source" && state.selectedSourceId) {
            loadSource({ silent: true });
        }
        loadOverview({ silent: true });
    }

    // ---------- Visor de imagen ----------

    function openLightbox(event) {
        var url = resolveEventImageUrl(event);
        if (!url) {
            toast("warning", "Sin imagen", "Este Evento no tiene imagen disponible.");
            return;
        }
        if (state.modal) {
            return;
        }
        ui.lightboxImg.off(".chromatLightbox").addClass("hidden").attr("src", "");
        setHidden(ui.lightboxFallback, true);
        ui.lightboxImg
            .off(".chromatLightbox")
            .on("load.chromatLightbox", function () {
                ui.lightboxImg.removeClass("hidden");
                setHidden(ui.lightboxFallback, true);
            })
            .on("error.chromatLightbox", function () {
                ui.lightboxImg.addClass("hidden");
                setHidden(ui.lightboxFallback, false);
            })
            .attr("alt", "Imagen del Evento " + shortId(event.event_id))
            .attr("src", url);
        setText(ui.lightboxTitle, "Evento " + shortId(event.event_id));
        var captionParts = [formatDateTime(event.occurred_at), statusLabel(event.status)];
        if (event.classification) {
            captionParts.push(stageLongLabel(event.classification));
        }
        setText(ui.lightboxCaption, captionParts.join(" · "));
        openModal(ui.modalLightbox);
        window.setTimeout(function () {
            ui.lightboxClose.trigger("focus");
        }, 30);
    }

    // =====================================================================
    // 10. Modales genéricos (foco, Esc, backdrop)
    // =====================================================================

    function openModal(modal) {
        var node = $el(modal);
        if (!node.length) {
            return;
        }
        state.lastFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
        setHidden(node, false);
        state.modal = node[0];
        $("body").addClass("overflow-hidden");
    }

    function closeModal(modal, restoreFocus) {
        var node = $el(modal);
        if (!node.length) {
            return;
        }
        setHidden(node, true);
        if (state.modal === node[0]) {
            state.modal = null;
        }
        $("body").removeClass("overflow-hidden");
        var focusTarget = state.lastFocus;
        state.lastFocus = null;
        if (restoreFocus !== false && focusTarget && typeof focusTarget.focus === "function" && document.contains(focusTarget)) {
            try {
                focusTarget.focus();
            } catch (err) {
                // El elemento pudo desaparecer tras una recarga de datos.
            }
        }
    }

    function forceCloseModal(modal) {
        closeModal(modal, false);
    }

    function getFocusable(container) {
        var selector = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
        return $el(container).find(selector).filter(":visible").toArray();
    }

    function trapFocus(event) {
        if (!state.modal) {
            return;
        }
        var focusable = getFocusable(state.modal);
        if (!focusable.length) {
            event.preventDefault();
            return;
        }
        var first = focusable[0];
        var last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    function onDocumentKeydown(event) {
        if (event.key === "Tab") {
            trapFocus(event);
            return;
        }
        if (event.key !== "Escape" || !state.modal) {
            return;
        }
        if (state.modal === ui.modalDelete[0]) {
            if (state.pendingDelete && state.pendingDelete.submitting) {
                return;
            }
            closeDeleteModal();
        } else if (state.modal === ui.modalLightbox[0]) {
            closeModal(ui.modalLightbox);
        }
    }

    // =====================================================================
    // 11. Notificaciones y aviso de servicio
    // =====================================================================

    function toast(type, title, message, options) {
        options = options || {};
        var style = TOAST_STYLES[type] || TOAST_STYLES.info;
        var node = el("div", "toast-in pointer-events-auto relative flex items-start gap-2.5 overflow-hidden rounded-xl border px-3.5 py-3 shadow-2xl backdrop-blur-xl " + style.wrap);
        node.setAttribute("role", type === "error" ? "alert" : "status");
        var iconWrap = el("span", "mt-0.5 shrink-0 " + style.iconTone);
        iconWrap.appendChild(icon(style.icon, "h-4 w-4"));
        node.appendChild(iconWrap);
        var body = el("div", "min-w-0 flex-1");
        if (title) {
            body.appendChild(el("p", "text-xs font-bold " + style.title, title));
        }
        if (message) {
            body.appendChild(el("p", "mt-0.5 text-[11px] leading-relaxed text-slate-600", message));
        }
        node.appendChild(body);
        var closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.className = "shrink-0 rounded-md p-1 text-slate-500 transition-colors duration-200 hover:text-slate-900";
        closeButton.setAttribute("aria-label", "Cerrar notificación");
        closeButton.appendChild(icon("x", "h-3.5 w-3.5"));
        node.appendChild(closeButton);
        node.appendChild(el("span", "absolute bottom-0 left-0 h-0.5 w-full opacity-40 " + style.bar));
        var duration = typeof options.duration === "number" ? options.duration : type === "error" ? 8000 : 5000;
        var dismissed = false;
        function dismiss() {
            if (dismissed) {
                return;
            }
            dismissed = true;
            window.setTimeout(function () {
                $(node).fadeOut(180, function () {
                    $(node).remove();
                });
            }, 0);
        }
        var timer = window.setTimeout(dismiss, duration);
        $(closeButton).on("click", function () {
            window.clearTimeout(timer);
            dismiss();
        });
        ui.toastRegion.append(node);
        var children = ui.toastRegion.children();
        if (children.length > 4) {
            $(children[0]).remove();
        }
    }

    function updateServiceBannerDetail() {
        setText(ui.serviceBannerDetail, "Reintento automático en " + state.bannerSeconds + " s. También puedes reintentar ahora.");
    }

    function triggerServiceBannerRetry() {
        var retry = state.bannerRetry;
        state.bannerRetry = null;
        if (typeof retry === "function") {
            retry();
        } else {
            retryCurrentView();
        }
    }

    function hideServiceBanner() {
        if (state.bannerTimer) {
            window.clearInterval(state.bannerTimer);
            state.bannerTimer = null;
        }
        setHidden(ui.serviceBanner, true);
        state.bannerRetry = null;
    }

    function showServiceBanner(message, seconds, retry) {
        hideServiceBanner();
        state.bannerRetry = typeof retry === "function" ? retry : retryCurrentView;
        setText(ui.serviceBannerText, message || "El servicio no está disponible temporalmente.");
        setHidden(ui.serviceBanner, false);
        var remaining = toFiniteNumber(seconds);
        if (remaining && remaining > 0) {
            state.bannerSeconds = Math.ceil(remaining);
            updateServiceBannerDetail();
            state.bannerTimer = window.setInterval(function () {
                state.bannerSeconds -= 1;
                if (state.bannerSeconds <= 0) {
                    window.clearInterval(state.bannerTimer);
                    state.bannerTimer = null;
                    setText(ui.serviceBannerDetail, "Reintentando…");
                    var retryFn = state.bannerRetry;
                    state.bannerRetry = null;
                    setHidden(ui.serviceBanner, true);
                    if (typeof retryFn === "function") {
                        retryFn();
                    }
                    return;
                }
                updateServiceBannerDetail();
            }, 1000);
        } else {
            setText(ui.serviceBannerDetail, "Puedes reintentar cuando quieras.");
        }
    }

    function handleApiError(err, options) {
        options = options || {};
        if (!err) {
            return;
        }
        if (err.status === 401 || err.status === 403) {
            return;
        }
        if (err.status === 503 || err.status === 429 || err.network) {
            var seconds = err.retryAfterSeconds || (err.status === 503 ? 15 : 0);
            showServiceBanner(err.message, seconds, options.retry);
            return;
        }
        toast("error", "No se pudo completar la acción", err.message || "Inténtalo de nuevo.", { duration: 7000 });
    }

    // =====================================================================
    // 12. Inicialización y enlace de eventos
    // =====================================================================

    function bindLogin() {
        ui.loginForm.on("submit", handleLoginSubmit);
        ui.loginTabs.on("click", function () {
            var role = $(this).data("role");
            if (role !== "operator" && role !== "producer") {
                return;
            }
            if (state.view !== "login") {
                return;
            }
            setLoginRole(role);
        });
        ui.loginUsername.add(ui.loginPassword).on("input", hideLoginError);
        ui.loginTogglePassword.on("click", function () {
            var visible = ui.loginPassword.attr("type") === "password";
            ui.loginPassword.attr("type", visible ? "text" : "password");
            setHidden(ui.loginEyeOpen, visible);
            setHidden(ui.loginEyeOff, !visible);
            ui.loginTogglePassword.attr("aria-pressed", visible ? "true" : "false");
            ui.loginTogglePassword.attr("aria-label", visible ? "Ocultar contraseña" : "Mostrar contraseña");
        });
    }

    function bindNav() {
        ui.navHome.on("click", function () {
            if (state.view === "source") {
                showOverview();
            } else if (state.view === "overview") {
                loadOverview({ silent: false });
            }
        });
        ui.navBack.on("click", function () {
            showOverview();
        });
        ui.navSourceSelect.on("change", function () {
            var value = String($(this).val() || "");
            if (value && value !== state.selectedSourceId) {
                openSource(value);
            }
        });
        ui.navLogout.on("click", handleLogout);
    }

    function bindOverview() {
        ui.overviewRefresh.on("click", function () {
            loadOverview({ silent: false });
        });
        ui.overviewRetry.on("click", function () {
            loadOverview({ silent: false });
        });
    }

    function bindFilters() {
        ui.presetButtons.on("click", "button[data-preset]", function () {
            applyPreset($(this).data("preset"));
        });
        ui.rangeApply.on("click", applyCustomRange);
        ui.rangeFrom.add(ui.rangeTo).on("keydown", function (event) {
            if (event.key === "Enter") {
                event.preventDefault();
                applyCustomRange();
            }
        });
        ui.bucketSelect.on("change", handleBucketChange);
        ui.filterStatus.add(ui.filterClassification).on("change", handleEventFilterChange);
        ui.autoRefresh.on("click", toggleAutoRefresh);
        ui.filterRefresh.on("click", manualRefreshSource);
        ui.sourceRefresh.on("click", manualRefreshSource);
        ui.analyticsRetry.on("click", function () {
            loadSource({ silent: false });
        });
        ui.eventsRetry.on("click", function () {
            loadEventsOnly();
        });
        ui.eventsClearFilters.on("click", clearEventFilters);
        ui.eventsPrev.on("click", function () {
            changePage(-1);
        });
        ui.eventsNext.on("click", function () {
            changePage(1);
        });
        ui.eventsViewCards.on("click", function () {
            setEventsView("cards");
        });
        ui.eventsViewTable.on("click", function () {
            setEventsView("table");
        });
        ui.latestCaptureOpen.on("click", openLatestCapture);
        ui.latestCaptureOpenSecondary.on("click", openLatestCapture);
        ui.latestCaptureGallery.on("click", focusEventsLog);
        ui.latestCaptureDelete.on("click", function () {
            if (state.latestEvent) {
                openDeleteModal([state.latestEvent], "single");
            }
        });
        ui.eventsBulkClear.on("click", clearSelection);
        ui.eventsBulkDelete.on("click", function () {
            var events = [];
            state.selected.forEach(function (item) {
                events.push(item);
            });
            openDeleteModal(events, "bulk");
        });
        ui.serviceBannerRetry.on("click", function () {
            var retry = state.bannerRetry;
            hideServiceBanner();
            if (typeof retry === "function") {
                retry();
            } else {
                retryCurrentView();
            }
        });
        ui.serviceBannerClose.on("click", hideServiceBanner);
    }

    function bindModals() {
        $(document).on("click", '[data-close-modal="delete"]', function (event) {
            event.preventDefault();
            closeDeleteModal();
        });
        $(document).on("click", '[data-close-modal="lightbox"]', function (event) {
            event.preventDefault();
            closeModal(ui.modalLightbox);
        });
        ui.deleteConfirm.on("click", confirmDelete);
        ui.deleteReason.on("input", updateDeleteCounter);
        $(document).on("keydown", onDocumentKeydown);
        $(document).on("visibilitychange", handleVisibilityChange);
    }

    function initialize() {
        cacheUi();
        charts.init({
            temperature: document.getElementById("chart-temperature"),
            humidity: document.getElementById("chart-humidity"),
            ripeness: document.getElementById("chart-ripeness"),
            distribution: document.getElementById("chart-distribution")
        });
        api.onUnauthorized(function (err) {
            resetToLogin(err && err.message ? err.message : "Tu sesión expiró. Vuelve a iniciar sesión.");
        });
        api.onForbidden(function () {
            resetToLogin("La sesión expiró, vuelve a iniciar sesión.");
        });
        bindLogin();
        bindNav();
        bindOverview();
        bindFilters();
        bindModals();
        fillOverviewSkeletons();
        updateEventsModeBadge();
        state.eventsView = readEventsViewPref();
        applyEventsView();
        setLoginRole("operator");
        state.autoRefresh = readAutoRefreshPref();
        applyAutoRefreshUi();
        initClock();
        renderTimezoneLabel();
        setHidden(ui.serviceBanner, true);
        showView("login");
        window.setTimeout(function () {
            ui.loginUsername.trigger("focus");
        }, 120);
    }

    $(initialize);
})(window, document, jQuery);
