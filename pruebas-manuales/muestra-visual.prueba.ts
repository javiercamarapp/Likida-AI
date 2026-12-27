// ARNÉS MANUAL: escribe la hoja de muestra de la capa visual para abrirla en el navegador.
//   SALIDA=/ruta/hoja.html npx vitest run --config vitest.manual.config.ts pruebas-manuales/muestra-visual.prueba.ts
import { expect, test } from 'vitest';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { escribirMuestra } from '../scripts/visual/muestra';

test('hoja de muestra', () => {
  const destino = process.env.SALIDA ?? join(tmpdir(), 'likida-hoja-de-muestra.html');
  escribirMuestra(destino);
  expect(existsSync(destino)).toBe(true);
});
