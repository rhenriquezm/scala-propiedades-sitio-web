import { crearApp } from './app.js';
import { leerConfig } from './config.js';

const config = leerConfig();
// Un fallo al arrancar se propaga: app.cjs lo deja anotado.
const { servidor, cerrar } = await crearApp(config);

servidor.listen(config.puerto, config.host, () => {
  console.log(`Sitio:  http://localhost:${config.puerto}/`);
  console.log(`Panel:  http://localhost:${config.puerto}/admin/`);
});

for (const senal of ['SIGINT', 'SIGTERM']) process.on(senal, () => servidor.close(async () => {
  await cerrar();
  process.exit(0);
}));
