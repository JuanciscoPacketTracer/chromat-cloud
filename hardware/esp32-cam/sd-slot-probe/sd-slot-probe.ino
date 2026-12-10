#include <Arduino.h>
#include <SD_MMC.h>

static const char* const PROBE_PATH = "/_esp32_sd_probe.tmp";
static const char* const PROBE_CONTENT = "chromat-sd-probe-v1";

void printCardInfo() {
  const uint8_t type = SD_MMC.cardType();
  if (type == CARD_NONE) {
    Serial.println("No se detecto una tarjeta.");
    return;
  }

  const char* typeName = "desconocido";
  if (type == CARD_MMC) typeName = "MMC";
  else if (type == CARD_SD) typeName = "SDSC";
  else if (type == CARD_SDHC) typeName = "SDHC/SDXC";

  Serial.printf("Tarjeta: %s, capacidad: %llu MB, usados: %llu MB\n",
                typeName,
                SD_MMC.totalBytes() / (1024ULL * 1024ULL),
                SD_MMC.usedBytes() / (1024ULL * 1024ULL));
}

bool testFileReadWrite() {
  if (SD_MMC.exists(PROBE_PATH)) {
    Serial.printf("Prueba de escritura omitida: ya existe %s; no se sobrescribe.\n",
                  PROBE_PATH);
    return false;
  }

  File output = SD_MMC.open(PROBE_PATH, FILE_WRITE);
  if (!output) {
    Serial.println("ERROR: no se pudo crear el archivo de prueba.");
    return false;
  }
  output.println(PROBE_CONTENT);
  output.flush();
  output.close();

  File input = SD_MMC.open(PROBE_PATH, FILE_READ);
  if (!input) {
    Serial.println("ERROR: se escribio, pero no se pudo volver a abrir el archivo.");
    return false;
  }
  const String actual = input.readStringUntil('\n');
  input.close();

  if (actual != PROBE_CONTENT) {
    Serial.println("ERROR: el contenido leido no coincide; se conserva el archivo para diagnostico.");
    return false;
  }

  if (!SD_MMC.remove(PROBE_PATH)) {
    Serial.println("AVISO: lectura y escritura correctas, pero no se pudo borrar el archivo temporal.");
    return false;
  }

  Serial.println("Lectura y escritura verificadas; archivo temporal eliminado.");
  return true;
}

void runProbe(bool oneBit) {
  Serial.printf("\n--- Prueba SD_MMC %s ---\n", oneBit ? "1-bit" : "4-bit");
  Serial.println("Se usan los pines SD_MMC predeterminados del ESP32 clasico.");
  Serial.println("Esta prueba requiere el flex de camara desconectado con la placa apagada.");
  Serial.println("La camara no se inicializa; esta prueba no demuestra coexistencia.");

  if (!SD_MMC.begin("/sdcard", oneBit, false)) {
    Serial.println("No se pudo montar la tarjeta. No se intento formatearla.");
    SD_MMC.end();
    return;
  }

  printCardInfo();
  testFileReadWrite();
  SD_MMC.end();
  Serial.println("Prueba terminada.");
}

void printMenu() {
  Serial.println("\nEnvia 1 para probar SD_MMC 1-bit, 4 para 4-bit.");
  Serial.println("Antes: apaga/desconecta la placa y retira el flex de camara sin forzar el conector.");
  Serial.println("No se inicializa la camara ni se formatea la tarjeta.");
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\nESP32-CAM: prueba aislada de la ranura microSD");
  printMenu();
}

void loop() {
  if (!Serial.available()) return;

  const char command = Serial.read();
  if (command == '1') {
    runProbe(true);
    printMenu();
  } else if (command == '4') {
    runProbe(false);
    printMenu();
  }
}
