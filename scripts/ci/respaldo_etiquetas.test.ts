/* eslint-disable security/detect-non-literal-fs-filename -- lee workflows del propio repo. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// R3 (re-auditoría 2, 1-dic): backup-storage cerraba TODOS los issues `respaldo-fallido`, incluidos los del respaldo de la base. Cada
// workflow usa SU etiqueta y cierra solo los suyos.
const RAIZ = new URL('../../', import.meta.url).pathname;
const leer = (f: string) => readFileSync(`${RAIZ}.github/workflows/${f}`, 'utf8');

describe('etiquetas de issue de los respaldos', () => {
  const base = leer('backup-base.yml');
  const storage = leer('backup-storage.yml');
  it('cada workflow usa solo su etiqueta propia', () => {
    expect(base).toContain('respaldo-base-fallido');
    expect(base).not.toMatch(/respaldo-(storage-)?fallido/);
    expect(storage).toContain('respaldo-storage-fallido');
    expect(storage).not.toMatch(/respaldo-(base-)?fallido\b(?!-)/);
  });
  it('el de la base también cierra (solo los suyos) al volver a verde', () => {
    expect(base).toMatch(/if: success\(\)[\s\S]*gh issue close/);
  });
});
