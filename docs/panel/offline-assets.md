# Activos locales del panel (operación offline)

El panel de CHROMAT se sirve desde la propia VM y debe funcionar **sin
Internet**: no usa CDN, fuentes externas ni peticiones a terceros. Nginx
publica `web/public` bajo `/panel/` desde el mismo origen que `/api`, por lo
que el navegador solo necesita alcanzar la VM por LAN/TLS.

La decisión está en
[ADR-0011](../adr/0011-eliminacion-de-eventos-y-analitica-del-panel.md); el
contrato de endpoints en [api-contract.md](api-contract.md).

## Dependencias y versiones

Versiones exactas fijadas en `web/tailwind/package.json` (sin rangos):

| Dependencia | Versión | Uso | Origen |
|---|---|---|---|
| Tailwind CSS | `4.3.5` | Estilos compilados a `app.css` | `devDependencies` (`tailwindcss` y `@tailwindcss/cli`) |
| jQuery | `3.7.1` | AJAX y manipulación del DOM | `dependencies` |
| ApexCharts | `8.10.0` | Gráficas del panel | `dependencies` |

El repositorio no tiene runtime PHP ni framework de frontend: el panel es HTML
y JavaScript propio, y la API que consume es Node.js.

## Archivos versionados

```
web/tailwind/
  package.json           # versiones exactas
  package-lock.json      # resolución reproducible para npm ci
  input.css              # @import "tailwindcss" + @source del panel
  scripts/sync-vendor.mjs
  node_modules/          # ignorado por Git, no se versiona

web/public/              # servido por Nginx (montaje de solo lectura)
  index.html
  assets/
    css/app.css          # Tailwind compilado y minificado (generado, versionado)
    js/jquery.min.js     # copiado de node_modules (generado, versionado)
    js/apexcharts.min.js # copiado de node_modules (generado, versionado)
    js/apexcharts.css    # copiado de node_modules (generado, versionado)
    js/                  # también módulos propios del panel (cliente HTTP, gráficas, estado)
    img/                 # iconos locales
```

Los artefactos generados **sí se versionan**: la VM y el arranque con Docker
Compose no ejecutan `npm` ni necesitan Node.js para el panel. `node_modules`
está cubierto por `.gitignore` (raíz y `web/tailwind/.gitignore`).

## Cómo reconstruir los activos

En la máquina de desarrollo (Fedora), desde la raíz del repositorio:

```bash
cd web/tailwind
npm ci
npm run build
```

- `npm ci` instala exactamente `package-lock.json` (requiere acceso a npm;
  solo es necesario para construir, no para operar).
- `npm run build` ejecuta `npm run vendor` (copia jQuery/ApexCharts) y luego
  `tailwindcss -i ./input.css -o ../public/assets/css/app.css --minify`.
- `npm run watch` recompila `app.css` mientras se edita el panel.

Después del build hay que versionar los archivos generados y revisar el diff:

```bash
git status --short web/public web/tailwind
git diff --stat -- web/public/assets/css/app.css web/public/assets/js
```

## Cómo copia jQuery y ApexCharts

`web/tailwind/scripts/sync-vendor.mjs` copia desde `node_modules` hacia
`web/public/assets/js/`:

| Origen | Destino |
|---|---|
| `node_modules/jquery/dist/jquery.min.js` | `jquery.min.js` |
| `node_modules/apexcharts/dist/apexcharts.min.js` | `apexcharts.min.js` |
| `node_modules/apexcharts/dist/apexcharts.css` | `apexcharts.css` |

El script crea el directorio destino si falta e imprime el tamaño copiado. No
descarga nada: solo copia archivos ya instalados por npm.

## Requisitos en tiempo de ejecución

- Sin Internet, sin CDN y sin fuentes externas. El CSS del panel usa la pila de
  tipografías del sistema (`ui-sans-serif`, `system-ui`, `Segoe UI`, etc.).
- Todos los recursos se piden al mismo origen: `https://IP_VM/panel/...` para
  activos y `https://IP_VM/api/v1/...` para datos.
- `compose.yaml` monta `./web/public:/usr/share/nginx/html:ro`; Nginx resuelve
  `/panel/` con `try_files $uri $uri/ /panel/index.html`.
- Las gráficas y el DOM se generan en el navegador; no hay llamadas a servicios
  de terceros.

## Cómo verificar la operación offline

1. Comprobar que los archivos propios no referencian URLs externas:

   ```bash
   grep -RInE 'https?://' web/public \
     --exclude='jquery.min.js' --exclude='apexcharts.min.js' \
     --exclude='apexcharts.css'
   ```

   No debe haber resultados. Las librerías vendorizadas no hacen peticiones;
   el bundle de ApexCharts solo contiene URIs de espacio de nombres XML
   (`http://www.w3.org/2000/svg`, `http://www.w3.org/1999/xhtml`,
   `http://www.w3.org/1999/xlink`), que son identificadores y no descargas.

2. Abrir `https://IP_VM/panel/` y confirmar en las herramientas del navegador
   (pestaña Red) que todas las peticiones van al host de la VM. Con el modo
   offline del navegador activo, la interfaz debe seguir cargando y solo fallar
   las llamadas a la API, no los estilos ni las librerías.

3. Revisar que `web/public/index.html` no tenga `<script src="https://...">`
   ni `@import url(https://...)` en `input.css`/`app.css`.

## Cómo actualizar una dependencia

1. Cambiar la versión exacta en `web/tailwind/package.json`.
2. Ejecutar `npm install` para actualizar `package-lock.json`.
3. Ejecutar `npm run build` y verificar que se regeneraron `app.css` y los
   archivos vendorizados.
4. Versionar juntos `package.json`, `package-lock.json`, `app.css` y los
   archivos de `web/public/assets/js/`; nunca `node_modules`.
5. Repetir la verificación offline y probar el panel antes de hacer commit.

Si se añaden clases Tailwind para archivos fuera de `web/public`, hay que
ampliar el `@source "../public/**/*.{html,js}"` de `input.css` para que el
compilador las detecte.
