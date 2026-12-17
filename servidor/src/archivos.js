import fs from 'node:fs/promises';
import path from 'node:path';

// Escritura atómica: nunca queda un archivo a medio escribir.
export async function escribir(destino, contenido, modo = 0o644) {
  await fs.mkdir(path.dirname(destino), { recursive: true });
  const temporal = `${destino}.${process.pid}.tmp`;
  await fs.writeFile(temporal, contenido, { mode: modo });
  await fs.rename(temporal, destino);
}

export async function leerSiExiste(archivo) {
  try {
    return await fs.readFile(archivo, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
