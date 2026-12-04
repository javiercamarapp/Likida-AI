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
// N5 (1-dic): el segundo bloque corre la ruta de producción completa (3 × 70, partes, caída entre envío y anotación).
// Corre en el job «Migraciones + aislamiento» de ci-postgres.yml (LIKIDA_PG_INTEGRACION_URL = su Postgres efímero). Sin la
// variable se omite. Todo ocurre en UNA transacción que termina en ROLLBACK; datos 100 % sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

const URL_PG = process.env.LIKIDA_PG_INTEGRACION_URL ?? '';

const estado = vi.hoisted(() => ({ cliente: null as import('pg').Client | null }));

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

/**
 * Lo mínimo de supabase-js que usan las rutas del lote (`transicionarEntrega`, `reclamarColaRhFlota`, `masNuevaRhEnCola`,
 * `entregasRhDe`, `marcarLotePrevio`, `reprogramarEntregasEnLote`, `transicionar`, `registrarEvento`) y las RPC 0787 (`reclamar_entregas_correo`), 1036 (`reclamar_entregas_correo_equitativo`) y 1016
 * (`marcar_lote_correo_enviado`), traducido a SQL sobre el cliente pg. N5 (re-auditoría 1-dic-2026): así el caso de 3 × 70 corre
 * con las dependencias REALES de producción y no con dobles.
 */
vi.mock('@/lib/supabase/admin', () => {
  const ident = (s: string) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`identificador no admitido en el doble: ${s}`);
    return `"${s}"`;
  };
  const TABLAS = new Set(['liquidacion_entrega_correo', 'liquidacion_externa', 'liquidacion_externa_evento']);
  const OPS: Record<string, string> = { eq: '=', neq: '<>', lt: '<', lte: '<=', gt: '>', gte: '>=', like: 'like' };
  type Filtro = { col: string; op: string; valor: unknown } | { or: string };
  /** Parte por comas de primer nivel (fuera de paréntesis). */
  const partir = (t: string): string[] => {
    const out: string[] = [];
    let nivel = 0;
    let desde = 0;
    for (let i = 0; i < t.length; i += 1) {
      if (t[i] === '(') nivel += 1;
      else if (t[i] === ')') nivel -= 1;
      else if (t[i] === ',' && nivel === 0) { out.push(t.slice(desde, i)); desde = i + 1; }
    }
    out.push(t.slice(desde));
    return out.map((x) => x.trim()).filter(Boolean);
  };
  /** La sintaxis de `.or()` de PostgREST que usa el código: `a.op.v,and(b.op.v,c.op.v)`. */
  const orASql = (expr: string, valores: unknown[]): string => {
    const cond = (c: string): string => {
      const m = /^(and|or)\((.*)\)$/.exec(c);
      if (m) return `(${partir(m[2]!).map(cond).join(m[1] === 'and' ? ' and ' : ' or ')})`;
      const [col, op, ...resto] = c.split('.');
      const v = resto.join('.');
      if (op === 'is' && v === 'null') return `${ident(col!)} is null`;
      if (!OPS[op!]) throw new Error(`operador no admitido en el doble: ${op}`);
      valores.push(v);
      return `${ident(col!)} ${OPS[op!]} $${valores.length}`;
    };
    return `(${partir(expr).map(cond).join(' or ')})`;
  };
  const donde = (filtros: Filtro[], valores: unknown[]): string => {
    if (filtros.length === 0) return '';
    return ' where ' + filtros.map((f) => {
      if ('or' in f) return orASql(f.or, valores);
      if (f.op === 'is') return `${ident(f.col)} is ${f.valor === null ? 'null' : 'not null'}`;
      valores.push(f.valor);
      return f.op === 'in' ? `${ident(f.col)} = any($${valores.length})` : `${ident(f.col)} ${OPS[f.op]} $${valores.length}`;
    }).join(' and ');
  };
  // Un solo cliente para varias consultas concurrentes (`traerPorIds` corre tandas en paralelo): se serializan, y cada sentencia va
  // en su savepoint (un error aborta la transacción entera en Postgres; aquí es una petición independiente, como en PostgREST).
  let cola: Promise<unknown> = Promise.resolve();
  type Respuesta<T> = { data: T[] | null; error: { message: string; code?: string } | null };
  const correr = <T>(sql: string, valores: unknown[]): Promise<Respuesta<T>> => {
    const tarea = cola.then(async (): Promise<Respuesta<T>> => {
      const c = estado.cliente;
      if (!c) throw new Error('sin cliente pg');
      await c.query('savepoint doble');
      try {
        const r = await c.query(sql, valores);
        await c.query('release savepoint doble');
        return { data: r.rows as T[], error: null };
      } catch (e) {
        await c.query('rollback to savepoint doble');
        const err = e as { message: string; code?: string };
        return { data: null, error: { message: err.message, code: err.code } };
      }
    });
    cola = tarea.catch(() => undefined);
    return tarea;
  };
  function consulta(tabla: string, verbo: 'select' | 'update' | 'insert', carga?: unknown) {
    if (!TABLAS.has(tabla)) throw new Error(`el doble no cubre la tabla ${tabla}`);
    const filtros: Filtro[] = [];
    const orden: string[] = [];
    let limite: number | null = null;
    let columnas = '*';
    const b = {
      select(cols?: string) { if (cols && verbo === 'select') columnas = cols; return b; },
      eq(col: string, valor: unknown) { filtros.push({ col, op: 'eq', valor }); return b; },
      neq(col: string, valor: unknown) { filtros.push({ col, op: 'neq', valor }); return b; },
      lte(col: string, valor: unknown) { filtros.push({ col, op: 'lte', valor }); return b; },
      like(col: string, valor: unknown) { filtros.push({ col, op: 'like', valor }); return b; },
      in(col: string, valor: unknown[]) { filtros.push({ col, op: 'in', valor }); return b; },
      is(col: string, valor: null) { filtros.push({ col, op: 'is', valor }); return b; },
      or(expr: string) { filtros.push({ or: expr }); return b; },
      order(col: string, op?: { ascending?: boolean }) { orden.push(`${ident(col)} ${op?.ascending === false ? 'desc' : 'asc'}`); return b; },
      limit(n: number) { limite = n; return b; },
      abortSignal(_s: AbortSignal) { return b; },
      then<R1, R2>(ok: (v: { data: unknown; error: unknown }) => R1, mal?: (e: unknown) => R2) {
        return ejecutar().then(ok, mal);
      },
    };
    function ejecutar(): Promise<Respuesta<Record<string, unknown>>> {
      const valores: unknown[] = [];
      if (verbo === 'insert') {
        const filas = (Array.isArray(carga) ? carga : [carga]) as Array<Record<string, unknown>>;
        const cols = Object.keys(filas[0]!);
        const tuplas = filas.map((f) => `(${cols.map((k) => {
          valores.push(typeof f[k] === 'object' && f[k] !== null ? JSON.stringify(f[k]) : f[k]);
          return `$${valores.length}`;
        }).join(', ')})`);
        return correr(`insert into public.${ident(tabla)} (${cols.map(ident).join(', ')}) values ${tuplas.join(', ')} returning id`, valores);
      }
      if (verbo === 'update') {
        const set = Object.entries(carga as Record<string, unknown>).map(([k, v]) => { valores.push(v); return `${ident(k)} = $${valores.length}`; });
        return correr(`update public.${ident(tabla)} set ${set.join(', ')}${donde(filtros, valores)} returning *`, valores);
      }
      const cols = columnas === '*' ? '*' : columnas.split(',').map((x) => ident(x.trim())).join(', ');
      const ord = orden.length ? ` order by ${orden.join(', ')}` : '';
      return correr(`select ${cols} from public.${ident(tabla)}${donde(filtros, valores)}${ord}${limite !== null ? ` limit ${limite}` : ''}`, valores);
    }
    return b;
  }
  // F15: la 1036 (reclamo por turnos entre flotas) es la que usa `reclamarEntregas`; la 0787 queda de respaldo.
  const RPC = new Set(['reclamar_entregas_correo', 'reclamar_entregas_correo_equitativo', 'marcar_lote_correo_enviado']);
  function rpc(nombre: string, params: Record<string, unknown>) {
    if (!RPC.has(nombre)) throw new Error(`el doble no cubre la RPC ${nombre}`);
    const valores: unknown[] = [];
    const args = Object.entries(params).map(([k, v]) => { valores.push(v); return `${ident(k)} => $${valores.length}`; });
    const b = {
      abortSignal(_s: AbortSignal) { return b; },
      then<R1, R2>(ok: (v: { data: unknown; error: unknown }) => R1, mal?: (e: unknown) => R2) {
        return correr<Record<string, unknown>>(`select * from public.${ident(nombre)}(${args.join(', ')})`, valores).then((r) => {
          // Una función escalar (1016 devuelve integer) llega como el valor solo, igual que en PostgREST.
          const filas = r.data ?? [];
          const escalar = filas.length === 1 && Object.keys(filas[0]!).length === 1 && nombre in filas[0]! ? filas[0]![nombre] : r.data;
          return { data: r.error ? null : escalar, error: r.error };
        }).then(ok, mal);
      },
    };
    return b;
  }
  return {
    supabaseAdmin: () => ({
      from: (tabla: string) => ({
        select: (cols?: string) => consulta(tabla, 'select').select(cols),
        update: (set: Record<string, unknown>) => consulta(tabla, 'update', set),
        insert: (filas: unknown) => consulta(tabla, 'insert', filas),
      }),
      rpc,
    }),
  };
});

import {
  dependenciasEntregaCorreo, leerMarcaLote, MAX_ADJUNTOS_LOTE, procesarEntregasCorreo, type ContextoLiquidacion, type DependenciasEntregaCorreo,
} from './entrega_correo';
import { CONFIG_CORREO_POR_DEFECTO, TOPE_COLA_RH_POR_PASADA, marcarEnviada, type EntregaCorreo } from './repo_correo';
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

// ═══════════════════════════════════════════════════════════════════════════
// N5 (re-auditoría 1-dic-2026): LA RUTA DE PRODUCCIÓN COMPLETA contra la misma base. Las dependencias son las de
// `dependenciasEntregaCorreo()` (reclamo global RPC 0787, reclamo de la cola RH de la flota, filas hermanas, marca previa,
// anotación RPC 1016, transición de la liquidación y su evento); solo se sustituyen la configuración, el contexto, el Excel,
// la marca de la flota y Resend (simulado con su deduplicación por Idempotency-Key). Otra transacción, también con ROLLBACK.
// ═══════════════════════════════════════════════════════════════════════════

// PostgREST entrega `timestamptz` como texto ISO; pg, como Date. El código lo lee como texto.
const parserTs = pg.types.getTypeParser(1184);
pg.types.setTypeParser(1184, (v: string) => (parserTs(v) as Date).toISOString());

interface ResendSimulado {
  enviar: DependenciasEntregaCorreo['enviar'];
  /** Correos con nómina que de verdad llegaron (el mismo Idempotency-Key con el mismo cuerpo no vuelve a llegar). */
  entregados: Array<{ para: string[]; adjuntos: string[]; llave: string; id: string }>;
  llamadas: Array<{ llave: string; adjuntos: number }>;
}

function resendSimulado(): ResendSimulado {
  const vistos = new Map<string, { cuerpo: string; id: string }>();
  const entregados: ResendSimulado['entregados'] = [];
  const llamadas: ResendSimulado['llamadas'] = [];
  let n = 0;
  const enviar: DependenciasEntregaCorreo['enviar'] = async (para, correo, op) => {
    const llave = op.idempotencyKey ?? '';
    const adjuntos = (op.adjuntos ?? []).map((a) => a.filename);
    llamadas.push({ llave, adjuntos: adjuntos.length });
    const cuerpo = JSON.stringify({ para, asunto: correo.asunto, parrafos: correo.parrafos, adjuntos });
    const previo = vistos.get(llave);
    if (previo) return previo.cuerpo === cuerpo ? { ok: true, id: previo.id } : { ok: false, motivo: 'rechazado', status: 409, detalle: 'invalid_idempotent_request' };
    n += 1;
    const id = `re_n5_${n}`;
    vistos.set(llave, { cuerpo, id });
    if (adjuntos.length > 0) entregados.push({ para: [...(Array.isArray(para) ? para : [para])].sort(), adjuntos, llave, id });
    return { ok: true, id };
  };
  return { enviar, entregados, llamadas };
}

describe.skipIf(URL_PG === '')('N5 · la ruta real del lote de RH contra Postgres (RPC 1016, marca previa, cola completa, partes)', () => {
  const OP_N5 = 'c24c24c2-0000-4000-8000-0000000000b1';

  beforeAll(async () => {
    const c = new pg.Client({ connectionString: URL_PG });
    await c.connect();
    estado.cliente = c;
    await c.query('begin');
  }, 60_000);

  afterAll(async () => {
    const c = estado.cliente;
    if (!c) return;
    await c.query('rollback').catch(() => undefined);
    await c.end();
    estado.cliente = null;
  });

  /** Una flota con `n` desgloses, cada uno con una fila `rh` `pendiente` por buzón, llegada hace 20 minutos. */
  async function sembrar(tenant: string, n: number, creada: string = HACE_20_MIN): Promise<{ liqs: string[]; filas: string[] }> {
    const c = estado.cliente!;
    await c.query(`insert into public.tenant(id, nombre) values ($1, 'Flota sintética N5')`, [tenant]);
    await c.query(`insert into public.operador(id, tenant_id, nombre, telefono) values ($1, $2, 'OPERADOR SINTETICO N5', $3)`,
      [`${OP_N5.slice(0, 34)}${tenant.slice(-2)}`, tenant, `+5200000005${tenant.slice(-2).replace(/\D/g, '0')}`]);
    const liqs: string[] = [];
    const filas: string[] = [];
    for (let i = 1; i <= n; i += 1) {
      const r = await c.query<{ id: string }>(
        `insert into public.liquidacion_externa(tenant_id, clave_externa, huella, operador_id, periodo_desde, periodo_hasta, conceptos, total, moneda, pdf_origen)
         values ($1, $2, $3, $4, '2026-11-20', '2026-11-27', '[{"concepto":"sintetico","importe":1}]'::jsonb, 1, 'MXN', 'generado') returning id`,
        [tenant, `BIT-N5-${tenant.slice(-2)}-${i}`, createHash('sha256').update(`n5-${tenant}-${i}`).digest('hex'), `${OP_N5.slice(0, 34)}${tenant.slice(-2)}`],
      );
      liqs.push(r.rows[0]!.id);
      for (const correo of BUZONES) {
        const f = await c.query<{ id: string }>(
          `insert into public.liquidacion_entrega_correo(tenant_id, liquidacion_externa_id, rol, correo, estado, proximo_intento_en, xlsx_ruta, xlsx_sha256, created_at)
           values ($1, $2, 'rh', $3, 'pendiente', $4, $5, $6, $4) returning id`,
          [tenant, r.rows[0]!.id, correo, creada, `${tenant}/externas/${i}.xlsx`, SHA],
        );
        filas.push(f.rows[0]!.id);
      }
    }
    return { liqs, filas };
  }

  function depsReales(tenant: string, reloj: () => Date, resend: ResendSimulado): DependenciasEntregaCorreo {
    const ctxDe = (liq: string): ContextoLiquidacion => ({
      claveExterna: `BIT-${liq.slice(0, 8)}`, periodoDesde: '2026-11-20', periodoHasta: '2026-11-27', bitacora: liq.slice(0, 8), operadorNombre: `OPERADOR ${liq.slice(0, 8)}`,
    });
    return {
      ...dependenciasEntregaCorreo(),
      ahora: reloj,
      enviar: resend.enviar,
      leerConfig: async (t) => {
        expect(t).toBe(tenant);
        return { ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'buzon@ejemplo.test' };
      },
      leerContexto: async (_t, liq) => ctxDe(liq),
      leerMarca: async () => ({}),
      descargarXlsx: async () => BYTES,
      abrirExcepcion: async () => ({ id: 1, nueva: true }),
    };
  }

  async function estadoFilas(ids: string[]) {
    const { rows } = await estado.cliente!.query<{ estado: string; resend_id: string | null; ultimo_error: string | null }>(
      'select estado, resend_id, ultimo_error from public.liquidacion_entrega_correo where id = any($1)', [ids]);
    return rows;
  }

  it(`3 buzones × 70 desgloses (210 filas > reclamo de 150): 2 partes de ${MAX_ADJUNTOS_LOTE} y 10, cada desglose UNA vez`, async () => {
    const tenant = 'c24c24c2-0000-4000-8000-0000000000e1';
    const { liqs, filas } = await sembrar(tenant, 70);
    const resend = resendSimulado();
    const deps = depsReales(tenant, () => AHORA, resend);

    const r = await procesarEntregasCorreo(deps);

    // Dos correos con nómina (parte 1 con 60 Excel y parte 2 con 10), los dos a los 3 buzones; ningún Excel repetido.
    expect(resend.entregados.map((e) => e.adjuntos.length)).toEqual([MAX_ADJUNTOS_LOTE, 70 - MAX_ADJUNTOS_LOTE]);
    for (const e of resend.entregados) expect(e.para).toEqual([...BUZONES].sort());
    const adjuntos = resend.entregados.flatMap((e) => e.adjuntos);
    expect(new Set(adjuntos).size).toBe(70);
    expect(r).toMatchObject({ enviadas: 210, correosLote: 2, sinConfirmar: 0, errores: 0, fallidas: 0 });
    expect(r.sinAnotar ?? 0).toBe(0);
    expect(r.duplicadosDetenidos ?? 0).toBe(0);

    // La RPC 1016 anotó las 210 filas: `enviada`, un resend_id por fila con el prefijo de SU correo, sin marca pendiente.
    const fs = await estadoFilas(filas);
    expect(fs.every((f) => f.estado === 'enviada' && f.ultimo_error === null)).toBe(true);
    expect(new Set(fs.map((f) => f.resend_id)).size).toBe(210);
    const porCorreo = new Map<string, number>();
    for (const f of fs) { const pre = f.resend_id!.split('/')[0]!; porCorreo.set(pre, (porCorreo.get(pre) ?? 0) + 1); }
    expect(Object.fromEntries(porCorreo)).toEqual({ [resend.entregados[0]!.id]: 3 * MAX_ADJUNTOS_LOTE, [resend.entregados[1]!.id]: 3 * (70 - MAX_ADJUNTOS_LOTE) });

    // C07: las 70 liquidaciones pasaron a `enviada`, cada una con UN evento.
    const c = estado.cliente!;
    const liq = await c.query<{ enviadas: string; eventos: string }>(
      `select (select count(*) from public.liquidacion_externa where id = any($1) and estado = 'enviada') as enviadas,
              (select count(*) from public.liquidacion_externa_evento where liquidacion_externa_id = any($1) and tipo = 'enviada') as eventos`, [liqs]);
    expect(liq.rows[0]).toEqual({ enviadas: '70', eventos: '70' });

    // Otra pasada no encuentra nada que mandar.
    const r2 = await procesarEntregasCorreo(deps);
    expect(r2.reclamadas).toBe(0);
    expect(resend.entregados).toHaveLength(2);
  }, 120_000);

  it('muere entre el envío y la anotación: la siguiente pasada repite el MISMO correo (misma llave) y RH no lo recibe dos veces', async () => {
    const tenant = 'c24c24c2-0000-4000-8000-0000000000e2';
    const { filas } = await sembrar(tenant, 5);
    const resend = resendSimulado();
    let reloj = AHORA;
    const deps = depsReales(tenant, () => reloj, resend);
    const anotarReal = deps.anotarLote!;

    // 1. El proveedor acepta y la invocación «muere» antes de anotar (la anotación lanza).
    const r1 = await procesarEntregasCorreo({ ...deps, anotarLote: async () => { throw new Error('la función murió'); } });
    expect(resend.entregados).toHaveLength(1);
    expect(r1.sinAnotar).toBe(15);
    const tras1 = await estadoFilas(filas);
    expect(tras1.every((f) => f.estado === 'enviando' && leerMarcaLote(f.ultimo_error) !== null)).toBe(true);
    const llave = resend.entregados[0]!.llave;
    expect(tras1.every((f) => leerMarcaLote(f.ultimo_error)!.llave === llave)).toBe(true);

    // 2. Vence el lease (120 s); la siguiente pasada reclama las filas con su marca y repite el correo idéntico con la misma llave.
    reloj = new Date(AHORA.getTime() + 3 * 60_000);
    const r2 = await procesarEntregasCorreo({ ...deps, anotarLote: anotarReal });
    const conNomina = resend.llamadas.filter((l) => l.adjuntos > 0);
    expect(conNomina.map((l) => l.llave)).toEqual([llave, llave]);
    expect(resend.entregados).toHaveLength(1); // el proveedor deduplicó: RH lo recibió una vez
    expect(r2).toMatchObject({ enviadas: 15, sinConfirmar: 0, errores: 0 });
    const tras2 = await estadoFilas(filas);
    expect(tras2.every((f) => f.estado === 'enviada' && f.resend_id!.startsWith(`${resend.entregados[0]!.id}/`))).toBe(true);
  }, 120_000);

  // ── F15 (escaneo Claude Security, 2-dic-2026) ───────────────────────────────────────────────────────────────────────────────
  // Una flota con miles de entregas viejas no puede dejar sin correo a las demás. Con la base REAL: el reclamo global por turnos
  // (RPC 1036), la cola `rh` acotada (1,000 por pasada) y soltar lo no hecho en lote (sin gastar intento).

  it('F15 · una flota con 400 desgloses viejos (1,200 filas) NO deja a la flota normal esperando: sale en la primera pasada; la cola acotada deja el resto para la siguiente', async () => {
    const inundada = 'c24c24c2-0000-4000-8000-000000000091';
    const normal = 'c24c24c2-0000-4000-8000-000000000092';
    const vieja = new Date(AHORA.getTime() - 25 * 60_000).toISOString();
    const A = await sembrar(inundada, 400, vieja);
    const B = await sembrar(normal, 18);
    const resend = resendSimulado();
    let reloj = AHORA;
    // Un solo juego de dependencias reales para las dos flotas (el reclamo global cruza flotas a propósito).
    const deps = { ...depsReales(inundada, () => reloj, resend), leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo' as const, activa: true, responderA: 'buzon@ejemplo.test' }) };

    const r1 = await procesarEntregasCorreo(deps);

    // La flota normal salió COMPLETA en la primera pasada (con el reclamo por antigüedad de la 0787 sus 54 filas ni siquiera entraban en las 150).
    const fb = await estadoFilas(B.filas);
    expect(fb.every((f) => f.estado === 'enviada')).toBe(true);
    // Lo que una flota reclama por pasada está acotado: 150 del reclamo global + a lo más TOPE_COLA_RH_POR_PASADA de su cola.
    expect(r1.reclamadas).toBeGreaterThan(150);
    expect(r1.reclamadas).toBeLessThanOrEqual(150 + TOPE_COLA_RH_POR_PASADA);
    // Nada queda «enviando» y nadie gastó un intento.
    const { rows: huecos } = await estado.cliente!.query<{ enviando: string; intentos: string }>(
      `select count(*) filter (where estado = 'enviando') as enviando, count(*) filter (where intentos <> 0) as intentos
         from public.liquidacion_entrega_correo where id = any($1)`, [[...A.filas, ...B.filas]]);
    expect(huecos[0]).toEqual({ enviando: '0', intentos: '0' });
    // Quedó cola de la inundada para la pasada siguiente (el tope por pasada la parte), pero lo enviado salió completo por desglose.
    const fa1 = await estadoFilas(A.filas);
    const pendientes = fa1.filter((f) => f.estado === 'pendiente').length;
    expect(pendientes).toBeGreaterThan(0);
    expect(fa1.filter((f) => f.estado === 'enviada').length % 3).toBe(0);

    // Las pasadas siguientes la terminan; cada Excel de cada flota sale UNA vez.
    for (let i = 0; i < 4 && (await estadoFilas(A.filas)).some((f) => f.estado !== 'enviada'); i += 1) {
      reloj = new Date(reloj.getTime() + 5 * 60_000);
      await procesarEntregasCorreo(deps);
    }
    expect((await estadoFilas(A.filas)).every((f) => f.estado === 'enviada')).toBe(true);
    const adjuntos = resend.entregados.flatMap((e) => e.adjuntos);
    expect(adjuntos).toHaveLength(400 + 18);
    expect(new Set(adjuntos).size).toBe(400 + 18);
  }, 240_000);

  it('F15 · el reloj no alcanza para toda la cola de la inundada: lo descargado sale, lo demás se suelta EN LOTE sin gastar intento, y las pasadas siguientes lo terminan sin duplicar', async () => {
    const inundada = 'c24c24c2-0000-4000-8000-000000000093';
    const normal = 'c24c24c2-0000-4000-8000-000000000094';
    const A = await sembrar(inundada, 120, new Date(AHORA.getTime() - 25 * 60_000).toISOString());
    const B = await sembrar(normal, 18);
    const resend = resendSimulado();
    let reloj = AHORA;
    const base = depsReales(inundada, () => reloj, resend);
    const avanzar = (ms: number) => { reloj = new Date(reloj.getTime() + ms); };
    const deps: DependenciasEntregaCorreo = {
      ...base,
      leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'buzon@ejemplo.test' }),
      // Cada descarga y cada envío gastan reloj: 120 + 18 desgloses a 400 ms no caben en los 40 s de la pasada.
      descargarXlsx: async () => { avanzar(400); return BYTES; },
      enviar: async (para, correo, op) => { avanzar(300); return resend.enviar(para, correo, op); },
    };
    const liberaciones: number[] = [];
    const liberarReal = deps.reprogramarLote!;
    deps.reprogramarLote = async (t, xs, proximo, error) => { liberaciones.push(xs.length); return liberarReal(t, xs, proximo, error); };

    const r1 = await procesarEntregasCorreo(deps);

    expect((await estadoFilas(B.filas)).every((f) => f.estado === 'enviada')).toBe(true);
    const fa = await estadoFilas(A.filas);
    const enviadas = fa.filter((f) => f.estado === 'enviada').length;
    const esperando = fa.filter((f) => f.estado === 'pendiente').length;
    expect(enviadas).toBeGreaterThan(0);
    expect(esperando).toBeGreaterThan(0);
    expect(enviadas + esperando).toBe(360);
    expect(r1.aplazadasPorTiempo).toBe(esperando);
    // Soltar lo que no cupo fue en pocas peticiones (una por flota), no una por fila; sin lease, sin gastar intento.
    expect(liberaciones.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(esperando);
    const { rows } = await estado.cliente!.query<{ con_lease: string; intentos: string; enviando: string }>(
      `select count(*) filter (where estado = 'pendiente' and (claim_token is not null or claim_expira_en is not null)) as con_lease,
              count(*) filter (where intentos <> 0) as intentos, count(*) filter (where estado = 'enviando') as enviando
         from public.liquidacion_entrega_correo where id = any($1)`, [[...A.filas, ...B.filas]]);
    expect(rows[0]).toEqual({ con_lease: '0', intentos: '0', enviando: '0' });

    for (let i = 0; i < 5 && (await estadoFilas(A.filas)).some((f) => f.estado !== 'enviada'); i += 1) { avanzar(5 * 60_000); await procesarEntregasCorreo(deps); }
    expect((await estadoFilas(A.filas)).every((f) => f.estado === 'enviada' && f.resend_id !== null)).toBe(true);
    const adjuntos = resend.entregados.flatMap((e) => e.adjuntos);
    expect(adjuntos).toHaveLength(120 + 18);
    expect(new Set(adjuntos).size).toBe(120 + 18);
    expect((await estadoFilas(A.filas)).every((f) => f.ultimo_error === null)).toBe(true);
  }, 240_000);
});
