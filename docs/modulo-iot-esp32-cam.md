# Especificación del módulo IoT ESP32-CAM

**Estado:** prototipo de captura inmediata; hardware y envío integral aún sin
validar contra el servidor real. No cambia la API ni elimina la compatibilidad
con otras fuentes.

**Prototipo actual:** la cámara OV5640 ya capturó JPEG hasta SVGA en pruebas
locales. El firmware
[`immediate-uploader.ino`](../hardware/esp32-cam/immediate-uploader/immediate-uploader.ino)
captura y envía la imagen inmediatamente por HTTPS. Por simplicidad no usa
microSD, no conserva una cola y no reintenta una carga fallida: si se corta la
red o el servidor responde con error, esa foto se descarta. Si Wi-Fi o la hora
NTP no están disponibles, no captura; vuelve a intentarlo después. El envío
inicial ocurre al arrancar y luego cada cinco minutos. El firmware está
configurado para leer un módulo DHT11 en GPIO 21 y adjuntar temperatura y
humedad relativa cuando las lecturas sean válidas. Aún falta confirmar el
modelo impreso del sensor y validar sus mediciones con el servidor real.

La ranura microSD queda fuera de este prototipo. Su primera prueba SD_MMC
predeterminada falló en 1-bit y 4-bit con timeout `0x107`, pero no permite
concluir que la tarjeta esté dañada: el cableado/interfaz de la ranura no está
confirmado y el flex de cámara seguía conectado.

## Hardware propuesto y verificación previa

- Kit Udevqal ESP32-CAM anunciado con cámara OV5640 de 5 MP, USB-C y microSD
  de 16 GB; comprobar el modelo, chip, PSRAM, cámara, ranura, programación y
  función del lector USB. No asumir que el lector sirve para la placa.
- El módulo ambiental conectado tiene tres pines (`+`, `-`, `OUT`); el
  firmware asume que es un DHT11 digital. Confirma la marca/modelo antes de
  compilar: si es DHT22, cambia `DHT_SENSOR_TYPE` de `DHT11` a `DHT22`; otros
  sensores requieren un controlador distinto. Conecta `+` a 3,3 V, `-` a GND
  y `OUT` a GPIO 21. No alimentes la señal de datos a 5 V.
- Alimentación recomendada de 5 V y al menos 2 A; caja protectora y protector
  ventilado y sombreado para el sensor exterior. Verificar sellado,
  prensaestopas y condiciones reales; mantener el adaptador de red en seco.
- Verificar alimentación y orden de los pines del módulo. En esta conexión,
  GPIO 21 recibe `OUT` como señal digital; el módulo debe trabajar con lógica
  de 3,3 V y no aplicar 5 V al GPIO.

Obtener fotografías de ambos lados y documentación del vendedor, e identificar
los GPIO realmente disponibles con cámara, PSRAM, microSD, arranque y
USB/serial. El firmware reserva GPIO 21 para la salida del módulo. **No asumir
el pinout AI-Thinker.** Si el GPIO no está expuesto o entra en conflicto con la
cámara en esta placa, detener la prueba y documentar la alternativa. No
prometer enfoque automático, 5 MP utilizables ni funcionamiento simultáneo sin
pruebas. Los cables y la tarjeta están incluidos en el kit; no presuponer un
lector SPI adicional.

## Recorrido y contrato

```text
Fruto -> OV5640 -> JPEG -> ESP32 (RAM, sin cola) --Wi-Fi + HTTPS-->
            Nginx -> API -> MariaDB, imagen privada y job
                                 |
                          worker -> HSV e inferencia
                                 |
                    resultados -> API -> panel autorizado
```

La fuente envía `POST /api/v1/events` a Nginx usando su propia API key;
la identidad y el cultivo proceden de esa credencial. No se envían credenciales
de panel ni se accede directamente a MariaDB. El contrato vigente es
[ADR-0003](adr/0003-contrato-de-eventos-de-monitoreo.md), y los ejemplos están
en [ingestion.sh](../tests/smoke/ingestion.sh).

La solicitud multipart contiene `metadata`, un campo JSON sin nombre de archivo,
y `image`, un archivo con bytes JPEG reales y tipo `image/jpeg`. El JSON debe
contener `event_id` UUIDv4 y `occurred_at` UTC con milisegundos; opcionalmente
incluye `temperature_c` y `humidity_rh` como números finitos. Ante fallo del
sensor se informa y se omiten las mediciones, sin sustituirlas por valores
inventados. No enviar presión ni `source_id`. El límite de solicitud por
defecto es 10 MiB: reservar margen para multipart y memoria.

El servidor responde tras persistir el evento, imagen y job. Un `202` significa
aceptación, no clasificación terminada. Los reintentos deben conservar UUID,
imagen y metadatos: la API identifica duplicados mediante UUID y hash de imagen.
Un duplicado devuelve `202` si sigue pendiente o procesándose y `200` al
terminar, incluso con `status: failed`. Antes de marcar aceptado, comprobar el
`event_id` de la respuesta; si el procesamiento falló, conservar el diagnóstico
y avisar, pues reenviar no inicia reprocesamiento. El estado propio puede
consultarse opcionalmente mediante `GET /api/v1/events/{event_id}`.

Un `409` exige conservar y detener ese evento para intervención, sin generar
otro UUID. Para pérdida de respuesta, `429`, `500`, `502`, `503` y `504`,
reintentar el mismo evento con espera exponencial acotada y jitter, respetando
`Retry-After`. Ante `401`/`403`, conservar y esperar corrección de credencial;
ante `400`, `413`, `415` o `422`, conservar y solicitar intervención. Ningún
fallo ambiguo autoriza borrar la cola.

Estas reglas describen cómo debe comportarse un cliente durable. El prototipo
inmediato no conserva el evento ni reintenta: ante una respuesta perdida no se
sabe si el servidor alcanzó a persistirlo. No reenvíes automáticamente una
foto con un UUID nuevo para intentar recuperar ese caso.

El worker ejecuta HSV y el servicio de inferencia; `OFFICIAL_ALGORITHM` elige
el resultado oficial. La CNN actual es un **simulador determinista**, no un
modelo entrenado. El panel consulta con autorización propia; las imágenes
originales permanecen privadas. Las alertas siguen
[ADR-0009](adr/0009-reglas-y-entrega-de-alertas-al-productor.md), y Telegram es
opcional. Las mediciones representan el aire alrededor del sensor, no el fruto.

## Configuración del prototipo inmediato

En [`immediate-uploader.ino`](../hardware/esp32-cam/immediate-uploader/immediate-uploader.ino)
crea una copia local de `secrets.example.h` llamada `secrets.h` y configura
`WIFI_SSID`, `WIFI_PASSWORD`, `SERVER_URL`, `SOURCE_API_KEY` y `ROOT_CA_CERT`.
`secrets.h` está excluido de Git. Usa la API key de una fuente de monitoreo, no
la contraseña del panel. La CA es el certificado público `ca.crt`; no copies
`ca.key` ni uses una opción que desactive TLS. El host de la URL debe resolver
desde la red Wi-Fi y coincidir con el SAN del certificado. No publiques
credenciales en Git ni en el monitor serial.

En Arduino IDE selecciona **ESP32 Dev Module**, PSRAM habilitada, flash DIO a
40 MHz, 4 MB y velocidad de carga 115200. Elige un esquema con espacio de
aplicación suficiente (por ejemplo, **Huge APP**). Instala desde Library
Manager **DHT sensor library** y **Adafruit Unified Sensor**. El sketch usa el
tipo `DHT11` y GPIO 21; ajusta `DHT_SENSOR_TYPE` si el sensor indica otro tipo
compatible. Cierra el monitor serie al cargar. Después abre el monitor a
115200: el sketch intenta Wi-Fi y NTP, lee el sensor, toma la primera foto y
la envía; repite el ciclo cada cinco minutos.

El sketch usa el mapa de cámara previamente probado en esta placa, SVGA con
PSRAM (QVGA sin PSRAM), genera UUIDv4 y hora UTC con milisegundos, transmite
multipart por HTTPS y acepta `200`/`202` solo si la respuesta devuelve el mismo
`event_id`. El intervalo inicial es cinco minutos (`CAPTURE_INTERVAL_MS`).
El error se muestra por serie; la foto no se guarda ni se reintenta.

### Requisitos para una futura versión durable

La cola microSD, recuperación tras cortes, reintentos idempotentes y diagnóstico
persistente siguen siendo mejoras futuras, no capacidades del prototipo
inmediato. La lectura DHT11 ya está integrada, pero aún requiere validación con
el modelo de sensor y hardware reales. No se debe presentar esta versión
simplificada como tolerante a fallas de red.

## Validación del prototipo inmediato

1. Compilar con los marcadores intactos para detectar errores; antes de cargar,
   completar `secrets.h` con datos locales y una API key de fuente de prueba.
2. Confirmar por monitor serie conexión Wi-Fi y sincronización NTP. Si cualquiera
   falla, el sketch no captura.
3. Con Nginx y el servidor reales, verificar respuesta `202` con el mismo
   `event_id`, observar el procesamiento en API/panel y comprobar que la fuente
   `is_test: true` no genera alertas al productor.
4. Confirmar en el monitor serie que temperatura y humedad son lecturas
   plausibles. Revisar en el evento del panel que lleguen `temperature_c` y
   `humidity_rh`; si una lectura no es válida, el firmware omite ese campo.
5. Probar deliberadamente una falla de red: el sketch debe informar el error y
   no reintentar ni guardar la foto; la siguiente captura será un evento nuevo
   al terminar el intervalo. Un error TLS por CA o nombre incorrectos debe
   impedir la carga.
6. Validar encuadre, iluminación, enfoque, reflejos, conectividad, montaje y
   ventilación antes de usarlo en exterior.
