import crypto from 'node:crypto';
import { promisify } from 'node:util';

export const LARGO_MINIMO = 12;
const scrypt = promisify(crypto.scrypt);
const COSTO = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const salFalsa = crypto.randomBytes(16);
const derivar = (clave, sal) => scrypt(String(clave).normalize('NFKC'), sal, 64, COSTO);

export function validarCredenciales({ usuario, clave }) {
  if (!usuario || !clave) throw new Error('Define SCALA_USUARIO y SCALA_CLAVE (en servidor/.env o en el entorno).');
  if (!/^[a-z0-9._-]{3,32}$/i.test(usuario)) throw new Error('SCALA_USUARIO debe tener 3 a 32 letras, números, punto o guion.');
  if (clave.length < LARGO_MINIMO) throw new Error(`SCALA_CLAVE debe tener al menos ${LARGO_MINIMO} caracteres.`);
  return usuario.toLowerCase();
}

export async function cifrar(clave) {
  const sal = crypto.randomBytes(16);
  return { sal, hash: await derivar(clave, sal) };
}

// Se deriva siempre, exista o no el usuario, para no revelarlo por el tiempo de respuesta.
export async function coincide(clave, guardado) {
  const calculado = await derivar(clave, guardado ? guardado.sal : salFalsa);
  return Boolean(guardado) && crypto.timingSafeEqual(calculado, guardado.hash);
}
