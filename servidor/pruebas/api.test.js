import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crearApp } from '../src/app.js';

// Servidor de correo de mentira: guarda lo que recibe.
const recibidos = [];
const smtp = net.createServer((socket) => {
  let datos = null;
  socket.write('220 prueba\r\n');
  socket.on('data', (trozo) => {
    const texto = trozo.toString('utf8');
    if (datos !== null) {
      datos += texto;
      if (!datos.endsWith('\r\n.\r\n')) return;
      recibidos.push(datos);
      datos = null;
      socket.write('250 ok\r\n');
    } else if (/^DATA/i.test(texto)) {
      datos = '';
      socket.write('354 sigue\r\n');
    } else socket.write(/^QUIT/i.test(texto) ? '221 chao\r\n' : '250 ok\r\n');
  });
});

const sitioReal = fileURLToPath(new URL('../../sitio', import.meta.url));
const CLAVE = 'clave-de-prueba-123';
let base, servidor, cerrar, temporal, sitio, cookie, csrf;

// Con PRUEBA_BD=nombre (base desechable) las mismas pruebas corren sobre MySQL.
const bd = process.env.PRUEBA_BD
  ? { servidor: '127.0.0.1', puerto: Number(process.env.PRUEBA_BD_PUERTO), nombre: process.env.PRUEBA_BD, usuario: process.env.PRUEBA_BD_USUARIO, clave: process.env.PRUEBA_BD_CLAVE, socket: process.env.PRUEBA_BD_SOCKET }
  : null;

// Las pruebas trabajan sobre una copia: nunca tocan el sitio ni los datos reales.
before(async () => {
  temporal = await fs.mkdtemp(path.join(os.tmpdir(), 'scala-'));
  sitio = path.join(temporal, 'sitio');
  await fs.cp(sitioReal, sitio, { recursive: true });
  await new Promise((ok) => smtp.listen(0, '127.0.0.1', ok));
  const app = await crearApp({ smtp: { servidor: '127.0.0.1', puerto: smtp.address().port }, sitio, datos: path.join(temporal, 'datos'), https: false, confiarProxy: false, usuario: 'prueba', clave: CLAVE, bd }, () => {});
  cerrar = app.cerrar;
  servidor = app.servidor;
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  servidor.closeAllConnections();
  servidor.close();
  await cerrar();
  smtp.close();
  await fs.rm(temporal, { recursive: true, force: true });
});

const pedir = (ruta, { method = 'GET', body, headers = {} } = {}) =>
  fetch(base + ruta, {
    method,
    redirect: 'manual',
    headers: { ...(cookie && { Cookie: cookie }), ...(csrf && { 'X-CSRF-Token': csrf }), ...(body && { 'Content-Type': 'application/json' }), ...headers },
    body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
  });
const entrar = (usuario, clave) => pedir('/api/login', { method: 'POST', body: { usuario, clave } });
const catalogo = async () => (await pedir('/api/propiedades')).json();

describe('sin sesión', () => {
  test('la API y el panel están protegidos', async () => {
    for (const ruta of ['/api/propiedades', '/api/sesion']) assert.equal((await pedir(ruta)).status, 401);
    for (const ruta of ['/admin/', '/admin/index.html', '/ADMIN/INDEX.HTML', '/%61dmin/index.html', '/js/../admin/index.html']) {
      const r = await pedir(ruta);
      assert.ok([302, 404].includes(r.status), `${ruta} respondió ${r.status}`);
    }
    assert.equal((await pedir('/admin/login.html')).status, 200);
  });

  test('no se sirven archivos privados ni se puede salir del sitio', async () => {
    for (const ruta of ['/.htaccess', '/_headers', '/README.md', '/%2e%2e/servidor/package.json', '/..%2f..%2fservidor%2fpackage.json', '/admin/.htaccess']) {
      assert.equal((await pedir(ruta)).status, 404, ruta);
    }
  });

  test('el catálogo público se lee sin sesión y no se puede modificar', async () => {
    const r = await pedir('/api/publico/propiedades');
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(await r.json()), ['propiedades']);
    const igual = await pedir('/api/publico/propiedades', { headers: { 'If-None-Match': r.headers.get('etag') } });
    assert.equal(igual.status, 304);
    assert.equal((await pedir('/api/publico/propiedades', { method: 'PUT', body: {} })).status, 405);
    assert.equal((await pedir('/api/propiedades')).status, 401);
  });

  test('el sitio público responde con cabeceras de seguridad', async () => {
    const r = await pedir('/');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /connect-src 'self'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });
});

describe('inicio de sesión', () => {
  test('rechaza credenciales erróneas y bloquea la fuerza bruta', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await entrar('intruso', 'x')).status, 401);
    assert.equal((await entrar('intruso', 'x')).status, 429);
  });

  test('rechaza peticiones desde otro origen', async () => {
    const r = await pedir('/api/login', { method: 'POST', body: { usuario: 'prueba', clave: CLAVE }, headers: { Origin: 'https://otro.example' } });
    assert.equal(r.status, 403);
  });

  test('abre sesión con cookie protegida', async () => {
    const r = await entrar('prueba', CLAVE);
    assert.equal(r.status, 200);
    const galleta = r.headers.get('set-cookie');
    assert.match(galleta, /HttpOnly/);
    assert.match(galleta, /SameSite=Strict/);
    cookie = galleta.split(';')[0];
    csrf = (await (await pedir('/api/sesion')).json()).csrf;
    assert.equal((await pedir('/admin/')).status, 200);
  });
});

describe('administración', () => {
  test('exige el token CSRF', async () => {
    const actual = await catalogo();
    const r = await pedir('/api/propiedades', { method: 'PUT', body: actual, headers: { 'X-CSRF-Token': 'falso' } });
    assert.equal(r.status, 403);
  });

  test('sube una foto, crea una propiedad y aparece en el sitio público', async () => {
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
    const subida = await pedir('/api/fotos', { method: 'POST', body: jpg, headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(subida.status, 201);
    const { ruta } = await subida.json();

    const { version, propiedades } = await catalogo();
    const nueva = { id: 'casa-nueva', operacion: 'venta', tipo: 'casa', titulo: 'Casa nueva', ubicacion: 'Curicó', precio: 1000, fotos: [ruta], sorpresa: 'x' };
    const r = await pedir('/api/propiedades', { method: 'PUT', body: { version, propiedades: [nueva, ...propiedades] } });
    assert.equal(r.status, 200);
    const guardada = (await r.json()).propiedades[0];
    assert.equal(guardada.sorpresa, undefined);
    const publico = await (await fetch(base + '/api/publico/propiedades')).json();
    assert.equal(publico.propiedades[0].id, 'casa-nueva');
  });

  test('rechaza datos no válidos, versiones antiguas y archivos que no son JPG', async () => {
    const actual = await catalogo();
    const malas = [
      { ...actual.propiedades[0], precio: -1 },
      { ...actual.propiedades[0], fotos: ['../../etc/passwd'] },
      { ...actual.propiedades[0], fotos: ['assets/img/propiedades/no-existe.jpg'] },
      { ...actual.propiedades[0], id: 'Con Espacios' },
    ];
    for (const mala of malas) {
      const r = await pedir('/api/propiedades', { method: 'PUT', body: { version: actual.version, propiedades: [mala] } });
      assert.equal(r.status, 400, JSON.stringify(mala).slice(0, 80));
    }
    const vieja = await pedir('/api/propiedades', { method: 'PUT', body: { version: 'antigua', propiedades: [] } });
    assert.equal(vieja.status, 409);
    const falsa = await pedir('/api/fotos', { method: 'POST', body: Buffer.from('<script>'.repeat(40)), headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(falsa.status, 400);
    assert.equal((await catalogo()).version, actual.version);
  });

  test('cierra la sesión', async () => {
    assert.equal((await pedir('/api/logout', { method: 'POST' })).status, 200);
    assert.equal((await pedir('/api/propiedades')).status, 401);
  });
});

describe('contenido del sitio', () => {
  const leer = async () => (await pedir('/api/contenido')).json();
  const guardar = (cuerpo) => pedir('/api/contenido', { method: 'PUT', body: cuerpo });
  const home = async () => (await pedir('/')).text();

  test('exige sesión', async () => {
    cookie = csrf = undefined;
    assert.equal((await pedir('/api/contenido')).status, 401);
    const r = await entrar('prueba', CLAVE);
    cookie = r.headers.get('set-cookie').split(';')[0];
    csrf = (await (await pedir('/api/sesion')).json()).csrf;
  });

  test('publica los cambios en las páginas, escapando el HTML', async () => {
    const { contenido, version } = await leer();
    contenido.portada.titulo = '<script>alert(1)</script> "Hola"';
    contenido.general.whatsapp = '56911112222';
    contenido.equipo.lista.push({ nombre: 'Elena Díaz', cargo: 'Ventas', descripcion: 'Nueva', telefono: '', correo: '' });
    assert.equal((await guardar({ contenido, version })).status, 200);
    const html = await home();
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt; &quot;Hola&quot;'));
    assert.ok(!html.includes('<script>alert'));
    assert.ok(html.includes('data-whatsapp="56911112222"'));
    assert.ok(html.includes('>ED</span>'));
    assert.ok(!html.includes('{{'));
    assert.equal((await guardar({ contenido, version })).status, 409);
  });

  test('los textos fijos de la página, el menú y la política de privacidad también se editan', async () => {
    const { contenido, version } = await leer();
    contenido.menu.contacto = 'Escríbenos';
    contenido.portada.botonPrincipal = 'Ver el catálogo';
    contenido.catalogo.vacioTitulo = 'Sin resultados';
    contenido.catalogo.fichaNota = 'Nota <b>de prueba</b>';
    contenido.contacto.botonCorreo = 'Mandar correo';
    contenido.contacto.notaEnlace = 'Ver privacidad';
    contenido.banner.descripcion = 'Banner editado';
    contenido.privacidad.lista[0].titulo = 'Datos propios';
    contenido.privacidad.lista[0].texto = 'Primer párrafo.\n\nSegundo párrafo.';
    contenido.mantenimiento.boton = 'Hablemos';
    assert.equal((await guardar({ contenido, version })).status, 200);
    const html = await home();
    for (const t of ['>Escríbenos</a>', '>Ver el catálogo</a>', '<h3>Sin resultados</h3>', '>Mandar correo<', '>Ver privacidad</a>', 'alt="Banner editado"']) {
      assert.ok(html.includes(t), t);
    }
    const ficha = await (await pedir('/propiedades/depto-altos-de-boldo/')).text();
    assert.ok(ficha.includes('Nota &lt;b&gt;de prueba&lt;/b&gt;') && !ficha.includes('<b>de prueba</b>'));
    const priv = await (await pedir('/privacidad.html')).text();
    assert.ok(priv.includes('<h2>Datos propios</h2>') && priv.includes('<p>Segundo párrafo.</p>') && priv.includes('>Escríbenos</a>'));
    assert.ok(!html.includes('{{') && !priv.includes('{{'));
    const malo = structuredClone(contenido);
    malo.menu.contacto = '';
    assert.equal((await guardar({ contenido: malo, version: (await leer()).version })).status, 400);
  });

  test('la vista previa muestra los cambios sin publicarlos y exige sesión', async () => {
    const { contenido, version } = await leer();
    contenido.portada.titulo = 'Título solo en borrador';
    const previa = (ruta) => pedir(ruta, { headers: { Accept: 'text/html' }, redirect: 'manual' });
    assert.equal((await pedir('/api/contenido/vista-previa', { method: 'POST', body: { contenido } })).status, 200);
    const html = await (await previa('/vista-previa?borrador')).text();
    assert.ok(html.includes('Título solo en borrador') && html.includes('href="/vista-previa.css"'));
    assert.ok(!(await home()).includes('Título solo en borrador'));
    assert.ok(!(await (await previa('/vista-previa')).text()).includes('Título solo en borrador'));
    const malo = structuredClone(contenido);
    malo.portada.titulo = '';
    assert.equal((await pedir('/api/contenido/vista-previa', { method: 'POST', body: { contenido: malo } })).status, 400);
    assert.equal((await leer()).version, version);
    const sinSesion = await fetch(base + '/vista-previa?borrador', { redirect: 'manual' });
    assert.equal(sinSesion.status, 302);
  });

  test('cambia la imagen de portada y rechaza datos no válidos', async () => {
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
    const subida = await pedir('/api/contenido/imagenes', { method: 'POST', body: jpg, headers: { 'Content-Type': 'image/jpeg' } });
    const { ruta } = await subida.json();
    const { contenido, version } = await leer();
    for (const [campo, valor] of [['imagen', 'x") } body { display:none'], ['imagen', 'assets/img/contenido/u-0000000000000000.jpg'], ['titulo', '']]) {
      const malo = structuredClone(contenido);
      malo.portada[campo] = valor;
      assert.equal((await guardar({ contenido: malo, version })).status, 400, valor);
    }
    contenido.portada.imagen = ruta;
    assert.equal((await guardar({ contenido, version })).status, 200);
    assert.ok((await (await pedir('/css/contenido.css')).text()).includes(ruta));
  });
});

describe('formulario de contacto', () => {
  const enviar = (body, headers) => fetch(base + '/api/publico/contacto', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const consulta = { nombre: 'Juan\r\nBcc: otro@ejemplo.cl', correo: 'juan@ejemplo.cl', mensaje: 'Me interesa la casa' };

  test('envía al correo de contacto, sin sesión y sin cabeceras inyectadas', async () => {
    assert.equal((await enviar(consulta)).status, 200);
    assert.equal(recibidos.length, 1);
    assert.match(recibidos[0], /^To: contacto@scalapropiedades\.cl\r$/m);
    assert.match(recibidos[0], /^Reply-To: .*<juan@ejemplo\.cl>/m);
    assert.doesNotMatch(recibidos[0], /^Bcc:/m);
  });

  test('rechaza datos incompletos, robots, otros orígenes y el abuso', async () => {
    assert.equal((await enviar({ nombre: 'x', mensaje: 'y' })).status, 400);
    assert.equal((await enviar({ ...consulta, correo: 'a@b.cl, c@d.cl' })).status, 400);
    assert.equal((await enviar({ ...consulta, sitio_web: 'http://spam' })).status, 200);
    assert.equal((await enviar(consulta, { Origin: 'https://otro.example' })).status, 403);
    assert.equal(recibidos.length, 1);
    for (let i = 0; i < 4; i++) assert.equal((await enviar(consulta)).status, 200);
    assert.equal((await enviar(consulta)).status, 429);
  });
});

describe('páginas de propiedades', () => {
  const pagina = async (id) => fetch(`${base}/propiedades/${id}/`);
  const guardarCatalogo = async (cambiar) => {
    const { version, propiedades } = await catalogo();
    return pedir('/api/propiedades', { method: 'PUT', body: { version, propiedades: cambiar(propiedades) } });
  };

  test('cada propiedad tiene su página con SEO, datos y enlaces propios', async () => {
    const { propiedades } = await catalogo();
    const p = propiedades.find((x) => x.id === 'depto-altos-de-boldo');
    const r = await pagina(p.id);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    const html = await r.text();
    for (const t of [`<h1 id="ficha-titulo">${p.titulo}</h1>`, '$82.000.000', 'En venta', `rel="canonical" href="https://www.scalapropiedades.cl/propiedades/${p.id}/"`,
      'property="og:image" content="https://www.scalapropiedades.cl/assets/img/propiedades/', '"@type":"RealEstateListing"', '"priceCurrency":"CLP"', '"@type":"BreadcrumbList"',
      'aria-label="Migas de pan"', 'href="https://wa.me/', 'src="/js/propiedad.js"']) assert.ok(html.includes(t), t);
    assert.ok(!html.includes('{{') && !html.includes('<script>alert'));
    assert.match(html, /<title>[^<]*Curicó[^<]*<\/title>/);
    // El catálogo del inicio enlaza a la página, no a una vista dentro del inicio.
    assert.ok(!(await (await pedir('/')).text()).includes('id="ficha"'));
  });

  test('un id inexistente responde 404', async () => {
    assert.equal((await pagina('no-existe')).status, 404);
    assert.equal((await pagina('..%2f..%2fservidor')).status, 404);
  });

  test('el mapa del sitio lista las propiedades', async () => {
    const xml = await (await pedir('/sitemap.xml')).text();
    const { propiedades } = await catalogo();
    for (const p of propiedades) assert.ok(xml.includes(`<loc>https://www.scalapropiedades.cl/propiedades/${p.id}/</loc>`), p.id);
    assert.ok(xml.includes('<loc>https://www.scalapropiedades.cl/</loc>'));
  });

  test('al guardar el catálogo se crean, actualizan y borran las páginas, escapando el HTML', async () => {
    const nueva = { id: 'casa-xss', operacion: 'arriendo', tipo: 'casa', titulo: '<img src=x onerror=alert(1)> {{{general.correo}}}', ubicacion: 'Teno & Co', precio: 450000, uf: 12, dormitorios: 2, datos: [['Nota', '<script>1</script>']] };
    assert.equal((await guardarCatalogo((l) => [nueva, ...l])).status, 200);
    const html = await (await pagina('casa-xss')).text();
    assert.ok(!html.includes('<img src=x') && !html.includes('<script>1') && html.includes('&lt;img src=x'), 'escapa los datos');
    assert.ok(html.includes('&#123;&#123;&#123;general.correo') && html.includes('Teno &amp; Co') && html.includes('UF 12'));
    assert.ok((await (await pedir('/sitemap.xml')).text()).includes('/propiedades/casa-xss/'));
    // Las páginas de otras propiedades enlazan a esta como parecida.

    assert.equal((await guardarCatalogo((l) => l.filter((x) => x.id !== 'casa-xss'))).status, 200);
    assert.equal((await pagina('casa-xss')).status, 404);
    await assert.rejects(fs.access(path.join(sitio, 'propiedades', 'casa-xss')));
    assert.ok(!(await (await pedir('/sitemap.xml')).text()).includes('casa-xss'));
  });

  test('al publicar el contenido se actualizan las páginas, y el modo mantenimiento las oculta', async () => {
    const { contenido, version } = await (await pedir('/api/contenido')).json();
    contenido.catalogo.fichaBoton = 'Hablemos por WhatsApp';
    assert.equal((await pedir('/api/contenido', { method: 'PUT', body: { contenido, version } })).status, 200);
    assert.ok((await (await pagina('depto-altos-de-boldo')).text()).includes('>Hablemos por WhatsApp</a>'));

    contenido.mantenimiento.activo = true;
    assert.equal((await pedir('/api/contenido', { method: 'PUT', body: { contenido, version: (await (await pedir('/api/contenido')).json()).version } })).status, 200);
    const oculta = await (await pagina('depto-altos-de-boldo')).text();
    assert.ok(oculta.includes('class="mantenimiento"') && !oculta.includes('ficha-resumen'));
    const { version: v2 } = await (await pedir('/api/contenido')).json();
    contenido.mantenimiento.activo = false;
    assert.equal((await pedir('/api/contenido', { method: 'PUT', body: { contenido, version: v2 } })).status, 200);
    assert.ok((await (await pagina('depto-altos-de-boldo')).text()).includes('ficha-resumen'));
  });
});

describe('descripción y listado del catálogo', () => {
  const pagina = async (id) => (await fetch(`${base}/propiedades/${id}/`)).text();
  const guardarCatalogo = async (cambiar) => {
    const { version, propiedades } = await catalogo();
    return pedir('/api/propiedades', { method: 'PUT', body: { version, propiedades: cambiar(propiedades) } });
  };
  const base1 = { operacion: 'venta', tipo: 'casa', ubicacion: 'Curicó', precio: 90000000 };

  test('la descripción es opcional, se limpia y se limita a 1500 caracteres', async () => {
    const { propiedades } = await catalogo();
    assert.ok(propiedades.every((p) => p.descripcion === undefined), 'las existentes siguen sin descripción');
    const larga = 'a'.repeat(1501);
    assert.equal((await guardarCatalogo((l) => [{ ...base1, id: 'desc-larga', titulo: 'Larga', descripcion: larga }, ...l])).status, 400);
    assert.equal((await guardarCatalogo((l) => [{ ...base1, id: 'desc-tipo', titulo: 'Tipo', descripcion: 5 }, ...l])).status, 400);
    const texto = '  Primer párrafo.\r\n\r\n\r\n\r\nSegundo\u0000 párrafo.  ';
    const r = await guardarCatalogo((l) => [{ ...base1, id: 'desc-ok', titulo: 'Con descripción', descripcion: texto, extra: 'x' }, { ...base1, id: 'desc-vacia', titulo: 'Vacía', descripcion: '   ' }, ...l]);
    assert.equal(r.status, 200);
    const guardadas = (await catalogo()).propiedades;
    assert.equal(guardadas.find((p) => p.id === 'desc-ok').descripcion, 'Primer párrafo.\n\nSegundo párrafo.');
    assert.ok(!('descripcion' in guardadas.find((p) => p.id === 'desc-vacia')));
    assert.ok(!('extra' in guardadas.find((p) => p.id === 'desc-ok')));
    assert.equal((await guardarCatalogo((l) => l.map((p) => (p.id === 'desc-ok' ? { ...p, descripcion: 'a'.repeat(1500) } : p)))).status, 200);
  });

  test('la ficha muestra la descripción escapada, por párrafos, y la usa en meta, Open Graph y JSON-LD', async () => {
    const descripcion = `Casa <b>luminosa</b> {{{general.correo}}} con jardín. ${'Muy cómoda y silenciosa. '.repeat(12)}\n\nSegundo párrafo <script>alert(1)</script>.`;
    assert.equal((await guardarCatalogo((l) => l.map((p) => (p.id === 'desc-ok' ? { ...p, descripcion } : p)))).status, 200);
    const html = await pagina('desc-ok');
    assert.ok(html.includes('<h2 id="descripcion-titulo">Descripción</h2>'));
    assert.equal((html.match(/<section class="ficha-descripcion"[\s\S]*?<\/section>/)[0].match(/<p>/g) || []).length, 2);
    assert.ok(!html.includes('<b>luminosa') && !html.includes('<script>alert') && html.includes('Casa &lt;b&gt;luminosa&lt;/b&gt;'));
    const meta = /<meta name="description" content="([^"]*)">/.exec(html)[1];
    assert.ok(meta.startsWith('Casa &lt;b&gt;luminosa') && meta.length < 400 && meta.endsWith('…'));
    assert.equal(/<meta property="og:description" content="([^"]*)">/.exec(html)[1], meta);
    assert.equal(/<meta name="twitter:description" content="([^"]*)">/.exec(html)[1], meta);
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
    const anuncio = ld['@graph'].find((x) => x['@type'] === 'RealEstateListing');
    assert.ok(anuncio.description.includes('Segundo párrafo') && anuncio.description.includes('Casa <b>luminosa</b>'));
    // Sin descripción se mantiene el resumen de siempre y no hay sección.
    const sin = await pagina('desc-vacia');
    assert.ok(!sin.includes('ficha-descripcion') && /<meta name="description" content="Casa en venta en Curicó\./.test(sin));
  });

  test('el botón del formulario lleva al inicio con la propiedad indicada', async () => {
    assert.ok((await pagina('desc-ok')).includes('href="/?propiedad=desc-ok#contacto">Escribir por el formulario'));
  });

  test('el inicio lista las propiedades con enlaces reales y un ItemList, y se regenera al cambiar el catálogo', async () => {
    const inicio = await (await pedir('/')).text();
    const { propiedades } = await catalogo();
    const lista = /<ul class="catalogo-estatico"[\s\S]*?<\/ul>/.exec(inicio)[0];
    for (const p of propiedades) assert.ok(lista.includes(`<a href="/propiedades/${p.id}/">`), p.id);
    assert.ok(lista.includes('<strong>Con descripción</strong>') && lista.includes('En venta · Casa · Curicó') && lista.includes('$90.000.000'));
    assert.ok(inicio.includes('<link rel="stylesheet" href="css/sin-js.css">'));
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(inicio)[1]);
    const items = ld['@graph'].find((x) => x['@type'] === 'ItemList');
    assert.equal(items.numberOfItems, propiedades.length);
    assert.ok(items.itemListElement.length <= 50);
    assert.deepEqual(items.itemListElement[0], { '@type': 'ListItem', position: 1, url: `https://www.scalapropiedades.cl/propiedades/${propiedades[0].id}/`, name: propiedades[0].titulo });
    // Cambia el catálogo: el inicio se actualiza y escapa lo que viene del panel.
    assert.equal((await guardarCatalogo((l) => [{ ...base1, id: 'lista-xss', titulo: '<i>Nueva</i> & {{x}}' }, ...l.filter((p) => p.id !== 'desc-vacia')])).status, 200);
    const despues = await (await pedir('/')).text();
    assert.ok(despues.includes('<a href="/propiedades/lista-xss/"><strong>&lt;i&gt;Nueva&lt;/i&gt; &amp; &#123;&#123;x}}</strong>'));
    assert.ok(!despues.includes('/propiedades/desc-vacia/'));
    assert.ok(!despues.includes('<i>Nueva'));
  });

  test('/propiedades/ es el catálogo completo: SEO propio, listado estático, ItemList, migas y mapa del sitio', async () => {
    const r = await pedir('/propiedades/');
    assert.equal(r.status, 200);
    const html = await r.text();
    const { propiedades } = await catalogo();
    for (const t of ['rel="canonical" href="https://www.scalapropiedades.cl/propiedades/"', 'data-catalogo="completo"', 'aria-label="Migas de pan"', '<h1>Todas las propiedades</h1>',
      'name="sector"', 'id="paginador"', 'src="/js/main.js"', 'class="catalogo-estatico"', 'content="index, follow']) assert.ok(html.includes(t), t);
    assert.ok(!html.includes('http-equiv="refresh"') && !/\{\{[#/]?(cat|general|menu|catalogo)\./.test(html));
    assert.match(html, /<title>Propiedades en venta y arriendo en Curicó[^<]*<\/title>/);
    for (const p of propiedades) assert.ok(html.includes(`<a href="/propiedades/${p.id}/">`), p.id);
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1])['@graph'];
    assert.deepEqual(ld.map((x) => x['@type']), ['CollectionPage', 'ItemList', 'BreadcrumbList']);
    assert.equal(ld[1].numberOfItems, propiedades.length);
    assert.ok((await (await pedir('/sitemap.xml')).text()).includes('<loc>https://www.scalapropiedades.cl/propiedades/</loc>'));
  });

  test('el inicio limita sus tarjetas y enlaza al catálogo completo; la ficha vuelve a /propiedades/', async () => {
    const inicio = await (await pedir('/')).text();
    assert.ok(inicio.includes('id="propiedades" data-catalogo="inicio"') && inicio.includes('id="ver-todas" href="/propiedades/">Ver todas las propiedades</a>'));
    assert.ok(!inicio.includes('id="paginador"'));
    const ficha = await pagina('depto-altos-de-boldo');
    assert.ok(ficha.includes('class="volver" href="/propiedades/"') && ficha.includes('<li><a href="/propiedades/">'));
  });

  test('main.js lee el título del listado estático para prellenar el mensaje (contrato con la plantilla)', async () => {
    const inicio = await (await pedir('/')).text();
    assert.ok(/<ul class="catalogo-estatico" id="catalogo-estatico"[\s\S]*<li><a href="\/propiedades\/depto-altos-de-boldo\/"><strong>[^<]+<\/strong>/.test(inicio));
    assert.ok(inicio.includes('name="mensaje"') && inicio.includes('id="contact-form"'));
    const js = await (await pedir('/js/main.js')).text();
    assert.ok(js.includes('#catalogo-estatico a[href="/propiedades/') && js.includes('recuperarEstado'));
  });

  test('en mantenimiento /propiedades/ no muestra el catálogo', async () => {
    const { contenido, version } = await (await pedir('/api/contenido')).json();
    contenido.mantenimiento.activo = true;
    assert.equal((await pedir('/api/contenido', { method: 'PUT', body: { contenido, version } })).status, 200);
    const oculto = await (await pedir('/propiedades/')).text();
    assert.ok(oculto.includes('class="mantenimiento"') && !oculto.includes('/propiedades/depto-altos-de-boldo/'));
    const { version: v2 } = await (await pedir('/api/contenido')).json();
    contenido.mantenimiento.activo = false;
    assert.equal((await pedir('/api/contenido', { method: 'PUT', body: { contenido, version: v2 } })).status, 200);
    assert.ok((await (await pedir('/propiedades/')).text()).includes('data-catalogo="completo"'));
  });

  test('con más de 50 propiedades el ItemList se limita, y en mantenimiento el inicio no lista nada', async () => {
    const muchas = Array.from({ length: 55 }, (_, i) => ({ ...base1, id: `masiva-${i}`, titulo: `Masiva ${i}` }));
    assert.equal((await guardarCatalogo((l) => [...muchas, ...l])).status, 200);
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(await (await pedir('/')).text())[1]);
    const items = ld['@graph'].find((x) => x['@type'] === 'ItemList');
    assert.equal(items.itemListElement.length, 50);
    assert.ok(items.numberOfItems > 50);
    const { contenido, version } = await (await pedir('/api/contenido')).json();
    contenido.mantenimiento.activo = true;
    assert.equal((await pedir('/api/contenido', { method: 'PUT', body: { contenido, version } })).status, 200);
    const oculto = await (await fetch(`${base}/`)).text();
    assert.ok(oculto.includes('class="mantenimiento"') && !oculto.includes('/propiedades/masiva-0/'));
    const { version: v2 } = await (await pedir('/api/contenido')).json();
    contenido.mantenimiento.activo = false;
    assert.equal((await pedir('/api/contenido', { method: 'PUT', body: { contenido, version: v2 } })).status, 200);
    assert.ok((await (await fetch(`${base}/`)).text()).includes('/propiedades/masiva-0/'));
    // Se deja el catálogo como estaba.
    assert.equal((await guardarCatalogo((l) => l.filter((p) => !/^(masiva-|desc-|lista-)/.test(p.id)))).status, 200);
  });
});

describe('modo mantenimiento', () => {
  const leer = async () => (await pedir('/api/contenido')).json();
  const poner = async (activo) => {
    const { contenido, version } = await leer();
    contenido.mantenimiento.activo = activo;
    return (await pedir('/api/contenido', { method: 'PUT', body: { contenido, version } })).status;
  };

  test('oculta el sitio al público y deja la vista previa solo con sesión', async () => {
    const anonimo = (ruta) => fetch(base + ruta, { redirect: 'manual' });
    assert.equal(await poner(true), 200);
    for (const ruta of ['/', '/index.html', '/privacidad.html']) {
      const html = await (await anonimo(ruta)).text();
      assert.ok(html.includes('class="mantenimiento"') && !html.includes('id="grilla"'), ruta);
    }
    assert.equal((await anonimo('/vista-previa')).status, 302);
    assert.ok((await (await pedir('/vista-previa')).text()).includes('id="grilla"'));
    assert.equal(await poner(false), 200);
    assert.ok((await (await anonimo('/')).text()).includes('id="grilla"'));
  });
});

describe('cuentas de administrador', () => {
  const NUEVA = 'otra-clave-segura-456';
  const ana = { usuario: 'Ana', nombre: 'Ana', apellido: 'Pérez', correo: 'Ana@Ejemplo.cl', cargo: 'Ventas' };
  const como = async (usuario, clave) => {
    cookie = undefined;
    csrf = undefined;
    const r = await entrar(usuario, clave);
    if (r.status !== 200) return r.status;
    cookie = r.headers.get('set-cookie').split(';')[0];
    csrf = (await (await pedir('/api/sesion')).json()).csrf;
    return 200;
  };
  const enviar = async (method, ruta, body) => (await pedir(ruta, { method, body })).status;

  test('exige sesión', async () => {
    cookie = undefined;
    assert.equal((await pedir('/api/usuarios')).status, 401);
    assert.equal(await como('prueba', CLAVE), 200);
  });

  test('crea una cuenta solo con la clave propia y datos válidos', async () => {
    assert.equal(await enviar('POST', '/api/usuarios', { ...ana, clave: NUEVA, claveActual: 'equivocada' }), 400);
    assert.equal(await enviar('POST', '/api/usuarios', { ...ana, clave: 'corta', claveActual: CLAVE }), 400);
    assert.equal(await enviar('POST', '/api/usuarios', { ...ana, correo: 'sin-arroba', clave: NUEVA, claveActual: CLAVE }), 400);
    assert.equal(await enviar('POST', '/api/usuarios', { ...ana, clave: NUEVA, claveActual: CLAVE }), 201);
    assert.equal(await enviar('POST', '/api/usuarios', { ...ana, clave: NUEVA, claveActual: CLAVE }), 400);
    const { usuarios, yo } = await (await pedir('/api/usuarios')).json();
    assert.equal(yo, 'prueba');
    const creada = usuarios.find((u) => u.usuario === 'ana');
    assert.equal(creada.correo, 'ana@ejemplo.cl');
    assert.equal(creada.rol, 'editor');
    assert.equal(usuarios.find((u) => u.usuario === 'prueba').rol, 'admin');
    assert.deepEqual(Object.keys(creada), ['usuario', 'nombre', 'apellido', 'correo', 'telefono', 'cargo', 'rol', 'activo', 'creado', 'acceso']);
  });

  test('el editor trabaja con el contenido pero no gestiona usuarios', async () => {
    const admin = { cookie, csrf };
    assert.equal(await como('ana', NUEVA), 200);
    assert.equal((await (await pedir('/api/sesion')).json()).rol, 'editor');
    assert.equal((await pedir('/api/propiedades')).status, 200);
    assert.equal((await pedir('/api/contenido')).status, 200);
    assert.equal((await pedir('/api/usuarios')).status, 403);
    assert.equal(await enviar('POST', '/api/usuarios', { ...ana, usuario: 'otra', clave: NUEVA, claveActual: NUEVA }), 403);
    assert.equal(await enviar('PUT', '/api/usuarios/ana', { ...ana, rol: 'admin' }), 403);
    assert.equal(await enviar('PUT', '/api/usuarios/prueba/clave', { claveActual: NUEVA, claveNueva: 'una-clave-larga-789' }), 403);
    assert.equal(await enviar('DELETE', '/api/usuarios/prueba'), 403);
    const pagina = await pedir('/admin/usuarios.html', { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(pagina.status, 302);
    ({ cookie, csrf } = admin);
  });

  test('un administrador cambia roles, salvo el propio, y rige de inmediato', async () => {
    const admin = { cookie, csrf };
    assert.equal(await enviar('PUT', '/api/usuarios/ana', { ...ana, rol: 'jefe' }), 400);
    assert.equal(await enviar('PUT', '/api/usuarios/prueba', { ...ana, correo: 'p@ejemplo.cl', rol: 'editor' }), 400);
    assert.equal(await como('ana', NUEVA), 200);
    const deAna = { cookie, csrf };
    ({ cookie, csrf } = admin);
    assert.equal(await enviar('PUT', '/api/usuarios/ana', { ...ana, rol: 'admin' }), 200);
    ({ cookie, csrf } = deAna);
    assert.equal((await pedir('/api/usuarios')).status, 200);
    ({ cookie, csrf } = admin);
    assert.equal(await enviar('PUT', '/api/usuarios/ana', { ...ana, rol: 'editor' }), 200);
    ({ cookie, csrf } = deAna);
    assert.equal((await pedir('/api/usuarios')).status, 403);
    ({ cookie, csrf } = admin);
  });

  test('no permite eliminarse ni desactivarse', async () => {
    assert.equal(await enviar('DELETE', '/api/usuarios/prueba'), 400);
    assert.equal(await enviar('PUT', '/api/usuarios/prueba', { ...ana, correo: 'p@ejemplo.cl', activo: false }), 400);
  });

  test('desactivar cierra la sesión e impide entrar', async () => {
    const admin = { cookie, csrf };
    assert.equal(await como('ana', NUEVA), 200);
    const deAna = cookie;
    ({ cookie, csrf } = admin);
    assert.equal(await enviar('PUT', '/api/usuarios/ana', { ...ana, activo: false }), 200);
    assert.equal((await pedir('/api/sesion', { headers: { Cookie: deAna } })).status, 401);
    assert.equal(await como('ana', NUEVA), 401);
    ({ cookie, csrf } = admin);
    assert.equal(await enviar('PUT', '/api/usuarios/ana', { ...ana, activo: true }), 200);
  });

  test('activa y desactiva otra cuenta, aunque no tenga sus datos completos', async () => {
    assert.equal(await enviar('PUT', '/api/usuarios/prueba/estado', { activo: false }), 400);
    assert.equal(await enviar('PUT', '/api/usuarios/ana/estado', { activo: 'no' }), 400);
    assert.equal(await enviar('PUT', '/api/usuarios/ana/estado', { activo: false }), 200);
    const admin = { cookie, csrf };
    assert.equal(await como('ana', NUEVA), 401);
    ({ cookie, csrf } = admin);
    assert.equal(await enviar('PUT', '/api/usuarios/ana/estado', { activo: true }), 200);
  });

  test('cambiar la clave propia conserva la sesión actual y cierra las otras', async () => {
    assert.equal(await como('ana', NUEVA), 200);
    const otra = cookie;
    assert.equal(await como('ana', NUEVA), 200);
    const final = 'clave-definitiva-789';
    assert.equal(await enviar('PUT', '/api/usuarios/ana/clave', { claveActual: NUEVA, claveNueva: final }), 200);
    assert.equal((await pedir('/api/sesion')).status, 200);
    assert.equal((await pedir('/api/sesion', { headers: { Cookie: otra } })).status, 401);
    assert.equal(await como('ana', NUEVA), 401);
    assert.equal(await como('ana', final), 200);
  });

  test('eliminar una cuenta la deja fuera', async () => {
    assert.equal(await como('prueba', CLAVE), 200);
    assert.equal(await enviar('DELETE', '/api/usuarios/ana'), 200);
    assert.equal(await como('ana', 'clave-definitiva-789'), 401);
  });
});

test('no arranca sin credenciales o con una clave corta', { skip: Boolean(bd) }, async () => {
  const opciones = { sitio, datos: path.join(temporal, 'sin-cuentas'), https: false, confiarProxy: false, bd: null };
  await assert.rejects(crearApp(opciones, () => {}), /SCALA_USUARIO/);
  await assert.rejects(crearApp({ ...opciones, usuario: 'admin', clave: 'corta' }, () => {}), /12 caracteres/);
});

test('no arranca si la carpeta del sitio está mal', async () => {
  const datos = path.join(temporal, 'datos-nuevos');
  await assert.rejects(crearApp({ sitio: path.join(temporal, 'no-existe'), datos, usuario: 'admin', clave: CLAVE }, () => {}), /No encuentro el sitio/);
  await assert.rejects(fs.access(path.join(datos, 'propiedades.json')));
});
