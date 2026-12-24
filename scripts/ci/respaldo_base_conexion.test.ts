/* eslint-disable security/detect-non-literal-fs-filename -- fixtures propias bajo mkdtemp y el workflow del repo */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { servicioDeRespaldo } from './respaldo-base-conexion.mjs';

// F140: el respaldo de la base se conecta con el servidor verificado y sin la contraseña en los argumentos.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const URL_BASE = 'postgresql://postgres.ref:SECRETO%3A1@pooler.example.test:5432/postgres';

describe('servicioDeRespaldo', () => {
  it('siempre termina con verificación completa, aunque la cadena pida otra cosa', () => {
    for (const q of ['', '?sslmode=disable', '?sslmode=require', '?sslmode=verify-full&sslrootcert=system', '?SSLMODE=allow']) {
      const s = servicioDeRespaldo(URL_BASE + q, '/ca.crt');
      expect(s.match(/^sslmode=.*$/gim)).toEqual(['sslmode=verify-full']);
      expect(s.match(/^sslrootcert=.*$/gim)).toEqual(['sslrootcert=/ca.crt']);
    }
  });
  it('conserva host, puerto, usuario, contraseña real, base y los parámetros inofensivos', () => {
    expect(servicioDeRespaldo(`${URL_BASE}?connect_timeout=15`, '/ca.crt')).toBe(
      '[respaldo]\nhost=pooler.example.test\nport=5432\ndbname=postgres\nuser=postgres.ref\npassword=SECRETO:1\nconnect_timeout=15\nsslmode=verify-full\nsslrootcert=/ca.crt\n');
  });
  it('rechaza lo que cambie el destino o parta el archivo, sin repetir la cadena', () => {
    for (const mala of ['', 'no-es-url', 'https://u:SECRETO@h/db', `${URL_BASE}?host=otro.example.test`, `${URL_BASE}?service=x`, 'postgresql://u:SECRETO%0Ahost%3Dotro@h/db', 'postgresql://u@h/db', 'postgresql://u:SECRETO@h/']) {
      let mensaje = '';
      try { servicioDeRespaldo(mala); } catch (e) { mensaje = (e as Error).message; }
      expect(mensaje, mala).not.toBe('');
      expect(mensaje).not.toContain('SECRETO');
    }
  });
});

describe('el paso «Volcar, cifrar y subir» del workflow, corrido con binarios falsos', () => {
  const yml = readFileSync('.github/workflows/backup-base.yml', 'utf8');
  const paso = yml.slice(yml.indexOf('- name: Volcar, cifrar y subir'), yml.indexOf('- name: Conservar 14 días'));
  const guion = paso.slice(paso.indexOf('run: |') + 'run: |'.length).split('\n').map((l) => l.replace(/^ {10}/, '')).filter((l) => !l.trim().startsWith('# La copia ya')).join('\n');

  function correr(psql: string) {
    const dir = mkdtempSync(join(tmpdir(), 'resp-base-')); dirs.push(dir);
    mkdirSync(join(dir, 'bin')); mkdirSync(join(dir, 'rt'));
    const bin = (n: string, c: string) => { writeFileSync(join(dir, 'bin', n), `#!/bin/bash\n${c}\n`); chmodSync(join(dir, 'bin', n), 0o755); };
    bin('psql', `echo "psql $*" >> "${dir}/args"\n${psql}`);
    bin('pg_dump', `echo "pg_dump $*" >> "${dir}/args"; ls -l "$PGSERVICEFILE" | cut -c1-10 > "${dir}/modo"; cp "$PGSERVICEFILE" "${dir}/servicio"; echo "url=[$DB_URL]" >> "${dir}/args"; head -c 1100000 /dev/zero`);
    bin('age', 'while [ $# -gt 0 ]; do [ "$1" = -o ] && s="$2"; shift; done; cat > "$s"');
    bin('stat', 'wc -c < "$3" | tr -d " "');
    bin('aws', 'case "$2" in ls) echo "2026-01-01 00:00:00 1100000 x" ;; esac');
    const r = spawnSync('bash', ['-c', guion.replaceAll('/usr/lib/postgresql/17/bin/', '')], {
      encoding: 'utf8', timeout: 60_000,
      env: { PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, RUNNER_TEMP: join(dir, 'rt'), GITHUB_STEP_SUMMARY: join(dir, 'resumen'), DB_URL: URL_BASE, REMOTE: 's3://cubeta/pre', AGE_R: 'age1x' } as unknown as NodeJS.ProcessEnv,
    });
    const leer = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
    return { ...r, salida: r.stdout + r.stderr, leer, restos: readdirSync(join(dir, 'rt')) };
  }

  it('respalda como siempre; la conexión va verificada, en un archivo 600 que se borra, y sin contraseña en los argumentos', () => {
    const r = correr('echo 1');
    expect(r.salida).toBe('');
    expect(r.status).toBe(0);
    expect(r.leer('resumen')).toContain('Resultado: **OK** (1100000 bytes');
    expect(r.leer('args')).toContain("--dbname=service=respaldo");
    expect(r.leer('args')).toContain('url=[]');
    expect(r.leer('args')).not.toContain('SECRETO');
    expect(r.leer('modo').trim()).toBe('-rw-------');
    expect(r.leer('servicio')).toContain('sslmode=verify-full');
    const ca = /^sslrootcert=(.*)$/m.exec(r.leer('servicio'))![1];
    expect(statSync(ca).isFile()).toBe(true);
    expect(r.restos).toEqual([]);
  });

  it.each([
    ['SSL error: certificate verify failed', /certificado válido/],
    ['FATAL: password authentication failed for user "postgres.ref"', /usuario o la contraseña/],
    ['could not translate host name "pooler.example.test"', /No se pudo conectar/],
  ])('si la conexión falla (%s) no vuelca nada y dice por qué, sin repetir el error', (error, esperado) => {
    const r = correr(`echo '${error}' >&2; exit 2`);
    expect(r.status).toBe(1);
    expect(r.salida).toMatch(esperado);
    expect(r.salida).not.toMatch(/SECRETO|postgres\.ref|example\.test/);
    expect(r.leer('args')).not.toContain('pg_dump');
    expect(r.restos).toEqual([]);
  });
});
