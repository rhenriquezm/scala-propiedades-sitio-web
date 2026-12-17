# Sitio web Scala Propiedades

HTML, CSS y JavaScript sin dependencias ni compilación. Las propiedades se leen de
`/api/publico/propiedades`, así que necesita el backend de `../servidor` (Node 24.6.0).

## Ver en tu computador

    cd ../servidor && npm start

## Agregar o editar propiedades

Se hace desde el panel `/admin/`. Ver `servidor/README.md`.

## Publicar

Sube el contenido de esta carpeta a la raíz del dominio, con HTTPS y la aplicación Node activa.

Apache o cPanel usan `.htaccess`. Si usas otro servidor, configura HTTPS y deja que Node atienda `/api/`.

Si el dominio no es `www.scalapropiedades.cl`, cámbialo en `index.html`, `robots.txt` y `sitemap.xml`.
