import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { areaDeRuta } from '@/lib/auth/visibilidad';

// ═══════════════════════════════════════════════════════════════════════════
// UNA PANTALLA DE `operacion` NO PUEDE ENSEÑAR PESOS SIN GATEARLOS.
//
// El encargado (jefe de tráfico) ve el área `operacion` y NADA MÁS: la matriz
// de roles de la 0044 le da despachar y exportar, no ver finanzas. Por eso
// Cuadre, Rentabilidad, Cobranza y Facturación están en `dinero` y él no entra.
//
// Pero la clasificación es POR RUTA, y una ruta de operación puede tener una
// columna de dinero adentro. Cuando pasa, la puerta de `puedeVerRuta` no sirve
// de nada: ya lo dejó entrar. El 4-ago-2026 había CUATRO así, todas en
// producción:
//
//   · /dashboard/operadores — anticipo entregado, comprobado y % por chofer
//   · /dashboard/viajes     — anticipo por viaje, y sumado en un KPI
//   · /dashboard/documentos — el importe de cada comprobante
//   · /dashboard/analitica  — gasto por concepto de toda la flota
//
// Y el estándar ya estaba escrito: el despacho dice, textual, que el anticipo
// "se captura porque el motor lo necesita, pero no se lista ni se suma en
// ninguna columna". Cuatro pantallas lo listaban.
//
// LO QUE ESTA PRUEBA PRUEBA Y LO QUE NO. Es un escaneo de fuente: obliga a que
// una página de `operacion` que renderice dinero mencione la puerta. NO
// comprueba que CADA cifra esté detrás de ella —eso necesitaría renderizar la
// página con dos roles, y estas son Server Components con sesión—. Sirve para
// el caso que se dio cuatro veces: dinero puesto ahí sin acordarse del
// encargado. Es un despertador, no una demostración.
//
// EL HUECO QUE SE TAPÓ EL 4-AGO-2026: miraba SOLO `page.tsx`. Media docena de
// pantallas ya parten su render en un `vista.tsx` hermano —para poder mirarlo
// sin sesión— y la tabla que imprime el anticipo puede vivir allá. Mover una
// columna de pesos de un archivo al otro apagaba el despertador sin cambiar una
// sola cifra en pantalla. Los dos archivos se leen como UNA superficie: la
// puerta sigue viviendo en la página (es la que tiene el rol) y las cifras
// pueden estar en cualquiera de los dos.
// ═══════════════════════════════════════════════════════════════════════════

const DIR = fileURLToPath(new URL('.', import.meta.url));

/** Cómo se ve el dinero en una página: los formateadores de `formato.ts` y el preset del KpiTile. `usd4` queda fuera
 *  a propósito: es el costo de IA de Likida, que solo se pinta al superadmin, no un peso de la flota. */
const DINERO = /\b(?:mxn\w*|usd|cifraSinMoneda|pesosCompletos)\(|formato="(?:mxn|usd)\w*"/;
/** La puerta. Basta con que la mencione: el detalle es del autor. */
const PUERTA = /puedeVerArea\(/;

/** Los archivos de una pantalla, concatenados. Uno que no existe TRUENA: antes se filtraba en silencio y, al
 *  retirarse `resumen-v2.tsx`, `/dashboard` se quedó sin su aserción sin que nada fallara (A83-PRU-02). */
function superficie(archivos: string[]): string {
  return archivos.map((f) => readFileSync(f, 'utf8')).join('\n');
}

const fuentesDe = (dir: string, cual: (nombre: string) => boolean): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name) && !f.name.includes('.test.') && cual(f.name))
    .map((f) => `${dir}${f.name}`);

/** Toda página cuya ruta es `operacion`, a cualquier profundidad. Una dinámica (`[id]`) no está en el mapa de
 *  rutas: hereda el área de su ruta madre. La raíz `/dashboard/[id]` no hereda: se gatea a mano como `dinero`. */
function rutasDeOperacion(dir = DIR, ruta = '/dashboard', areaMadre?: string): Array<{ ruta: string; archivos: string[] }> {
  const salida: Array<{ ruta: string; archivos: string[] }> = [];
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    if (!entrada.isDirectory()) continue;
    const sub = `${dir}${entrada.name}/`;
    const suRuta = `${ruta}/${entrada.name}`;
    const area = areaDeRuta(suRuta) ?? (entrada.name.startsWith('[') ? areaMadre : undefined);
    // TODOS los .tsx del directorio, no una lista de nombres a mano: esa lista ya se quedó corta tres veces
    // (`vista.tsx`, `inicio-contenido.tsx`, `viajes/libro.tsx`).
    if (area === 'operacion' && existsSync(`${sub}page.tsx`)) salida.push({ ruta: suRuta, archivos: fuentesDe(sub, (n) => n.endsWith('.tsx')) });
    salida.push(...rutasDeOperacion(sub, suRuta, area));
  }
  // La raíz también es `operacion`; su contenido vive en los archivos `inicio-*` y `resumen-*` (page.tsx es la puerta). Solo entran los que
  // pintan pesos: la puerta de un lector hermano (`inicio-cinco-lectores.ts`) no puede dar por gateada a la pantalla.
  if (dir === DIR) {
    const deInicio = fuentesDe(DIR, (n) => n === 'page.tsx' || /^(inicio|resumen)-/.test(n));
    salida.push({ ruta: '/dashboard', archivos: deInicio.filter((f) => DINERO.test(superficie([f]))) });
  }
  return salida;
}

const PAGINAS = rutasDeOperacion();

describe('pantallas de operación y las cifras de dinero', () => {
  it('encuentra las páginas de operación (si no, la prueba no está mirando nada)', () => {
    expect(PAGINAS.length).toBeGreaterThan(20);
  });

  // Sin esto, una pantalla que deja de «verse» con dinero borra su propia aserción y la suite sigue verde.
  it('las pantallas con pesos conocidas siguen bajo la aserción de gateo', () => {
    const conDinero = PAGINAS.filter((p) => DINERO.test(superficie(p.archivos))).map((p) => p.ruta);
    expect(conDinero).toEqual(expect.arrayContaining(['/dashboard', '/dashboard/viajes']));
  });

  it('el detector ve todos los formateadores de pesos de formato.ts', () => {
    for (const f of ['mxn(', 'mxnEntero(', 'mxnCompacto(', 'mxnCompleto(', 'usd(', 'cifraSinMoneda(']) expect(DINERO.test(`{${f}n)}`), f).toBe(true);
  });

  for (const { ruta, archivos } of PAGINAS) {
    const fuente = superficie(archivos);
    if (!DINERO.test(fuente)) continue;

    it(`${ruta} enseña pesos, así que tiene que gatearlos con puedeVerArea`, () => {
      // `.test()` y no `toMatch`: al fallar, `toMatch` vuelca la pantalla entera y el mensaje se pierde.
      expect(PUERTA.test(fuente), `${ruta} no menciona puedeVerArea`).toBe(true);
      // Y con el área correcta: gatear por 'administracion' aquí dejaría fuera
      // al contador, que sí ve dinero.
      expect(/puedeVerArea\(\s*rol\s*,\s*'dinero'\s*\)/.test(fuente), `${ruta} no gatea por 'dinero'`).toBe(true);
    });
  }
});
