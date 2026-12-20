# Arquitectura y base de datos

Documento de referencia de cómo está armado Scala Propiedades: piezas, flujos principales, seguridad,
roles y esquema de base de datos. Los diagramas están en [docs/img/](img/) (PNG para leer, SVG editable).
Para el despliegue paso a paso ver [despliegue.md](despliegue.md).

## 1. Visión general

![Arquitectura general](img/arquitectura.png)

El sistema tiene dos mitades que viven en el mismo hosting cPanel:

| Pieza | Dónde vive | Qué hace |
|---|---|---|
| **Sitio público** | `sitio/` → `public_html/` (Apache) | Páginas estáticas, estilos, imágenes. Lo ve el visitante. |
| **Servidor** | `servidor/` → `scalapropiedades-app/` (Node 24 bajo Passenger) | API REST, cuentas y sesiones, validación, generación de páginas, envío de correo. |
| **Panel de administración** | `sitio/admin/` (HTML/JS estático) | Interfaz para editar propiedades, contenido y usuarios. Habla con la API. |
| **Base de datos** | MySQL / MariaDB del hosting | Propiedades, contenido, cuentas, sesiones y respaldos. |
| **Plantillas** | `servidor/plantillas/` | Diseño de `index.html`, `privacidad.html` y `propiedad.html`; el servidor las rellena con el contenido. |

### Quién habla con quién

- **Visitante → Apache:** recibe HTML, CSS, JS e imágenes. Solo dos llamadas a la API, ambas sin sesión:
  `GET /api/publico/propiedades` (catálogo, solo lectura) y `POST /api/publico/contacto` (formulario,
  máximo 5 envíos por visitante cada 15 minutos).
- **Admin / Editor → API:** todo lo demás pasa por `/api/*` con cookie de sesión y token CSRF.
- **Passenger** deriva a Node lo que Apache no resuelve como archivo (`/api/*` y `/vista-previa`).
- **Node → MySQL:** consultas con parámetros. **Node → disco:** fotos y páginas generadas. **Node → SMTP:** correo del formulario.
- **Sin base de datos** (`BD_NOMBRE` vacío, desarrollo local) Node guarda todo en archivos de `servidor/datos/`
  y además sirve el sitio estático.

### Estructura del repositorio

```
.
├── sitio/                 HTML/CSS/JS estático
│   ├── admin/             Panel (index, contenido, usuarios, clave, login)
│   ├── css/  js/  assets/
│   └── index.html …       generados por el servidor desde plantillas/
├── servidor/
│   ├── src/               app.js (API), cuentas.js, catalogo.js, contenido.js,
│   │                      sesiones.js, almacen-mysql.js, almacen-archivos.js, correo.js
│   ├── plantillas/        Diseño de las páginas generadas
│   ├── datos/             Solo modo archivos (en .gitignore)
│   └── pruebas/           node --test
├── docs/                  Esta documentación
└── .github/workflows/     ci.yml y deploy.yml
```

## 2. Publicar contenido del sitio

![Flujo de publicación](img/flujo-publicacion.png)

1. El panel pide `GET /api/contenido` y recibe el contenido con su **versión** (huella SHA-256).
2. Al publicar envía `PUT /api/contenido` con esa versión y el token CSRF.
3. El servidor valida cada campo contra `ESQUEMA` (`servidor/src/contenido.js`), la misma definición
   que dibuja los formularios del panel. Qué se acepta y qué largo máximo tiene vive en un solo lugar.
4. Dentro de una transacción compara la versión: si otra persona publicó antes responde **409** y no pisa nada.
5. Inserta una fila nueva en `contenido` (la última es la vigente; se conservan 30 anteriores).
6. Regenera `index.html`, `privacidad.html` y `css/contenido.css` desde `plantillas/`, y las páginas de propiedades (ver abajo).

El catálogo de propiedades funciona igual (`PUT /api/propiedades` con versión), pero guarda en la tabla
`propiedades` y deja una copia previa en `respaldos`. Cada guardado del catálogo (o del contenido) regenera `propiedades/<id>/index.html` (una página indexable por propiedad,
con SEO, JSON-LD y propiedades similares), borra las de propiedades eliminadas y reescribe `sitemap.xml`
(`servidor/src/propiedades-paginas.js`, plantilla `plantillas/propiedad.html`). También ocurre al arrancar.
Cada propiedad puede llevar una `descripcion` opcional (texto libre, párrafos separados por una línea en blanco, máx. 1500 caracteres; columna `descripcion` en MySQL, que se agrega sola a tablas existentes). Se muestra en la ficha y,
recortada a ~155 caracteres, es la meta description y og:description de la página (el JSON-LD lleva el texto completo); sin ella se usa un resumen de los datos.
El `index.html` también se regenera al cambiar el catálogo: incluye en `#propiedades` un listado con enlaces reales a cada ficha
(`ul.catalogo-estatico`, oculto visualmente y retirado por `main.js` al pintar el catálogo; `css/sin-js.css`, cargado solo en `<noscript>`, lo muestra sin JavaScript)
y un `ItemList` (máx. 50) en el JSON-LD. El inicio muestra solo 6 tarjetas (`#propiedades[data-catalogo="inicio"]`, sin paginador) y un botón «Ver todas las propiedades» (`#ver-todas`)
que lleva a `/propiedades/`, con los filtros activos en la dirección si hay más resultados de los que caben.
`/propiedades/` (`propiedades/index.html`, plantilla `plantillas/propiedades.html`) es el catálogo completo (`data-catalogo="completo"`, 12 por página): mismo `main.js` y mismos estilos que el inicio,
más filtro por sector, y la búsqueda vive en la dirección (`?q=&operacion=&tipo=&sector=&orden=&pagina=`, se puede compartir y «Atrás» la recupera). Trae listado estático con enlaces a cada ficha,
JSON-LD `CollectionPage` + `ItemList` (máx. 50) + migas, title/description propios y canonical; está en `sitemap.xml`, se regenera con el catálogo y en mantenimiento muestra la página de mantenimiento.
El botón «Escribir por el formulario» de la ficha enlaza a `/?propiedad=<id>#contacto`: `main.js` toma el título del listado estático del inicio (sin esperar a la API; el catálogo es respaldo) y,
si el campo Mensaje está vacío, deja escrito un saludo con el título y la URL (nada del texto viaja en la URL); luego muestra el formulario. Esta llegada tiene prioridad sobre la restauración
de filtros/tarjeta al volver de una ficha (`sessionStorage`, válida 30 min, misma ruta, una sola vez).
Las fotos se suben a `POST /api/fotos` y quedan como
archivos en `assets/img/propiedades/`; la base solo guarda la ruta.

## 3. Autenticación, sesiones y roles

![Autenticación y roles](img/autenticacion-roles.png)

### Sesión

- Contraseñas con **scrypt** (sal propia por cuenta). Mínimo 12 caracteres.
- Login limitado a 5 intentos por usuario+IP y 20 por IP; bloqueo de 15 minutos.
- Cookie `HttpOnly`, `SameSite=Strict` (`__Host-scala` con HTTPS). En MySQL no se guarda el identificador
  de sesión sino su SHA-256: leer la tabla no permite usar una sesión.
- La sesión expira a los 30 minutos sin actividad o a las 8 horas en total.
- Toda escritura exige el encabezado `X-CSRF-Token` y que el origen sea el mismo.
- Crear cuentas y cambiar contraseñas exige repetir la contraseña propia.
- Desactivar o eliminar una cuenta cierra sus sesiones; cambiar la propia contraseña cierra las otras.

### Roles

Hay dos roles, guardados en `usuarios.rol`:

| Rol | Puede |
|---|---|
| `admin` | Todo lo del editor **y** gestionar usuarios (crear, editar, activar/desactivar, eliminar, cambiar roles y contraseñas ajenas). |
| `editor` | Editar propiedades y contenido del sitio, usar la vista previa y cambiar **su propia** contraseña. |

- El rol se consulta **en cada petición**, así que un cambio de rol o una baja rige de inmediato.
- Los permisos se aplican en el servidor (`403` para un editor en `/api/usuarios`), no solo ocultando botones.
- Nadie puede quitarse su propio rol de admin, desactivarse ni eliminarse: siempre queda un administrador.
- Cuentas anteriores a los roles (sin valor) se tratan como `admin`. Una cuenta nueva sin rol explícito es `editor`.
- La primera cuenta sale de `SCALA_USUARIO` / `SCALA_CLAVE` solo si no existe ninguna, y es `admin`.

> **Nota sobre las páginas del panel:** en producción Apache entrega los `.html` de `/admin/` directamente.
> Lo que protege los datos es la API, no el HTML. Por eso `usuarios.js` redirige al inicio si la API responde 403
> y el menú oculta «Usuarios» a los editores. Cuando Node sirve el sitio (local) además redirige en el servidor.

## 4. Base de datos

![Esquema de base de datos](img/base-de-datos.png)

MySQL o MariaDB, `utf8mb4`, InnoDB. Las tablas se crean solas al arrancar (`CREATE TABLE IF NOT EXISTS`) y las columnas
nuevas de `usuarios` se agregan con `ALTER TABLE` si faltan, así una actualización no exige migraciones manuales.
Todas las consultas usan parámetros.

| Tabla | Clave | Contenido |
|---|---|---|
| `propiedades` | `id` | Catálogo. Se reescribe completo en cada guardado; `orden` es la posición. `fotos` y `datos` son JSON en texto. |
| `usuarios` | `usuario` | Cuentas: `sal` + `hash` (scrypt), perfil (`nombre`, `apellido`, `correo`, `telefono`, `cargo`), `rol` (`admin` por defecto), `activo`, `creado` y `acceso` (ms desde 1970). |
| `sesiones` | `id` (SHA-256) | Sesiones abiertas: `usuario` (FK → `usuarios`, `ON DELETE CASCADE`), `csrf`, `creada`, `ultimo`. |
| `contenido` | `id` autoincremental | Una fila por publicación (JSON). La última es la vigente; se conservan 30 anteriores. |
| `respaldos` | `id` autoincremental | Copia JSON del catálogo antes de cada guardado; se conservan 30. |
| `estado` | `clave` | Filas usadas como bloqueo entre procesos (`catalogo`, `usuarios`, `contenido`) y marca de importación inicial. |

**Única relación declarada:** `sesiones.usuario → usuarios.usuario`. Las demás tablas son independientes;
`respaldos` y `contenido` guardan instantáneas JSON, no claves foráneas.

**Concurrencia:** cada escritura toma un bloqueo (`SELECT … FOR UPDATE` sobre `estado`) y compara la versión que
tenía la persona al abrir el formulario. Si cambió, responde 409 en lugar de sobrescribir.

**Primer arranque:** el catálogo se importa una sola vez desde `servidor/datos/propiedades.json` o, si no existe,
desde `sitio/js/data.js`; después la marca en `estado` evita reimportar.

## 5. CI/CD

![CI/CD](img/ci-cd.png)

- Los Pull Request y las ramas distintas de `main` corren **CI**: `npm ci` + `npm test` del servidor, sintaxis de JS del
  sitio, archivos obligatorios y ausencia de secretos versionados.
- Un push a `main` corre **Deploy**: repite CI, detecta qué carpeta cambió y sube por FTPS solo las diferencias.
- No se suben los archivos que el panel genera o guarda en producción (`index.html`, `privacidad.html`,
  `css/contenido.css`, `propiedades/`, `sitemap.xml`, fotos de propiedades) ni el `.htaccess` raíz, que administra cPanel.
- Tras subir `servidor/` se actualiza `tmp/restart.txt` y Passenger reinicia la app. Si cambió
  `package.json`/`package-lock.json`, hay que ejecutar **Run NPM Install** en cPanel.

Detalles, secretos y variables en [despliegue.md](despliegue.md).

## 6. Seguridad en una mirada

| Capa | Medida |
|---|---|
| Transporte | HTTPS forzado, HSTS. |
| Navegador | CSP estricta sin scripts ni estilos en línea, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`. |
| Sesión | Cookie `HttpOnly` + `SameSite=Strict`, identificador guardado como hash, CSRF por sesión, verificación de origen. |
| Cuentas | scrypt, límite de intentos, confirmación con contraseña actual para acciones sensibles, roles verificados por petición. |
| Datos | Consultas parametrizadas, validación estricta de cada campo, las fotos se reducen en el navegador y el servidor solo acepta JPEG de hasta 6 MB. |
| Despliegue | Secretos en GitHub Environments, `.env` y `datos/` fuera del repositorio. |

## 7. Variables de entorno

Ver `servidor/.env.example`. Resumen: `SCALA_USUARIO`/`SCALA_CLAVE` (solo primera cuenta), `PUERTO`, `HOST`,
`HTTPS`, `CONFIAR_PROXY`, `BD_*` (activan MySQL), `SMTP_*` (activan el formulario de contacto).

## 8. Cómo regenerar los diagramas

Los SVG de `docs/img/` son editables con cualquier editor de texto o Inkscape. Los PNG se exportan con
Chrome en modo headless:

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars \
  --force-device-scale-factor=2 --window-size=1240,800 \
  --screenshot=docs/img/arquitectura.png file://$PWD/docs/img/arquitectura.svg
```
