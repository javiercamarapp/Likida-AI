import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  procesarEntregasCorreo, REMITENTE_LOTE_RH,
  type DependenciasEntregaCorreo, type ContextoLiquidacion,
} from './entrega_correo';
import { CONFIG_CORREO_POR_DEFECTO, type EntregaCorreo } from './repo_correo';
import type { ResultadoEnvio } from '@/lib/correo/enviar';

// ═══════════════════════════════════════════════════════════════════════════
// A63-LOTE-01 (29-nov-2026). El lote de RH manda UN correo que cubre N entregas,
// y el proveedor devuelve UN id. Pero `resend_id` tiene índice único PARCIAL:
//
//   supabase/migrations/0787_liquidacion_entrega_correo.sql:129-130
//   create unique index ... liquidacion_entrega_correo_resend_id_unico
//     on public.liquidacion_entrega_correo (resend_id) where resend_id is not null;
//   -- «El webhook busca por resend_id; dos filas no pueden compartirlo.»
//
// Escribir el MISMO id en las N filas hace que la 2.ª lance 23505. En producción
// `marcarEnviada` → `transicionarEntrega` → `exigirEscritura` → `exigir` LANZA
// (repo_correo.ts:199-201, :781-789, :795), el `catch` de entrega_correo.ts:461
// lo cuenta como `errores` —que NO dispara alerta—, y las filas 2..N se quedan en
// `enviando`. Al vencer el lease de 120 s, `reclamar_entregas_correo` las vuelve a
// tomar (0787:187) y el lote ENTERO se reconstruye y se reenvía: la nómina de los
// operadores sale otra vez a todos los buzones de RH y, por `bcc`, a ventas@likida.ai.
// Una vez por pasada, indefinidamente.
//
// El doble de `entrega_correo_lote.test.ts:53` no puede verlo: ignora el `resendId`
// y devuelve `true` siempre. Este doble SÍ impone la unicidad, como la base.
// Datos 100 % sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

const TENANT = '11111111-1111-4111-8111-111111111111';
const BYTES = new Uint8Array([80, 75, 3, 4, 9, 9, 9]);
const SHA = createHash('sha256').update(BYTES).digest('hex');
const AHORA = new Date('2026-11-28T20:30:00.000Z');
const HACE_20_MIN = new Date(AHORA.getTime() - 20 * 60_000).toISOString();

function rh(n: number, correo: string): EntregaCorreo {
  return {
    id: `e-${correo[0]}-${n}`, tenantId: TENANT, liquidacionExternaId: `liq-${n}`, generacion: 1, rol: 'rh', correo,
    estado: 'enviando', intentos: 0, proximoIntentoEn: HACE_20_MIN, claimToken: `tok-${correo[0]}-${n}`, claimExpiraEn: null,
    resendId: null, ultimoError: null, disparo: 'auto', xlsxRuta: `${TENANT}/externas/${n}.xlsx`, xlsxSha256: SHA,
    enviadaEn: null, entregadaEn: null, rebotadaEn: null, creadaEn: HACE_20_MIN, ...{},
  };
}

const ctxDe = (liq: string): ContextoLiquidacion => {
  const n = Number(liq.replace('liq-', ''));
  return {
    claveExterna: `BIT-${9000 + n}`, periodoDesde: '2026-11-20', periodoHasta: '2026-11-27', bitacora: String(9000 + n),
    operadorNombre: `OPERADOR ${n}`,
  };
};

/**
 * Monta el ciclo con un `marcarEnviada` que se comporta como la BASE: mantiene el
 * conjunto de `resend_id` ya escritos y LANZA si llega uno repetido, igual que el
 * índice único parcial + `exigir()`.
 */
function montarConIndiceUnico(cola: EntregaCorreo[], resultado: ResultadoEnvio = { ok: true, id: 're_lote' }) {
  const envios: Array<{ para: string | string[] }> = [];
  const anotadas: Array<{ id: string; resendId: string | null }> = [];
  const resendIdsUsados = new Set<string>();
  const deps: DependenciasEntregaCorreo = {
    ahora: () => AHORA,
    enviar: async (para) => { envios.push({ para }); return resultado; },
    leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'buzon@ejemplo.test' }),
    reclamar: async (limite) => cola.slice(0, limite),
    leerContexto: async (_t, liq) => ctxDe(liq),
    descargarXlsx: async () => BYTES,
    marcarEnviada: async (_t, id, _tok, resendId) => {
      if (resendId != null) {
        if (resendIdsUsados.has(resendId)) {
          // Lo que hace Postgres: 23505 sobre liquidacion_entrega_correo_resend_id_unico.
          throw new Error(
            'liqcorreo.marcar_enviada: duplicate key value violates unique constraint '
            + '"liquidacion_entrega_correo_resend_id_unico"',
          );
        }
        resendIdsUsados.add(resendId);
      }
      anotadas.push({ id, resendId: resendId ?? null });
      return true;
    },
    marcarFallida: async () => true,
    reprogramar: async () => true,
    liquidacionEnviada: async () => true,
    registrarEvento: async () => undefined,
    abrirExcepcion: async () => ({ id: 1, nueva: true }),
    agruparRh: true,
  };
  return { deps, envios, anotadas };
}

beforeEach(() => vi.clearAllMocks());

describe('A63-LOTE-01: el lote de RH no puede compartir `resend_id` entre filas', () => {
  it('3 buzones × 4 desgloses: UN correo, y las 12 entregas quedan anotadas sin violar el índice único', async () => {
    const buzones = ['a.prueba@ejemplo.test', 'b.prueba@ejemplo.test', 'c.prueba@ejemplo.test'];
    const cola = buzones.flatMap((b) => [1, 2, 3, 4].map((n) => rh(n, b)));
    const m = montarConIndiceUnico(cola);

    const r = await procesarEntregasCorreo(m.deps);

    // Un solo correo CON LA NOMINA, como la feature promete. Ojo con el conteo: la pasada hace DOS
    // envios, porque el segundo es la copia de la corrida a la oficina (`REMITENTE_LOTE_RH`), que
    // va sin adjuntos y sin desgloses. Contarla como «otro correo del lote» es lo que rompia esta
    // asercion tras el delta del 30-nov; el lote NO se partio en dos.
    const esCopiaOficina = (e: { para: string | string[] }) => [e.para].flat().includes(REMITENTE_LOTE_RH);
    const nomina = m.envios.filter((e) => !esCopiaOficina(e));
    expect(nomina).toHaveLength(1);
    expect([nomina[0]!.para].flat().sort()).toEqual([...buzones].sort());
    expect(m.envios.filter(esCopiaOficina)).toHaveLength(1);
    // Y las DOCE filas anotadas: ninguna se queda en `enviando` esperando que el
    // lease venza para reenviar la nómina. Sin el arreglo, la 2.ª lanza y aquí hay 1.
    expect(m.anotadas).toHaveLength(12);
    expect(r).toMatchObject({ enviadas: 12, correosLote: 1, errores: 0 });
  });

  // 2-dic-2026 (master `d13faff`, C03) - la ronda 64 escribio aqui que «el webhook puede casar las N filas y no solo una» y que
  // «EXACTAMENTE UNA lleva el id pelado». La primera mitad es cierta HOY; la segunda ya no, y nunca fue la razon de la primera:
  // `C03` hizo que NINGUNA fila lleve el id pelado -todas llevan `re_lote/<entregaId>`- y lo que hace que las N se confirmen no es
  // una fila privilegiada, es que `confirmarEntregaCorreo` dejo de casar por igualdad exacta: `filasDeLote`
  // (`repo_correo.ts:1032-1039`) casa por PREFIJO con `.like('<emailId>/%')` y `confirmarLote` (`:1042`) aplica el evento a todas.
  //
  // Lo que esta prueba protege, entonces: DOS FILAS NO COMPARTEN `resend_id` (el doble lanza 23505 si se repite) y TODAS llevan el
  // prefijo del id del proveedor con su PROPIA fila como sufijo, que es el invariante del que depende ese casado por prefijo.
  it('ninguna fila comparte `resend_id` y todas llevan el id del proveedor con su propia fila como sufijo', async () => {
    const buzones = ['a.prueba@ejemplo.test', 'b.prueba@ejemplo.test'];
    const cola = buzones.flatMap((b) => [1, 2, 3].map((n) => rh(n, b)));
    const m = montarConIndiceUnico(cola);

    await procesarEntregasCorreo(m.deps);

    expect(m.anotadas).toHaveLength(6);
    // Ninguna sin anotar: una fila en `null` volvería a salir al vencer el lease.
    expect(m.anotadas.filter((a) => a.resendId === null)).toHaveLength(0);
    // Unicidad, el invariante del índice parcial de 0787:129-130.
    expect(new Set(m.anotadas.map((a) => a.resendId)).size).toBe(6);
    // Ninguna con el id pelado: `C03` se lo quito a TODAS, incluida la primera.
    expect(m.anotadas.filter((a) => a.resendId === 're_lote')).toHaveLength(0);
    expect(m.anotadas.filter((a) => a.resendId?.startsWith('re_lote/'))).toHaveLength(6);
    // Y el sufijo es la PROPIA fila: es lo que hace rastreable la confirmacion por prefijo, y lo que
    // distingue este esquema del `null` de la ronda 63, que cumplia el indice pero no se podia casar.
    expect(m.anotadas.every((a) => a.resendId === `re_lote/${a.id}`)).toBe(true);
  });

  it('ninguna entrega del lote se queda sin anotar: el reclamo por lease vencido no reenviaría la nómina', async () => {
    const cola = [1, 2, 3, 4, 5].map((n) => rh(n, 'nomina.prueba@ejemplo.test'));
    const m = montarConIndiceUnico(cola);

    const r = await procesarEntregasCorreo(m.deps);

    expect(m.anotadas.map((a) => a.id).sort()).toEqual(cola.map((c) => c.id).sort());
    expect(r.errores).toBe(0);
  });

  it('si el proveedor no devuelve id, el respaldo sintético tampoco se repite entre filas', async () => {
    const cola = [1, 2, 3].map((n) => rh(n, 'nomina.prueba@ejemplo.test'));
    const m = montarConIndiceUnico(cola, { ok: true, id: '' });

    const r = await procesarEntregasCorreo(m.deps);

    expect(m.anotadas).toHaveLength(3);
    expect(r.errores).toBe(0);
  });
});
