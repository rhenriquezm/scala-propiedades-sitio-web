# Servidor de Scala Propiedades

Sirve el sitio público y el panel de administración (Node 24.6.0).

## En tu computador

    nvm use
    npm install
    npm start          # usa servidor/.env

Sitio en `http://localhost:PUERTO/` y panel en `/admin/`. `npm test` usa copias temporales.

## Almacenamiento

- **Con `BD_NOMBRE`** (hosting): MySQL o MariaDB. Las tablas se crean solas.
- **Sin `BD_NOMBRE`** (tu Mac): archivos en `datos/`.

Las fotos quedan en `sitio/assets/img/propiedades/` en ambos casos.

El sitio público lee el catálogo desde `GET /api/publico/propiedades` (sin sesión, solo
lectura). En el primer arranque con base de datos se importa
`datos/propiedades.json` o, si no existe, `sitio/js/data.js`. No se vuelve a importar.

| Tabla | Contenido |
|---|---|
| `propiedades` | Catálogo |
| `contenido` | Textos e imágenes del sitio, con sus 30 versiones anteriores |
| `usuarios` | Administradores: datos y clave cifrada |
| `sesiones` | Sesiones abiertas |
| `respaldos` | 30 copias previas a cada cambio |
| `estado` | Marca de importación |

## Contenido del sitio

En el panel, sección **Contenido**, se editan textos, imágenes, servicios, equipo y datos de
contacto. Al publicar, el servidor vuelve a generar `sitio/index.html`, `sitio/privacidad.html`
y `sitio/css/contenido.css` a partir de `plantillas/`. También lo hace al arrancar.

**El diseño se modifica en `plantillas/`**: los cambios hechos a mano en esas dos páginas de
`sitio/` se pierden. La carpeta `sitio/` debe permitir escritura al proceso de Node.

## Formulario de contacto

«Enviar por correo» lo manda el servidor al **correo de contacto** definido en el panel. Necesita
`SMTP_SERVIDOR`, `SMTP_PUERTO` (465), `SMTP_USUARIO` y `SMTP_CLAVE`: los datos de una casilla del
hosting. Máximo 5 envíos por visitante cada 15 minutos. Los mensajes no se guardan.

## Modo mantenimiento

Panel → **Contenido** → **Modo mantenimiento**. Al publicar activado, `index.html` y
`privacidad.html` muestran el aviso. Los administradores ven el sitio real en `/vista-previa`.
Para volver, desactívalo y publica.

## Cuentas de administrador

Se gestionan en el panel, sección **Usuarios**: crear, editar, desactivar, eliminar y cambiar
contraseñas. Todas tienen acceso completo. Las claves se guardan cifradas (scrypt).

La primera cuenta se crea desde `SCALA_USUARIO` y `SCALA_CLAVE` solo si no existe ninguna;
después esas variables se ignoran y conviene quitarlas.

No hay recuperación por correo: otro administrador asigna una clave nueva. Si nadie puede entrar,
vacía la tabla `usuarios` en phpMyAdmin (o borra `datos/usuarios.json`), define las dos variables
y reinicia.

## En cPanel

Sube `app.cjs`, `package.json`, `package-lock.json`, `src/` y `plantillas/`; presiona **Run NPM Install**.
No subas `.env`, `node_modules/`, `datos/` ni `pruebas/`.

Variables: `SCALA_SITIO`, `SCALA_USUARIO`, `SCALA_CLAVE`, `HTTPS=1`, `BD_SERVIDOR=localhost`,
`BD_NOMBRE`, `BD_USUARIO`, `BD_CLAVE`.

`js/data.js` solo sirve para la primera importación. Cuando las tablas ya tengan las
propiedades puedes borrarlo.

Respalda la base (cPanel → Copias de seguridad) y `sitio/assets/img/propiedades/`.
