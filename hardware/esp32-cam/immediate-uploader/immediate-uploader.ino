#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <esp_camera.h>
#include <esp_random.h>
#include <DHT.h>
#include <limits.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include <sys/time.h>
#include <time.h>
#include "secrets.h"

static const uint32_t CAPTURE_INTERVAL_MS = 5UL * 60UL * 1000UL;
static const uint32_t WIFI_TIMEOUT_MS = 20000;
static const uint32_t CLOCK_TIMEOUT_MS = 30000;
static const size_t MAX_IMAGE_BYTES = 9UL * 1024UL * 1024UL;
static const uint8_t DHT_GPIO_NUM = 21;
static const uint8_t DHT_SENSOR_TYPE = DHT11;
static bool firmwareReady = false;
DHT environmentalSensor(DHT_GPIO_NUM, DHT_SENSOR_TYPE);

static const int PWDN_GPIO_NUM = -1;
static const int RESET_GPIO_NUM = 5;
static const int XCLK_GPIO_NUM = 15;
static const int SIOD_GPIO_NUM = 22;
static const int SIOC_GPIO_NUM = 23;
static const int Y2_GPIO_NUM = 2;
static const int Y3_GPIO_NUM = 14;
static const int Y4_GPIO_NUM = 35;
static const int Y5_GPIO_NUM = 12;
static const int Y6_GPIO_NUM = 27;
static const int Y7_GPIO_NUM = 33;
static const int Y8_GPIO_NUM = 34;
static const int Y9_GPIO_NUM = 39;
static const int VSYNC_GPIO_NUM = 18;
static const int HREF_GPIO_NUM = 36;
static const int PCLK_GPIO_NUM = 26;

class MultipartStream final : public Stream {
 public:
  MultipartStream(const uint8_t* prefix, size_t prefixLength,
                  const uint8_t* image, size_t imageLength,
                  const uint8_t* suffix, size_t suffixLength)
      : parts_{prefix, image, suffix},
        lengths_{prefixLength, imageLength, suffixLength} {}

  int available() override {
    size_t remaining = 0;
    for (size_t i = partIndex_; i < 3; ++i) {
      remaining += lengths_[i];
    }
    remaining -= partOffset_;
    return remaining > static_cast<size_t>(INT_MAX) ? INT_MAX
                                                    : static_cast<int>(remaining);
  }

  int read() override {
    while (partIndex_ < 3 && partOffset_ == lengths_[partIndex_]) {
      ++partIndex_;
      partOffset_ = 0;
    }
    if (partIndex_ == 3) return -1;
    return parts_[partIndex_][partOffset_++];
  }

  int peek() override {
    size_t index = partIndex_;
    size_t offset = partOffset_;
    while (index < 3 && offset == lengths_[index]) {
      ++index;
      offset = 0;
    }
    return index == 3 ? -1 : parts_[index][offset];
  }

  size_t write(uint8_t) override { return 0; }

  void flush() override {}

  size_t readBytes(char* buffer, size_t length) override {
    size_t copied = 0;
    while (copied < length && partIndex_ < 3) {
      while (partIndex_ < 3 && partOffset_ == lengths_[partIndex_]) {
        ++partIndex_;
        partOffset_ = 0;
      }
      if (partIndex_ == 3) break;

      const size_t availableInPart = lengths_[partIndex_] - partOffset_;
      const size_t toCopy = min(length - copied, availableInPart);
      memcpy(buffer + copied, parts_[partIndex_] + partOffset_, toCopy);
      copied += toCopy;
      partOffset_ += toCopy;
    }
    return copied;
  }

 private:
  const uint8_t* parts_[3];
  size_t lengths_[3];
  size_t partIndex_ = 0;
  size_t partOffset_ = 0;
};

bool initializeCamera() {
  camera_config_t config = {};
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
  config.pin_d0 = Y2_GPIO_NUM;
  config.pin_d1 = Y3_GPIO_NUM;
  config.pin_d2 = Y4_GPIO_NUM;
  config.pin_d3 = Y5_GPIO_NUM;
  config.pin_d4 = Y6_GPIO_NUM;
  config.pin_d5 = Y7_GPIO_NUM;
  config.pin_d6 = Y8_GPIO_NUM;
  config.pin_d7 = Y9_GPIO_NUM;
  config.pin_xclk = XCLK_GPIO_NUM;
  config.pin_pclk = PCLK_GPIO_NUM;
  config.pin_vsync = VSYNC_GPIO_NUM;
  config.pin_href = HREF_GPIO_NUM;
  config.pin_sccb_sda = SIOD_GPIO_NUM;
  config.pin_sccb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn = PWDN_GPIO_NUM;
  config.pin_reset = RESET_GPIO_NUM;
  config.xclk_freq_hz = 10000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.frame_size = psramFound() ? FRAMESIZE_SVGA : FRAMESIZE_QVGA;
  config.jpeg_quality = 15;
  config.fb_count = 1;
  config.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  config.fb_location = psramFound() ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;

  const esp_err_t error = esp_camera_init(&config);
  if (error != ESP_OK) {
    Serial.printf("ERROR: no se pudo iniciar la camara (0x%x).\n", error);
    return false;
  }

  sensor_t* sensor = esp_camera_sensor_get();
  if (sensor) {
    Serial.printf("Camara inicializada; PID 0x%04X, PSRAM %s.\n",
                  sensor->id.PID, psramFound() ? "disponible" : "no disponible");
  }
  return true;
}

bool connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return true;

  Serial.println("Conectando a Wi-Fi...");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  const uint32_t startedAt = millis();
  while (WiFi.status() != WL_CONNECTED &&
         millis() - startedAt < WIFI_TIMEOUT_MS) {
    delay(250);
  }
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("ERROR: Wi-Fi no disponible; no se capturo ni guardo una foto.");
    return false;
  }

  Serial.print("Wi-Fi conectado; IP local: ");
  Serial.println(WiFi.localIP());
  return true;
}

bool synchronizeClock() {
  if (time(nullptr) > 1700000000) return true;

  Serial.println("Sincronizando hora UTC por NTP...");
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  const uint32_t startedAt = millis();
  while (time(nullptr) <= 1700000000 &&
         millis() - startedAt < CLOCK_TIMEOUT_MS) {
    delay(250);
  }
  if (time(nullptr) <= 1700000000) {
    Serial.println("ERROR: no se obtuvo hora valida; no se capturo la foto.");
    return false;
  }
  return true;
}

void makeEventId(char* eventId, size_t capacity) {
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof(bytes));
  bytes[6] = (bytes[6] & 0x0F) | 0x40;
  bytes[8] = (bytes[8] & 0x3F) | 0x80;
  snprintf(eventId, capacity,
           "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
           bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5],
           bytes[6], bytes[7], bytes[8], bytes[9], bytes[10], bytes[11],
           bytes[12], bytes[13], bytes[14], bytes[15]);
}

bool makeOccurredAt(char* timestamp, size_t capacity) {
  timeval now;
  if (gettimeofday(&now, nullptr) != 0) return false;

  tm utc;
  if (gmtime_r(&now.tv_sec, &utc) == nullptr) return false;

  const int written = snprintf(
      timestamp, capacity, "%04d-%02d-%02dT%02d:%02d:%02d.%03ldZ",
      utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday, utc.tm_hour, utc.tm_min,
      utc.tm_sec, now.tv_usec / 1000);
  return written > 0 && static_cast<size_t>(written) < capacity;
}

bool appendMetadataMeasurement(char* metadata, size_t capacity, size_t& length,
                               const char* key, float value) {
  if (!isfinite(value)) return true;
  if (length >= capacity) return false;

  const size_t remaining = capacity - length;
  const String formattedValue(value, 2);
  const int written = snprintf(metadata + length, remaining, ",\"%s\":%s",
                               key, formattedValue.c_str());
  if (written < 0 || static_cast<size_t>(written) >= remaining) return false;
  length += static_cast<size_t>(written);
  return true;
}

bool makeMetadata(char* metadata, size_t capacity, const char* eventId,
                  const char* occurredAt, float temperatureC,
                  float humidityRh) {
  const int written = snprintf(metadata, capacity,
                               "{\"event_id\":\"%s\",\"occurred_at\":\"%s\"",
                               eventId, occurredAt);
  if (written < 0 || static_cast<size_t>(written) >= capacity) return false;

  size_t length = static_cast<size_t>(written);
  if (!appendMetadataMeasurement(metadata, capacity, length, "temperature_c",
                                 temperatureC) ||
      !appendMetadataMeasurement(metadata, capacity, length, "humidity_rh",
                                 humidityRh) ||
      capacity - length < 2) {
    return false;
  }

  return snprintf(metadata + length, capacity - length, "}") == 1;
}

bool responseContainsEventId(const String& body, const char* eventId) {
  const int keyPosition = body.indexOf("\"event_id\"");
  if (keyPosition < 0) return false;
  const int colonPosition = body.indexOf(':', keyPosition + 10);
  if (colonPosition < 0) return false;
  const int valueStart = body.indexOf('"', colonPosition + 1);
  if (valueStart < 0) return false;
  const int valueEnd = body.indexOf('"', valueStart + 1);
  if (valueEnd < 0) return false;
  return body.substring(valueStart + 1, valueEnd) == eventId;
}

void captureAndUpload() {
  const float temperatureC = environmentalSensor.readTemperature();
  const float humidityRh = environmentalSensor.readHumidity();
  if (!isfinite(temperatureC) || !isfinite(humidityRh)) {
    Serial.println("AVISO: lectura DHT11 no valida; se omitiran los valores invalidos.");
  }
  if (isfinite(temperatureC)) {
    Serial.print("Temperatura: ");
    Serial.print(temperatureC, 1);
    Serial.println(" C");
  }
  if (isfinite(humidityRh)) {
    Serial.print("Humedad relativa: ");
    Serial.print(humidityRh, 1);
    Serial.println(" %");
  }

  camera_fb_t* frame = esp_camera_fb_get();
  if (!frame) {
    Serial.println("ERROR: la camara no entrego una imagen.");
    return;
  }
  if (frame->format != PIXFORMAT_JPEG || frame->len < 4 ||
      frame->len > MAX_IMAGE_BYTES || frame->buf[0] != 0xFF ||
      frame->buf[1] != 0xD8) {
    Serial.printf("ERROR: JPEG invalido o fuera de limite (%u bytes); se descarta.\n",
                  static_cast<unsigned>(frame->len));
    esp_camera_fb_return(frame);
    return;
  }

  char eventId[37];
  char occurredAt[25];
  makeEventId(eventId, sizeof(eventId));
  if (!makeOccurredAt(occurredAt, sizeof(occurredAt))) {
    Serial.println("ERROR: no se pudo crear la fecha UTC; se descarta la foto.");
    esp_camera_fb_return(frame);
    return;
  }

  char metadata[192];
  if (!makeMetadata(metadata, sizeof(metadata), eventId, occurredAt,
                    temperatureC, humidityRh)) {
    Serial.println("ERROR: no se pudieron preparar los metadatos.");
    esp_camera_fb_return(frame);
    return;
  }

  char boundary[64];
  snprintf(boundary, sizeof(boundary), "----chromat-%s", eventId);
  char prefix[640];
  const int prefixLength = snprintf(
      prefix, sizeof(prefix),
      "--%s\r\n"
      "Content-Disposition: form-data; name=\"metadata\"\r\n"
      "Content-Type: application/json\r\n\r\n"
      "%s\r\n"
      "--%s\r\n"
      "Content-Disposition: form-data; name=\"image\"; filename=\"capture.jpg\"\r\n"
      "Content-Type: image/jpeg\r\n\r\n",
      boundary, metadata, boundary);
  char suffix[96];
  const int suffixLength = snprintf(suffix, sizeof(suffix), "\r\n--%s--\r\n",
                                    boundary);
  if (prefixLength <= 0 || static_cast<size_t>(prefixLength) >= sizeof(prefix) ||
      suffixLength <= 0 || static_cast<size_t>(suffixLength) >= sizeof(suffix)) {
    Serial.println("ERROR: no se pudo preparar el formulario multipart.");
    esp_camera_fb_return(frame);
    return;
  }

  MultipartStream multipart(
      reinterpret_cast<const uint8_t*>(prefix), prefixLength,
      frame->buf, frame->len,
      reinterpret_cast<const uint8_t*>(suffix), suffixLength);
  const size_t bodyLength = static_cast<size_t>(prefixLength) + frame->len +
                            static_cast<size_t>(suffixLength);

  WiFiClientSecure tlsClient;
  tlsClient.setCACert(ROOT_CA_CERT);
  HTTPClient http;
  http.setTimeout(20000);
  http.setConnectTimeout(15000);

  if (!http.begin(tlsClient, SERVER_URL)) {
    Serial.println("ERROR: no se pudo preparar la conexion HTTPS; foto descartada.");
    esp_camera_fb_return(frame);
    return;
  }
  http.addHeader("Authorization", String("Bearer ") + SOURCE_API_KEY);
  http.addHeader("Content-Type",
                 String("multipart/form-data; boundary=") + boundary);

  Serial.printf("Enviando evento %s (%u bytes JPEG)...\n", eventId,
                static_cast<unsigned>(frame->len));
  const int statusCode = http.sendRequest("POST", &multipart, bodyLength);
  if (statusCode < 0) {
    Serial.printf("ERROR de red/TLS: %s. Foto descartada; no hay cola ni reintento.\n",
                  http.errorToString(statusCode).c_str());
  } else {
    const String responseBody = http.getString();
    if ((statusCode == HTTP_CODE_ACCEPTED || statusCode == HTTP_CODE_OK) &&
        responseContainsEventId(responseBody, eventId)) {
      Serial.printf("Servidor acepto el evento %s (HTTP %d). La clasificacion es asincrona.\n",
                    eventId, statusCode);
    } else {
      Serial.printf("Servidor respondio HTTP %d para %s. Foto descartada; respuesta: ",
                    statusCode, eventId);
      Serial.println(responseBody);
    }
  }

  http.end();
  esp_camera_fb_return(frame);
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\nCHROMAT ESP32-CAM: captura, DHT11 y envio inmediato, sin cola local.");

  if (String(WIFI_SSID) == "TU_WIFI_2_4_GHZ" ||
      String(WIFI_PASSWORD) == "TU_CLAVE_WIFI" ||
      String(SERVER_URL).indexOf("TU_HOST") >= 0 ||
      String(SOURCE_API_KEY) == "PEGA_AQUI_LA_API_KEY_DE_LA_FUENTE" ||
      String(ROOT_CA_CERT).indexOf("PEGA_AQUI") >= 0) {
    Serial.println("ERROR: configura Wi-Fi, URL, API key y CA publica antes de usar.");
    return;
  }

  WiFi.mode(WIFI_STA);
  environmentalSensor.begin();
  if (!initializeCamera()) return;
  firmwareReady = true;
}

void loop() {
  if (!firmwareReady) {
    delay(1000);
    return;
  }

  if (!connectWiFi()) {
    delay(10000);
    return;
  }
  if (!synchronizeClock()) {
    delay(10000);
    return;
  }

  captureAndUpload();
  delay(CAPTURE_INTERVAL_MS);
}

