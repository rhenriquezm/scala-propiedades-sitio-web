import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.ico': 'image/x-icon',
};

const CSP = `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; frame-src https://www.youtube-nocookie.com; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

export function cabecerasSeguridad(res, { https, admin }) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (https) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

// Traduce la URL a un archivo dentro de la carpeta del sitio, o null.
export async function resolver(sitio, ruta) {
  if (ruta.includes('\0') || ruta.includes('\\')) return null;
  let archivo = path.join(sitio, path.normalize('/' + ruta));
  try {
    if ((await fs.stat(archivo)).isDirectory()) archivo = path.join(archivo, 'index.html');
    const real = await fs.realpath(archivo); // impide salir con enlaces simbólicos
    const base = await fs.realpath(sitio);
    if (!real.startsWith(base + path.sep)) return null;
    // En minúsculas: el disco de macOS no distingue /ADMIN de /admin.
    const relativa = path.relative(sitio, archivo).split(path.sep).join('/').toLowerCase();
    if (relativa.split('/').some((s) => s.startsWith('.') || s === '_headers') || !TIPOS[path.extname(relativa)]) return null;
    const info = await fs.stat(real);
    return info.isFile() ? { real, relativa, info, tipo: TIPOS[path.extname(relativa)] } : null;
  } catch {
    return null;
  }
}

export function enviar(req, res, archivo, estado = 200) {
  const etiqueta = `"${archivo.info.size.toString(16)}-${Math.floor(archivo.info.mtimeMs).toString(16)}"`;
  const privado = archivo.relativa.startsWith('admin/');
  res.setHeader('Content-Type', archivo.tipo);
  res.setHeader('ETag', etiqueta);
  res.setHeader('Cache-Control', privado ? 'no-store' : archivo.relativa.startsWith('assets/') ? 'public, max-age=86400' : 'no-cache');
  if (estado === 200 && req.headers['if-none-match'] === etiqueta) return res.writeHead(304).end();
  res.writeHead(estado, { 'Content-Length': archivo.info.size });
  if (req.method === 'HEAD') return res.end();
  createReadStream(archivo.real).on('error', () => res.destroy()).pipe(res);
}
