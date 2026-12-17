import crypto from 'node:crypto';

export const INACTIVIDAD = 30 * 60 * 1000;
export const MAXIMO = 8 * 60 * 60 * 1000;
export const azar = () => crypto.randomBytes(32).toString('base64url');

export function crearSesiones() {
  const mapa = new Map();
  return {
    abrir(usuario) {
      const ahora = Date.now();
      for (const [id, s] of mapa) if (ahora - s.ultimo > INACTIVIDAD || ahora - s.creada > MAXIMO) mapa.delete(id);
      const id = azar();
      const sesion = { id, usuario, csrf: azar(), creada: ahora, ultimo: ahora };
      mapa.set(id, sesion);
      return sesion;
    },
    buscar(id) {
      const s = id && mapa.get(id);
      if (!s) return null;
      const ahora = Date.now();
      if (ahora - s.ultimo > INACTIVIDAD || ahora - s.creada > MAXIMO) {
        mapa.delete(id);
        return null;
      }
      s.ultimo = ahora;
      return s;
    },
    cerrar(id) {
      mapa.delete(id);
    },
    cerrarUsuario(usuario, excepto) {
      for (const [id, s] of mapa) if (s.usuario === usuario && id !== excepto) mapa.delete(id);
    },
  };
}

// Frena la fuerza bruta: cuenta intentos fallidos por clave en una ventana de 15 minutos.
export function crearLimitador(ventana = 15 * 60 * 1000) {
  const mapa = new Map();
  const vigente = (clave) => {
    const r = mapa.get(clave);
    if (r && Date.now() - r.desde > ventana) mapa.delete(clave);
    return mapa.get(clave);
  };
  return {
    bloqueado: (clave, maximo) => (vigente(clave)?.n || 0) >= maximo,
    fallo(clave) {
      if (mapa.size > 10000) mapa.clear();
      const r = vigente(clave) || { n: 0, desde: Date.now() };
      r.n += 1;
      mapa.set(clave, r);
    },
    limpiar: (clave) => mapa.delete(clave),
  };
}
