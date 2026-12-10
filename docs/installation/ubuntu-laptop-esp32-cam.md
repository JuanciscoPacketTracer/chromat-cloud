# Instalar CHROMAT en una laptop Ubuntu y conectar una ESP32-CAM

Guía para instalar el servidor CHROMAT en una laptop con Ubuntu Server,
administrarla por SSH y recibir capturas de una ESP32-CAM en la misma red.
Los comandos del servidor se ejecutan en la sesión SSH, desde el checkout del
repositorio. El firmware se compila y carga desde una computadora conectada
físicamente a la placa por USB.

Esta ruta usa Docker Compose y certificados de laboratorio. El ejemplo de
instalación del repositorio apunta a Ubuntu Server 26.04 LTS AMD64; para otras
versiones de Ubuntu consulte su guía específica y use el repositorio de Docker
correspondiente a esa versión. No exponga este servidor de laboratorio a
Internet ni configure reenvío del puerto 443 en el router.

## 1. Instalar Docker y clonar el proyecto

Conéctese a la laptop por SSH y compruebe Ubuntu, arquitectura y las
direcciones de red:

```bash
cat /etc/os-release
uname -m
ip -br -4 addr
```

La arquitectura esperada para esta guía es `x86_64`. Identifique la IPv4 de la
interfaz conectada a la red local; no use una dirección de Docker como
`172.17.x.x`. Reserve esa dirección en el router para que no cambie. La
ESP32-CAM debe conectarse a una red que pueda alcanzar esa dirección.

Instale Docker Engine, el plugin Compose y Git siguiendo el
[procedimiento oficial para Ubuntu](https://docs.docker.com/engine/install/ubuntu/).
En una instalación limpia, la secuencia es:

```bash
sudo apt update
sudo apt install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
```

El siguiente ejemplo corresponde a Ubuntu 26.04 (`resolute`) AMD64. Si la
versión o arquitectura informada arriba es diferente, **no copie `resolute`
ni `amd64` a ciegas**: use la suite y arquitectura de su sistema según la guía
oficial de Docker.

```bash
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<'EOF'
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: resolute
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io \
  docker-buildx-plugin docker-compose-plugin git
sudo systemctl enable --now docker
sudo docker compose version
sudo docker run --rm hello-world
```

Clone la rama que contiene esta versión del proyecto (si el equipo ya publicó
la guía en otra rama, sustituya el nombre de rama):

```bash
git clone --branch research/wayfinder-deployment-baseline --single-branch \
  https://github.com/JuanciscoPacketTracer/chromat-cloud.git
cd chromat-cloud
```

## 2. Preparar la configuración inicial

Use la IPv4 local elegida en el paso anterior como `IP_LAPTOP`. Ejecute esta
preparación **solo en una instalación nueva**. Si `.env`, `secrets/` o
`certs/dev/` ya existen, deténgase y no los sobrescriba: pueden contener la
configuración y las credenciales de una instalación activa.

```bash
(
  set -e
  if [ -e .env ] || [ -e secrets ] || [ -e certs/dev ]; then
    echo 'La configuración ya existe; no se sobrescribió.' >&2
    exit 1
  fi
  umask 077
  cp .env.example .env
  mkdir secrets
  openssl rand -hex 32 > secrets/db_password
  openssl rand -hex 32 > secrets/db_root_password
  CHROMAT_VM_IP=IP_LAPTOP bash scripts/dev-tls.sh
  sudo docker compose config --quiet
)
```

Reemplace `IP_LAPTOP` por la IPv4 real antes de ejecutar el bloque, por
ejemplo `192.168.1.50`. El certificado incluirá esa IP; por ello la URL del
ESP32-CAM debe usar exactamente esa dirección. Estos certificados son para
desarrollo en una red local, no para un servicio público.

Si UFW está activo, permita TCP/443 solo desde la subred local, sustituyendo
el ejemplo por la subred real de su red. No active UFW remotamente sin revisar
antes sus reglas de SSH:

```bash
sudo ufw status
sudo ufw allow from 192.168.1.0/24 to any port 443 proto tcp
```

No abra ni reenvíe el puerto 443 desde Internet. Si los dispositivos Wi-Fi
están aislados entre sí (por ejemplo, una red de invitados), cambie la
ESP32-CAM a la red local autorizada.

## 3. Arrancar CHROMAT y crear el operador

Construya y arranque los servicios desde la raíz del repositorio:

```bash
sudo docker compose up -d --build --wait --wait-timeout 180
sudo docker compose ps
curl --fail --cacert certs/dev/ca.crt https://IP_LAPTOP/health/ready
```

Reemplace `IP_LAPTOP` por la misma dirección usada para generar el
certificado. La respuesta esperada es `{"status":"ready"}`.

Cree una contraseña de operador localmente en el servidor. No aparecerá al
escribirla; no la incluya en comandos ni la comparta:

```bash
(
  umask 077
  set -C
  read -r -s -p 'Contraseña nueva para admin: ' password
  printf '\n'
  test -n "$password" && printf '%s\n' "$password" > secrets/operator_password
)
```

```bash
sudo docker compose run --rm --no-deps \
  -v "$PWD/secrets/operator_password:/run/secrets/operator_password:ro" \
  -e OPERATOR_PASSWORD_FILE=/run/secrets/operator_password \
  api npm run create-operator -- admin
```

Abra el panel desde un equipo que confíe en la CA de laboratorio:
`https://IP_LAPTOP/panel/`. Para advertir al navegador que esta CA es de
laboratorio, transfiera **solo** el certificado público `ca.crt`; no copie
`ca.key` ni `server.key`. La ESP32-CAM también necesitará el contenido de
`ca.crt` para validar HTTPS.

## 4. Crear una fuente de monitoreo

En el servidor, con la base de datos en ejecución, cree una fuente real para
la cámara. Personalice el nombre y el cultivo:

```bash
sudo docker compose run --rm --no-deps api npm run create-source -- \
  --name "ESP32-CAM Huerta" \
  --crop "mandarina criolla"
```

El comando imprime un JSON que incluye `source_id` y `api_key`. La clave se
muestra **una sola vez**: guárdela temporalmente en un lugar privado para
configurar la placa. El servidor guarda un hash, no puede volver a mostrar esa
clave. No la pongas en Git, mensajes, capturas de pantalla ni el monitor
serial. La fuente creada así es real (`is_test: false`).

## 5. Configurar y cargar el firmware

La cámara debe tener conectividad Wi-Fi de **2.4 GHz** y poder llegar a la
laptop por TCP/443. En la computadora conectada por USB a la placa, abra
Arduino IDE y el sketch
[`immediate-uploader.ino`](../../hardware/esp32-cam/immediate-uploader/immediate-uploader.ino).
El firmware de este prototipo usa el mapa de pines incluido en ese sketch;
confirme que su placa sea compatible antes de cargarlo.

En la carpeta del sketch, copie la plantilla excluida de Git:

```bash
cp secrets.example.h secrets.h
```

Edite `secrets.h` localmente y complete:

- `WIFI_SSID` y `WIFI_PASSWORD`: credenciales de la red Wi-Fi de 2.4 GHz.
- `SERVER_URL`: `https://IP_LAPTOP/api/v1/events`, con la misma IP del
  certificado.
- `SOURCE_API_KEY`: la clave emitida al crear la fuente.
- `ROOT_CA_CERT`: reemplace el texto de ejemplo por el certificado público
  completo de `certs/dev/ca.crt`, incluyendo las líneas
  `-----BEGIN CERTIFICATE-----` y `-----END CERTIFICATE-----`.

Para obtener el certificado público desde la computadora con Arduino IDE,
puede copiarlo por SSH (ajuste usuario, dirección y ruta del checkout):

```bash
scp USUARIO@IP_LAPTOP:~/chromat-cloud/certs/dev/ca.crt ./ca.crt
```

Abra `ca.crt` con un editor de texto y copie su contenido en la cadena PEM de
`ROOT_CA_CERT`. **Nunca** use `ca.key`, la clave TLS privada o una opción que
desactive la validación del certificado. Si el directorio del repositorio no
está en `~/chromat-cloud`, ajuste la ruta de `scp`.

En Arduino IDE seleccione **ESP32 Dev Module**, habilite PSRAM, configure flash
DIO a 40 MHz, 4 MB, velocidad de carga 115200 y un esquema con espacio de
aplicación suficiente (por ejemplo, **Huge APP**). Cargue el programa por USB
y abra el monitor serie a 115200 baudios.

Para el módulo de tres pines, el firmware asume un DHT11: conecte `+` a 3,3 V,
`-` a GND y `OUT` a GPIO 21. Confirme que el sensor diga DHT11; si dice DHT22,
cambie `DHT_SENSOR_TYPE` a `DHT22` en el sketch. Instale en Arduino IDE, desde
Library Manager, **DHT sensor library** de Adafruit y **Adafruit Unified
Sensor**. No conecte una salida de 5 V a un GPIO de la ESP32-CAM.

Al arrancar, el firmware conecta Wi-Fi, sincroniza la hora por NTP, toma una
lectura del sensor y envía la fotografía y las mediciones válidas por HTTPS.
Después repite cada cinco minutos. Una respuesta HTTP `200` o `202` con el
mismo `event_id` significa que el servidor aceptó el evento; el procesamiento
de la imagen ocurre de forma asíncrona. Revise las mediciones y el evento
desde el panel.

## 6. Comprobar y resolver problemas

- **El panel no carga o la cámara no conecta:** confirme `IP_LAPTOP`, que
  ambos dispositivos pueden comunicarse en la red local, que los clientes
  Wi-Fi no están aislados y que UFW permite TCP/443 desde esa red.
- **Error TLS/certificado:** `SERVER_URL` debe usar la IP que se incluyó en el
  certificado y `ROOT_CA_CERT` debe contener la CA correspondiente. No omita
  la verificación TLS. Si la IP cambia, reserve una IP estable o genere
  explícitamente certificados nuevos y actualice la CA en la placa.
- **HTTP 401/403:** revise que `SOURCE_API_KEY` sea la clave completa de la
  fuente activa, no la contraseña del operador.
- **HTTP 413:** el servidor limita la solicitud a 10 MiB. Reduzca la
  resolución/calidad de imagen si excede el límite.
- **No sincroniza la hora:** la placa necesita acceso DNS y salida a NTP para
  obtener la hora antes de tomar una foto.
- **Error en el servidor:** revise `sudo docker compose ps` y
  `sudo docker compose logs --tail=100 nginx api worker inference`.

Este firmware es un prototipo de envío inmediato: **no usa microSD, no crea
cola local y no reintenta ni recupera una fotografía fallida**. Si se corta
la red o el servidor rechaza la captura, esa foto se descarta. La
clasificación CNN disponible es un simulador, no un modelo entrenado. Para el
alcance y límites técnicos, consulte la
[especificación del módulo IoT](../modulo-iot-esp32-cam.md).
