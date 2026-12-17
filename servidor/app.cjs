// Archivo de arranque para cPanel («Setup Node.js App»), que no puede cargar
// directamente un módulo con await de nivel superior.
const fs = require('node:fs');
const path = require('node:path');

const registro = path.join(__dirname, 'error-arranque.log');
fs.rmSync(registro, { force: true });

import('./src/servidor.js').catch((e) => {
  console.error(e);
  // El motivo queda también en un archivo, fácil de abrir desde el hosting.
  fs.writeFileSync(registro, `${new Date().toISOString()} ${e.code || ''}\n${e.message}\n`);
  process.exit(1);
});
