// Almacenamiento en MySQL o MariaDB. Todas las consultas usan parámetros.
import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { ErrorVersion, version } from './comun.js';
import { INACTIVIDAD, MAXIMO, azar } from './sesiones.js';

// Se agregan si la tabla venía de una versión anterior.
const PERFIL = {
  nombre: "VARCHAR(50) NOT NULL DEFAULT ''", apellido: "VARCHAR(50) NOT NULL DEFAULT ''",
  correo: "VARCHAR(120) NOT NULL DEFAULT ''", telefono: "VARCHAR(20) NOT NULL DEFAULT ''",
  cargo: "VARCHAR(50) NOT NULL DEFAULT ''", activo: 'TINYINT(1) NOT NULL DEFAULT 1',
  creado: 'BIGINT NOT NULL DEFAULT 0', acceso: 'BIGINT NOT NULL DEFAULT 0',
  rol: "VARCHAR(10) NOT NULL DEFAULT 'admin'",
};
const CUENTA = ['usuario', 'sal', 'hash', ...Object.keys(PERFIL)];

const TABLAS = [
  `CREATE TABLE IF NOT EXISTS propiedades (
    id VARCHAR(60) NOT NULL PRIMARY KEY, orden INT NOT NULL,
    operacion VARCHAR(10) NOT NULL, tipo VARCHAR(15) NOT NULL,
    titulo VARCHAR(90) NOT NULL, ubicacion VARCHAR(70) NOT NULL, direccion VARCHAR(90) NOT NULL,
    precio BIGINT NOT NULL, superficie VARCHAR(20) NOT NULL,
    uf INT NULL, dormitorios TINYINT NULL, banos TINYINT NULL,
    video VARCHAR(11) NOT NULL, portada VARCHAR(255) NULL, incrusta TINYINT(1) NULL,
    fotos TEXT NOT NULL, datos TEXT NOT NULL, descripcion TEXT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS usuarios (
    usuario VARCHAR(32) NOT NULL PRIMARY KEY, sal VARBINARY(16) NOT NULL, hash VARBINARY(64) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS sesiones (
    id CHAR(64) NOT NULL PRIMARY KEY, usuario VARCHAR(32) NOT NULL, csrf CHAR(43) NOT NULL,
    creada BIGINT NOT NULL, ultimo BIGINT NOT NULL,
    FOREIGN KEY (usuario) REFERENCES usuarios(usuario) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS respaldos (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, creado TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    catalogo LONGTEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  // Cada guardado agrega una fila: la última es la vigente y las anteriores son el respaldo.
  `CREATE TABLE IF NOT EXISTS contenido (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY, creado TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    datos LONGTEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS estado (clave VARCHAR(20) NOT NULL PRIMARY KEY, valor VARCHAR(20) NOT NULL)
    ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

const COLUMNAS = ['id', 'orden', 'operacion', 'tipo', 'titulo', 'ubicacion', 'direccion', 'precio', 'superficie',
  'uf', 'dormitorios', 'banos', 'video', 'portada', 'incrusta', 'fotos', 'datos', 'descripcion'];

const aFila = (p, orden) => [p.id, orden, p.operacion, p.tipo, p.titulo, p.ubicacion, p.direccion, p.precio, p.superficie,
  p.uf ?? null, p.dormitorios ?? null, p.banos ?? null, p.video, p.portada ?? null, p.incrusta === false ? 0 : null,
  JSON.stringify(p.fotos), JSON.stringify(p.datos), p.descripcion ?? null];

// El orden de los campos debe ser el mismo que produce la validación.
function aPropiedad(f) {
  const p = {
    id: f.id, operacion: f.operacion, tipo: f.tipo, titulo: f.titulo, ubicacion: f.ubicacion,
    direccion: f.direccion, precio: Number(f.precio), superficie: f.superficie,
  };
  for (const c of ['uf', 'dormitorios', 'banos']) if (f[c] !== null) p[c] = f[c];
  p.video = f.video;
  p.fotos = JSON.parse(f.fotos);
  if (f.portada !== null) p.portada = f.portada;
  if (f.incrusta === 0) p.incrusta = false;
  p.datos = JSON.parse(f.datos);
  if (f.descripcion) p.descripcion = f.descripcion;
  return p;
}

export function crearAlmacenMysql(config, registrar) {
  const { bd } = config;
  if (!bd.usuario || !bd.clave) throw new Error('Faltan BD_USUARIO o BD_CLAVE.');
  const pool = mysql.createPool({
    ...(bd.socket ? { socketPath: bd.socket } : { host: bd.servidor, port: bd.puerto }), database: bd.nombre, user: bd.usuario, password: bd.clave,
    connectionLimit: 4, charset: 'utf8mb4', enableKeepAlive: true,
  });
  const resumen = (id) => crypto.createHash('sha256').update(id).digest('hex');

  async function transaccion(accion) {
    const conexion = await pool.getConnection();
    try {
      await conexion.beginTransaction();
      const resultado = await accion(conexion);
      await conexion.commit();
      return resultado;
    } catch (e) {
      await conexion.rollback().catch(() => {});
      throw e;
    } finally {
      conexion.release();
    }
  }

  const leer = async (conexion = pool) => {
    const [filas] = await conexion.query(`SELECT ${COLUMNAS.join(', ')} FROM propiedades ORDER BY orden`);
    return filas.map(aPropiedad);
  };

  async function insertar(conexion, lista) {
    if (lista.length) await conexion.query(`INSERT INTO propiedades (${COLUMNAS.join(', ')}) VALUES ?`, [lista.map(aFila)]);
  }

  // Bloquea una fila única para que los cambios se apliquen de a uno, incluso entre procesos.
  async function bloquear(conexion) {
    await conexion.execute("INSERT IGNORE INTO estado (clave, valor) VALUES ('catalogo', 'nuevo')");
    const [[fila]] = await conexion.execute("SELECT valor FROM estado WHERE clave = 'catalogo' FOR UPDATE");
    return fila.valor;
  }

  // La tabla puede venir de una versión sin descripción.
  async function prepararCatalogo() {
    const [columnas] = await pool.query('SHOW COLUMNS FROM propiedades');
    if (!columnas.some((c) => c.Field === 'descripcion')) await pool.query('ALTER TABLE propiedades ADD COLUMN descripcion TEXT NULL');
  }

  async function prepararPerfil() {
    const [columnas] = await pool.query('SHOW COLUMNS FROM usuarios');
    for (const [columna, tipo] of Object.entries(PERFIL)) {
      if (!columnas.some((c) => c.Field === columna)) await pool.query(`ALTER TABLE usuarios ADD COLUMN ${columna} ${tipo}`);
    }
  }

  const listarCuentas = async (conexion = pool, bloqueo = '') => {
    const [filas] = await conexion.query(`SELECT ${CUENTA.join(', ')} FROM usuarios ${bloqueo}`);
    return filas.map((f) => ({ ...f, activo: f.activo === 1, creado: Number(f.creado), acceso: Number(f.acceso) }));
  };

  const usuarios = {
    listar: () => listarCuentas(),
    modificar: (cambio) => transaccion(async (c) => {
      await c.execute("INSERT IGNORE INTO estado (clave, valor) VALUES ('usuarios', '')");
      await c.execute("SELECT valor FROM estado WHERE clave = 'usuarios' FOR UPDATE");
      const lista = await listarCuentas(c, 'FOR UPDATE');
      const antes = lista.map((u) => u.usuario);
      cambio(lista);
      for (const nombre of antes) {
        if (!lista.some((u) => u.usuario === nombre)) await c.execute('DELETE FROM usuarios WHERE usuario = ?', [nombre]);
      }
      const actualizar = CUENTA.slice(1).map((k) => `${k} = VALUES(${k})`).join(', ');
      for (const u of lista) {
        await c.query(`INSERT INTO usuarios (${CUENTA.join(', ')}) VALUES (?) ON DUPLICATE KEY UPDATE ${actualizar}`,
          [CUENTA.map((k) => (k === 'activo' ? Number(u[k]) : u[k]))]);
      }
    }),
  };

  const leerContenido = async (conexion = pool, bloqueo = '') => {
    const [[fila]] = await conexion.query(`SELECT datos FROM contenido ORDER BY id DESC LIMIT 1 ${bloqueo}`);
    return fila ? JSON.parse(fila.datos) : null;
  };
  const contenido = {
    leer: () => leerContenido(),
    escribir: (nuevo, versionEsperada) => transaccion(async (c) => {
      await c.execute("INSERT IGNORE INTO estado (clave, valor) VALUES ('contenido', '')");
      await c.execute("SELECT valor FROM estado WHERE clave = 'contenido' FOR UPDATE");
      const anterior = await leerContenido(c, 'FOR UPDATE');
      if (anterior && version(anterior) !== versionEsperada) throw new ErrorVersion('El contenido cambió en otra sesión.');
      await c.execute('INSERT INTO contenido (datos) VALUES (?)', [JSON.stringify(nuevo)]);
      await c.query('DELETE FROM contenido WHERE id <= (SELECT corte FROM (SELECT id AS corte FROM contenido ORDER BY id DESC LIMIT 1 OFFSET 30) t)');
    }),
  };

  return {
    nombre: 'MySQL',
    contenido,
    leer: () => leer(),

    async iniciar(importar) {
      for (const tabla of TABLAS) await pool.query(tabla);
      await prepararPerfil();
      await prepararCatalogo();
      await transaccion(async (c) => {
        if ((await bloquear(c)) !== 'nuevo') return; // ya se importó antes
        const inicial = await importar();
        await insertar(c, inicial);
        await c.execute("UPDATE estado SET valor = 'importado' WHERE clave = 'catalogo'");
        registrar(`Se importaron ${inicial.length} propiedades a la base de datos.`);
      });
    },

    escribir(nueva, versionEsperada) {
      return transaccion(async (c) => {
        await bloquear(c);
        const anterior = await leer(c);
        if (version(anterior) !== versionEsperada) throw new ErrorVersion('El catálogo cambió en otra sesión.');
        await c.execute('INSERT INTO respaldos (catalogo) VALUES (?)', [JSON.stringify(anterior)]);
        await c.query('DELETE FROM respaldos WHERE id <= (SELECT corte FROM (SELECT id AS corte FROM respaldos ORDER BY id DESC LIMIT 1 OFFSET 30) t)');
        await c.query('DELETE FROM propiedades');
        await insertar(c, nueva);
      });
    },

    usuarios,

    sesiones: {
      async abrir(usuario) {
        const ahora = Date.now();
        await pool.execute('DELETE FROM sesiones WHERE ultimo < ? OR creada < ?', [ahora - INACTIVIDAD, ahora - MAXIMO]);
        const id = azar();
        const csrf = azar();
        // Se guarda el resumen: leer la tabla no permite usar la sesión.
        await pool.execute('INSERT INTO sesiones (id, usuario, csrf, creada, ultimo) VALUES (?, ?, ?, ?, ?)', [resumen(id), usuario, csrf, ahora, ahora]);
        return { id, usuario, csrf };
      },
      async buscar(id) {
        if (!id) return null;
        const ahora = Date.now();
        const [[s]] = await pool.execute('SELECT usuario, csrf FROM sesiones WHERE id = ? AND ultimo >= ? AND creada >= ?',
          [resumen(id), ahora - INACTIVIDAD, ahora - MAXIMO]);
        if (!s) return null;
        await pool.execute('UPDATE sesiones SET ultimo = ? WHERE id = ?', [ahora, resumen(id)]);
        return { id, usuario: s.usuario, csrf: s.csrf };
      },
      async cerrar(id) {
        if (id) await pool.execute('DELETE FROM sesiones WHERE id = ?', [resumen(id)]);
      },
      async cerrarUsuario(usuario, excepto) {
        await pool.execute('DELETE FROM sesiones WHERE usuario = ? AND id <> ?', [usuario, excepto ? resumen(excepto) : '']);
      },
    },

    cerrar: () => pool.end(),
  };
}
