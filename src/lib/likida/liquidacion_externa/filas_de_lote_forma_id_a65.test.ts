import { describe, it, expect } from 'vitest';
import { patronLoteDeEmailId, FORMA_ID_PROVEEDOR } from './repo_correo';

// ═══════════════════════════════════════════════════════════════════════════
// A65-SEC-02 / A65-DAT-01 (auditoría 65) — EL `*` QUE PostgREST CONVIERTE EN `%`.
//
// `filasDeLote` casa por PREFIJO (`resend_id LIKE '<emailId>/%'`) y es la ÚNICA
// consulta de su módulo sin filtro de flota: su resultado gobierna ESCRITURAS
// (`confirmarLote` marca `entregada`/`rebotada`). El escape de la casa
// —`/[\\%_]/g`, copiado en cinco sitios del repo— NO cubre `*`:
//
//   · `postgrest-js` no escapa nada: `dist/index.mjs:1614` hace
//     `searchParams.append(column, `like.${pattern}`)` tal cual.
//   · PostgREST convierte `*` en `%` en `like`/`ilike`, a propósito.
//
// Con `data.email_id = "*"` (el cuerpo del webhook, `api/correo/eventos/route.ts`)
// el patrón quedaba `*/%` ⇒ `resend_id LIKE '%/%'` ⇒ TODAS las filas de lote de
// TODAS las flotas, y un `email.delivered` las marcaba `entregada` sin una sola
// prueba de entrega. No es fuga: es FABRICAR UN DATO FISCAL CRUZANDO FLOTAS.
//
// Dos auditores de esta ronda llegaron a esto por separado. El arreglo no es
// añadir `*` al escape y seguir adivinando: es la lista blanca de la forma del id,
// la MISMA que la base ya exige para este valor en
// `supabase/migrations/1024_c03_cerrar_entregas_correo_a_mano.sql:50`.
// ═══════════════════════════════════════════════════════════════════════════

describe('A65-SEC-02: el comodín de PostgREST no puede entrar en el patrón del lote', () => {
  it('EL ATAQUE: `*` ya no consulta nada (antes daba `*/%` ⇒ LIKE «%/%» entre flotas)', () => {
    expect(patronLoteDeEmailId('*')).toBeNull();
  });

  it('tampoco sus variantes: `*` incrustado, `%`, `_`, `\\` y el `/` que ya se rechazaba', () => {
    for (const malo of ['re_*', '*re_lote', 're%lote', 're\\lote', 're_lote/abc', '%', '\\', '*/*']) {
      expect(patronLoteDeEmailId(malo), `debió rechazar ${JSON.stringify(malo)}`).toBeNull();
    }
  });

  it('ni vacío, ni espacios, ni 121 caracteres, ni nada que no sea texto', () => {
    expect(patronLoteDeEmailId('')).toBeNull();
    expect(patronLoteDeEmailId('   ')).toBeNull();
    expect(patronLoteDeEmailId('re lote')).toBeNull();
    expect(patronLoteDeEmailId('a'.repeat(121))).toBeNull();
    expect(patronLoteDeEmailId(undefined as unknown as string)).toBeNull();
    expect(patronLoteDeEmailId(null as unknown as string)).toBeNull();
  });

  it('un id REAL de Resend sigue funcionando: es lo que no se puede romper', () => {
    // Forma real: uuid v4 con guiones, ~36 caracteres.
    const real = '3f8a1c20-9d4e-4b77-8f1a-0c2b5e7d9a11';
    expect(patronLoteDeEmailId(real)).toBe(`${real}/%`);
    // Y las otras formas que la lista blanca admite a propósito (`_`, `.`, `:`).
    // Ojo con el `_`: la lista blanca lo ADMITE (los ids de Resend lo usan) y el
    // escape lo neutraliza, porque en LIKE es comodín de un carácter. Las dos cosas
    // son correctas a la vez, y es la razón de que el escape siga ahí tras la lista.
    expect(patronLoteDeEmailId('re_lote')).toBe('re\\_lote/%');
    expect(patronLoteDeEmailId('msg.1:2-3')).toBe('msg.1:2-3/%');
  });

  it('el `_` de un id legítimo se escapa, para que no case un carácter cualquiera', () => {
    // `re_lote` NO debe casar `reXlote/...`: el `_` es comodín de un carácter en LIKE.
    expect(patronLoteDeEmailId('re_lote')).toContain('\\_');
  });

  it('la lista blanca es LA MISMA que exige la base en la migración 1024', () => {
    // Si alguien relaja una de las dos, esto lo delata. El texto está en
    // `1024_c03_cerrar_entregas_correo_a_mano.sql:50`.
    expect(FORMA_ID_PROVEEDOR.source).toBe('^[A-Za-z0-9_.:-]{1,120}$');
  });
});
