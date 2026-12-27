/* eslint-disable security/detect-non-literal-fs-filename -- fixtures propias bajo mkdtemp */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// F46: el script corre con las llaves de producción en el entorno; no puede bajar ni ejecutar un paquete en ese momento.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('conectar-linea-whatsapp.mjs no descarga código', () => {
  it('carga su lógica sin llamar a npx ni a npm', () => {
    const dir = mkdtempSync(join(tmpdir(), 'linea-')); dirs.push(dir);
    for (const b of ['npx', 'npm']) {
      writeFileSync(join(dir, b), `#!/bin/sh\ntouch "${dir}/llamado"\nexit 9\n`);
      chmodSync(join(dir, b), 0o755);
    }
    const r = spawnSync(process.execPath, ['scripts/conectar-linea-whatsapp.mjs'], {
      encoding: 'utf8', timeout: 60_000,
      env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir } as unknown as NodeJS.ProcessEnv,
    });
    expect(r.stderr).toContain('Uso: node scripts/conectar-linea-whatsapp.mjs');
    expect(r.status).toBe(1);
    expect(existsSync(join(dir, 'llamado'))).toBe(false);
  });
});
