import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// C24 / H18-01 (auditoría 30-nov-2026): EL LOTE DE RH CONTRA POSTGRES REAL.
//
// El 30-nov RH de la flota piloto recibió tres correos: el lote anotaba las N filas de un correo con el MISMO `resend_id`
// y la base lo rechaza (`liquidacion_entrega_correo_resend_id_unico`, mig. 0787). Las pruebas pasaban porque el doble de
// `marcarEnviada` aceptaba cualquier id. Aquí corren `procesarEntregasCorreo` y el `marcarEnviada` REAL de repo_correo.ts
// contra la tabla real con todas las migraciones aplicadas; solo el transporte de PostgREST se sustituye por SQL equivalente
// (mismos filtros que `transicionarEntrega`: tenant, id, estado y claim_token). Resend se simula en la frontera.
//
// Corre en el job «Migraciones + aislamiento» de ci-postgres.yml (LIKIDA_PG_INTEGRACION_URL = su Postgres efímero). Sin la
// variable se omite. Todo ocurre en UNA transacción que termina en ROLLBACK; datos 100 % sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

const URL_PG = process.env.LIKIDA_PG_INTEGRACION_URL ?? '';

const estado = vi.hoisted(() => ({ cliente: null as import('pg').Client | null }));

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

/** Lo mínimo de supabase-js que usa `transicionarEntrega`: update().eq().in().select(), traducido a SQL sobre el cliente pg. */
vi.mock('@/lib/supabase/admin', () => {
  const ident = (s: string) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`identificador no admitido en el doble: ${s}`);
    return `"${s}"`;
  };
  function update(tabla: string, set: Record<string, unknown>) {
    const filtros: Array<{ col: string; op: 'eq' | 'in'; valor: unknown }> = [];
    const b = {
      eq(col: string, valor: unknown) { filtros.push({ col, op: 'eq', valor }); return b; },
      in(col: string, valor: unknown[]) { filtros.push({ col, op: 'in', valor }); return b; },
      select(_cols?: string) { return b; },
      abortSignal(_s: AbortSignal) { return b; },
      then<R1, R2>(ok: (v: { data: unknown; error: unknown }) => R1, mal?: (e: unknown) => R2) {
        return ejecutar().then(ok, mal);
      },
    };
    async function ejecutar(): Promise<{ data: Array<{ id: string }> | null; error: { message: string; code?: string } | null }> {
      const c = estado.cliente;
      if (!c) throw new Error('sin cliente pg');
      if (tabla !== 'liquidacion_entrega_correo') throw new Error(`el doble solo cubre liquidacion_entrega_correo, no ${tabla}`);
      const valores: unknown[] = [];
      const asignaciones = Object.entries(set).map(([k, v]) => { valores.push(v); return `${ident(k)} = $${valores.length}`; });
      const condiciones = filtros.map((f) => {
        valores.push(f.valor);
        return f.op === 'eq' ? `${ident(f.col)} = $${valores.length}` : `${ident(f.col)} = any($${valores.length})`;
      });
      const sql = `update public.${ident(tabla)} set ${asignaciones.join(', ')} where ${condiciones.join(' and ')} returning id`;
      // Un error aborta la transacción entera en Postgres: cada sentencia va en su savepoint, como una petición independiente.
      await c.query('savepoint doble');
      try {
        const r = await c.query<{ id: string }>(sql, valores);
        await c.query('release savepoint doble');
        return { data: r.rows, error: null };
      } catch (e) {
        await c.query('rollback to savepoint doble');
        const err = e as { message: string; code?: string };
        return { data: null, error: { message: err.message, code: err.code } };
      }
    }
    return b;
  }
  return { supabaseAdmin: () => ({ from: (tabla: string) => ({ update: (set: Record<string, unknown>) => update(tabla, set) }) }) };
});

import { procesarEntregasCorreo, type DependenciasEntregaCorreo, type ContextoLiquidacion } from './entrega_correo';
import { CONFIG_CORREO_POR_DEFECTO, marcarEnviada, type EntregaCorreo } from './repo_correo';
import type { ResultadoEnvio } from '@/lib/correo/enviar';

const TENANT = 'c24c24c2-0000-4000-8000-000000000001';
const OPERADOR = 'c24c24c2-0000-4000-8000-0000000000a1';
const BUZONES = ['rh.uno@ejemplo.test', 'rh.dos@ejemplo.test', 'rh.tres@ejemplo.test'];
const DESGLOSES = 31;
const BYTES = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
const SHA = createHash('sha256').update(BYTES).digest('hex');
const AHORA = new Date();
const HACE_20_MIN = new Date(AHORA.getTime() - 20 * 60_000).toISOString();
const ID_PROVEEDOR = 're_lote_integracion_c24';

interface Fila { id: string; liq: string; correo: string; token: string }

describe.skipIf(URL_PG === '')('lote de RH contra Postgres real (índice único de resend_id)', () => {
  const filas: Fila[] = [];
  const sueltas: Fila[] = [];

  beforeAll(async () => {
    const c = new pg.Client({ connectionString: URL_PG });
    await c.connect();
    estado.cliente = c;
    await c.query('begin');
    await c.query(`insert into public.tenant(id, nombre) values ($1, 'Flota sintética C24')`, [TENANT]);
    await c.query(`insert into public.operador(id, tenant_id, nombre, telefono) values ($1, $2, 'OPERADOR SINTETICO', '+520000000000')`, [OPERADOR, TENANT]);
    const liqs: string[] = [];
    for (let n = 1; n <= DESGLOSES + 1; n += 1) {
      const r = await c.query<{ id: string }>(
        `insert into public.liquidacion_externa(tenant_id, clave_externa, huella, operador_id, periodo_desde, periodo_hasta, conceptos, total, moneda, pdf_origen)
         values ($1, $2, $3, $4, '2026-11-20', '2026-11-27', '[{"concepto":"sintetico","importe":1}]'::jsonb, 1, 'MXN', 'generado') returning id`,
        [TENANT, `BIT-C24-${n}`, createHash('sha256').update(`c24-${n}`).digest('hex'), OPERADOR],
      );
      liqs.push(r.rows[0]!.id);
    }
    const insertar = async (liq: string, correo: string, n: number): Promise<Fila> => {
      const token = randomUUID(); // claim_token es uuid
      const r = await c.query<{ id: string }>(
        `insert into public.liquidacion_entrega_correo(tenant_id, liquidacion_externa_id, rol, correo, estado, claim_token, claim_expira_en,
           proximo_intento_en, xlsx_ruta, xlsx_sha256, created_at)
         values ($1, $2, 'rh', $3, 'enviando', $4, now() + interval '5 minutes', $5, $6, $7, $5) returning id`,
        [TENANT, liq, correo, token, HACE_20_MIN, `${TENANT}/externas/${n}.xlsx`, SHA],
      );
      return { id: r.rows[0]!.id, liq, correo, token };
    };
    for (const correo of BUZONES) {
      for (let n = 0; n < DESGLOSES; n += 1) filas.push(await insertar(liqs[n]!, correo, n));
    }
    // Dos filas aparte para reproducir la anotación del incidente (mismo id en dos filas).
    sueltas.push(await insertar(liqs[DESGLOSES]!, 'rh.uno@ejemplo.test', 900), await insertar(liqs[DESGLOSES]!, 'rh.dos@ejemplo.test', 901));
  }, 60_000);

  afterAll(async () => {
    const c = estado.cliente;
    if (!c) return;
    await c.query('rollback').catch(() => undefined);
    await c.end();
    estado.cliente = null;
  });

  const aEntrega = (f: Fila): EntregaCorreo => ({
    id: f.id, tenantId: TENANT, liquidacionExternaId: f.liq, generacion: 1, rol: 'rh', correo: f.correo, estado: 'enviando', intentos: 0,
    proximoIntentoEn: HACE_20_MIN, claimToken: f.token, claimExpiraEn: null, resendId: null, ultimoError: null, disparo: 'auto',
    xlsxRuta: `${TENANT}/externas/x.xlsx`, xlsxSha256: SHA, enviadaEn: null, entregadaEn: null, rebotadaEn: null, creadaEn: HACE_20_MIN,
  });

  it('la base rechaza lo que el doble en memoria aceptaba: dos filas con el mismo resend_id', async () => {
    const [a, b] = sueltas;
    expect(await marcarEnviada(TENANT, a!.id, a!.token, 're_mismo_id_c24', AHORA)).toBe(true);
    await expect(marcarEnviada(TENANT, b!.id, b!.token, 're_mismo_id_c24', AHORA)).rejects.toThrow(/resend_id_unico|duplicate key|llave duplicada/);
  });

  it(`3 buzones × ${DESGLOSES} desgloses: UN correo, ${3 * DESGLOSES} filas anotadas, un resend_id distinto por fila`, async () => {
    const envios: Array<{ para: string[]; asunto: string; adjuntos: number; llave?: string }> = [];
    const resultado: ResultadoEnvio = { ok: true, id: ID_PROVEEDOR };
    const ctxDe = (liq: string): ContextoLiquidacion => ({
      claveExterna: `BIT-${liq.slice(0, 8)}`, periodoDesde: '2026-11-20', periodoHasta: '2026-11-27', bitacora: liq.slice(0, 8), operadorNombre: `OPERADOR ${liq.slice(0, 8)}`,
    });
    const deps: DependenciasEntregaCorreo = {
      ahora: () => AHORA,
      enviar: async (para, correo, op) => {
        envios.push({ para: Array.isArray(para) ? [...para] : [para], asunto: correo.asunto, adjuntos: op.adjuntos?.length ?? 0, llave: op.idempotencyKey });
        return resultado;
      },
      leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'buzon@ejemplo.test' }),
      reclamar: async () => filas.map(aEntrega),
      leerContexto: async (_t, liq) => ctxDe(liq),
      descargarXlsx: async () => BYTES,
      marcarEnviada,
      marcarFallida: async () => true,
      reprogramar: async () => true,
      liquidacionEnviada: async () => true,
      registrarEvento: async () => undefined,
      abrirExcepcion: async () => ({ id: 1, nueva: true }),
      agruparRh: true,
      masNuevaRhEnCola: async () => HACE_20_MIN,
    };

    const r = await procesarEntregasCorreo(deps);

    // UN solo correo con nómina: a los 3 buzones de RH, con los 31 Excel. C10 (A1, auditoría 30-nov-2026): además sale UNA copia
    // de aviso SIN adjuntos al remitente de la flota (ventas@ por omisión), que no es buzón de RH ni lleva la nómina.
    const conNomina = envios.filter((e) => e.adjuntos > 0);
    const copias = envios.filter((e) => e.adjuntos === 0);
    expect(conNomina).toHaveLength(1);
    expect([...conNomina[0]!.para].sort()).toEqual([...BUZONES].sort());
    expect(conNomina[0]!.adjuntos).toBe(DESGLOSES);
    expect(copias).toHaveLength(1);
    expect(copias[0]!.asunto.startsWith('[Copia] ')).toBe(true);
    expect(copias[0]!.para.some((p) => BUZONES.includes(p))).toBe(false);
    expect(copias[0]!.llave).toBe(`${conNomina[0]!.llave}:copia`);
    expect(envios).toHaveLength(2);
    expect(r).toMatchObject({ enviadas: 3 * DESGLOSES, correosLote: 1, fallidas: 0, errores: 0 });
    const c = estado.cliente!;
    const ids = filas.map((f) => f.id);
    const { rows } = await c.query<{ enviadas: string; distintos: string; principal: string; derivados: string }>(
      `select count(*) filter (where estado = 'enviada') as enviadas,
              count(distinct resend_id) as distintos,
              count(*) filter (where resend_id = $2) as principal,
              count(*) filter (where resend_id like $2 || '/%') as derivados
         from public.liquidacion_entrega_correo where id = any($1)`,
      [ids, ID_PROVEEDOR],
    );
    // C03 (A1): TODAS las filas llevan `<id>/<fila>` (ninguna el id exacto); el webhook casa el lote completo por el prefijo `<id>/`.
    expect(rows[0]).toEqual({ enviadas: String(3 * DESGLOSES), distintos: String(3 * DESGLOSES), principal: '0', derivados: String(3 * DESGLOSES) });
  }, 60_000);
});
