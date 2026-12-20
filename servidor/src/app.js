import http from 'node:http';
import { crearAlmacenArchivos } from './almacen-archivos.js';
import { crearCatalogo } from './catalogo.js';
import { crearContenido } from './contenido.js';
import { ErrorDatos, ErrorVersion } from './comun.js';
import { crearCorreo, validarConsulta } from './correo.js';
import { crearCuentas } from './cuentas.js';
import { paginasPropiedades, publicarPropiedades } from './propiedades-paginas.js';
import { cabecerasSeguridad, enviar, resolver } from './estaticos.js';
import { crearLimitador } from './sesiones.js';

class ErrorHttp extends Error {
  constructor(estado, mensaje) {
    super(mensaje);
    this.estado = estado;
  }
}

function json(res, estado, cuerpo) {
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(cuerpo));
}

async function cuerpo(req, tipo, maximo) {
  if ((req.headers['content-type'] || '').split(';')[0].trim() !== tipo) throw new ErrorHttp(415, 'Tipo de contenido no admitido.');
  if (Number(req.headers['content-length']) > maximo) throw new ErrorHttp(413, 'El envío es demasiado grande.');
  const partes = [];
  let total = 0;
  for await (const parte of req) {
    total += parte.length;
    if (total > maximo) throw new ErrorHttp(413, 'El envío es demasiado grande.');
    partes.push(parte);
  }
  return Buffer.concat(partes);
}

async function cuerpoJson(req, maximo = 16 * 1024) {
  const bytes = await cuerpo(req, 'application/json', maximo);
  try {
    const datos = JSON.parse(bytes.toString('utf8'));
    if (datos && typeof datos === 'object') return datos;
  } catch { /* se informa abajo */ }
  throw new ErrorHttp(400, 'Datos no válidos.');
}

export async function crearApp(config, registrar = console.log) {
  // mysql2 solo se carga si hay base de datos configurada.
  const almacen = config.bd
    ? (await import('./almacen-mysql.js')).crearAlmacenMysql(config, registrar)
    : crearAlmacenArchivos(config);
  const { sesiones } = almacen;
  const cuentas = crearCuentas(config, almacen, registrar);
  // Una página por propiedad, el listado del inicio y el mapa del sitio: se rehacen al arrancar y cada vez que cambia el catálogo o el contenido.
  let colaPaginas = Promise.resolve();
  const regenerar = () => {
    const tarea = colaPaginas.then(async () => {
      try {
        const [{ propiedades }, { contenido: textos }] = await Promise.all([catalogo.leer(), contenido.leer()]);
        await publicarPropiedades(config.sitio, await paginasPropiedades(propiedades, textos, config.sitio));
        await contenido.republicar(); // el inicio lista el catálogo
      } catch (e) {
        registrar(`${new Date().toISOString()} no se pudieron generar las páginas de propiedades: ${e.message}`);
      }
    });
    colaPaginas = tarea;
    return tarea;
  };
  const catalogo = crearCatalogo(config, almacen, regenerar);
  const contenido = crearContenido(config, almacen, registrar, regenerar);
  const borradores = new Map(); // usuario → vista previa sin publicar (en memoria, 10 minutos)
  const limitador = crearLimitador();
  const correo = crearCorreo(config);
  registrar(`Almacenamiento: ${almacen.nombre}`);
  await catalogo.iniciar();
  await cuentas.iniciar();
  await contenido.iniciar();
  await regenerar();

  const nombreCookie = config.https ? '__Host-scala' : 'scala';
  const cookie = (valor, edad) => `${nombreCookie}=${valor}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${edad}${config.https ? '; Secure' : ''}`;
  const idSesion = (req) => (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).find(([n]) => n === nombreCookie)?.[1];
  const ip = (req) => (config.confiarProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;

  function mismoOrigen(req) {
    if (req.headers['sec-fetch-site'] === 'cross-site') return false;
    const origen = req.headers.origin;
    if (!origen) return true;
    try {
      return new URL(origen).host === req.headers.host;
    } catch {
      return false;
    }
  }

  // Crear cuentas y cambiar claves exige repetir la clave propia: no basta una sesión abierta.
  async function confirmarClave(usuario, clave) {
    const llave = `clave|${usuario}`;
    if (limitador.bloqueado(llave, 5)) throw new ErrorHttp(429, 'Demasiados intentos. Espera 15 minutos.');
    limitador.fallo(llave);
    if (typeof clave !== 'string' || clave.length > 200 || !(await cuentas.verificar(usuario, clave))) {
      throw new ErrorHttp(400, 'Tu clave actual no es correcta.');
    }
    limitador.limpiar(llave);
  }

  async function apiCuentas(req, res, sesion, usuario, parte) {
    const esClave = parte === '/clave';
    const actor = sesion.usuario;
    const anotar = (que, quien) => registrar(`${new Date().toISOString()} ${que} cuenta=${quien} por=${actor}`);
    // Un editor solo puede cambiar su propia clave; el resto de las cuentas es cosa de administradores.
    const propia = usuario === actor && esClave && req.method === 'PUT';
    if (!propia && sesion.rol !== 'admin') throw new ErrorHttp(403, 'Solo un administrador puede gestionar usuarios.');
    if (!usuario && req.method === 'GET') return json(res, 200, { usuarios: await cuentas.listar(), yo: actor });
    if (!usuario && req.method === 'POST') {
      const datos = await cuerpoJson(req);
      await confirmarClave(actor, datos.claveActual);
      await cuentas.crear(actor, datos);
      anotar('crear', String(datos.usuario).trim().toLowerCase());
      return json(res, 201, {});
    }
    if (usuario && esClave && req.method === 'PUT') {
      const datos = await cuerpoJson(req);
      await confirmarClave(actor, datos.claveActual);
      await cuentas.cambiarClave(actor, usuario, datos.claveNueva, sesion.id);
      anotar('cambiar-clave', usuario);
      return json(res, 200, {});
    }
    if (usuario && parte === '/estado' && req.method === 'PUT') {
      const { activo } = await cuerpoJson(req);
      await cuentas.activar(actor, usuario, activo);
      anotar(activo ? 'activar' : 'desactivar', usuario);
      return json(res, 200, {});
    }
    if (usuario && !parte && req.method === 'PUT') {
      await cuentas.editar(actor, usuario, await cuerpoJson(req));
      anotar('editar', usuario);
      return json(res, 200, {});
    }
    if (usuario && !parte && req.method === 'DELETE') {
      await cuentas.eliminar(actor, usuario);
      anotar('eliminar', usuario);
      return json(res, 200, {});
    }
    throw new ErrorHttp(404, 'No existe.');
  }

  async function api(req, res, ruta) {
    const accion = `${req.method} ${ruta}`;
    if (req.method !== 'GET' && !mismoOrigen(req)) throw new ErrorHttp(403, 'Origen no permitido.');

    // Único endpoint sin sesión: el catálogo que muestra el sitio público. Solo lectura.
    if (ruta === '/api/publico/propiedades') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        throw new ErrorHttp(405, 'Método no admitido.');
      }
      const { version, propiedades } = await catalogo.leer();
      res.setHeader('ETag', `"${version}"`);
      res.setHeader('Cache-Control', 'no-cache');
      if (req.headers['if-none-match'] === `"${version}"`) return res.writeHead(304).end();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ propiedades }));
    }

    // Formulario de contacto: sin sesión, con destinatario fijo y envíos limitados.
    if (accion === 'POST /api/publico/contacto') {
      const entrada = await cuerpoJson(req, 8 * 1024);
      // Campo trampa: las personas no lo ven, los robots lo rellenan.
      if (entrada.sitio_web) return json(res, 200, {});
      const consulta = validarConsulta(entrada);
      if (!correo) throw new ErrorHttp(503, 'El envío por correo no está disponible. Escríbenos por WhatsApp.');
      const desde = ip(req);
      if (limitador.bloqueado(`contacto|${desde}`, 5) || limitador.bloqueado('contacto', 40)) {
        throw new ErrorHttp(429, 'Se enviaron demasiados mensajes. Intenta en unos minutos o escríbenos por WhatsApp.');
      }
      limitador.fallo(`contacto|${desde}`);
      limitador.fallo('contacto');
      try {
        const { contenido: actual } = await contenido.leer();
        await correo.enviar(consulta, actual.general.correo);
      } catch (e) {
        registrar(`${new Date().toISOString()} contacto no enviado ip=${desde} ${e.code || ''} ${e.message}`);
        throw new ErrorHttp(502, 'No pudimos enviar tu mensaje. Escríbenos por WhatsApp.');
      }
      registrar(`${new Date().toISOString()} contacto enviado ip=${desde}`);
      return json(res, 200, {});
    }

    if (accion === 'POST /api/login') {
      const { usuario, clave } = await cuerpoJson(req);
      if (typeof usuario !== 'string' || typeof clave !== 'string' || !usuario || !clave || usuario.length > 32 || clave.length > 200) {
        throw new ErrorHttp(400, 'Escribe tu usuario y tu clave.');
      }
      const desde = ip(req);
      const par = `${desde}|${usuario.toLowerCase()}`;
      if (limitador.bloqueado(par, 5) || limitador.bloqueado(desde, 20)) throw new ErrorHttp(429, 'Demasiados intentos. Espera 15 minutos.');
      // Se cuenta antes de verificar para que los intentos en paralelo no salten el límite.
      limitador.fallo(par);
      limitador.fallo(desde);
      const nombre = await cuentas.verificar(usuario, clave);
      if (!nombre) {
        registrar(`${new Date().toISOString()} login rechazado ip=${desde}`);
        throw new ErrorHttp(401, 'Usuario o clave incorrectos.');
      }
      limitador.limpiar(par);
      await cuentas.registrarAcceso(nombre);
      await sesiones.cerrar(idSesion(req));
      const s = await sesiones.abrir(nombre);
      registrar(`${new Date().toISOString()} login usuario=${s.usuario} ip=${desde}`);
      res.setHeader('Set-Cookie', cookie(s.id, 8 * 3600));
      return json(res, 200, { usuario: s.usuario });
    }

    const sesion = await sesiones.buscar(idSesion(req));
    if (!sesion) throw new ErrorHttp(401, 'Inicia sesión.');
    // El rol se consulta en cada petición: un cambio de rol o una baja rigen de inmediato.
    sesion.rol = await cuentas.rol(sesion.usuario);
    if (!sesion.rol) {
      await sesiones.cerrar(sesion.id);
      throw new ErrorHttp(401, 'Inicia sesión.');
    }
    if (req.method !== 'GET' && req.headers['x-csrf-token'] !== sesion.csrf) throw new ErrorHttp(403, 'La sesión no es válida. Recarga la página.');

    const cuenta = /^\/api\/usuarios(?:\/([a-z0-9._-]{3,32})(\/clave|\/estado)?)?$/.exec(ruta);
    if (cuenta) return apiCuentas(req, res, sesion, cuenta[1], cuenta[2]);

    switch (accion) {
      case 'GET /api/sesion':
        {
        const yo = (await cuentas.listar()).find((u) => u.usuario === sesion.usuario);
        return json(res, 200, { usuario: sesion.usuario, nombre: yo?.nombre, apellido: yo?.apellido, cargo: yo?.cargo, rol: sesion.rol, csrf: sesion.csrf });
      }
      case 'POST /api/logout':
        await sesiones.cerrar(sesion.id);
        res.setHeader('Set-Cookie', cookie('', 0));
        return json(res, 200, {});
      case 'GET /api/propiedades':
        return json(res, 200, await catalogo.leer());
      case 'PUT /api/propiedades': {
        const { version, propiedades } = await cuerpoJson(req, 1024 * 1024);
        const resultado = await catalogo.guardar(propiedades, version);
        registrar(`${new Date().toISOString()} catálogo guardado usuario=${sesion.usuario} total=${resultado.propiedades.length}`);
        return json(res, 200, resultado);
      }
      case 'GET /api/contenido':
        return json(res, 200, await contenido.leer());
      case 'PUT /api/contenido': {
        const envio = await cuerpoJson(req, 128 * 1024);
        const resultado = await contenido.guardar(envio.contenido, envio.version);
        registrar(`${new Date().toISOString()} contenido guardado usuario=${sesion.usuario}`);
        return json(res, 200, resultado);
      }
      case 'POST /api/contenido/vista-previa': {
        const ahora = Date.now();
        for (const [usuario, b] of borradores) if (b.hasta < ahora) borradores.delete(usuario);
        borradores.set(sesion.usuario, { ...(await contenido.borrador((await cuerpoJson(req, 128 * 1024)).contenido)), hasta: ahora + 10 * 60_000 });
        return json(res, 200, { ok: true });
      }
      case 'POST /api/contenido/imagenes':
        return json(res, 201, { ruta: await contenido.subirImagen(await cuerpo(req, 'image/jpeg', 6 * 1024 * 1024)) });
      case 'POST /api/fotos':
        return json(res, 201, { ruta: await catalogo.subirFoto(await cuerpo(req, 'image/jpeg', 6 * 1024 * 1024)) });
      default:
        throw new ErrorHttp(404, 'No existe.');
    }
  }

  async function atender(req, res) {
    let ruta;
    try {
      ruta = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    } catch {
      return res.writeHead(400).end();
    }
    cabecerasSeguridad(res, { https: config.https, admin: /^\/admin(\/|$)/i.test(ruta) });

    if (ruta.startsWith('/api/')) return api(req, res, ruta);
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    // No es un archivo: en cPanel, Apache la deja pasar hasta aquí y se puede exigir sesión.
    if (ruta === '/vista-previa' || ruta === '/vista-previa.css') {
      const actual = await sesiones.buscar(idSesion(req));
      if (!actual) return res.writeHead(302, { Location: '/admin/login.html', 'Cache-Control': 'no-store' }).end();
      const borrador = borradores.get(actual.usuario);
      const css = ruta.endsWith('.css');
      // Con ?borrador se muestran los cambios sin publicar que el panel acaba de enviar.
      const conBorrador = borrador && (css || new URL(req.url, 'http://local').searchParams.has('borrador'));
      const cuerpoPagina = css ? (conBorrador ? borrador.css : '') : conBorrador ? borrador.html : await contenido.vistaPrevia();
      res.writeHead(200, { 'Content-Type': css ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(cuerpoPagina);
    }
    if (/^\/admin$/i.test(ruta)) return res.writeHead(302, { Location: '/admin/' }).end();

    const archivo = await resolver(config.sitio, ruta);
    const protegido = archivo && archivo.relativa.startsWith('admin/') && archivo.relativa.endsWith('.html') && archivo.relativa !== 'admin/login.html';
    const sesionPagina = protegido ? await sesiones.buscar(idSesion(req)) : null;
    if (protegido && !sesionPagina) return res.writeHead(302, { Location: '/admin/login.html', 'Cache-Control': 'no-store' }).end();
    // La gestión de usuarios es solo para administradores.
    if (protegido && archivo.relativa === 'admin/usuarios.html' && (await cuentas.rol(sesionPagina.usuario)) !== 'admin') {
      return res.writeHead(302, { Location: '/admin/', 'Cache-Control': 'no-store' }).end();
    }
    if (archivo) return enviar(req, res, archivo);

    const noEncontrada = await resolver(config.sitio, '/404.html');
    if (noEncontrada) return enviar(req, res, noEncontrada, 404);
    res.writeHead(404).end();
  }

  const servidor = http.createServer((req, res) => {
    atender(req, res).catch((e) => {
      const estado = e instanceof ErrorHttp ? e.estado : e instanceof ErrorDatos ? 400 : e instanceof ErrorVersion ? 409 : 500;
      // Los errores internos se registran pero no se muestran al cliente.
      if (estado === 500) registrar(`${new Date().toISOString()} error ${e.stack}`);
      if (res.headersSent) return res.destroy();
      if (estado === 413) res.setHeader('Connection', 'close');
      json(res, estado, { error: estado === 500 ? 'Error interno del servidor.' : e.message });
    });
  });
  servidor.requestTimeout = 30_000;
  servidor.headersTimeout = 10_000;

  return { servidor, cerrar: () => almacen.cerrar() };
}
