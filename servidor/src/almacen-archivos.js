// Almacenamiento en archivos: se usa cuando no hay variables BD_* (desarrollo local).
import fs from 'node:fs/promises';
import path from 'node:path';
import { escribir, leerSiExiste } from './archivos.js';
import { ErrorVersion, version } from './comun.js';
import { crearSesiones } from './sesiones.js';

export function crearAlmacenArchivos(config) {
  const json = path.join(config.datos, 'propiedades.json');
  const respaldos = path.join(config.datos, 'respaldos');
  const leer = async () => JSON.parse(await fs.readFile(json, 'utf8'));

  const cuentas = path.join(config.datos, 'usuarios.json');
  const listar = async () => JSON.parse((await leerSiExiste(cuentas)) ?? '[]')
    .map((u) => ({ ...u, sal: Buffer.from(u.sal, 'base64'), hash: Buffer.from(u.hash, 'base64') }));
  let turno = Promise.resolve(); // los cambios se aplican de a uno
  const usuarios = {
    listar,
    modificar(cambio) {
      const hecho = turno.then(async () => {
        const lista = await listar();
        cambio(lista);
        const texto = lista.map((u) => ({ ...u, sal: u.sal.toString('base64'), hash: u.hash.toString('base64') }));
        await escribir(cuentas, JSON.stringify(texto, null, 2), 0o600);
      });
      turno = hecho.catch(() => {});
      return hecho;
    },
  };

  const paginas = path.join(config.datos, 'contenido.json');
  const leerContenido = async () => JSON.parse((await leerSiExiste(paginas)) ?? 'null');
  const contenido = {
    leer: leerContenido,
    // Sin contenido guardado todavía, no hay versión anterior con la que chocar.
    async escribir(nuevo, versionEsperada) {
      const anterior = await leerContenido();
      if (anterior) {
        if (version(anterior) !== versionEsperada) throw new ErrorVersion('El contenido cambió en otra sesión.');
        const marca = new Date().toISOString().replace(/[:.]/g, '-');
        await escribir(path.join(config.datos, 'respaldos-contenido', `${marca}.json`), JSON.stringify(anterior, null, 2), 0o600);
      }
      await escribir(paginas, JSON.stringify(nuevo, null, 2), 0o600);
    },
  };

  return {
    nombre: 'archivos',
    contenido,
    usuarios,
    sesiones: crearSesiones(),
    leer,

    async iniciar(importar) {
      if ((await leerSiExiste(json)) === null) await escribir(json, JSON.stringify(await importar(), null, 2), 0o600);
    },

    async escribir(nueva, versionEsperada) {
      const anterior = await leer();
      if (version(anterior) !== versionEsperada) throw new ErrorVersion('El catálogo cambió en otra sesión.');
      const marca = new Date().toISOString().replace(/[:.]/g, '-');
      await escribir(path.join(respaldos, `${marca}-propiedades.json`), JSON.stringify(anterior, null, 2), 0o600);
      for (const viejo of (await fs.readdir(respaldos)).sort().slice(0, -30)) await fs.rm(path.join(respaldos, viejo));
      await escribir(json, JSON.stringify(nueva, null, 2), 0o600);
    },

    async cerrar() {},
  };
}
