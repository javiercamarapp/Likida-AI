import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));

const { MAPA_DATOS_AGENTE, tablasExportables, mapaDeDatosMarkdown } = await import('./mapa_datos');
const { columnasOrden } = await import('./exportar');

// ═══════════════════════════════════════════════════════════════════════════
// A66-LEG-03 — El mapa de datos es el documento que el abogado del cliente lee
// ANTES de firmar el DPA (`docs/enterprise/mapa-de-datos.md` se genera de aquí).
// Declaraba 21 tablas y omitía la nómina del operador y el único dato SENSIBLE
// del producto, así que el cliente concluía que Likida no trata datos sensibles.
// Y `exportarFlota` lee exactamente esta lista: lo omitido sale del paquete sin
// que el manifiesto diga que falta.
//
// Regla del producto que esto rompía: «un rótulo tiene que ser verdad».
// ═══════════════════════════════════════════════════════════════════════════

const sqlDeMigraciones = (): string =>
  readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql'))
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- lee las migraciones del propio repo
    .map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).join('\n');

describe('A66-LEG-03 · el mapa de datos no puede omitir lo que el producto sí trata', () => {
  it('declara las tablas del desglose de nómina, que es donde viven sueldo y descuentos', () => {
    // `liquidacion_externa/desglose_recibir.ts` escribe estas tres con el nombre
    // del operador y sus deducciones (IMSS, Infonavit, Fonacot, préstamos y
    // pensión alimenticia). Si no están aquí, el mapa del cliente no las nombra
    // y el paquete de offboarding no las entrega.
    const declaradas = tablasExportables();
    for (const t of ['liquidacion_externa', 'liquidacion_desglose', 'liquidacion_entrega_correo']) {
      expect(declaradas, `${t} no está en el mapa de datos`).toContain(t);
    }
  });

  it('declara el dato SENSIBLE y lo rotula como tal, igual que el aviso de privacidad', () => {
    // `incidencia.hay_lesionados` es dato de salud; el aviso lo declara sensible
    // citando LFPDPPP art. 3 fr. VI (`privacidad.ts:357`). El mapa tenía que
    // decir lo mismo, o los dos documentos de la misma flota se contradicen.
    expect(sqlDeMigraciones()).toMatch(/incidencia add column if not exists hay_lesionados/);
    expect(tablasExportables(), 'incidencia no está en el mapa de datos').toContain('incidencia');
    const conSalud = Object.values(MAPA_DATOS_AGENTE)
      .filter((e) => e.tablas.includes('incidencia'))
      .flatMap((e) => e.categorias as readonly string[]);
    expect(conSalud, 'la entrada que trae `incidencia` no rotula el dato de salud').toContain('salud_sensible');
    expect(mapaDeDatosMarkdown(), 'el documento del cliente no nombra el dato sensible')
      .toContain('salud_sensible');
  });

  it('declara el contacto de emergencia, que es dato de un TERCERO', () => {
    expect(tablasExportables(), 'contacto_emergencia no está en el mapa de datos')
      .toContain('contacto_emergencia');
  });

  it('toda tabla declarada tiene columna de orden que existe: si no, el paquete sale incompleto en silencio', () => {
    // `leerTabla` ordena por `columnasOrden(tabla)`, que cae a `['id']`. Una
    // tabla cuya llave no es `id` (p. ej. `liquidacion_desglose`, con PK
    // `liquidacion_externa_id`) hace que PostgREST falle, y entonces
    // `exportarFlota` devuelve `completo: false` para SIEMPRE. Fallar cerrado
    // está bien; fallar cerrado por una omisión del mapa, no.
    const sql = sqlDeMigraciones();
    const sinFallas: string[] = [];
    for (const t of tablasExportables()) {
      if (t === 'tenant') continue; // se lee por `id` del propio tenant
      const bloque = new RegExp(`create table (?:if not exists )?(?:public\\.)?${t}\\s*\\(([\\s\\S]*?)\\n\\);`, 'i').exec(sql);
      expect(bloque, `no se encontró el create table de ${t}`).not.toBeNull();
      // `id` puede ser uuid, bigserial o bigint identity: la columna es lo que importa, no su tipo.
      const tieneId = /^\s{2,}id\s+(uuid|bigserial|serial|bigint)\b/im.test(bloque![1]);
      const orden = columnasOrden(t);
      if (!tieneId && orden.length === 1 && orden[0] === 'id') sinFallas.push(t);
    }
    expect(sinFallas, 'tablas sin columna `id` y sin entrada en ORDEN_POR_TABLA').toEqual([]);
  });
});
