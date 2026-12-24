import { describe, it, expect, vi, beforeEach } from 'vitest';

// Las respuestas de campaña sin comprobar (1060): se leen del proveedor, esperan a una persona y se cierran sin decir «listo» si algo falló.

type Resp = { data: unknown; error: { message: string; code?: string } | null };
const respuestas = new Map<string, Resp[]>();
const pasos: string[] = [];
const consultas: string[] = [];
const inserts: Array<{ tabla: string; payload: Record<string, unknown> }> = [];
function builder(tabla: string) {
  let op = 'select';
  const filtros: string[] = [];
  const b: Record<string, unknown> = {};
  Object.assign(b, {
    select: () => b, limit: () => b, order: () => b, maybeSingle: () => b,
    in: (k: string, v: unknown[]) => { filtros.push(`${k} in ${v.join('|')}`); consultas.push(`${tabla}:${k} in ${v.join('|')}`); return b; },
    eq: (k: string, v: unknown) => { filtros.push(`${k}=${String(v)}`); return b; },
    insert: (payload: Record<string, unknown>) => { op = 'insert'; inserts.push({ tabla, payload }); return b; },
    delete: () => { op = 'delete'; return b; },
    abortSignal: () => b,
    then: (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve().then(() => {
      if (op !== 'select') pasos.push(`${op}:${tabla}${op === 'delete' ? `:${filtros.join('&')}` : ''}`);
      return respuestas.get(`${op}:${tabla}`)?.shift() ?? { data: null, error: null };
    }).then(res, rej),
  });
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: builder }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const suprimir = vi.fn();
vi.mock('@/lib/likida/agentes/enviador', () => ({ suprimirCorreoConfirmado: suprimir }));
const borrarDatos = vi.fn();
const resolver = vi.fn();
vi.mock('@/lib/correo/respuesta_campana', () => ({ borrarDatosPersonaPorBajaPorCorreo: borrarDatos, resolverProspectoPorCorreo: resolver }));
const bitacora = vi.fn(async (..._a: unknown[]) => true);
vi.mock('@/lib/likida/bitacora_escritura', () => ({ anotarBitacora: bitacora }));
const http = vi.fn();
vi.mock('@/lib/http/https_publico', () => ({ httpsPublico: http }));

const { decidirRespuestaPendiente } = await import('./respuesta_pendiente_decidir');
const { leerCorreoRecibido } = await import('./recibido_resend');

const fila = (tipo: 'baja' | 'respuesta' | 'ilegible') => respuestas.set('select:correo_respuesta_pendiente', [{
  data: { id: 'r-1', correo: 'persona@empresa.mx', tipo, verificacion: 'sin_informacion', recibida_en: '2026-12-24T00:00:00Z' }, error: null,
}]);

beforeEach(() => {
  respuestas.clear(); pasos.length = 0; inserts.length = 0; vi.clearAllMocks();
  suprimir.mockResolvedValue({ ok: true }); borrarDatos.mockResolvedValue(undefined); resolver.mockResolvedValue({ prospectoId: 'pr-1', esContactoPrincipal: true });
});

describe('decidirRespuestaPendiente', () => {
  it('dar de baja suprime, borra los datos y solo entonces cierra todo lo pendiente de esa dirección', async () => {
    fila('baja');
    expect(await decidirRespuestaPendiente('r-1', 'dar_de_baja', 'admin-1')).toBe(true);
    expect(suprimir).toHaveBeenCalledWith('persona@empresa.mx', expect.any(String));
    expect(borrarDatos).toHaveBeenCalledWith('persona@empresa.mx');
    expect(pasos).toEqual(['delete:correo_respuesta_pendiente:correo=persona@empresa.mx']);
    expect(JSON.stringify(bitacora.mock.calls), 'la bitácora no guarda la dirección').not.toContain('persona@empresa.mx');
  });

  it('si la supresión no se guardó o el borrado quedó a medias, lanza y la fila sigue pendiente', async () => {
    fila('baja'); suprimir.mockResolvedValueOnce({ ok: false, reintentable: true, motivo: 'base caída' });
    await expect(decidirRespuestaPendiente('r-1', 'dar_de_baja', 'a')).rejects.toThrow(/base caída/);
    fila('baja'); borrarDatos.mockRejectedValueOnce(new Error('incompleto'));
    await expect(decidirRespuestaPendiente('r-1', 'dar_de_baja', 'a')).rejects.toThrow(/incompleto/);
    expect(pasos).toEqual([]);
  });

  it('«es real» la pasa al historial con quién la confirmó; una BAJA no se puede archivar así', async () => {
    fila('respuesta');
    await decidirRespuestaPendiente('r-1', 'es_real', 'admin-1');
    expect(inserts).toEqual([{ tabla: 'prospecto_contacto', payload: expect.objectContaining({ prospecto_id: 'pr-1', direccion: 'respuesta', actor_id: 'admin-1' }) }]);
    expect(pasos.at(-1)).toBe('delete:correo_respuesta_pendiente:correo=persona@empresa.mx&tipo=respuesta');
    fila('baja');
    await expect(decidirRespuestaPendiente('r-1', 'es_real', 'admin-1')).rejects.toThrow();
  });

  it('una que no se pudo leer pausa los envíos igual que una baja, y una persona que ya la leyó puede marcarla real', async () => {
    const { correosConBajaPendiente } = await import('./respuesta_pendiente');
    consultas.length = 0;
    respuestas.set('select:correo_respuesta_pendiente', [{ data: [{ correo: 'persona@empresa.mx' }], error: null }]);
    expect([...await correosConBajaPendiente(['persona@empresa.mx'])]).toEqual(['persona@empresa.mx']);
    expect(consultas).toContain('correo_respuesta_pendiente:tipo in baja|ilegible');
    fila('ilegible');
    expect(await decidirRespuestaPendiente('r-1', 'es_real', 'admin-1')).toBe(true);
    expect(inserts.map((i) => i.tabla)).toEqual(['prospecto_contacto']);
  });

  it('descartar solo la quita; una que ya no está contesta false', async () => {
    fila('baja');
    expect(await decidirRespuestaPendiente('r-1', 'descartar', 'a')).toBe(true);
    expect(suprimir).not.toHaveBeenCalled();
    expect(await decidirRespuestaPendiente('r-1', 'descartar', 'a')).toBe(false);
  });
});

describe('leerCorreoRecibido', () => {
  it('distingue el tropiezo pasajero del definitivo', async () => {
    const con = async (estado: number, cuerpo = '{}') => { http.mockResolvedValueOnce({ estado, cuerpo }); return leerCorreoRecibido('llave', 'em 1'); };
    expect(await con(200, JSON.stringify({ text: 'hola', html: null, authentication: { dmarc: 'pass' } }))).toEqual({ ok: true, text: 'hola', html: '', authentication: { dmarc: 'pass' } });
    expect(http.mock.calls[0][0].url).toBe('https://api.resend.com/emails/receiving/em%201?html_format=cid');
    for (const e of [500, 429]) expect(await con(e)).toEqual({ ok: false, transitorio: true, estado: e });
    for (const e of [401, 403, 404]) expect(await con(e)).toEqual({ ok: false, transitorio: false, estado: e });
    expect(await con(200, 'no es json')).toEqual({ ok: false, transitorio: false });
    http.mockRejectedValueOnce(new Error('se cortó'));
    expect(await leerCorreoRecibido('llave', 'e')).toEqual({ ok: false, transitorio: true });
    http.mockRejectedValueOnce(new Error('La respuesta del proveedor supera el límite de 8 MiB.'));
    expect(await leerCorreoRecibido('llave', 'e')).toEqual({ ok: false, transitorio: false });
    expect(await leerCorreoRecibido(undefined, 'e')).toEqual({ ok: false, transitorio: false });
  });
});
