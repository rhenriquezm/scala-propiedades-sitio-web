// Una página HTML por propiedad (/propiedades/<id>/) y el mapa del sitio, generados desde el catálogo.
// Todo valor que viene del panel se escapa; las rutas de archivos salen de validaciones del catálogo.
import fs from 'node:fs/promises';
import path from 'node:path';
import { escribir, leerSiExiste } from './archivos.js';
import { MAX_ITEMLIST, SITIO, escapar, plantillas, rellenar, vista } from './contenido.js';

const TIPOS = { departamento: 'Departamento', casa: 'Casa', terreno: 'Terreno', parcela: 'Parcela' };
const ID = /^[a-z0-9-]{1,60}$/;
const pesos = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const absoluta = (ruta) => `${SITIO}${ruta}`;
const recortar = (t, max) => (t.length <= max ? t : `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…`);

const ICONOS = {
  dormitorios: '<path d="M3 18V7M3 14h18v4M21 14v-2a3 3 0 00-3-3h-7v5"/><circle cx="7" cy="11" r="1.6"/>',
  banos: '<path d="M4 12h16v2a5 5 0 01-5 5H9a5 5 0 01-5-5v-2zM7 12V6a2 2 0 013.4-1.4M7 19l-1 2M17 19l1 2"/>',
  superficie: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  ubicacion: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0119 9.500C19 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/>',
};
const icono = (nombre) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONOS[nombre]}</svg>`;

// Ancho y alto de un JPEG (para las etiquetas og:image:width/height). null si no se puede leer.
export function dimensionesJpeg(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const marca = b[i + 1];
    if (marca === 0xd8 || marca === 0x01 || (marca >= 0xd0 && marca <= 0xd7) || marca === 0xff) { i += marca === 0xff ? 1 : 2; continue; }
    const largo = b.readUInt16BE(i + 2);
    if (marca >= 0xc0 && marca <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marca)) return { alto: b.readUInt16BE(i + 5), ancho: b.readUInt16BE(i + 7) };
    i += 2 + largo;
  }
  return null;
}

async function medir(sitio, ruta) {
  try {
    return dimensionesJpeg(await fs.readFile(path.join(sitio, ruta)));
  } catch {
    return null;
  }
}

const operacionTexto = (p) => (p.operacion === 'arriendo' ? 'En arriendo' : 'En venta');
const ufTexto = (p) => (p.uf ? `UF ${p.uf.toLocaleString('es-CL')}` : '');

// Con video, su portada va primero; sin material propio, una imagen referencial.
const imagenes = (p) => (p.fotos.length ? p.fotos : []);
const referencial = (p) => `assets/img/referencial/${p.tipo}.jpg`;
const imagenPrincipal = (p) => imagenes(p)[0] ?? p.portada ?? referencial(p);

function galeria(p) {
  const fotos = imagenes(p);
  const total = fotos.length + (p.video ? 1 : 0);
  if (!total) {
    return `<div class="galeria galeria-referencial"><div class="visor"><div class="escenario"><img class="foto" src="/${escapar(referencial(p))}" alt="" width="1200" height="900" fetchpriority="high"><span class="aviso">Imagen referencial</span></div></div></div>`;
  }
  const diapositivas = [];
  const miniaturas = [];
  const agregar = (diapositiva, miniatura) => {
    const i = diapositivas.length;
    diapositivas.push(`<li class="diapositiva${i ? '' : ' activa'}"${i ? ' hidden' : ''} data-indice="${i}">${diapositiva}</li>`);
    miniaturas.push(`<li>${miniatura(i)}</li>`);
  };
  if (p.video) {
    const enlace = `https://www.youtube.com/shorts/${escapar(encodeURIComponent(p.video))}`;
    agregar(
      `<div class="reproductor" data-video="${escapar(p.video)}" data-titulo="${escapar(p.titulo)}"${p.incrusta === false ? '' : ' data-incrusta'}>` +
        `<a class="abrir" href="${enlace}" target="_blank" rel="noopener noreferrer" aria-label="Ver el video de ${escapar(p.titulo)} en YouTube"><img class="poster" src="/${escapar(p.portada)}" alt="" fetchpriority="high"><span class="play" aria-hidden="true"></span><span class="aviso">Ver video</span></a></div>`,
      (i) => `<a class="mini mini-video" href="${enlace}" data-indice="${i}" aria-label="Ver el video"${i ? '' : ' aria-current="true"'}><img src="/${escapar(p.portada)}" alt="" width="72" height="72" loading="lazy" decoding="async"></a>`,
    );
  }
  fotos.forEach((foto, n) => {
    const primera = diapositivas.length === 0;
    agregar(
      `<img class="foto" src="/${escapar(foto)}" alt="${escapar(p.titulo)}, foto ${n + 1} de ${fotos.length}" ${primera ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" data-ampliar>`,
      (i) => `<a class="mini" href="/${escapar(foto)}" data-indice="${i}" aria-label="Ver foto ${n + 1} de ${fotos.length}"${i ? '' : ' aria-current="true"'}><img src="/${escapar(foto)}" alt="" width="72" height="72" loading="lazy" decoding="async"></a>`,
    );
  });
  const mandos = total > 1
    ? '<button type="button" class="flecha-galeria anterior" aria-label="Foto anterior" hidden>‹</button><button type="button" class="flecha-galeria siguiente" aria-label="Foto siguiente" hidden>›</button>'
    : '';
  return `<div class="galeria" data-galeria="${total}" role="group" aria-roledescription="galería" aria-label="Fotos de ${escapar(p.titulo)}">` +
    `<div class="visor"><ul class="diapositivas">${diapositivas.join('')}</ul>${mandos}<span class="contador" aria-live="polite" hidden>1 / ${total}</span></div>` +
    (total > 1 ? `<ul class="miniaturas" aria-label="Miniaturas">${miniaturas.join('')}</ul>` : '') + '</div>';
}

function tarjeta(p) {
  const rasgos = [p.dormitorios && `${p.dormitorios} dorm.`, p.banos && `${p.banos} baños`, p.superficie].filter(Boolean);
  const visual = p.video
    ? `<img src="/${escapar(p.portada)}" alt="Video de ${escapar(p.titulo)}" class="portada-video portada-${p.tipo}" loading="lazy" decoding="async"><span class="play" aria-hidden="true"></span>`
    : p.fotos.length
      ? `<img src="/${escapar(p.fotos[0])}" alt="${escapar(p.titulo)}" loading="lazy" decoding="async">`
      : `<img src="/${escapar(referencial(p))}" alt="" class="referencial" loading="lazy" decoding="async"><span class="aviso">Imagen referencial</span>`;
  return `<li><a class="tarjeta" href="/propiedades/${p.id}/" data-id="${p.id}"><div class="visual">${visual}<span class="etiqueta etiqueta-${p.operacion}">${operacionTexto(p)}</span></div>` +
    `<div class="tarjeta-cuerpo"><p class="sobretitulo">${TIPOS[p.tipo]} · ${escapar(p.ubicacion)}</p><h3>${escapar(p.titulo)}</h3>` +
    `<ul class="rasgos">${rasgos.map((r) => `<li>${escapar(r)}</li>`).join('')}</ul>` +
    `<div class="tarjeta-pie"><p class="precio">${pesos.format(p.precio)}</p><span class="flecha" aria-hidden="true">→</span></div></div></a></li>`;
}

// Hasta 3 propiedades parecidas: misma operación, y de preferencia mismo tipo y sector.
function relacionadas(p, todas) {
  const puntos = (o) => (o.tipo === p.tipo ? 2 : 0) + (o.ubicacion === p.ubicacion ? 1 : 0);
  const lista = todas.filter((o) => o.id !== p.id && o.operacion === p.operacion)
    .map((o, orden) => ({ o, orden })).sort((a, b) => puntos(b.o) - puntos(a.o) || a.orden - b.orden).slice(0, 3).map((x) => x.o);
  if (!lista.length) return '';
  return `<section class="seccion relacionadas" aria-labelledby="relacionadas-titulo"><div class="catalogo-cabecera"><div><p class="sobretitulo">Sigue explorando</p><h2 id="relacionadas-titulo">Propiedades similares</h2></div>` +
    '<a class="boton boton-contorno" href="/propiedades/">Ver todo el catálogo</a></div>' +
    `<ul class="grilla">${lista.map(tarjeta).join('')}</ul></section>`;
}

function jsonld(p, v, url, imagenes) {
  const metros = /^([\d.]+(?:,\d+)?)\s*m(?:²|2)\b/i.exec(p.superficie);
  const casa = p.tipo === 'departamento' || p.tipo === 'casa';
  const lugar = {
    '@type': p.tipo === 'departamento' ? 'Apartment' : p.tipo === 'casa' ? 'House' : 'Place',
    name: p.titulo,
    address: { '@type': 'PostalAddress', ...(p.direccion && { streetAddress: p.direccion }), addressLocality: p.ubicacion, addressRegion: v.general.region, addressCountry: 'CL' },
    ...(casa && p.dormitorios !== undefined && { numberOfBedrooms: p.dormitorios }),
    ...(casa && p.banos !== undefined && { numberOfBathroomsTotal: p.banos }),
    ...(casa && metros && { floorSize: { '@type': 'QuantitativeValue', value: Number(metros[1].replace(/\./g, '').replace(',', '.')), unitCode: 'MTK' } }),
    ...(p.superficie && !(casa && metros) && { additionalProperty: { '@type': 'PropertyValue', name: 'Superficie', value: p.superficie } }),
  };
  const grafo = [
    {
      '@type': 'RealEstateListing', '@id': `${url}#anuncio`, url, name: p.titulo, inLanguage: 'es-CL', image: imagenes,
      description: p.descripcion ? aplanar(p.descripcion) : descripcion(p),
      isPartOf: { '@id': `${SITIO}#sitio` },
      about: lugar,
      offers: {
        '@type': 'Offer', price: p.precio, priceCurrency: 'CLP', availability: 'https://schema.org/InStock', url,
        businessFunction: `http://purl.org/goodrelations/v1#${p.operacion === 'arriendo' ? 'LeaseOut' : 'Sell'}`,
        seller: { '@id': `${SITIO}#empresa` },
      },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [['Inicio', SITIO], [v.menu.propiedades, absoluta('propiedades/')], [p.titulo, url]]
        .map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
    },
  ];
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': grafo }).replace(/</g, '\\u003c');
}

const aplanar = (t) => t.replace(/\s+/g, ' ').trim();
const parrafos = (t) => t.split(/\n\s*\n/).map((x) => ({ texto: x.trim() })).filter((x) => x.texto);

// Para meta description y og:description: la descripción de la propiedad (~155 caracteres) o, sin ella, un resumen de sus datos.
function descripcionCorta(p) {
  return p.descripcion ? recortar(aplanar(p.descripcion), 155) : descripcion(p);
}

function descripcion(p) {
  const datos = [p.dormitorios && `${p.dormitorios} dormitorios`, p.banos && `${p.banos} baños`, p.superficie].filter(Boolean).join(', ');
  const donde = p.direccion ? `${p.direccion}, ${p.ubicacion}` : p.ubicacion;
  return recortar(`${TIPOS[p.tipo]} ${p.operacion === 'arriendo' ? 'en arriendo' : 'en venta'} en ${donde}.${datos ? ` ${datos}.` : ''} ${pesos.format(p.precio)}${ufTexto(p) ? ` (${ufTexto(p)})` : ''}. Scala Propiedades.`, 200);
}

async function pagina(p, todas, v, sitio, plantilla) {
  const ruta = `propiedades/${p.id}/`;
  const url = absoluta(ruta);
  const principal = imagenPrincipal(p);
  const medidas = await medir(sitio, principal);
  const galeriaImagenes = [...(p.video ? [p.portada] : []), ...imagenes(p)];
  const mensaje = `Hola, me interesa la propiedad "${p.titulo}" (${operacionTexto(p).toLowerCase()}, ${pesos.format(p.precio)}). ${url}`;
  const claves = [
    p.dormitorios && { icono: icono('dormitorios'), etiqueta: p.dormitorios === 1 ? 'dormitorio' : 'dormitorios', valor: p.dormitorios },
    p.banos && { icono: icono('banos'), etiqueta: p.banos === 1 ? 'baño' : 'baños', valor: p.banos },
    p.superficie && { icono: icono('superficie'), etiqueta: 'superficie', valor: p.superficie },
  ].filter(Boolean);
  const detalle = [{ etiqueta: 'Tipo', valor: TIPOS[p.tipo] }, { etiqueta: 'Sector', valor: p.ubicacion }, p.direccion && { etiqueta: 'Dirección', valor: p.direccion },
    ...p.datos.map(([etiqueta, valor]) => ({ etiqueta, valor }))].filter(Boolean);
  const desc = descripcionCorta(p);
  const datos = {
    ...v,
    jsonld: jsonld(p, v, url, galeriaImagenes.map((f) => absoluta(f))),
    p: {
      ...p,
      url, titulo: p.titulo, tipoNombre: TIPOS[p.tipo], operacionTexto: operacionTexto(p), precioTexto: pesos.format(p.precio), ufTexto: ufTexto(p),
      seoTitulo: `${p.titulo} · ${p.operacion === 'arriendo' ? 'Arriendo' : 'Venta'} en ${p.ubicacion} | Scala Propiedades`,
      descripcion: desc, sobre: p.descripcion ? [{ parrafos: parrafos(p.descripcion) }] : [], claves, detalle, icono: icono('ubicacion'),
      imagenOg: absoluta(principal),
      anchoOg: medidas ? [{ valor: medidas.ancho }] : [], altoOg: medidas ? [{ valor: medidas.alto }] : [],
      lugar: p.direccion ? `${p.direccion}, ${p.ubicacion}` : p.ubicacion,
      consulta: `/?propiedad=${p.id}#contacto`,
      whatsapp: `https://wa.me/${v.general.whatsapp}?text=${encodeURIComponent(mensaje)}`,
      galeria: galeria(p), relacionadas: relacionadas(p, todas),
    },
  };
  return { ruta: `${ruta}index.html`, html: rellenar(plantilla, [datos, datos]) };
}

function mapa(propiedades) {
  const urls = [SITIO, absoluta('propiedades/'), absoluta('privacidad.html'), ...propiedades.map((p) => absoluta(`propiedades/${p.id}/`))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${escapar(u)}</loc></url>`).join('\n')}\n</urlset>\n`;
}

// Datos propios de /propiedades/ (catálogo completo): título, descripción, y un grafo con CollectionPage, ItemList y migas.
function catalogoCompleto(propiedades, v) {
  const url = absoluta('propiedades/');
  const { ciudad, region } = v.general;
  const titulo = `Propiedades en venta y arriendo en ${ciudad} | Scala Propiedades`;
  const descripcion = recortar(`Catálogo completo de Scala Propiedades${propiedades.length ? `: ${propiedades.length} ${propiedades.length === 1 ? 'propiedad' : 'propiedades'}` : ''} en venta y arriendo en ${ciudad} y la ${region}. Casas, departamentos, terrenos y parcelas; filtra por operación, tipo y sector.`, 200);
  const grafo = [
    {
      '@type': 'CollectionPage', '@id': `${url}#pagina`, url, name: titulo, description: descripcion, inLanguage: 'es-CL',
      isPartOf: { '@id': `${SITIO}#sitio` }, about: { '@id': `${SITIO}#empresa` },
      mainEntity: { '@id': `${url}#lista` },
    },
    ...(propiedades.length ? [{
      '@type': 'ItemList', '@id': `${url}#lista`, name: 'Todas las propiedades', numberOfItems: propiedades.length,
      itemListElement: propiedades.slice(0, MAX_ITEMLIST).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: absoluta(`propiedades/${p.id}/`), name: p.titulo })),
    }] : []),
    {
      '@type': 'BreadcrumbList',
      itemListElement: [['Inicio', SITIO], [v.menu.propiedades, url]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })),
    },
  ];
  return {
    url, seoTitulo: titulo, descripcion, total: propiedades.length,
    jsonld: JSON.stringify({ '@context': 'https://schema.org', '@graph': grafo }).replace(/</g, '\\u003c'),
  };
}

// Devuelve { ruta relativa al sitio → contenido } con todas las páginas de propiedades, el índice de la carpeta y sitemap.xml.
export async function paginasPropiedades(propiedades, contenido, sitio) {
  const v = vista(contenido, propiedades);
  const oculto = contenido.mantenimiento.activo;
  const plantilla = await fs.readFile(path.join(plantillas, oculto ? 'mantenimiento.html' : 'propiedad.html'), 'utf8');
  const salida = {};
  for (const p of propiedades) {
    const { ruta, html } = await pagina(p, propiedades, v, sitio, plantilla);
    salida[ruta] = html;
  }
  // /propiedades/: el catálogo completo (o la página de mantenimiento, como las fichas).
  const indice = { ...v, cat: catalogoCompleto(propiedades, v) };
  salida['propiedades/index.html'] = rellenar(await fs.readFile(path.join(plantillas, oculto ? 'mantenimiento.html' : 'propiedades.html'), 'utf8'), [indice, indice]);
  salida['sitemap.xml'] = mapa(propiedades);
  return salida;
}

// Escribe lo que cambió y borra las carpetas de propiedades que ya no existen en el catálogo.
export async function publicarPropiedades(sitio, archivos) {
  for (const [ruta, html] of Object.entries(archivos)) {
    const destino = path.join(sitio, ruta);
    if ((await leerSiExiste(destino)) !== html) await escribir(destino, html);
  }
  const raiz = path.join(sitio, 'propiedades');
  const vigentes = new Set(Object.keys(archivos).map((r) => r.split('/')[1]));
  for (const entrada of await fs.readdir(raiz, { withFileTypes: true })) {
    if (!entrada.isDirectory() || !ID.test(entrada.name) || vigentes.has(entrada.name)) continue;
    const dir = path.join(raiz, entrada.name);
    // Solo se borra lo que generamos nosotros: una carpeta con un único index.html.
    if ((await fs.readdir(dir)).every((n) => n === 'index.html')) await fs.rm(dir, { recursive: true });
  }
}
