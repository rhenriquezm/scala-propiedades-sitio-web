# CI/CD y despliegue

## Workflows

| Archivo | Cuándo | Qué hace |
|---|---|---|
| `.github/workflows/ci.yml` | PR y ramas ≠ main | `npm ci` + `npm test` del servidor; sintaxis JS, archivos clave y ausencia de secretos en el sitio |
| `.github/workflows/deploy.yml` | push a `main` o manual | Ejecuta CI y luego despliega por FTP solo las carpetas que cambiaron |

Despliegue por FTP (FTP-Deploy-Action): sube solo diferencias, guarda su estado en
`.ftp-deploy-sync-state.json` en el servidor (los archivos que empiezan con punto los bloquea `.htaccess`).

### Qué NO se sube (para no pisar lo que el panel genera en producción)

Sitio: `index.html`, `privacidad.html`, `css/contenido.css`, `propiedades/**` (una página por propiedad), `sitemap.xml` y
`assets/img/propiedades/**` los regenera/guarda el servidor Node (al arrancar y al guardar desde el panel). Los cambios de diseño van en
`servidor/plantillas/` y se reflejan al reiniciar la app.

`.htaccess` (raíz de `public_html/`): lo administra cPanel (bloque de Passenger de la app Node). Si cambias `sitio/.htaccess`, copia las reglas a mano debajo de ese bloque. El de `admin/` sí se despliega.

Servidor: `.env`, `datos/`, `pruebas/`, `node_modules/`, `README.md`.

> **Primera vez** (o para restaurar): Actions → Deploy → *Run workflow* → objetivo `ambos` y marca
> **incluir_generados**.

### Reinicio de la app

Tras subir `servidor/` el workflow actualiza `scalapropiedades-app/tmp/restart.txt`, lo que hace
que Passenger reinicie la app. **Si cambió `package.json`/`package-lock.json`**, entra a cPanel →
Setup Node.js App → **Run NPM Install** (FTP no puede ejecutarlo).

## Configuración en GitHub (una sola vez)

1. Settings → Environments → crea **produccion** (opcional: agrega revisores requeridos).
2. En ese environment (o en Repository secrets) crea:

   | Secret | Valor |
   |---|---|
   | `FTP_SERVER` | `scalapropiedades.cl` (alternativo: `srv3.cpanelhost.cl`) |
   | `FTP_USERNAME` | usuario FTP de cPanel |
   | `FTP_PASSWORD` | contraseña FTP |

   Con la CLI: `gh secret set FTP_PASSWORD --env produccion` (te pide el valor sin dejarlo en el historial).

3. Variables opcionales (Settings → Variables) si algo difiere:
   `FTP_PROTOCOL` (`ftps` por defecto; usa `ftp` si el servidor no soporta TLS),
   `FTP_PORT` (21), `FTP_DIR_SITIO` (`public_html/`), `FTP_DIR_SERVIDOR` (`scalapropiedades-app/`).
4. Recomendado: proteger `main` (Settings → Branches) exigiendo que pase CI.

Si el certificado FTPS no coincide con el host, usa `srv3.cpanelhost.cl` como `FTP_SERVER`.

## Seguridad

- Nunca pegues contraseñas en chats, issues o commits. Si ya se compartió una, **cámbiala en cPanel** y actualiza el secret.
- Considera crear una cuenta FTP dedicada en cPanel limitada a `public_html` y `scalapropiedades-app`.
- `servidor/.env` y `servidor/datos/` están en `.gitignore`.

## Páginas de propiedades

Cada propiedad se publica en `https://www.scalapropiedades.cl/propiedades/<id>/` como HTML estático
(`public_html/propiedades/<id>/index.html`) que genera el servidor Node desde `servidor/plantillas/propiedad.html`.
Apache las entrega como cualquier archivo; un id inexistente cae en el `ErrorDocument 404` (`/404.html`) o, si Passenger
lo deriva a Node, en el mismo 404. `/propiedades/` es el catálogo completo (`propiedades/index.html`, generado desde `plantillas/propiedades.html`).
El servidor las regenera al arrancar y tras cada guardado de catálogo o contenido (también borra las de propiedades
eliminadas), junto con `sitemap.xml`. Por eso no se suben desde el repositorio. No requiere cambios en el `.htaccess` de cPanel.
Tras el primer despliegue de esta función, reinicia la app (el workflow ya lo hace) para que se generen las páginas.
