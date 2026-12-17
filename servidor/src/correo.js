// Envía las consultas del formulario a la casilla de contacto, con la cuenta SMTP del hosting.
import nodemailer from 'nodemailer';
import { ErrorDatos } from './comun.js';

function campo(valor, maximo, nombre) {
  if (valor === undefined) return '';
  if (typeof valor !== 'string' || valor.length > maximo) throw new ErrorDatos(`${nombre}: máximo ${maximo} caracteres.`);
  return valor.trim();
}

export function validarConsulta(entrada) {
  const c = {
    // Sin saltos de línea: el nombre va en el asunto.
    nombre: campo(entrada.nombre, 80, 'Nombre').replace(/\s+/g, ' '),
    correo: campo(entrada.correo, 120, 'Correo'),
    telefono: campo(entrada.telefono, 20, 'Teléfono'),
    mensaje: campo(entrada.mensaje, 800, 'Mensaje'),
  };
  if (!c.nombre || !c.mensaje) throw new ErrorDatos('Escribe tu nombre y tu mensaje.');
  if (!c.correo && !c.telefono) throw new ErrorDatos('Déjanos un correo o un teléfono para responderte.');
  if (c.correo && !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i.test(c.correo)) throw new ErrorDatos('El correo no es válido.');
  if (c.telefono && !/^\+?[\d\s()-]{6,20}$/.test(c.telefono)) throw new ErrorDatos('El teléfono no es válido.');
  return c;
}

// Devuelve null si no hay SMTP configurado.
export function crearCorreo({ smtp }) {
  if (!smtp) return null;
  const { servidor, puerto, usuario, clave } = smtp;
  const local = servidor === '127.0.0.1'; // solo las pruebas
  const transporte = nodemailer.createTransport({
    host: servidor, port: puerto, secure: puerto === 465, requireTLS: !local && puerto !== 465, ignoreTLS: local,
    ...(usuario && { auth: { user: usuario, pass: clave } }),
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
  });
  return {
    enviar: (c, para) => transporte.sendMail({
      from: { name: 'Sitio web Scala Propiedades', address: usuario || para },
      to: para,
      ...(c.correo && { replyTo: { name: c.nombre, address: c.correo } }),
      subject: `Consulta desde el sitio web: ${c.nombre}`,
      text: `Nombre: ${c.nombre}\nCorreo: ${c.correo || '—'}\nTeléfono: ${c.telefono || '—'}\n\n${c.mensaje}\n`,
    }),
  };
}
