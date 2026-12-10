# Diagramas de arquitectura de CHROMAT

Este documento reúne diagramas Mermaid editables para explicar la arquitectura
actual del servidor y el módulo IoT propuesto. Se basa en el Compose, las
migraciones SQL y el código del repositorio.

> **Estado del hardware:** existe un prototipo de firmware ESP32-CAM para
> capturar y enviar imágenes inmediatamente, sin cola local. La captura se
> probó en la placa; el envío al servidor real aún debe validarse. El BME280 y
> la cola microSD quedan fuera del prototipo. El resto del flujo representa
> componentes existentes; que estén implementados no significa que estén
> validados para producción. La inferencia CNN actual es un simulador
> determinista.

## 1. Diagrama de clases y responsabilidades

Vista conceptual del dominio y las responsabilidades. El código JavaScript
actual está organizado principalmente en módulos y funciones, no en clases
orientadas a objetos; por tanto, el diagrama no afirma que cada bloque exista
como una clase literal.

```mermaid
classDiagram
    class ESP32CAM {
        <<prototipo>>
        +capturarJPEG()
        +enviarEventoHTTPS()
    }

    class BME280 {
        <<futuro opcional>>
        +temperaturaC
        +humedadRH
    }

    class EventoMonitoreo {
        +event_id
        +occurred_at
        +temperature_c (opcional)
        +humidity_rh (opcional)
        +status
        +image_sha256
    }

    class FuenteMonitoreo {
        +source_id
        +name
        +crop
        +status
        +is_test
    }

    class API {
        +autenticarFuente()
        +validarMultipart()
        +persistirEvento()
        +consultarEvento()
    }

    class Worker {
        +reclamarJob()
        +clasificarHSV()
        +solicitarInferencia()
        +guardarResultados()
    }

    class EjecucionAnalisis {
        +algorithm
        +algorithm_version
        +status
        +result
    }

    class EstadoMonitoreo {
        +crop
        +current_stage
        +consecutive_count
        +episode_seq
    }

    class PanelWeb {
        +consultarFuentes()
        +consultarEventos()
        +mostrarResultados()
    }

    class ServicioInferencia {
        +clasificarImagen()
    }

    class ColaTelegram {
        +estado
        +intentos
        +available_at
    }

    ESP32CAM ..> EventoMonitoreo : crea y transmite
    FuenteMonitoreo "1" --> "0..*" EventoMonitoreo : identifica
    API --> FuenteMonitoreo : autentica mediante API key
    API --> EventoMonitoreo : recibe y persiste
    Worker --> EventoMonitoreo : procesa
    Worker --> ServicioInferencia : solicita CNN simulada
    EventoMonitoreo "1" --> "0..*" EjecucionAnalisis : registra
    FuenteMonitoreo "1" --> "0..*" EstadoMonitoreo : agrega por cultivo
    PanelWeb ..> API : consulta con autorización
    EstadoMonitoreo ..> ColaTelegram : puede generar alerta
```

## 2. Diagrama de estructura de archivos

Vista selectiva de las carpetas relevantes. Se omiten dependencias, archivos
generados y configuraciones locales.

```mermaid
flowchart TD
    ROOT["chromat-cloud/"]
    ROOT --> API["api/"]
    API --> SRC["src/"]
    SRC --> SERVER["server.js<br/>API HTTP, autenticación e ingesta"]
    SRC --> WORKER["worker.js<br/>cola de procesamiento"]
    SRC --> AGG["aggregation.js<br/>worker-aggregation.js<br/>reglas y persistencia de estado"]
    SRC --> HSV["hsv.js<br/>clasificador HSV"]
    SRC --> TELEGRAM["telegram-worker.js<br/>entrega opcional"]
    SRC --> DB["database.js · migrate.js · time.js"]
    API --> TESTS["test/<br/>pruebas unitarias"]

    ROOT --> DBROOT["db/migrations/"]
    DBROOT --> SQL["001_initial.sql ... 016_job_event_uniqueness.sql<br/>esquema evolutivo"]

    ROOT --> WEB["web/public/"]
    WEB --> HTML["index.html"]
    WEB --> APP["app.js"]
    WEB --> CSS["styles.css"]

    ROOT --> INF["inference/"]
    INF --> PY["server.py<br/>servicio HTTP Python"]
    INF --> MODEL["models/deterministic-model.json<br/>modelo simulador"]

    ROOT --> NGINX["nginx/conf.d/default.conf<br/>TLS, panel estático y proxy /api"]
    ROOT --> COMPOSE["compose.yaml<br/>servicios y redes Docker"]
    ROOT --> SMOKE["tests/smoke/<br/>pruebas de integración"]
    ROOT --> DOCS["docs/"]
    DOCS --> IOT["modulo-iot-esp32-cam.md<br/>especificación propuesta"]
    DOCS --> ADR["adr/<br/>decisiones de arquitectura"]
    ROOT --> FW["hardware/esp32-cam/immediate-uploader/<br/>prototipo Arduino"]

    FUTURE["cola microSD y recuperación de red<br/>(mejoras futuras)"]
    FUTURE -.->|no implementado| FW
```

## 3. Modelo de base de datos

Diagrama resumido de las entidades principales según las migraciones. Se
omiten columnas auxiliares de auditoría, leases, retención y configuración.
Las imágenes no se guardan como bytes en MariaDB: `raw_files` conserva sus
metadatos y ruta dentro del volumen privado.

```mermaid
erDiagram
    MONITORING_SOURCES {
        char source_id PK
        varchar name
        varchar crop
        enum status
        boolean is_test
    }
    MONITORING_SOURCE_KEYS {
        char key_id PK
        char source_id FK
        varchar api_key_prefix
        binary api_key_hash
    }
    MONITORING_EVENTS {
        char source_id PK, FK
        char event_id PK
        datetime occurred_at
        datetime received_at
        datetime processed_at
        enum status
        boolean clock_suspect
        decimal temperature_c
        decimal humidity_rh
        char image_sha256
        json derived_data
        bigint current_result_run_id
    }
    RAW_FILES {
        char source_id PK, FK
        char event_id PK, FK
        varchar storage_path
        varchar media_type
        bigint byte_size
        char sha256
        enum state
    }
    JOBS {
        char source_id PK, FK
        char event_id PK, FK
        enum state
        int attempts
        datetime available_at
        boolean reprocessing
    }
    ANALYSIS_RUNS {
        bigint run_id PK
        char source_id FK
        char event_id FK
        varchar algorithm
        varchar algorithm_version
        enum status
        json result
    }
    OPERATORS {
        char operator_id PK
        varchar username
        varchar password_hash
    }
    ADMIN_SESSIONS {
        char session_id PK
        char operator_id FK
        binary token_hash
        datetime expires_at
    }
    PRODUCER_ACCOUNTS {
        char producer_id PK
        varchar username
        varchar password_hash
    }
    PRODUCER_SESSIONS {
        char session_id PK
        char producer_id FK
        binary token_hash
        datetime expires_at
    }
    PRODUCER_SOURCE_ASSIGNMENTS {
        char producer_id PK, FK
        char source_id PK, FK
        enum permission
    }
    MONITORING_STATES {
        char source_id PK, FK
        varchar crop PK
        varchar current_stage
        int consecutive_count
        int episode_seq
    }
    MONITORING_STATE_HISTORY {
        bigint history_id PK
        char source_id FK
        varchar crop
        char event_id FK
        varchar classification
        decimal confidence
        json transition
    }
    MONITORING_SOURCE_ALERTS {
        char source_id PK, FK
        varchar crop PK
        varchar chat_id
    }
    MONITORING_ALERTS {
        bigint alert_id PK
        char source_id FK
        char event_id FK
        varchar crop
        enum status
        int attempts
    }
    AGGREGATION_RULE_VERSIONS {
        varchar rule_version PK
        json configuration
    }

    MONITORING_SOURCES ||--o{ MONITORING_SOURCE_KEYS : autentica
    MONITORING_SOURCES ||--o{ MONITORING_EVENTS : origina
    MONITORING_EVENTS ||--|| RAW_FILES : conserva
    MONITORING_EVENTS ||--o| JOBS : agenda
    MONITORING_EVENTS ||--o{ ANALYSIS_RUNS : analiza
    MONITORING_EVENTS ||..o| ANALYSIS_RUNS : selecciona resultado actual
    MONITORING_SOURCES ||--o{ PRODUCER_SOURCE_ASSIGNMENTS : asigna
    PRODUCER_ACCOUNTS ||--o{ PRODUCER_SOURCE_ASSIGNMENTS : autoriza
    PRODUCER_ACCOUNTS ||--o{ PRODUCER_SESSIONS : inicia
    OPERATORS ||--o{ ADMIN_SESSIONS : inicia
    MONITORING_SOURCES ||--o{ MONITORING_STATES : agrega
    MONITORING_SOURCES ||--o{ MONITORING_STATE_HISTORY : registra
    MONITORING_EVENTS ||--o{ MONITORING_STATE_HISTORY : fundamenta
    MONITORING_SOURCES ||--o{ MONITORING_SOURCE_ALERTS : configura
    MONITORING_SOURCES ||--o{ MONITORING_ALERTS : genera
    MONITORING_EVENTS ||--o{ MONITORING_ALERTS : referencia
    AGGREGATION_RULE_VERSIONS ||..o{ MONITORING_STATES : configura
```

La clave primaria de `monitoring_events`, `raw_files` y `jobs` incluye
`(source_id, event_id)`. Además, la migración 016 impone unicidad de `event_id`
en `jobs`. `current_result_run_id` señala la ejecución oficial seleccionada
por configuración; la relación con `analysis_runs` se representa como lógica,
ya que `current_result_run_id` no tiene una restricción FK en el esquema.

## 4. Diagrama de componentes desplegados

Corresponde al Compose actual. Nginx es el único servicio que publica el puerto
443; API, workers, inferencia y base de datos se comunican en redes internas.

```mermaid
flowchart LR
    subgraph CAMPO["Campo / red Wi-Fi"]
        FRUIT["Fruto"]
        CAM["ESP32-CAM<br/>cámara<br/>prototipo sin cola"]
        FRUIT --> CAM
    end

    subgraph EXTERNAL["Acceso HTTPS"]
        PRODUCER["Productor / operador<br/>navegador"]
    end

    subgraph EDGE["Docker Compose · red edge"]
        NGINX["Nginx<br/>TLS :443 · panel · proxy /api"]
        TGWORKER["telegram-worker<br/>(perfil opcional)"]
    end

    subgraph INTERNAL["Docker Compose · red interna"]
        API["API Node.js"]
        WORKER["Worker Node.js"]
        INF["Inferencia Python<br/>CNN simulada"]
        DB["MariaDB"]
        RAW[("Volumen privado<br/>imágenes originales")]
    end

    CAM -->|HTTPS: POST multipart| NGINX
    PRODUCER -->|HTTPS: panel y API| NGINX
    NGINX -->|proxy /api| API
    NGINX -->|sirve estáticos| WEB["web/public"]
    API <-->|SQL| DB
    API -->|JPEG original| RAW
    WORKER <-->|jobs, eventos y resultados| DB
    WORKER -->|lee JPEG| RAW
    WORKER -->|HTTP interno /v1/classify| INF
    API -->|consultas autorizadas| DB
    TGWORKER <-->|alertas| DB
    TGWORKER -->|HTTPS opcional| TG["Telegram API"]
```

El volumen de imágenes se monta en API y worker, no se publica desde Nginx.
El panel accede a API autorizada; no consulta MariaDB directamente. El módulo
IoT debe validar el certificado HTTPS y usar una credencial de fuente, no
credenciales del panel.

## 5. Recorrido de la información entre componentes

Secuencia del prototipo inmediato desde la captura hasta la consulta. El
dispositivo no conserva ni reintenta una foto si falla la red o la ingesta.

```mermaid
sequenceDiagram
    autonumber
    actor Productor
    participant IoT as ESP32-CAM (prototipo)
    participant N as Nginx HTTPS :443
    participant A as API Node.js
    participant DB as MariaDB
    participant FS as Volumen privado de imágenes
    participant W as Worker Node.js
    participant I as Inferencia Python
    participant P as Panel web
    participant T as Telegram worker opcional

    IoT->>IoT: Captura JPEG, genera UUID y obtiene hora UTC
    IoT->>N: POST /api/v1/events (multipart + API key)
    N->>A: Reenvía solicitud /api
    A->>A: Autentica fuente y valida campos e imagen
    A->>FS: Escribe archivo en staging
    A->>DB: Transacción: evento + raw_file + job
    DB-->>A: Commit durable
    A->>FS: Finaliza archivo staged -> ready
    A-->>N: 202 + event_id + status_url
    N-->>IoT: Respuesta de aceptación

    W->>DB: Reclama job y actualiza estado a processing
    W->>FS: Lee JPEG listo
    W->>W: Ejecuta clasificación HSV
    W->>I: POST /v1/classify con imagen y SHA-256
    I-->>W: Resultado CNN simulado y metadatos de modelo
    W->>DB: Guarda ejecuciones, resultado oficial y processed_at
    W->>DB: Actualiza estado agregado e historial
    alt Transición elegible de fuente no marcada como prueba
        W->>DB: Inserta alerta pendiente (si aplica)
        T->>DB: Reclama alerta con lease
        T-->>Productor: Notificación Telegram opcional
    else Fuente de prueba o sin transición elegible
        W->>DB: No crea alerta al productor
    end

    Productor->>N: Abre panel e inicia sesión
    N->>A: GET autorizado de fuentes, estado e historial
    A->>DB: Consulta con alcance del rol/fuente
    DB-->>A: Eventos, mediciones y resultados
    A-->>N: JSON autorizado
    N-->>P: Respuesta del panel
    P-->>Productor: Muestra estado, resultado e historial
```

### Explicación breve del flujo

1. El prototipo captura una imagen JPEG en RAM y la envía; no conserva fotos ni
   reintenta. Si falla la red o la ingesta, esa captura se pierde.
2. Nginx termina HTTPS y enruta `/api` a la API. La API deriva la identidad de
   la credencial, valida la solicitud y persiste el evento, la referencia a la
   imagen y un job antes de responder `202`.
3. El worker procesa el job de forma asíncrona: abre el archivo privado, ejecuta
   HSV y llama al servicio de inferencia. Registra las ejecuciones y selecciona
   el resultado oficial según `OFFICIAL_ALGORITHM`.
4. El worker actualiza el estado agregado y puede crear una alerta. Las fuentes
   de prueba no deben producir alertas al productor; Telegram es opcional.
5. El navegador consulta las rutas autorizadas de la API. El panel no accede
   directamente a MariaDB ni sirve los archivos crudos.

Para más detalle sobre el dispositivo, consultar la
[especificación del módulo IoT](modulo-iot-esp32-cam.md). El contrato HTTP está
documentado en [ADR-0003](adr/0003-contrato-de-eventos-de-monitoreo.md) y el
despliegue en [compose.yaml](../compose.yaml).
