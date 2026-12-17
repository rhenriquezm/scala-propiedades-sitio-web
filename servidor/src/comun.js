import crypto from 'node:crypto';

export class ErrorDatos extends Error {}
export class ErrorVersion extends Error {}

export const version = (lista) => crypto.createHash('sha256').update(JSON.stringify(lista)).digest('hex').slice(0, 16);
