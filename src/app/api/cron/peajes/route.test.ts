import { describe, it, expect, vi, beforeEach } from 'vitest';

// El cron de peajes: su CONTRATO operativo, el mismo de sus hermanos — secreto
// o 401/500, palancas global y del agente respetadas (y falla CERRADO si no se
// pueden leer), y un latido en TODO camino de salida.

let autorizado: 'si' | 'no' | 'sin_secreto' = 'si';
const registrarLatido = vi.fn(async (..._a: unknown[]) => {});
vi.mock('@/lib/admin/salud', () => ({
  puertaCron: async (_c: string, _r: Request) => {
    if (autorizado === 'sin_secreto') return new Response(JSON.stringify({ error: 'CRON_SECRET' }), { status: 500 });
    if (autorizado === 'no') return new Response(null, { status: 401 });
    return null;
  },
  registrarLatido: (...a: unknown[]) => registrarLatido(...a),
}));
let interruptores: Record<string, 'encendido' | 'apagado' | 'ilegible'> = {};
vi.mock('@/lib/likida/interruptores', () => ({ leerInterruptor: async (id: string) => interruptores[id] ?? 'encendido' }));
const procesar = vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ tomados: 2, procesados: 2, fallidos: 0, reintentar: 0, claimPerdido: 0 }));
vi.mock('@/lib/likida/peajes/ingesta', () => ({ procesarColaPeajes: (...a: unknown[]) => procesar(...a) }));
const pulls = vi.fn(async (..._a: unknown[]): Promise<Record<string, number>> => ({ reclamadas: 0, exitosas: 0, fallidas: 0, recibidos: 0, duplicados: 0, rechazados: 0 }));
vi.mock('@/lib/likida/peajes/pull', () => ({ ejecutarPulls: (...a: unknown[]) => pulls(...a) }));
const sftp = vi.fn(async (..._a: unknown[]): Promise<Record<string, number>> => ({ reclamadas: 0, exitosas: 0, fallidas: 0, recibidos: 0, duplicados: 0, rechazados: 0 }));
vi.mock('@/lib/likida/peajes/ingesta_sftp', () => ({ ejecutarSftpPeajes: (...a: unknown[]) => sftp(...a) }));
const avisos = vi.fn(async (..._a: unknown[]): Promise<Record<string, number>> => ({ revisados: 0, enviados: 0, pendientes: 0 }));
vi.mock('@/lib/likida/peajes/aviso_oficina', () => ({ reintentarAvisosPeajes: (...a: unknown[]) => avisos(...a) }));
const proactivos = vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ flotas: 0, plazo: { enviados: 0, yaAvisados: 0, sinDestinatario: 0, fallidos: 0, vencidosCruces: 0, vencidosMonto: 0 }, recordatorios: { enviados: 0, sinDestinatario: 0, fallidos: 0, yaRecordados: 0 }, fallidas: 0 }));
vi.mock('@/lib/likida/peajes/aviso_barrido', () => ({ barrerAvisosPeajes: (...a: unknown[]) => proactivos(...a), depsBarridoReales: async () => ({}) }));
const alertarOperador = vi.fn(async (..._a: unknown[]) => {});
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: (...a: unknown[]) => alertarOperador(...a) }));
vi.mock('@/lib/observability/sentry', () => ({ codigoDeError: () => 'cod' }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { GET } = await import('./route');
const llamar = () => GET(new Request('https://app.likida.ai/api/cron/peajes'));
const j = async (r: Response) => (await r.json()) as Record<string, unknown>;

beforeEach(() => {
  autorizado = 'si'; interruptores = {};
  procesar.mockClear(); registrarLatido.mockClear(); alertarOperador.mockClear(); pulls.mockClear(); sftp.mockClear(); avisos.mockClear(); proactivos.mockClear();
  pulls.mockResolvedValue({ reclamadas: 0, exitosas: 0, fallidas: 0, recibidos: 0, duplicados: 0, rechazados: 0 });
  sftp.mockResolvedValue({ reclamadas: 0, exitosas: 0, fallidas: 0, recibidos: 0, duplicados: 0, rechazados: 0 });
  avisos.mockResolvedValue({ revisados: 0, enviados: 0, pendientes: 0 });
  procesar.mockResolvedValue({ tomados: 2, procesados: 2, fallidos: 0, reintentar: 0, claimPerdido: 0 });
});

describe('la puerta', () => {
  it('sin secreto o con secreto malo no corre nada', async () => {
    autorizado = 'no';
    expect((await llamar()).status).toBe(401);
    autorizado = 'sin_secreto';
    expect((await llamar()).status).toBe(500);
    expect(procesar).not.toHaveBeenCalled();
  });
});

describe('las palancas', () => {
  it.each(['global', 'agente:peajes'])('%s apagada → no corre, 200 con `saltado` y latido `saltado`', async (id) => {
    interruptores = { [id]: 'apagado' };
    const r = await llamar();
    expect(r.status).toBe(200);
    expect(await j(r)).toMatchObject({ corrio: false, saltado: expect.stringContaining(id) });
    expect(procesar).not.toHaveBeenCalled();
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'saltado', { interruptor: id });
  });

  it.each(['global', 'agente:peajes'])('%s ILEGIBLE → falla CERRADO (500) con latido `fallo`', async (id) => {
    interruptores = { [id]: 'ilegible' };
    const r = await llamar();
    expect(r.status).toBe(500);
    expect(await j(r)).toMatchObject({ corrio: false, codigo: 'interruptor_ilegible', interruptor: id });
    expect(procesar).not.toHaveBeenCalled();
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'fallo', expect.objectContaining({ codigo: 'interruptor_ilegible' }));
  });
});

describe('A2P-16 / A2P-15: un solo reloj dentro de maxDuration', () => {
  it('todos los pasos cuelgan del mismo inicio y los avisos reciben tope global y presupuesto por archivo', async () => {
    const antes = Date.now();
    await llamar();
    const despues = Date.now();
    const venceEn = (m: { mock: { calls: unknown[][] } }) => (m.mock.calls[0][0] as { venceEn: number }).venceEn;
    expect(venceEn(pulls)).toBeLessThanOrEqual(despues + 25_000);
    expect(venceEn(sftp)).toBeLessThanOrEqual(despues + 45_000);
    expect(venceEn(procesar)).toBeLessThanOrEqual(despues + 85_000);
    const opc = proactivos.mock.calls[0][1] as { venceEn: number; presupuestoPorDesgloseMs: number };
    expect(opc.venceEn).toBeGreaterThanOrEqual(antes + 110_000);
    expect(opc.venceEn).toBeLessThanOrEqual(despues + 110_000); // maxDuration = 120 s: 10 s de margen para el latido
    expect(opc.presupuestoPorDesgloseMs).toBeGreaterThan(0);
  });
});

describe('la corrida', () => {
  it('todo bien → latido ok con el resumen', async () => {
    const r = await llamar();
    expect(await j(r)).toMatchObject({ corrio: true, tomados: 2, procesados: 2 });
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'ok', expect.objectContaining({ procesados: 2 }));
    expect(procesar).toHaveBeenCalledWith(expect.objectContaining({ limite: 3, venceEn: expect.any(Number) }));
  });

  it.each([
    { fallidos: 1 }, { reintentar: 1 }, { claimPerdido: 1 },
    // A35-R12-rendimiento-01 (0856): archivos barridos a `fallida` o un barrido que falló no son «ok».
    { barrido: { archivos: 1, estado: 'ok' } }, { barrido: { archivos: 0, estado: 'error' } },
  ])('trabajo que no terminó bien (%o) → latido `parcial`, ni ok ni fallo', async (extra) => {
    procesar.mockResolvedValue({ tomados: 2, procesados: 1, fallidos: 0, reintentar: 0, claimPerdido: 0, ...extra });
    const r = await llamar();
    expect(r.status).toBe(200);
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'parcial', expect.any(Object));
  });

  it('si el reintento de avisos a la oficina LANZA, el latido es `parcial`: no salieron, y antes decía ok', async () => {
    avisos.mockRejectedValueOnce(new Error('base caída'));
    const r = await llamar();
    expect(r.status).toBe(200);
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'parcial', expect.objectContaining({ avisos: null }));
  });

  it('un barrido sin vencidos, o una base sin la migración 0856, NO vuelve parcial el latido (se dice en el cuerpo)', async () => {
    for (const barrido of [{ archivos: 0, estado: 'ok' }, { archivos: 0, estado: 'no_disponible' }]) {
      registrarLatido.mockClear();
      procesar.mockResolvedValue({ tomados: 0, procesados: 0, fallidos: 0, reintentar: 0, claimPerdido: 0, barrido });
      const r = await llamar();
      expect(await j(r)).toMatchObject({ corrio: true, barrido });
      expect(registrarLatido).toHaveBeenCalledWith('peajes', 'ok', expect.objectContaining({ barrido }));
    }
  });

  it('cruces atípicos que fallaron al procesar → latido `parcial` con el conteo `atipicos` (T-A2-33)', async () => {
    procesar.mockResolvedValue({ tomados: 1, procesados: 1, fallidos: 0, reintentar: 0, claimPerdido: 0, atipicos: { revisados: 0, hallazgos: 0, fallidos: 1 } } as never);
    const r = await llamar();
    expect(await j(r)).toMatchObject({ corrio: true, atipicos: { fallidos: 1 } });
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'parcial', expect.objectContaining({ atipicos: { revisados: 0, hallazgos: 0, fallidos: 1 } }));
  });

  it('si truena → 500, alerta al operador y latido de fallo', async () => {
    procesar.mockRejectedValue(new Error('rpc caído'));
    const r = await llamar();
    expect(r.status).toBe(500);
    expect(await j(r)).toMatchObject({ corrio: false, error: 'rpc caído', codigo: 'cod' });
    expect(alertarOperador).toHaveBeenCalledWith('cron.peajes', expect.objectContaining({ error: 'rpc caído' }));
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'fallo', expect.objectContaining({ error: 'rpc caído' }));
  });
});

describe('pull y avisos a la oficina (0563)', () => {
  it('consulta los pulls ANTES de procesar la cola y barre los avisos DESPUÉS, y todo viaja en el cuerpo', async () => {
    const orden: string[] = [];
    pulls.mockImplementationOnce(async () => { orden.push('pull'); return { reclamadas: 1, exitosas: 1, fallidas: 0, recibidos: 2, duplicados: 0, rechazados: 0 }; });
    procesar.mockImplementationOnce(async () => { orden.push('cola'); return { tomados: 2, procesados: 2, fallidos: 0, reintentar: 0, claimPerdido: 0 }; });
    avisos.mockImplementationOnce(async () => { orden.push('avisos'); return { revisados: 1, enviados: 1, pendientes: 0 }; });
    const r = await llamar();
    expect(orden).toEqual(['pull', 'cola', 'avisos']);
    expect(await j(r)).toMatchObject({ corrio: true, pulls: { recibidos: 2 }, avisos: { enviados: 1 } });
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'ok', expect.objectContaining({ pulls: expect.anything(), avisos: expect.anything() }));
  });

  it('un pull que LANZA no impide procesar la cola; la corrida queda `parcial`, nunca `ok`', async () => {
    pulls.mockRejectedValueOnce(new Error('rpc caída'));
    const r = await llamar();
    expect(r.status).toBe(200);
    expect(procesar).toHaveBeenCalled();
    expect((await j(r)).pulls).toBeNull();
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'parcial', expect.anything());
  });

  it('un pull fallido o un aviso que no salió dejan el latido `parcial`', async () => {
    pulls.mockResolvedValueOnce({ reclamadas: 1, exitosas: 0, fallidas: 1, recibidos: 0, duplicados: 0, rechazados: 0 });
    await llamar();
    expect(registrarLatido).toHaveBeenLastCalledWith('peajes', 'parcial', expect.anything());
    avisos.mockResolvedValueOnce({ revisados: 1, enviados: 0, pendientes: 1 });
    await llamar();
    expect(registrarLatido).toHaveBeenLastCalledWith('peajes', 'parcial', expect.anything());
  });

  it('un barrido de avisos que lanza no tumba la corrida', async () => {
    avisos.mockRejectedValueOnce(new Error('boom'));
    const r = await llamar();
    expect(r.status).toBe(200);
    expect((await j(r)).avisos).toBeNull();
  });

  it('con una palanca apagada no se consulta ningún pull, SFTP ni se avisa nada', async () => {
    interruptores = { 'agente:peajes': 'apagado' };
    await llamar();
    expect(pulls).not.toHaveBeenCalled();
    expect(sftp).not.toHaveBeenCalled();
    expect(avisos).not.toHaveBeenCalled();
  });
});

describe('SFTP de peajes (0843) — cuarto canal, mismo blindaje que el pull', () => {
  it('se consulta ANTES de procesar la cola, y viaja en el cuerpo y en el latido', async () => {
    const orden: string[] = [];
    sftp.mockImplementationOnce(async () => { orden.push('sftp'); return { reclamadas: 1, exitosas: 1, fallidas: 0, recibidos: 1, duplicados: 0, rechazados: 0 }; });
    procesar.mockImplementationOnce(async () => { orden.push('cola'); return { tomados: 2, procesados: 2, fallidos: 0, reintentar: 0, claimPerdido: 0 }; });
    const r = await llamar();
    expect(orden).toEqual(['sftp', 'cola']);
    expect(await j(r)).toMatchObject({ corrio: true, sftp: { recibidos: 1 } });
    expect(sftp).toHaveBeenCalledWith(expect.objectContaining({ limite: 3, venceEn: expect.any(Number) }));
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'ok', expect.objectContaining({ sftp: expect.anything() }));
  });

  it('un SFTP que LANZA no impide procesar la cola; la corrida queda `parcial`, nunca `ok`', async () => {
    sftp.mockRejectedValueOnce(new Error('rpc caída'));
    const r = await llamar();
    expect(r.status).toBe(200);
    expect(procesar).toHaveBeenCalled();
    expect((await j(r)).sftp).toBeNull();
    expect(registrarLatido).toHaveBeenCalledWith('peajes', 'parcial', expect.anything());
  });

  it('huella de host rechazada u otra flota fallida deja el latido `parcial` sin tumbar la corrida', async () => {
    sftp.mockResolvedValueOnce({ reclamadas: 1, exitosas: 0, fallidas: 1, recibidos: 0, duplicados: 0, rechazados: 0 });
    const r = await llamar();
    expect(r.status).toBe(200);
    expect(procesar).toHaveBeenCalled();
    expect(registrarLatido).toHaveBeenLastCalledWith('peajes', 'parcial', expect.anything());
  });

  it('aislamiento: la flota con pull activo y la flota con SFTP activo se consultan por sus canales SIN mezclar resultados', async () => {
    // Cada canal es su propio reclamo (RPC distinta): el pull de UNA flota nunca reporta
    // lo que trajo el SFTP de otra, y viceversa — lo demuestra que cada mock recibe y
    // devuelve su propio resumen, independiente del otro.
    pulls.mockResolvedValueOnce({ reclamadas: 1, exitosas: 1, fallidas: 0, recibidos: 3, duplicados: 0, rechazados: 0 });
    sftp.mockResolvedValueOnce({ reclamadas: 1, exitosas: 1, fallidas: 0, recibidos: 5, duplicados: 0, rechazados: 0 });
    const r = await llamar();
    expect(await j(r)).toMatchObject({ pulls: { recibidos: 3 }, sftp: { recibidos: 5 } });
  });
});

describe('A2 ola 1 · los avisos proactivos de plazo y de archivo', () => {
  it('se barren AL FINAL de la corrida y salen en el cuerpo y en el latido', async () => {
    proactivos.mockResolvedValueOnce({ flotas: 1, plazo: { enviados: 2, yaAvisados: 0, sinDestinatario: 0, fallidos: 0, vencidosCruces: 0, vencidosMonto: 0 }, recordatorios: { enviados: 1, sinDestinatario: 0, fallidos: 0, yaRecordados: 0 }, fallidas: 0 });
    const r = await llamar();
    expect(proactivos).toHaveBeenCalledTimes(1);
    expect(await j(r)).toMatchObject({ corrio: true, avisosProactivos: { flotas: 1, plazo: { enviados: 2 } } });
    expect(registrarLatido).toHaveBeenLastCalledWith('peajes', 'ok', expect.objectContaining({ avisosProactivos: expect.anything() }));
  });
  it('sin destinatario no vuelve «parcial» el latido (es configuración pendiente, no un fallo)', async () => {
    proactivos.mockResolvedValueOnce({ flotas: 1, plazo: { enviados: 0, yaAvisados: 0, sinDestinatario: 3, fallidos: 0, vencidosCruces: 0, vencidosMonto: 0 }, recordatorios: { enviados: 0, sinDestinatario: 1, fallidos: 0, yaRecordados: 0 }, fallidas: 0 });
    await llamar();
    expect(registrarLatido).toHaveBeenLastCalledWith('peajes', 'ok', expect.anything());
  });
  it.each([
    { flotas: 1, plazo: { enviados: 0, yaAvisados: 0, sinDestinatario: 0, fallidos: 1, vencidosCruces: 0, vencidosMonto: 0 }, recordatorios: { enviados: 0, sinDestinatario: 0, fallidos: 0, yaRecordados: 0 }, fallidas: 0 },
    { flotas: 1, plazo: { enviados: 0, yaAvisados: 0, sinDestinatario: 0, fallidos: 0, vencidosCruces: 0, vencidosMonto: 0 }, recordatorios: { enviados: 0, sinDestinatario: 0, fallidos: 1, yaRecordados: 0 }, fallidas: 0 },
    { flotas: 1, plazo: { enviados: 0, yaAvisados: 0, sinDestinatario: 0, fallidos: 0, vencidosCruces: 0, vencidosMonto: 0 }, recordatorios: { enviados: 0, sinDestinatario: 0, fallidos: 0, yaRecordados: 0 }, fallidas: 1 },
  ])('un aviso que falló o una flota que no se pudo evaluar (%#) deja el latido `parcial`', async (res) => {
    proactivos.mockResolvedValueOnce(res);
    await llamar();
    expect(registrarLatido).toHaveBeenLastCalledWith('peajes', 'parcial', expect.anything());
  });
  it('si el barrido LANZA, la cola ya procesada se conserva y el latido queda `parcial`, nunca `ok`', async () => {
    proactivos.mockRejectedValueOnce(new Error('boom'));
    const r = await llamar();
    expect(r.status).toBe(200);
    expect(procesar).toHaveBeenCalled();
    expect(registrarLatido).toHaveBeenLastCalledWith('peajes', 'parcial', expect.anything());
  });
});
