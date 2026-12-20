import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { escribir, leerSiExiste } from './archivos.js';
import { ErrorDatos, version } from './comun.js';

export const DESCRIPCION_MAX = 1500;
const OPERACIONES = ['venta', 'arriendo'];
const TIPOS = ['departamento', 'casa', 'terreno', 'parcela'];
const IMAGEN = /^assets\/img\/(?:videos|propiedades)\/[a-z0-9][a-z0-9-]*\.(?:jpg|jpeg|png|webp)$/;
function exigir(condicion, mensaje) {
  if (!condicion) throw new ErrorDatos(mensaje);
}

function texto(valor, maximo, nombre, obligatorio = false) {
  const t = valor ?? '';
  exigir(typeof t === 'string' && t.length <= maximo, `${nombre}: texto de máximo ${maximo} caracteres.`);
  exigir(!obligatorio || t.trim(), `${nombre}: es obligatorio.`);
  return t.trim();
}

// Texto libre de varias líneas: saltos normalizados, sin caracteres de control y con a lo más una línea en blanco seguida.
function parrafos(valor, maximo, nombre) {
  exigir(valor === undefined || typeof valor === 'string', `${nombre}: texto no válido.`);
  const t = (valor ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  exigir(t.length <= maximo, `${nombre}: texto de máximo ${maximo} caracteres.`);
  return t;
}

function entero(valor, minimo, maximo, nombre) {
  exigir(Number.isInteger(valor) && valor >= minimo && valor <= maximo, `${nombre}: número no válido.`);
  return valor;
}

// Construye un objeto nuevo solo con los campos permitidos.
function limpiar(p) {
  exigir(p && typeof p === 'object' && !Array.isArray(p), 'Propiedad no válida.');
  exigir(typeof p.id === 'string' && /^[a-z0-9-]{1,60}$/.test(p.id), 'Identificador no válido.');
  exigir(OPERACIONES.includes(p.operacion), 'Operación no válida.');
  exigir(TIPOS.includes(p.tipo), 'Tipo no válido.');
  const r = {
    id: p.id,
    operacion: p.operacion,
    tipo: p.tipo,
    titulo: texto(p.titulo, 90, 'Título', true),
    ubicacion: texto(p.ubicacion, 70, 'Sector o comuna', true),
    direccion: texto(p.direccion, 90, 'Dirección'),
    precio: entero(p.precio, 1, 1e12, 'Precio'),
    superficie: texto(p.superficie, 20, 'Superficie'),
  };
  if (p.uf !== undefined) r.uf = entero(p.uf, 1, 1e8, 'UF');
  if (p.dormitorios !== undefined) r.dormitorios = entero(p.dormitorios, 0, 30, 'Dormitorios');
  if (p.banos !== undefined) r.banos = entero(p.banos, 0, 30, 'Baños');

  r.video = p.video ?? '';
  exigir(r.video === '' || (typeof r.video === 'string' && /^[\w-]{11}$/.test(r.video)), 'Video no válido.');
  r.fotos = p.fotos ?? [];
  exigir(Array.isArray(r.fotos) && r.fotos.length <= 30 && r.fotos.every((f) => typeof f === 'string' && IMAGEN.test(f)), 'Fotos no válidas (máximo 30).');
  if (r.video) {
    exigir(typeof p.portada === 'string' && IMAGEN.test(p.portada), 'Un video necesita una foto de portada.');
    r.portada = p.portada;
    if (p.incrusta === false) r.incrusta = false;
  }
  const datos = p.datos ?? [];
  exigir(Array.isArray(datos) && datos.length <= 20, 'Máximo 20 datos adicionales.');
  r.datos = datos.map((d) => {
    exigir(Array.isArray(d) && d.length === 2, 'Dato adicional no válido.');
    return [texto(d[0], 40, 'Nombre del dato', true), texto(d[1], 60, 'Valor del dato', true)];
  });
  // Opcional: las propiedades sin descripción no llevan el campo.
  const descripcion = parrafos(p.descripcion, DESCRIPCION_MAX, 'Descripción');
  if (descripcion) r.descripcion = descripcion;
  return r;
}

export function validar(lista) {
  exigir(Array.isArray(lista) && lista.length <= 500, 'Catálogo no válido.');
  const limpia = lista.map(limpiar);
  exigir(new Set(limpia.map((p) => p.id)).size === limpia.length, 'Hay identificadores repetidos.');
  return limpia;
}

const imagenes = (lista) => new Set(lista.flatMap((p) => [...p.fotos, ...(p.portada ? [p.portada] : [])]));

// alCambiar se llama tras cada guardado (regenera las páginas de las propiedades y el mapa del sitio).
export function crearCatalogo({ sitio, datos }, almacen, alCambiar) {
  const subidas = path.join(sitio, 'assets', 'img', 'propiedades');
  let cola = Promise.resolve(); // los cambios se aplican de a uno

  async function leer() {
    const lista = await almacen.leer();
    return { version: version(lista), propiedades: lista };
  }

  // Catálogo con el que se parte: el JSON anterior o, si no existe, data.js.
  async function importar() {
    const json = await leerSiExiste(path.join(datos, 'propiedades.json'));
    if (json !== null) return validar(JSON.parse(json));
    const js = await leerSiExiste(path.join(sitio, 'js', 'data.js'));
    const contexto = { window: {} };
    if (js) vm.runInNewContext(js, contexto, { timeout: 1000 });
    return validar(JSON.parse(JSON.stringify(contexto.window.SCALA_PROPIEDADES ?? [])));
  }
  // Las fotos subidas que ya no usa ninguna propiedad se apartan (no se borran) tras 24 horas.
  async function apartarHuerfanas(lista) {
    const usadas = imagenes(lista);
    const archivos = await fs.readdir(subidas).catch(() => []);
    for (const nombre of archivos.filter((n) => /^u-[0-9a-f]{16}\.jpg$/.test(n))) {
      if (usadas.has(`assets/img/propiedades/${nombre}`)) continue;
      const origen = path.join(subidas, nombre);
      if (Date.now() - (await fs.stat(origen)).mtimeMs < 24 * 3600 * 1000) continue;
      await fs.mkdir(path.join(datos, 'papelera'), { recursive: true });
      await fs.rename(origen, path.join(datos, 'papelera', nombre));
    }
  }

  return {
    leer,

    async iniciar() {
      // Sin esta comprobación, una ruta equivocada crearía un catálogo vacío.
      await fs.access(path.join(sitio, 'index.html')).catch(() => {
        throw new Error(`No encuentro el sitio en ${sitio}. Sube ahí la carpeta sitio/ o define SCALA_SITIO.`);
      });
      await fs.mkdir(datos, { recursive: true, mode: 0o700 });
      await almacen.iniciar(importar);
      await apartarHuerfanas((await leer()).propiedades);
    },

    guardar(lista, versionEsperada) {
      const tarea = cola.then(async () => {
        const nueva = validar(lista);
        const yaUsadas = imagenes((await leer()).propiedades);
        for (const ruta of imagenes(nueva)) {
          if (yaUsadas.has(ruta)) continue;
          await fs.access(path.join(sitio, ruta)).catch(() => { throw new ErrorDatos('Falta una foto en el servidor.'); });
        }
        await almacen.escribir(nueva, versionEsperada);
        await apartarHuerfanas(nueva);
        await alCambiar?.();
        return { version: version(nueva), propiedades: nueva };
      });
      cola = tarea.catch(() => {});
      return tarea;
    },

    async subirFoto(bytes) {
      exigir(bytes.length > 100 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff, 'El archivo no es una imagen JPG.');
      const nombre = `u-${crypto.randomBytes(8).toString('hex')}.jpg`;
      await escribir(path.join(subidas, nombre), bytes);
      return `assets/img/propiedades/${nombre}`;
    },
  };
}
