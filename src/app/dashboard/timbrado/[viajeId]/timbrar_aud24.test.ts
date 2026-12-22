// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 24 · FIS-8 (MEDIO) + FE-23 (MEDIO) + FE-24 (MEDIO) — la pantalla
// que emite un CFDI ante el SAT.
//
// Se prueba LEYENDO LA FUENTE, el mismo patrón que `dashboard/estado.test.ts`
// usa para los contratos de una página server-only: `SeccionTimbrado` es un
// componente `async` con dos server actions y `revalidatePath`, y montarlo
// pediría el árbol de Next entero. Lo que estos tres hallazgos afirman es
// estructural —qué valor trae el selector, con qué función se formatea la
// cifra, y si la llamada al PAC está envuelta—, y eso sí se lee del archivo.
// ═══════════════════════════════════════════════════════════════════════════
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// eslint-disable-next-line security/detect-non-literal-fs-filename -- lee el archivo HERMANO de esta prueba, resuelto de `import.meta.url` en tiempo de prueba; la ruta no viene de ninguna entrada de usuario.
const FUENTE = readFileSync(fileURLToPath(new URL('./timbrar.tsx', import.meta.url)), 'utf8');
// Desde i18n P3 los textos visibles viven en el diccionario es, no en el componente: se afirman contra él.
// eslint-disable-next-line security/detect-non-literal-fs-filename
const DICCIONARIO = readFileSync(fileURLToPath(new URL('../../../../lib/i18n/es/dinero.ts', import.meta.url)), 'utf8');

// AUDITORÍA OLA 1, #26: la reserva ambigua tiene SALIDA en pantalla (con candado) y la
// ruta declara maxDuration (el PAC puede tardar 20 s de auth + 20 s de timbrado).
describe('#26: la reserva ambigua del PAC y la duración de la ruta', () => {
  it('la sección de reserva ofrece liberar el bloqueo SOLO con la declaración de haber verificado en el PAC', () => {
    expect(FUENTE).toContain('liberarReservaTimbre');
    expect(FUENTE).toMatch(/name="verificadoEnPac"/);
    expect(DICCIONARIO).toMatch(/Verifiqué en el panel de mi PAC que no existe un CFDI/);
    // el verbo: dueño o contador, no el jefe de tráfico
    const accion = FUENTE.slice(FUENTE.indexOf('async function liberarReserva'));
    expect(accion).toContain('puedeTimbrar(s.rol)');
  });
  it('y solo se muestra cuando la reserva no tiene folio fiscal', () => {
    expect(FUENTE).toMatch(/ctx\.reservaPendiente\.uuidFiscal === null && puedeEmitir/);
  });
  it('la página declara `export const maxDuration = 60;` (literal, que es lo que Next lee en build)', () => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- archivo HERMANO resuelto de `import.meta.url`; sin entrada de usuario.
    const pagina = readFileSync(fileURLToPath(new URL('./page.tsx', import.meta.url)), 'utf8');
    expect(pagina).toMatch(/^export const maxDuration = 60;$/m);
  });
});

describe('A37-A3-21: guardarReceptor usa el cliente del viaje, no el del formulario', () => {
  it('la acción no lee clienteId del FormData', () => {
    const accion = FUENTE.match(/async function guardarReceptor[\s\S]*?revalidatePath/)?.[0] ?? '';
    expect(accion).not.toBe('');
    expect(accion).not.toMatch(/fd\.get\('clienteId'\)/);
    expect(accion).toContain('leerContextoTimbre'); // el cliente sale del viaje, leído en servidor al ejecutar (A37-S20-07)
  });
});
