// Cuentas de administrador. Las reglas viven aquí; cada almacenamiento solo guarda la lista.
import { ErrorDatos } from './comun.js';
import { LARGO_MINIMO, cifrar, coincide, validarCredenciales } from './usuarios.js';

export const ROLES = ['admin', 'editor'];
// Las cuentas anteriores a los roles no tienen el campo: son administradoras.
export const rolDe = (u) => (ROLES.includes(u?.rol) ? u.rol : 'admin');

const PERFIL = [
  // campo, nombre visible, largo máximo, obligatorio
  ['nombre', 'El nombre', 50, true],
  ['apellido', 'El apellido', 50, true],
  ['correo', 'El correo', 120, true],
  ['telefono', 'El teléfono', 20, false],
  ['cargo', 'El cargo', 50, false],
];

function perfil(entrada) {
  const p = {};
  for (const [campo, etiqueta, maximo, obligatorio] of PERFIL) {
    const valor = entrada[campo] ?? '';
    if (typeof valor !== 'string') throw new ErrorDatos(`${etiqueta} no es válido.`);
    p[campo] = valor.trim();
    if (obligatorio && !p[campo]) throw new ErrorDatos(`${etiqueta} es obligatorio.`);
    if (p[campo].length > maximo) throw new ErrorDatos(`${etiqueta} admite hasta ${maximo} caracteres.`);
  }
  p.correo = p.correo.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.correo)) throw new ErrorDatos('El correo no es válido.');
  if (p.telefono && !/^\+?[\d\s()-]{6,20}$/.test(p.telefono)) throw new ErrorDatos('El teléfono no es válido.');
  return p;
}

function claveNueva(clave, usuario) {
  if (typeof clave !== 'string' || clave.length < LARGO_MINIMO || clave.length > 200) {
    throw new ErrorDatos(`La clave debe tener al menos ${LARGO_MINIMO} caracteres.`);
  }
  if (clave.toLowerCase() === usuario) throw new ErrorDatos('La clave no puede ser igual al usuario.');
  return clave;
}

// Lo único que sale hacia el navegador: nunca la sal ni el hash.
const publico = (u) => {
  const { usuario, nombre, apellido, correo, telefono, cargo, activo, creado, acceso } = u;
  return { usuario, nombre, apellido, correo, telefono, cargo, rol: rolDe(u), activo, creado, acceso };
};

function rolNuevo(valor) {
  if (!ROLES.includes(valor)) throw new ErrorDatos('El rol no es válido.');
  return valor;
}

function hallar(lista, usuario) {
  const u = lista.find((x) => x.usuario === usuario);
  if (!u) throw new ErrorDatos('Esa cuenta ya no existe.');
  return u;
}

function correoLibre(lista, correo, usuario) {
  if (lista.some((u) => u.correo === correo && u.usuario !== usuario)) throw new ErrorDatos('Ese correo ya está en otra cuenta.');
}

export function crearCuentas(config, almacen, registrar) {
  const { usuarios, sesiones } = almacen;

  // Quien hace el cambio debe seguir activo al aplicarlo. Gestionar cuentas exige además ser admin;
  // así siempre queda un administrador (nadie puede quitarse su propio rol ni desactivarse).
  const como = (actor, cambio, { propia = false } = {}) => usuarios.modificar((lista) => {
    const yo = lista.find((u) => u.usuario === actor && u.activo);
    if (!yo) throw new ErrorDatos('Tu cuenta ya no está activa.');
    if (!propia && rolDe(yo) !== 'admin') throw new ErrorDatos('Solo un administrador puede gestionar cuentas.');
    return cambio(lista);
  });

  return {
    // La primera cuenta sale de las variables de entorno.
    async iniciar() {
      if ((await usuarios.listar()).length) return;
      const usuario = validarCredenciales(config);
      const credencial = await cifrar(config.clave);
      await usuarios.modificar((lista) => {
        if (lista.length) return;
        lista.push({ usuario, ...credencial, nombre: '', apellido: '', correo: '', telefono: '', cargo: '', rol: 'admin', activo: true, creado: Date.now(), acceso: 0 });
        registrar(`Usuario «${usuario}» creado. Ya puedes quitar SCALA_CLAVE.`);
      });
    },

    async verificar(usuario, clave) {
      const nombre = usuario.toLowerCase();
      const u = (await usuarios.listar()).find((x) => x.usuario === nombre);
      return (await coincide(clave, u)) && u.activo ? u.usuario : null;
    },

    async rol(usuario) {
      const u = (await usuarios.listar()).find((x) => x.usuario === usuario);
      return u && u.activo ? rolDe(u) : null;
    },

    async listar() {
      return (await usuarios.listar()).map(publico).sort((a, b) => a.usuario.localeCompare(b.usuario));
    },

    async crear(actor, entrada) {
      const usuario = typeof entrada.usuario === 'string' ? entrada.usuario.trim().toLowerCase() : '';
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(usuario)) throw new ErrorDatos('El usuario debe tener 3 a 32 letras, números, punto o guion.');
      const datos = perfil(entrada);
      const rol = rolNuevo(entrada.rol ?? 'editor');
      const credencial = await cifrar(claveNueva(entrada.clave, usuario));
      await como(actor, (lista) => {
        if (lista.some((u) => u.usuario === usuario)) throw new ErrorDatos('Ese usuario ya existe.');
        correoLibre(lista, datos.correo, usuario);
        lista.push({ usuario, ...credencial, ...datos, rol, activo: true, creado: Date.now(), acceso: 0 });
      });
    },

    async editar(actor, usuario, entrada) {
      const datos = perfil(entrada);
      const activo = entrada.activo !== false;
      if (usuario === actor && !activo) throw new ErrorDatos('No puedes desactivar tu propia cuenta.');
      const rol = entrada.rol === undefined ? undefined : rolNuevo(entrada.rol);
      if (usuario === actor && rol && rol !== 'admin') throw new ErrorDatos('No puedes quitarte el rol de administrador.');
      await como(actor, (lista) => {
        const u = hallar(lista, usuario);
        correoLibre(lista, datos.correo, usuario);
        Object.assign(u, datos, { activo, rol: rol ?? rolDe(u) });
      });
      if (!activo) await sesiones.cerrarUsuario(usuario);
    },

    async activar(actor, usuario, activo) {
      if (typeof activo !== 'boolean') throw new ErrorDatos('Estado no válido.');
      if (usuario === actor && !activo) throw new ErrorDatos('No puedes desactivar tu propia cuenta.');
      await como(actor, (lista) => Object.assign(hallar(lista, usuario), { activo }));
      if (!activo) await sesiones.cerrarUsuario(usuario);
    },

    // Cierra las demás sesiones de la cuenta; la que hace el cambio propio se mantiene.
    async cambiarClave(actor, usuario, clave, sesionActual) {
      const credencial = await cifrar(claveNueva(clave, usuario));
      await como(actor, (lista) => Object.assign(hallar(lista, usuario), credencial), { propia: usuario === actor });
      await sesiones.cerrarUsuario(usuario, usuario === actor ? sesionActual : undefined);
    },

    async eliminar(actor, usuario) {
      if (usuario === actor) throw new ErrorDatos('No puedes eliminar tu propia cuenta.');
      await como(actor, (lista) => {
        lista.splice(lista.indexOf(hallar(lista, usuario)), 1);
      });
      await sesiones.cerrarUsuario(usuario);
    },

    async registrarAcceso(usuario) {
      await usuarios.modificar((lista) => {
        const u = lista.find((x) => x.usuario === usuario);
        if (u) u.acceso = Date.now();
      });
    },
  };
}
