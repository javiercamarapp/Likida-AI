#!/usr/bin/env node
// Corre un script de TypeScript del repo con lo que YA está instalado:   node scripts/correr-ts.mjs scripts/<ruta>.ts [argumentos]
//
// Sustituye a `npx tsx` y `npx vite-node`: ninguno de los dos es dependencia del repo, así que npx bajaba y ejecutaba la versión que
// hubiera ese día, con las llaves del entorno a su alcance. `jiti` viene en el package-lock, con su versión y su huella fijas.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pedido = process.argv[2];
const ruta = pedido ? resolve(pedido) : '';
if (!pedido || relative(join(raiz, 'scripts'), ruta).startsWith('..') || !/\.(ts|mts|mjs)$/.test(ruta) || !existsSync(ruta)) { // eslint-disable-line security/detect-non-literal-fs-filename -- ruta que teclea quien opera, limitada a scripts/ del repo.
  console.error(`Uso: node scripts/correr-ts.mjs scripts${sep}<archivo>.ts [argumentos]`);
  process.exit(2);
}
let createJiti;
try { ({ createJiti } = createRequire(import.meta.url)('jiti')); } catch {
  console.error('ERROR: faltan las dependencias del repo. Corre `npm ci` en la raíz (sin las llaves de producción en el entorno) y repite.');
  process.exit(1);
}
// El script ve sus propios argumentos, como si lo hubieran llamado directo.
process.argv = [process.argv[0], ruta, ...process.argv.slice(3)];
const jiti = createJiti(import.meta.url, { alias: { '@': join(raiz, 'src') }, jsx: { runtime: 'automatic' }, moduleCache: true, fsCache: false });
try { await jiti.import(ruta); } catch (e) {
  console.error(e);
  process.exitCode = 1;
}
