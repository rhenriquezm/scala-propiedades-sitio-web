// Contenido editable del sitio. El diseño vive en plantillas/; al guardar se vuelven a generar las páginas.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { escribir, leerSiExiste } from './archivos.js';
import { ErrorDatos, ErrorVersion, version } from './comun.js';

export const SITIO = 'https://www.scalapropiedades.cl/';
export const plantillas = fileURLToPath(new URL('../plantillas/', import.meta.url));

const texto = (id, nombre, max, extra) => ({ id, nombre, tipo: 'texto', max, ...extra });
const parrafo = (id, nombre, max, extra) => ({ id, nombre, tipo: 'parrafo', max, ...extra });
const encabezado = [texto('sobretitulo', 'Sobretítulo', 60), texto('titulo', 'Título', 90)];

// Una sola definición: con ella se valida aquí y se dibuja el formulario del panel.
export const ESQUEMA = [
  { id: 'mantenimiento', nombre: 'Modo mantenimiento', campos: [
    { id: 'activo', nombre: 'Ocultar el sitio a los visitantes', tipo: 'casilla' },
    texto('titulo', 'Título que verán', 80), parrafo('mensaje', 'Mensaje', 300), texto('boton', 'Botón de WhatsApp', 40),
  ] },
  { id: 'general', nombre: 'Datos generales', campos: [
    texto('titulo', 'Título de la página (pestaña y buscadores)', 90),
    parrafo('descripcion', 'Descripción para buscadores', 200),
    texto('whatsapp', 'WhatsApp (con código de país, solo números)', 15, { tipo: 'whatsapp' }),
    texto('correo', 'Correo de contacto', 120, { tipo: 'correo' }),
    texto('calle', 'Calle y número', 90), texto('ciudad', 'Ciudad', 60), texto('region', 'Región', 60),
    { id: 'telefonos', nombre: 'Teléfonos', tipo: 'lista', elemento: 'Teléfono', max: 6, campos: [texto('numero', 'Número', 20, { tipo: 'telefono' })] },
    texto('pie', 'Texto del pie de página', 120),
  ] },
  { id: 'menu', nombre: 'Menú de navegación', campos: [
    texto('propiedades', 'Enlace a propiedades', 30), texto('nosotros', 'Enlace a nosotros', 30), texto('servicios', 'Enlace a servicios', 30),
    texto('equipo', 'Enlace a equipo', 30), texto('contacto', 'Botón de contacto', 30),
  ] },
  { id: 'portada', nombre: 'Portada', campos: [
    texto('pildora', 'Etiqueta superior', 60), texto('titulo', 'Título', 80), texto('destacado', 'Final del título, en naranja', 60),
    parrafo('bajada', 'Texto bajo el título', 240), texto('botonPrincipal', 'Botón principal', 40), texto('botonSecundario', 'Botón secundario', 40),
    { id: 'imagen', nombre: 'Imagen de fondo', tipo: 'imagen' },
  ] },
  { id: 'catalogo', nombre: 'Catálogo de propiedades', campos: [
    texto('sobretitulo', 'Sobretítulo', 60), texto('titulo', 'Título', 90),
    texto('vacioTitulo', 'Título cuando no hay resultados', 90), parrafo('vacioTexto', 'Texto cuando no hay resultados', 200),
    texto('fichaBoton', 'Botón de WhatsApp en la ficha', 40), texto('fichaNota', 'Nota al pie de la ficha', 120),
  ] },
  { id: 'nosotros', nombre: 'Nosotros', campos: [
    ...encabezado, parrafo('cita', 'Frase destacada', 200), parrafo('texto', 'Texto (deja una línea en blanco entre párrafos)', 2500),
  ] },
  { id: 'banner', nombre: 'Imagen intermedia', campos: [
    { id: 'imagen', nombre: 'Imagen ancha', tipo: 'imagen' }, texto('descripcion', 'Descripción de la imagen (accesibilidad)', 90),
  ] },
  { id: 'servicios', nombre: 'Servicios', campos: [
    ...encabezado,
    { id: 'lista', nombre: 'Servicios', tipo: 'lista', elemento: 'Servicio', max: 12, campos: [texto('titulo', 'Nombre', 60), parrafo('texto', 'Descripción', 240)] },
  ] },
  { id: 'equipo', nombre: 'Equipo', campos: [
    ...encabezado,
    { id: 'lista', nombre: 'Personas', tipo: 'lista', elemento: 'Persona', max: 12, campos: [
      texto('nombre', 'Nombre completo', 70), texto('cargo', 'Cargo', 80), parrafo('descripcion', 'Presentación', 700),
      texto('telefono', 'Teléfono', 20, { tipo: 'telefono', opcional: true }), texto('correo', 'Correo', 120, { tipo: 'correo', opcional: true }),
    ] },
  ] },
  { id: 'contacto', nombre: 'Contacto', campos: [
    ...encabezado,
    texto('etiquetaOficina', 'Etiqueta de la oficina', 30), texto('etiquetaMapa', 'Enlace al mapa', 40), texto('etiquetaCorreo', 'Etiqueta del correo', 30),
    texto('etiquetaTelefonos', 'Etiqueta de los teléfonos', 30), texto('botonWhatsapp', 'Botón de envío por WhatsApp', 40),
    texto('botonCorreo', 'Botón de envío por correo', 40), parrafo('nota', 'Nota bajo el formulario', 240), texto('notaEnlace', 'Enlace a la política de privacidad', 60),
  ] },
  { id: 'privacidad', nombre: 'Política de privacidad', campos: [
    texto('enlace', 'Enlace del pie de página', 40), texto('sobretitulo', 'Sobretítulo', 40), texto('titulo', 'Título', 60),
    texto('pestana', 'Título de la pestaña', 90), parrafo('descripcion', 'Descripción para buscadores', 200),
    { id: 'lista', nombre: 'Secciones (después de «Responsable», que se arma con los datos generales)', tipo: 'lista', elemento: 'Sección', max: 12, campos: [
      texto('titulo', 'Título', 80), parrafo('texto', 'Texto (deja una línea en blanco entre párrafos)', 2500),
    ] },
  ] },
];

const IMAGEN = /^assets\/img\/(?:portada\.jpg|banner\.jpg|contenido\/u-[0-9a-f]{16}\.jpg)$/;
const FORMATOS = {
  correo: [/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i, 'no es un correo válido'],
  telefono: [/^\+?[\d\s()-]{6,20}$/, 'no es un teléfono válido'],
  whatsapp: [/^\d{8,15}$/, 'debe ser solo números, con código de país'],
};

// Devuelve un objeto nuevo solo con los campos del esquema.
function limpiar(campos, entrada, donde) {
  if (!entrada || typeof entrada !== 'object') throw new ErrorDatos(`${donde}: datos no válidos.`);
  const salida = {};
  for (const c of campos) {
    const etiqueta = `${donde} › ${c.nombre}`;
    let v = entrada[c.id];
    if (c.tipo === 'lista') {
      if (!Array.isArray(v) || v.length > c.max) throw new ErrorDatos(`${etiqueta}: máximo ${c.max}.`);
      salida[c.id] = v.map((x, i) => limpiar(c.campos, x, `${etiqueta} ${i + 1}`));
      continue;
    }
    if (c.tipo === 'casilla') {
      if (typeof v !== 'boolean') throw new ErrorDatos(`${etiqueta}: falta.`);
      salida[c.id] = v;
      continue;
    }
    if (typeof v !== 'string') throw new ErrorDatos(`${etiqueta}: falta.`);
    v = v.replace(/\r\n?/g, '\n').trim();
    if (!v && !c.opcional) throw new ErrorDatos(`${etiqueta}: es obligatorio.`);
    if (c.tipo === 'imagen') {
      if (!IMAGEN.test(v)) throw new ErrorDatos(`${etiqueta}: imagen no válida.`);
    } else if (v.length > c.max) {
      throw new ErrorDatos(`${etiqueta}: máximo ${c.max} caracteres.`);
    } else if (v && FORMATOS[c.tipo] && !FORMATOS[c.tipo][0].test(v)) {
      throw new ErrorDatos(`${etiqueta}: ${FORMATOS[c.tipo][1]}.`);
    }
    salida[c.id] = v;
  }
  return salida;
}

export function validar(entrada) {
  return Object.fromEntries(ESQUEMA.map((s) => [s.id, limpiar(s.campos, entrada?.[s.id], s.nombre)]));
}

const imagenes = (c) => [c.portada.imagen, c.banner.imagen];
// La llave también se escapa: así un valor nunca puede parecer una {{marca}} al volver a recorrer la plantilla.
export const escapar = (v) => String(v).replace(/[&<>"'{]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '{': '&#123;' })[x]);

// {{campo}} escapa el valor, {{{campo}}} no; {{#lista}}…{{/lista}} repite.
export function rellenar(plantilla, contexto) {
  const buscar = (ruta) => ruta.split('.').reduce((o, k) => o?.[k], ruta.split('.')[0] in contexto[0] ? contexto[0] : contexto[1]);
  return plantilla
    .replace(/\{\{#([\w.]+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, ruta, dentro) => (buscar(ruta) ?? []).map((x) => rellenar(dentro, [x, contexto[1]])).join(''))
    .replace(/\{\{\{([\w.]+)\}\}\}|\{\{([\w.]+)\}\}/g, (_, crudo, ruta) => (crudo ? buscar(crudo) ?? '' : escapar(buscar(ruta) ?? '')));
}

const enlace = (t) => t.replace(/[^+\d]/g, '');
const parrafos = (t) => t.split(/\n\s*\n/).map((x) => ({ texto: x.trim() }));
const iniciales = (n) => n.normalize('NFD').replace(/\p{M}/gu, '').split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

// Agrega a los datos lo que las plantillas necesitan calculado.
const TIPOS = { departamento: 'Departamento', casa: 'Casa', terreno: 'Terreno', parcela: 'Parcela' };
export const MAX_ITEMLIST = 50;
const pesos = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });

// propiedades: el catálogo publicado, para el listado con enlaces reales y el ItemList del inicio.
export function vista(c, propiedades = []) {
  const g = c.general;
  const direccion = `${g.calle}, ${g.ciudad}, ${g.region}`;
  const sitio = SITIO;
  const jsonld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': ['RealEstateAgent', 'LocalBusiness'], '@id': `${sitio}#empresa`, name: 'Scala Propiedades', url: sitio,
        description: g.descripcion, image: `${sitio}assets/img/og.jpg`, logo: `${sitio}assets/img/logo-escalera.png`,
        email: g.correo, telephone: `+${g.whatsapp}`, areaServed: ['Curicó', 'Talca', 'Teno', 'San Javier'].map((n) => ({ '@type': 'City', name: n })),
        address: { '@type': 'PostalAddress', streetAddress: g.calle, addressLocality: g.ciudad, addressRegion: g.region, addressCountry: 'CL' },
      },
      { '@type': 'WebSite', '@id': `${sitio}#sitio`, url: sitio, name: 'Scala Propiedades', inLanguage: 'es-CL', publisher: { '@id': `${sitio}#empresa` } },
      ...(propiedades.length ? [{
        '@type': 'ItemList', '@id': `${sitio}#catalogo`, name: c.catalogo.titulo, numberOfItems: propiedades.length,
        itemListElement: propiedades.slice(0, MAX_ITEMLIST).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${sitio}propiedades/${p.id}/`, name: p.titulo })),
      }] : []),
    ],
  };
  return {
    ...c,
    direccion,
    mapa: encodeURIComponent(`${g.calle.replace(/N[º°]\s*/g, '')}, ${g.ciudad}, Chile`),
    jsonld: JSON.stringify(jsonld).replace(/</g, '\\u003c'),
    // Listado con enlaces reales a cada ficha: lo leen los buscadores y quien no tiene JavaScript.
    catalogoLista: propiedades.map((p) => ({
      id: p.id, titulo: p.titulo, tipo: TIPOS[p.tipo], ubicacion: p.ubicacion, precio: pesos.format(p.precio),
      operacion: p.operacion === 'arriendo' ? 'En arriendo' : 'En venta',
    })),
    parrafos: parrafos(c.nosotros.texto),
    privacidad: { ...c.privacidad, lista: c.privacidad.lista.map((x) => ({ ...x, parrafos: parrafos(x.texto) })) },
    telefonos: g.telefonos.map((t, i) => ({ antes: i ? '<br>' : '', texto: t.numero, enlace: enlace(t.numero) })),
    servicios: { ...c.servicios, lista: c.servicios.lista.map((s, i) => ({ ...s, numero: String(i + 1).padStart(2, '0') })) },
    equipo: { ...c.equipo, lista: c.equipo.lista.map((p) => ({
      ...p,
      iniciales: iniciales(p.nombre),
      tel: p.telefono ? [{ texto: p.telefono, enlace: enlace(p.telefono) }] : [],
      mail: p.correo ? [{ texto: p.correo }] : [],
    })) },
  };
}

export async function paginas(contenido, { previa = false, propiedades = [] } = {}) {
  const oculto = contenido.mantenimiento.activo && !previa;
  const v = vista(contenido, propiedades);
  const salida = {};
  for (const nombre of ['index.html', 'privacidad.html']) {
    salida[nombre] = rellenar(await fs.readFile(path.join(plantillas, oculto ? 'mantenimiento.html' : nombre), 'utf8'), [v, v]);
  }
  // La política de seguridad no admite estilos en línea: el fondo de portada va en su propia hoja.
  const fondo = contenido.portada.imagen;
  salida['css/contenido.css'] = '/* Generado desde el panel. */\n' +
    (fondo === 'assets/img/portada.jpg' ? '' : `.portada { background-image: url("../${fondo}"); }\n`);
  return salida;
}

// alCambiar se llama tras publicar (para regenerar lo que depende del contenido, como las páginas de propiedades).
export function crearContenido({ sitio }, almacen, registrar, alCambiar) {
  let cola = Promise.resolve();

  // Lo que aún no se ha guardado (instalación nueva o versión anterior, sin secciones o campos nuevos) toma el valor inicial.
  const completar = async (guardado) => {
    const inicial = JSON.parse(await fs.readFile(path.join(plantillas, 'contenido-inicial.json'), 'utf8'));
    return Object.fromEntries(Object.entries(inicial).map(([id, seccion]) => [id, { ...seccion, ...guardado?.[id] }]));
  };
  const actual = async () => completar(await almacen.contenido.leer());

  // El inicio lista el catálogo vigente, así que se lee en cada generación.
  const publicas = () => almacen.leer();

  async function publicar(contenido) {
    for (const [nombre, html] of Object.entries(await paginas(contenido, { propiedades: await publicas() }))) {
      const destino = path.join(sitio, nombre);
      if ((await leerSiExiste(destino)) !== html) await escribir(destino, html);
    }
  }

  async function leer() {
    const contenido = await actual();
    return { esquema: ESQUEMA, contenido, version: version(contenido) };
  }

  return {
    leer,

    // El sitio tal como quedará, aunque esté en mantenimiento.
    vistaPrevia: async () => (await paginas(await actual(), { previa: true, propiedades: await publicas() }))['index.html'],

    // Vuelve a generar las páginas del contenido guardado (el catálogo cambió).
    republicar: async () => publicar(await actual()),

    // Página y hoja de estilos con cambios sin publicar: no se guarda nada ni se toca el sitio.
    async borrador(entrada) {
      const nuevo = validar(entrada);
      const salida = await paginas(nuevo, { previa: true, propiedades: await publicas() });
      return { html: salida['index.html'].replace('href="css/contenido.css"', 'href="/vista-previa.css"'), css: salida['css/contenido.css'] };
    },

    // Al arrancar se regeneran las páginas, por si al subir archivos se reemplazaron.
    async iniciar() {
      try {
        await publicar(await actual());
      } catch (e) {
        registrar(`No se pudieron generar las páginas: ${e.message}`);
      }
    },

    guardar(entrada, versionEsperada) {
      const tarea = cola.then(async () => {
        const nuevo = validar(entrada);
        for (const ruta of imagenes(nuevo)) {
          await fs.access(path.join(sitio, ruta)).catch(() => { throw new ErrorDatos('Falta una imagen en el servidor.'); });
        }
        const guardado = await almacen.contenido.leer();
        if (version(await completar(guardado)) !== versionEsperada) throw new ErrorVersion('El contenido cambió en otra sesión.');
        await almacen.contenido.escribir(nuevo, version(guardado));
        await publicar(nuevo);
        await alCambiar?.();
        return { contenido: nuevo, version: version(nuevo) };
      });
      cola = tarea.catch(() => {});
      return tarea;
    },

    async subirImagen(bytes) {
      if (!(bytes.length > 100 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) throw new ErrorDatos('El archivo no es una imagen JPG.');
      const nombre = `u-${crypto.randomBytes(8).toString('hex')}.jpg`;
      await escribir(path.join(sitio, 'assets', 'img', 'contenido', nombre), bytes);
      return `assets/img/contenido/${nombre}`;
    },
  };
}
