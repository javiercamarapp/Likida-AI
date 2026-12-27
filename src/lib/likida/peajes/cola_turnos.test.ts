import { describe, it, expect, vi, beforeEach } from 'vitest';
import { crearDbFalsa, type DbFalsa, type Fila } from './db_falsa.test.util';

let db: DbFalsa;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../agentes/corridas', () => ({ registrarCorrida: async () => {} }));
const { procesarColaPeajes, recibirArchivoPeaje, retenerArchivoPeaje, reintentarArchivoPeaje, subirDesglosePorCola, byteaDeBuffer, huellaDe } = await import('./ingesta');

const CSV = 'Fecha de cobro;Hora;Plaza;Importe;No. TAG\n05/08/2026;10:30:00;Caseta Ejemplo Norte;189,50;IMDM 10000001\n';
const fila = (id: string, tenant: string, texto = `${CSV}06/08/2026;10:30:00;${id};10,50;IMDM 1\n`): Fila => ({
  id, tenant_id: tenant, huella: huellaDe(Buffer.from(texto)), nombre: `${id}.csv`, proveedor: null, origen: 'api', bytes: 1, contenido: byteaDeBuffer(Buffer.from(texto)),
  estado: 'pendiente', intentos: 0, proximo_intento_en: new Date(Date.now() - 1000).toISOString(), reclamo: null, reclamado_hasta: null, desglose_id: null, ultimo_error: null,
});
const archivos = () => db.tablas.peaje_ingesta_archivo;
const tomar = (a: Fila | undefined): Fila[] => {
  if (!a) return [];
  Object.assign(a, { estado: 'procesando', reclamo: `t-${String(a.id)}`, intentos: Number(a.intentos) + 1, reclamado_hasta: new Date(Date.now() + 300_000).toISOString() });
  return [{ ...a }];
};
const quieto = { avisar: async () => 'ok', avisarDiscrepancias: async () => ({ evaluados: 0, enviados: 0, sinDestinatario: 0, pendientes: 0 }) };
const limites: unknown[] = [];

beforeEach(() => {
  limites.length = 0;
  db = crearDbFalsa({ peaje_ingesta_archivo: [] }, {
    peaje_archivo_reclamar: (a) => { limites.push(a.p_limite); return tomar(archivos().find((x) => x.estado === 'pendiente' && Date.parse(String(x.proximo_intento_en)) <= Date.now())); },
    peaje_archivo_reclamar_propio: (a) => tomar(archivos().find((x) => x.id === a.p_archivo && x.tenant_id === a.p_tenant && x.estado === 'pendiente')),
    peaje_archivo_encolar: (a) => {
      const previo = archivos().find((x) => x.tenant_id === a.p_tenant && x.huella === a.p_huella);
      if (previo) return [{ id: previo.id, estado: previo.estado, duplicado: true }];
      const n = { ...fila(`n${archivos().length}`, String(a.p_tenant)), huella: a.p_huella, nombre: a.p_nombre, contenido: a.p_contenido } as Fila;
      archivos().push(n);
      return [{ id: n.id, estado: 'pendiente', duplicado: false }];
    },
    peaje_archivo_retener: (a) => {
      const n = { ...fila('ret', String(a.p_tenant)), huella: a.p_huella, nombre: a.p_nombre, contenido: a.p_contenido, estado: 'en_revision', ultimo_error: a.p_motivo } as Fila;
      archivos().push(n);
      return [{ id: 'ret', estado: 'en_revision', duplicado: false }];
    },
  });
});

describe('la cola toma los archivos de uno en uno', () => {
  it('al que no se alcanzó a empezar no se le gasta un intento', async () => {
    archivos().push(fila('a1', 'A'), fila('b1', 'B'));
    const reloj = vi.spyOn(Date, 'now');
    const t0 = Date.now(); let usado = 0;
    reloj.mockImplementation(() => t0 + usado);
    const r = await procesarColaPeajes({ ...quieto, avisar: async () => { usado = 60_000; return 'ok'; }, limite: 3, venceEn: t0 + 30_000 });
    reloj.mockRestore();
    expect(r).toMatchObject({ tomados: 1, procesados: 1 });
    expect(archivos()[1]).toMatchObject({ estado: 'pendiente', intentos: 0 });
    expect(limites).toEqual([1]);
  });
  it('un archivo que falla no detiene a los de otra flota, y el que rebasa su plazo vuelve a la cola', async () => {
    archivos().push({ ...fila('a1', 'A'), contenido: 'ilegible' }, fila('b1', 'B'));
    expect(await procesarColaPeajes({ ...quieto, limite: 3 })).toMatchObject({ procesados: 1, reintentar: 1 });
    archivos().splice(0, 2, fila('c1', 'C'));
    expect(await procesarColaPeajes({ ...quieto, limite: 1, terminaEn: Date.now() - 1 })).toMatchObject({ procesados: 0, reintentar: 1 });
    expect(archivos()[0]).toMatchObject({ estado: 'pendiente', intentos: 1 });
    expect((db.tablas.desglose_peaje_linea ?? []).filter((l) => l.tenant_id === 'C')).toHaveLength(0);
  });
  it('la subida del panel procesa el suyo aunque otra flota tenga archivos antes', async () => {
    archivos().push(fila('b1', 'B'));
    const r = await subirDesglosePorCola('A', { nombre: 'mio.csv', buffer: Buffer.from(CSV) }, { procesar: (o) => procesarColaPeajes({ ...o, ...quieto }) });
    expect(r).toMatchObject({ ok: true, estado: 'procesado' });
    expect(archivos()[0]).toMatchObject({ id: 'b1', estado: 'pendiente', intentos: 0 });
  });
  it('sin la 1057 lo subido a mano queda en cola, sin error', async () => {
    db.fallar('rpc:peaje_archivo_reclamar_propio', 'Could not find the function', 'PGRST202');
    expect(await subirDesglosePorCola('A', { nombre: 'mio.csv', buffer: Buffer.from(CSV) })).toMatchObject({ ok: true, estado: 'en_cola' });
  });
});

describe('archivo en revisión', () => {
  const cuerpo = { nombre: 'corte.csv', proveedor: null, contenido: Buffer.from(CSV) };
  it('se conserva, ninguna corrida lo toma y sale cuando una persona lo acepta', async () => {
    expect(await retenerArchivoPeaje('A', cuerpo, 'correo', 'Por revisar')).toMatchObject({ ok: true, estado: 'en_revision' });
    expect((await procesarColaPeajes(quieto)).tomados).toBe(0);
    expect(archivos()[0]).toMatchObject({ estado: 'en_revision', contenido: byteaDeBuffer(cuerpo.contenido) });
    expect(await reintentarArchivoPeaje('B', 'ret')).toBe(false);
    expect(await reintentarArchivoPeaje('A', 'ret', 'PASE')).toBe(true);
    expect((await procesarColaPeajes(quieto)).procesados).toBe(1);
  });
  it('el mismo contenido por un canal comprobado lo libera con los datos de ese canal', async () => {
    await retenerArchivoPeaje('A', cuerpo, 'correo', 'Por revisar');
    expect(await recibirArchivoPeaje('A', { ...cuerpo, nombre: 'bueno.csv', proveedor: 'PASE' }, 'api')).toMatchObject({ ok: true, duplicado: false, estado: 'pendiente' });
    expect(archivos()).toHaveLength(1);
    expect(archivos()[0]).toMatchObject({ nombre: 'bueno.csv', proveedor: 'PASE', origen: 'api' });
  });
});
