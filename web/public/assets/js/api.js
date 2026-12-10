/*!
 * CHROMAT · Cliente HTTP del panel de monitoreo.
 *
 * Envuelve TODAS las llamadas al API con jQuery.ajax y normaliza los errores
 * del contrato docs/panel/api-contract.md a la forma:
 *   { status, code, message, retryAfterSeconds, network, timeout, body }
 *
 * Prefijo según rol (Operador => /api/v1/admin, Productor => /api/v1/producer),
 * inyección automática de x-csrf-token en mutaciones y aviso global de 401/403.
 */
(function (window, $) {
    "use strict";

    var DEFAULT_TIMEOUT_MS = 20000;
    var MUTATING_METHODS = { POST: true, PUT: true, PATCH: true, DELETE: true };
    var OPERATOR = "/api/v1/admin";
    var PRODUCER = "/api/v1/producer";
    var MESSAGES = {
        network: "No se pudo conectar con el servidor. Revisa la red e inténtalo de nuevo.",
        timeout: "La solicitud tardó demasiado en responder. Inténtalo de nuevo.",
        expired: "Tu sesión expiró. Vuelve a iniciar sesión.",
        forbidden: "La sesión expiró o el token de seguridad ya no es válido. Vuelve a iniciar sesión.",
        notFound: "La Fuente de monitoreo o el Evento ya no existe.",
        invalid: "Los datos enviados no son válidos.",
        rateLimited: "Demasiados intentos. Espera un momento antes de reintentar.",
        server: "Ocurrió un error inesperado en el servidor.",
        unavailable: "El servicio aún no está listo. Se reintentará automáticamente.",
        unknown: "No fue posible completar la solicitud."
    };

    var session = {
        role: "operator",
        csrfToken: null
    };

    var handlers = {
        unauthorized: null,
        forbidden: null
    };

    function normalizeRole(role) {
        return role === "producer" ? "producer" : "operator";
    }

    function baseFor(role) {
        return normalizeRole(role) === "producer" ? PRODUCER : OPERATOR;
    }

    function setRole(role) {
        session.role = normalizeRole(role);
    }

    function getRole() {
        return session.role;
    }

    function setCsrfToken(token) {
        session.csrfToken = token ? String(token) : null;
    }

    function getCsrfToken() {
        return session.csrfToken;
    }

    function onUnauthorized(fn) {
        handlers.unauthorized = typeof fn === "function" ? fn : null;
    }

    function onForbidden(fn) {
        handlers.forbidden = typeof fn === "function" ? fn : null;
    }

    function notifyUnauthorized(err) {
        if (typeof handlers.unauthorized === "function") {
            handlers.unauthorized(err);
        }
    }

    function notifyForbidden(err) {
        if (typeof handlers.forbidden === "function") {
            handlers.forbidden(err);
        }
    }

    function parseRetryAfter(xhr) {
        var raw = null;
        try {
            raw = xhr && xhr.getResponseHeader ? xhr.getResponseHeader("Retry-After") : null;
        } catch (err) {
            raw = null;
        }
        if (!raw) {
            return null;
        }
        var seconds = parseInt(raw, 10);
        if (!isNaN(seconds) && seconds > 0) {
            return seconds;
        }
        var date = new Date(raw);
        if (!isNaN(date.getTime())) {
            var diff = Math.ceil((date.getTime() - Date.now()) / 1000);
            return diff > 0 ? diff : 1;
        }
        return null;
    }

    function extractBody(xhr) {
        if (!xhr) {
            return null;
        }
        if (xhr.responseJSON && typeof xhr.responseJSON === "object") {
            return xhr.responseJSON;
        }
        if (typeof xhr.responseText === "string" && xhr.responseText) {
            try {
                return JSON.parse(xhr.responseText);
            } catch (err) {
                return null;
            }
        }
        return null;
    }

    function resolveMessage(status, code, body, retryAfterSeconds) {
        var serverMessage = body && typeof body.message === "string" && body.message.trim() ? body.message.trim() : "";
        switch (status) {
            case 0:
                return code === "timeout" ? MESSAGES.timeout : MESSAGES.network;
            case 401:
                return MESSAGES.expired;
            case 403:
                return MESSAGES.forbidden;
            case 404:
                return serverMessage || MESSAGES.notFound;
            case 409:
                if (code === "event_busy") {
                    return "El Evento todavía se está procesando. Espera unos segundos e inténtalo de nuevo.";
                }
                if (code === "event_conflict") {
                    return "El Evento ya fue eliminado con una imagen distinta. Recarga los datos.";
                }
                return serverMessage || "La operación no se pudo completar por un conflicto de estado.";
            case 422:
                return serverMessage || MESSAGES.invalid;
            case 429:
                return (serverMessage || MESSAGES.rateLimited) + (retryAfterSeconds ? " Vuelve a intentar en " + retryAfterSeconds + " s." : "");
            case 500:
                return serverMessage || MESSAGES.server;
            case 503:
                return (serverMessage || MESSAGES.unavailable) + (retryAfterSeconds ? " Reintento en " + retryAfterSeconds + " s." : "");
            default:
                if (status >= 500) {
                    return serverMessage || MESSAGES.server;
                }
                return serverMessage || MESSAGES.unknown;
        }
    }

    function normalizeError(xhr) {
        var status = xhr && typeof xhr.status === "number" ? xhr.status : 0;
        var body = extractBody(xhr);
        var serverCode = body && (body.error || body.code) ? String(body.error || body.code) : "";
        var code = serverCode || (status ? "http_" + status : "network_error");
        var retryAfterSeconds = parseRetryAfter(xhr);
        var isNetwork = status === 0;
        var isTimeout = isNetwork && xhr && xhr.statusText === "timeout";
        if (isTimeout) {
            code = "timeout";
        }
        return {
            status: status,
            code: code,
            message: resolveMessage(status, code, body, retryAfterSeconds),
            retryAfterSeconds: retryAfterSeconds,
            network: isNetwork,
            timeout: isTimeout,
            body: body
        };
    }

    function buildQuery(params) {
        if (!params) {
            return "";
        }
        var parts = [];
        Object.keys(params).forEach(function (key) {
            var value = params[key];
            if (value === undefined || value === null || value === "") {
                return;
            }
            parts.push(encodeURIComponent(key) + "=" + encodeURIComponent(String(value)));
        });
        return parts.length ? "?" + parts.join("&") : "";
    }

    /**
     * Núcleo de la capa HTTP. Devuelve una promesa nativa que resuelve
     * { data, status, xhr } o rechaza con el error normalizado.
     */
    function request(options) {
        options = options || {};
        var method = (options.method || "GET").toUpperCase();
        var role = normalizeRole(options.role || session.role);
        var url = options.absoluteUrl ? options.path : baseFor(role) + (options.path || "");
        var payload = null;
        if (options.data !== undefined && options.data !== null) {
            payload = JSON.stringify(options.data);
        }
        var headers = { Accept: "application/json" };
        Object.keys(options.headers || {}).forEach(function (name) {
            headers[name] = options.headers[name];
        });
        if (payload !== null) {
            headers["Content-Type"] = "application/json";
        }
        if (MUTATING_METHODS[method] || options.requireCsrf) {
            var token = options.csrfToken !== undefined ? options.csrfToken : session.csrfToken;
            if (token) {
                headers["x-csrf-token"] = token;
            }
        }

        return new Promise(function (resolve, reject) {
            $.ajax({
                url: url,
                method: method,
                headers: headers,
                data: payload,
                dataType: "json",
                processData: false,
                timeout: options.timeout || DEFAULT_TIMEOUT_MS,
                cache: false
            })
                .done(function (body, textStatus, jqXhr) {
                    resolve({
                        data: jqXhr && jqXhr.status === 204 ? null : body,
                        status: jqXhr ? jqXhr.status : 200,
                        xhr: jqXhr
                    });
                })
                .fail(function (jqXhr) {
                    var error = normalizeError(jqXhr);
                    if (!options.skipAuthHandler) {
                        if (error.status === 401) {
                            notifyUnauthorized(error);
                        } else if (error.status === 403) {
                            notifyForbidden(error);
                        }
                    }
                    reject(error);
                });
        });
    }

    function encodeId(value) {
        return encodeURIComponent(String(value == null ? "" : value));
    }

    function sourcePath(sourceId) {
        return "/sources/" + encodeId(sourceId);
    }

    // ---------------------------------------------------------------------
    // Endpoints del contrato
    // ---------------------------------------------------------------------

    function login(role, username, password) {
        var targetRole = normalizeRole(role);
        setRole(targetRole);
        setCsrfToken(null);
        return request({
            method: "POST",
            path: "/login",
            role: targetRole,
            data: { username: username, password: password },
            skipAuthHandler: true
        }).then(function (response) {
            var body = response.data || {};
            var identity = body.operator || body.producer || {};
            var csrfToken = body.csrf_token ? String(body.csrf_token) : null;
            if (targetRole === "operator") {
                setCsrfToken(csrfToken);
            }
            return {
                role: targetRole,
                username: identity.username ? String(identity.username) : username,
                csrfToken: csrfToken
            };
        });
    }

    function logout() {
        return request({
            method: "POST",
            path: "/logout",
            skipAuthHandler: true
        }).then(function () {
            setCsrfToken(null);
            return true;
        });
    }

    function getOverview(params, role) {
        return request({ path: "/overview" + buildQuery(params), role: role }).then(function (response) {
            return response.data;
        });
    }

    function getAnalytics(sourceId, params, role) {
        return request({ path: sourcePath(sourceId) + "/analytics" + buildQuery(params), role: role }).then(function (response) {
            return response.data;
        });
    }

    function getEvents(sourceId, params, role) {
        return request({ path: sourcePath(sourceId) + "/events" + buildQuery(params), role: role }).then(function (response) {
            return response.data;
        });
    }

    function deleteEvent(sourceId, eventId, reason, role) {
        var body = reason ? { reason: reason } : undefined;
        return request({
            method: "DELETE",
            path: sourcePath(sourceId) + "/events/" + encodeId(eventId),
            data: body,
            role: role
        }).then(function (response) {
            return response.data;
        });
    }

    function bulkDeleteEvents(sourceId, eventIds, reason, role) {
        var body = { event_ids: Array.isArray(eventIds) ? eventIds.slice(0, 100) : [] };
        if (reason) {
            body.reason = reason;
        }
        return request({
            method: "POST",
            path: sourcePath(sourceId) + "/events/bulk-delete",
            data: body,
            role: role
        }).then(function (response) {
            return response.data;
        });
    }

    function imageUrl(role, sourceId, eventId) {
        return baseFor(role) + sourcePath(sourceId) + "/events/" + encodeId(eventId) + "/image";
    }

    window.ChromatApi = {
        setRole: setRole,
        getRole: getRole,
        setCsrfToken: setCsrfToken,
        getCsrfToken: getCsrfToken,
        onUnauthorized: onUnauthorized,
        onForbidden: onForbidden,
        normalizeError: normalizeError,
        buildQuery: buildQuery,
        login: login,
        logout: logout,
        getOverview: getOverview,
        getAnalytics: getAnalytics,
        getEvents: getEvents,
        deleteEvent: deleteEvent,
        bulkDeleteEvents: bulkDeleteEvents,
        imageUrl: imageUrl
    };
})(window, jQuery);
