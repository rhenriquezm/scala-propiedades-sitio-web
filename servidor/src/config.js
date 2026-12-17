import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function leerConfig(env = process.env) {
  return {
    puerto: Number(env.PUERTO || env.PORT || 3000),
    host: env.HOST || '127.0.0.1',
    usuario: env.SCALA_USUARIO,
    // Con BD_NOMBRE se usa MySQL; sin él, archivos.
    bd: env.BD_NOMBRE
      ? { servidor: env.BD_SERVIDOR || 'localhost', puerto: Number(env.BD_PUERTO || 3306), nombre: env.BD_NOMBRE, usuario: env.BD_USUARIO, clave: env.BD_CLAVE, socket: env.BD_SOCKET }
      : null,
    clave: env.SCALA_CLAVE,
    // Con SMTP_SERVIDOR el formulario de contacto envía los mensajes.
    smtp: env.SMTP_SERVIDOR
      ? { servidor: env.SMTP_SERVIDOR, puerto: Number(env.SMTP_PUERTO || 465), usuario: env.SMTP_USUARIO, clave: env.SMTP_CLAVE }
      : null,
    https: env.HTTPS === '1',
    confiarProxy: env.CONFIAR_PROXY === '1',
    sitio: path.resolve(env.SCALA_SITIO || path.join(raiz, '..', 'sitio')),
    datos: path.resolve(env.SCALA_DATOS || path.join(raiz, 'datos')),
  };
}
