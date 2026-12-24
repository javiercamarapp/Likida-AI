/* eslint-disable security/detect-non-literal-fs-filename -- fixtures propias bajo mkdtemp */
import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// F114 y F136: corre el script REAL con `curl` y `aws` falsos en PATH. Sin red.
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const LLAVE = 'LLAVE-DE-PRUEBA.abc_123';
const RUTA = 'flota-identificable/2026/persona-identificable.pdf';
const CONTENIDO = 'contenido de prueba';

function correr({ awsFalla = false, bytes = CONTENIDO.length, llave = LLAVE } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'resp-sec-')); dirs.push(dir);
  mkdirSync(join(dir, 'bin')); mkdirSync(join(dir, 'tmp')); mkdirSync(join(dir, 's3'));
  // curl falso: anota argumentos, lee la cabecera como lo haría el real y contesta un listado de carpetas o el objeto.
  writeFileSync(join(dir, 'bin/curl'), `#!/bin/bash
echo "$*" >> "${dir}/curl_args"
salida=""; datos=""; url=""
while [ $# -gt 0 ]; do case "$1" in
  -H) case "$2" in @*) cp "\${2#@}" "${dir}/cabeceras"; ls -l "\${2#@}" | cut -c1-10 > "${dir}/modo" ;; esac; shift ;;
  -o) salida="$2"; shift ;; -d) datos="$2"; shift ;; http*) url="$1" ;; -X|--retry|--retry-delay) shift ;;
esac; shift; done
if [ -n "$salida" ]; then printf '%s' '${CONTENIDO}' > "$salida"; exit 0; fi
case "$url $datos" in
  */comprobantes*'"prefix":"",'*) echo '[{"name":"flota-identificable","id":null}]' ;;
  *'"prefix":"flota-identificable",'*) echo '[{"name":"2026","id":null}]' ;;
  *'"prefix":"flota-identificable/2026",'*) echo '[{"name":"persona-identificable.pdf","id":"1","metadata":{"size":${bytes}}}]' ;;
  *) echo '[]' ;;
esac
`);
  // aws falso: copia de verdad y, como el real, dice cada ruta salvo que se le pida callar; al fallar la dice siempre.
  writeFileSync(join(dir, 'bin/aws'), `#!/bin/bash
callado=0; for a in "$@"; do [ "$a" = "--only-show-errors" ] && callado=1; done
if ${awsFalla}; then echo "upload failed: ./${RUTA} to s3://x/${RUTA} An error occurred (AccessDenied) when calling the PutObject operation" >&2; exit 1; fi
[ $callado = 1 ] || echo "upload: ./${RUTA} to s3://x/${RUTA}"
o="$3"; d="$4"; o="\${o/#s3:\\/\\/cubeta\\/pre/${dir}/s3}"; d="\${d/#s3:\\/\\/cubeta\\/pre/${dir}/s3}"
if [ "$2" = sync ]; then cp -R "$o." "$d"; else cp "$o" "$d"; fi
`);
  for (const b of ['curl', 'aws']) chmodSync(join(dir, 'bin', b), 0o755);
  const r = spawnSync('bash', ['scripts/respaldo-storage.sh', join(dir, 'copia')], {
    cwd: process.cwd(), encoding: 'utf8', timeout: 60_000,
    env: {
      PATH: `${join(dir, 'bin')}:${process.env.PATH}`, HOME: dir, TMPDIR: join(dir, 'tmp'),
      NEXT_PUBLIC_SUPABASE_URL: 'https://proyecto.example.test', SUPABASE_SERVICE_ROLE_KEY: llave,
      RESPALDO_S3_DESTINO: 's3://cubeta/pre', RESPALDO_REQUIRE_REMOTE: 'true',
    } as unknown as NodeJS.ProcessEnv,
  });
  const leer = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
  return { ...r, dir, leer, salida: r.stdout + r.stderr };
}

describe('respaldo-storage.sh: la llave y las rutas no salen a la vista', () => {
  it('el respaldo completo funciona: objeto, manifiestos y marca final llegan al destino', () => {
    const r = correr();
    expect(r.salida).toContain('OK: 1 objeto(s)');
    expect(r.status).toBe(0);
    const sha = createHash('sha256').update(CONTENIDO).digest('hex');
    expect(r.leer(`s3/comprobantes/${RUTA}`)).toBe(CONTENIDO);
    expect(r.leer('s3/MANIFIESTO.tsv')).toBe(`comprobantes\t${RUTA}\t${CONTENIDO.length}\t${sha}\n`);
    expect(r.leer('s3/MANIFIESTO.sha256')).toBe(`${sha}  comprobantes/${RUTA}\n`);
    expect(JSON.parse(r.leer('s3/MANIFIESTO.json')).object_count).toBe(1);
    expect(r.leer('s3/RESPALDO_COMPLETADO_UTC')).toMatch(/^\d{4}-/);
  });

  it('F114: la llave llega a curl en un archivo 600 que se borra al salir, nunca en sus argumentos', () => {
    const r = correr();
    expect(r.leer('curl_args')).toContain('/storage/v1/object/comprobantes/');
    expect(r.leer('curl_args')).not.toContain(LLAVE);
    expect(r.leer('cabeceras')).toBe(`Authorization: Bearer ${LLAVE}\napikey: ${LLAVE}\n`);
    expect(r.leer('modo').trim()).toBe('-rw-------');
    expect(spawnSync('ls', ['-A', join(r.dir, 'tmp')], { encoding: 'utf8' }).stdout).toBe('');
  });

  it('F114: una llave con un salto de línea al final se limpia; con uno en medio se rechaza', () => {
    expect(correr({ llave: `${LLAVE}\n` }).status).toBe(0);
    const mala = correr({ llave: `${LLAVE}\nX: y` });
    expect(mala.status).toBe(2);
    expect(mala.salida).not.toContain(LLAVE);
  });

  it('F136: ni al salir bien ni al fallar se imprime la ruta de un objeto', () => {
    const casos = [correr(), correr({ awsFalla: true }), correr({ bytes: 3 })];
    expect(casos.map((c) => c.status === 0)).toEqual([true, false, false]);
    for (const c of casos) expect(c.salida).not.toMatch(/flota-identificable|persona-identificable|s3:\/\//);
    expect(casos[1].salida).toContain('AccessDenied');
    expect(casos[1].leer('s3/RESPALDO_COMPLETADO_UTC')).toBe('');
    expect(casos[2].salida).toMatch(/tamaño inconsistente: comprobantes \(objeto [0-9a-f]{12}\)/);
  });
});
