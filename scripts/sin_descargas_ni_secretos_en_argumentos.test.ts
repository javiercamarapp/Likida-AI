/* eslint-disable security/detect-non-literal-fs-filename -- fixtures propias bajo mkdtemp y archivos del repo */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Dos reglas para los scripts y workflows que tienen llaves a la mano: no ejecutan un paquete que se baje en ese momento sin versión
// fija, y no ponen un secreto en los argumentos de otro proceso (los ve cualquier usuario del equipo).
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function binarios(guiones: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sin-descargas-')); dirs.push(dir);
  mkdirSync(join(dir, 'bin'));
  for (const [nombre, cuerpo] of Object.entries(guiones)) {
    writeFileSync(join(dir, 'bin', nombre), `#!/bin/bash\n${cuerpo.replaceAll('@DIR@', dir)}\n`);
    chmodSync(join(dir, 'bin', nombre), 0o755);
  }
  return dir;
}
const correr = (dir: string, orden: string, args: string[], env: Record<string, string> = {}, cwd = process.cwd()) =>
  spawnSync(orden, args, {
    cwd, encoding: 'utf8', timeout: 60_000, input: '',
    env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, TMPDIR: dir, ...env } as unknown as NodeJS.ProcessEnv,
  });
const PROHIBIDOS = { npx: 'touch "@DIR@/llamado"; exit 9', npm: 'touch "@DIR@/llamado"; exit 9' };

describe('los scripts de TypeScript corren con lo instalado', () => {
  it.each([
    ['probar-webhook-liquidaciones.mjs', ['scripts/probar-webhook-liquidaciones.mjs', '--url', 'https://e.test', '--n', '1', '--dry-run'], 0, 'Neto'],
    ['aplicar-auth-supabase.ts', ['scripts/correr-ts.mjs', 'scripts/correo/aplicar-auth-supabase.ts'], 1, 'Falta SUPABASE_ACCESS_TOKEN'],
    ['verificar-plantillas-meta.ts', ['scripts/correr-ts.mjs', 'scripts/verificar-plantillas-meta.ts'], 0, '--consultar'],
  ])('%s no llama a npx ni a npm', (_n, args, estado, texto) => {
    const dir = binarios(PROHIBIDOS);
    const r = correr(dir, process.execPath, args);
    expect(r.stdout + r.stderr).toContain(texto);
    expect(r.status).toBe(estado);
    expect(existsSync(join(dir, 'llamado'))).toBe(false);
  }, 60_000);
  it('el corredor solo acepta scripts del repo', () => {
    const dir = binarios(PROHIBIDOS);
    writeFileSync(join(dir, 'ajeno.ts'), 'console.log("AJENO")');
    for (const ruta of [join(dir, 'ajeno.ts'), 'scripts/no-existe.ts', 'package.json']) {
      const r = correr(dir, process.execPath, ['scripts/correr-ts.mjs', ruta]);
      expect(r.status).toBe(2);
      expect(r.stdout).not.toContain('AJENO');
    }
  }, 60_000);
});

describe('aplicar-migraciones-y-humos.sh: la contraseña no llega a los argumentos y la base se verifica', () => {
  const CLAVE = 'S3creta-de-prueba';
  function ensayo(url: string, conCa = true) {
    const dir = binarios({
      psql: 'printf "psql %s\\n" "$*" >> "@DIR@/args"; cat "$PGPASSFILE" > "@DIR@/clave"; echo t',
      npx: 'printf "npx %s ssl=%s\\n" "$*" "$PGSSLMODE" >> "@DIR@/args"; env >> "@DIR@/entorno"; exit 7',
    });
    mkdirSync(join(dir, 'repo/scripts/ci/certs'), { recursive: true });
    cpSync('scripts/aplicar-migraciones-y-humos.sh', join(dir, 'repo/scripts/aplicar-migraciones-y-humos.sh'));
    cpSync('scripts/perfil', join(dir, 'repo/scripts/perfil'), { recursive: true });
    if (conCa) cpSync('scripts/ci/certs', join(dir, 'repo/scripts/ci/certs'), { recursive: true });
    const r = correr(dir, 'bash', [join(dir, 'repo/scripts/aplicar-migraciones-y-humos.sh')], { SUPABASE_DB_URL: url, RESPALDO_VERIFICADO: '1' });
    const leer = (n: string) => (existsSync(join(dir, n)) ? readFileSync(join(dir, n), 'utf8') : '');
    return { ...r, args: leer('args'), clave: leer('clave'), entorno: leer('entorno'), restos: readdirSync(dir).filter((f) => f.startsWith('likida-perfil')) };
  }
  const STAGING = `postgresql://postgres.dmhhygwzgudwgcbixuwp:${CLAVE}@aws-0-x.pooler.supabase.com:5432/postgres`;

  it('psql y la CLI reciben la URL sin contraseña, con verify-full; el archivo se borra al salir', () => {
    const r = ensayo(`${STAGING}?sslmode=disable`);
    expect(r.status, r.stderr).toBe(7);
    expect(r.args).toMatch(/^psql /m);
    expect(r.args).toMatch(/npx --yes supabase@[\d.]+ db push --db-url \S+ --dry-run ssl=verify-full/);
    expect(r.args).not.toContain('sslmode=disable');
    expect(r.args.match(/sslmode=verify-full&sslrootcert=\S*supabase-root-2021\.crt/g)).toHaveLength(2);
    expect(r.args + r.entorno + r.stdout + r.stderr).not.toContain(CLAVE);
    expect(r.clave).toBe(`*:*:*:*:${CLAVE}\n`);
    expect(r.restos).toEqual([]);
  });
  it('sin el certificado raíz no se conecta', () => {
    const r = ensayo(STAGING, false);
    expect(r.status).toBe(4);
    expect(r.stderr).toContain('certificado raíz');
    expect(r.args).toBe('');
  });
});

describe('barrido de scripts y workflows', () => {
  const archivos = ['scripts', '.github/workflows'].flatMap((raiz) => (readdirSync(raiz, { recursive: true }) as string[])
    .map((f) => join(raiz, f)).filter((f) => /\.(sh|mjs|ts|yml)$/.test(f) && !/\.test\.ts$/.test(f)));
  const lineas = archivos.flatMap((f) => readFileSync(f, 'utf8').split('\n').map((l, i) => ({ sitio: `${f}:${i + 1}`, l })))
    .filter(({ l }) => !/^\s*(#|\/\/|\*)/.test(l));
  const que = (re: RegExp) => lineas.filter(({ l }) => re.test(l)).map(({ sitio }) => sitio);

  it('npx nunca baja un paquete sin versión fija', () => {
    expect(archivos.length).toBeGreaterThan(50);
    expect(que(/npx['"]?,?\s*\[?\s*['"]?(--yes|-y)\b(?!['"]?,?\s*["']?[\w@/-]+@(\$\{\w+\}|\d))/)).toEqual([]);
    expect(que(/npx (tsx|vite-node|ts-node)\b/)).toEqual([]);
  });
  it('ningún secreto va en los argumentos de curl, psql o una CLI', () => {
    expect(que(/-H\s+\\?"[^"]*\$\{?\w*(KEY|TOKEN|SECRET|LLAVE)/)).toEqual([]);
    expect(que(/--(token|password|db-url)[= ]\\?"\$\{?(\w*(TOKEN|PASSWORD|DB_URL|DATABASE_URL))/)).toEqual([]);
    expect(que(/psql \\?"\$\{?\w*(DB_URL|PROD_DATABASE_URL)/)).toEqual([]);
  });
});
