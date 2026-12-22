/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Loading from './loading';
import { REDIRECCIONES_308 } from './guardas/redirecciones_308';
import { RETIRADAS_ADMIN } from './rutas';

// R9 / Fase 1: cada ruta de primer nivel carga con el esqueleto de la página (forma real), nunca con un logo solo. Cada pantalla
// pinta su propio encabezado, así que el esqueleto también lo lleva: el general o el del back-office.
describe('esqueletos de carga de /admin', () => {
  it('la raíz pinta el esqueleto accesible, con encabezado', () => {
    const h = renderToStaticMarkup(<Loading />);
    for (const x of ['data-carga="pagina"', 'aria-busy="true"', 'class="kpi"', 'class="ph"']) expect(h).toContain(x);
  });

  const ADMIN = join(process.cwd(), 'src/app/admin');
  const rutas = readdirSync(ADMIN).filter((n) => statSync(join(ADMIN, n)).isDirectory() && existsSync(join(ADMIN, n, 'page.tsx')))
    .map((n) => `/admin/${n}`).filter((d) => !(d in REDIRECCIONES_308) && !RETIRADAS_ADMIN.includes(d));

  it('toda ruta de primer nivel (ni stub ni retirada, que solo redirigen) trae su loading.tsx', () => {
    expect(rutas.length).toBeGreaterThanOrEqual(20);
    expect(rutas.filter((d) => !existsSync(join(ADMIN, d.replace('/admin/', ''), 'loading.tsx')))).toEqual([]);
  });

  it('cada una re-exporta uno de los dos esqueletos de página entera', () => {
    const mal = rutas.filter((d) => !/'\.\.\/(bo\/cargando|loading)'/.test(readFileSync(join(ADMIN, d.replace('/admin/', ''), 'loading.tsx'), 'utf8')));
    expect(mal).toEqual([]);
  });
});
