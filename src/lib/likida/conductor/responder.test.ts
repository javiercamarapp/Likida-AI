import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import type { ViajeContexto } from './repo';
import { cambiarInterruptorOficina, evaluarRespuesta, limpiarTexto, MAX_TEXTO_AL_OPERADOR, responderAlOperador, type ContextoRespuesta, type DepsRespuesta, type MotivoNoResponder } from './responder';

const AHORA = new Date('2026-12-20T18:00:00.000Z');
const VIAJE = '10440000-0000-4000-8000-0000000000d1';
const LLAVE = '10440000-0000-4000-8000-00000000e001';
const CTX: ContextoRespuesta = { tenantId: 't1', rol: 'encargado', usuarioId: 'u1', email: 'trafico@test.invalid' };
const enMin = (m: number) => new Date(AHORA.getTime() + m * 60_000).toISOString();
const viaje = { id: VIAJE, tenantId: 't1', operadorId: 'o1', operadorTelefono: '525500000441', terminalId: 'p1' } as unknown as ViajeContexto;

let d: DepsRespuesta;
beforeEach(() => {
  d = {
    viaje: vi.fn(async () => ({ viaje, vivo: true, operadorActivo: true, operadorConOposicion: false })),
    alcance: vi.fn(async () => ({ tipo: 'flota' as const })),
    interruptorFlota: vi.fn(async () => 'encendido' as const),
    interruptorGlobal: vi.fn(async () => 'encendido' as const),
    salidas: vi.fn(async () => ({ salen: true, estado: 'activa', mensaje: null })) as never,
    canal: vi.fn(async () => ({ canal: undefined })) as never,
    emergencia: vi.fn(async () => false),
    movimiento: vi.fn(async () => ({ permitido: true, razon: 'detenida' })),
    ventana: vi.fn(async () => ({ estado: 'abierta', ultimoEntranteEn: enMin(-60), expiraEn: enMin(1380) })) as never,
    encolar: vi.fn(async () => 'encolado' as const),
    bitacora: vi.fn(async () => undefined) as never,
    guardarInterruptor: vi.fn(async () => undefined),
  };
});
const fd = (e: Record<string, string> = {}) => new Map(Object.entries({ viajeId: VIAJE, llave: LLAVE, texto: 'Pasa a la caseta 4', ...e }));
const enviar = (e?: Record<string, string>, ctx = CTX) => responderAlOperador(ctx, fd(e), AHORA, d);

describe('evaluarRespuesta: por qué no se le puede escribir', () => {
  const conViaje = (e: object) => ({ viaje: vi.fn(async () => ({ viaje, vivo: true, operadorActivo: true, operadorConOposicion: false, ...e })) });
  const casos: Array<[MotivoNoResponder, () => object]> = [
    ['fuera_de_patio', () => ({ alcance: async () => ({ tipo: 'patio', terminalId: 'p2' }) })],
    ['sin_permiso', () => ({ alcance: async () => null })],
    ['no_disponible', () => ({ interruptorFlota: async () => 'no_disponible' })],
    ['apagado', () => ({ interruptorFlota: async () => 'apagado' })],
    ['viaje_cerrado', () => ({ viaje: async () => null })],
    ['viaje_cerrado', () => conViaje({ vivo: false })],
    ['operador_baja', () => conViaje({ operadorActivo: false })],
    ['oposicion', () => conViaje({ operadorConOposicion: true })],
    ['sin_telefono', () => conViaje({ viaje: { ...viaje, operadorTelefono: null } })],
    ['emergencia', () => ({ emergencia: async () => true })],
    ['whatsapp_apagado', () => ({ interruptorGlobal: async () => 'apagado' })],
    ['ilegible', () => ({ interruptorGlobal: async () => 'ilegible' })],
    ['plan', () => ({ salidas: async () => ({ salen: false, estado: 'pausada', mensaje: null }) })],
    ['ilegible', () => ({ salidas: async () => ({ salen: false, estado: 'ilegible', mensaje: null }) })],
    ['linea', () => ({ canal: async () => ({ error: 'pausada' }) })],
    ['en_marcha', () => ({ movimiento: async () => ({ permitido: false, razon: 'en_movimiento' }) })],
    ['sin_gps', () => ({ movimiento: async () => ({ permitido: false, razon: 'sin_gps' }) })],
    ['ventana_cerrada', () => ({ ventana: async () => ({ estado: 'cerrada', ultimoEntranteEn: null, expiraEn: null }) })],
    ['ventana_desconocida', () => ({ ventana: async () => ({ estado: 'desconocida', ultimoEntranteEn: null, expiraEn: null }) })],
    ['ilegible', () => ({ emergencia: async () => { throw new Error('base caída'); } })],
    ['ilegible', () => ({ movimiento: async () => { throw new Error('base caída'); } })],
  ];
  it.each(casos)('%s, y al enviar tampoco se guarda nada', async (motivo, cambio) => {
    Object.assign(d, cambio());
    expect(await evaluarRespuesta(CTX, VIAJE, AHORA, d)).toEqual({ puede: false, motivo });
    expect(await enviar()).toEqual({ ok: false, motivo });
    expect(d.encolar).not.toHaveBeenCalled();
  });
  it('un rol sin permiso de tráfico no llega a leer el viaje', async () => {
    expect(await evaluarRespuesta({ ...CTX, rol: 'contador' }, VIAJE, AHORA, d)).toEqual({ puede: false, motivo: 'sin_permiso' });
    expect(d.viaje).not.toHaveBeenCalled();
  });
  it('el encargado con patio sí puede en los viajes de su patio', async () => {
    d.alcance = async () => ({ tipo: 'patio', terminalId: 'p1' });
    expect((await evaluarRespuesta(CTX, VIAJE, AHORA, d)).puede).toBe(true);
  });
  it('con línea propia, la ventana que cuenta es la de esa línea', async () => {
    d.canal = (async () => ({ canal: { origen: 'tenant', phoneNumberId: '999' } })) as never;
    await evaluarRespuesta(CTX, VIAJE, AHORA, d);
    expect(d.ventana).toHaveBeenCalledWith('525500000441', AHORA, '999');
  });
});

describe('responderAlOperador', () => {
  it('encola el texto tal cual, al teléfono de la base, con la llave y diez minutos de vigencia', async () => {
    expect(await enviar({ texto: '  Pasa a la caseta 4\r\nGracias ', telefono: '525599999999' })).toEqual({ ok: true });
    const e = vi.mocked(d.encolar).mock.calls[0][0];
    expect(e).toMatchObject({ tenantId: 't1', viajeId: VIAJE, autorId: 'u1', llave: LLAVE, texto: 'Pasa a la caseta 4\nGracias' });
    expect(e.payload).toMatchObject({ type: 'text', text: { body: 'Pasa a la caseta 4\nGracias' } });
    expect(String(e.payload.to).endsWith('5500000441')).toBe(true);
    expect(e.venceEn.toISOString()).toBe(enMin(10));
  });
  it('nunca vence después de que cierre la ventana', async () => {
    d.ventana = (async () => ({ estado: 'abierta', ultimoEntranteEn: null, expiraEn: enMin(3) })) as never;
    await enviar();
    expect(vi.mocked(d.encolar).mock.calls[0][0].venceEn.toISOString()).toBe(enMin(3));
  });
  it('la bitácora dice quién y cuánto, nunca el texto', async () => {
    await enviar();
    const b = vi.mocked(d.bitacora).mock.calls[0][0];
    expect(b).toMatchObject({ accion: 'conductor.respuesta_oficina', entidadId: VIAJE, actor: { id: 'u1' } });
    expect(JSON.stringify(b)).not.toContain('caseta');
  });
  it('un doble clic es éxito y no deja segunda huella', async () => {
    d.encolar = vi.fn(async () => 'repetido' as const);
    expect(await enviar()).toEqual({ ok: true });
    expect(d.bitacora).not.toHaveBeenCalled();
  });
  it.each([['limite', 'limite'], ['apagado', 'apagado'], ['llave_usada', 'formulario'], ['operador_no_disponible', 'operador_baja'], ['viaje_no_disponible', 'viaje_cerrado']] as const)(
    'la base contesta %s', async (r, motivo) => {
      d.encolar = vi.fn(async () => r);
      expect(await enviar()).toEqual({ ok: false, motivo });
    });
  it('si la base no confirmó, no dice que se envió', async () => {
    d.encolar = vi.fn(async () => { throw new Error('timeout'); });
    expect(await enviar()).toEqual({ ok: false, motivo: 'fallo' });
  });
  it('valida antes de leer nada: ids, vacío, largo y claves de seguridad', async () => {
    expect(await enviar({ llave: 'x' })).toEqual({ ok: false, motivo: 'formulario' });
    expect(await enviar({ viajeId: 'x' })).toEqual({ ok: false, motivo: 'formulario' });
    expect(await enviar({ texto: ' \n ' })).toEqual({ ok: false, motivo: 'texto_vacio' });
    expect(await enviar({ texto: 'a'.repeat(MAX_TEXTO_AL_OPERADOR + 1) })).toEqual({ ok: false, motivo: 'texto_largo' });
    expect(await enviar({ texto: 'La clave de amago es 1234' })).toEqual({ ok: false, motivo: 'dato_seguridad' });
    expect(d.viaje).not.toHaveBeenCalled();
  });
  it('limpia caracteres de control y conserva los saltos de línea', () => {
    expect(limpiarTexto('a\u0000b\r\n\n\n\nc')).toBe('a b\n\nc');
  });
});

describe('cambiarInterruptorOficina', () => {
  it('solo quien administra; queda en la bitácora', async () => {
    d.interruptorFlota = async () => 'apagado';
    expect(await cambiarInterruptorOficina(CTX, true, d)).toEqual({ ok: false, motivo: 'sin_permiso' });
    expect(d.guardarInterruptor).not.toHaveBeenCalled();
    expect(await cambiarInterruptorOficina({ ...CTX, rol: 'flota_admin' }, true, d)).toEqual({ ok: true });
    expect(d.guardarInterruptor).toHaveBeenCalledWith('t1', true, 'u1');
    expect(vi.mocked(d.bitacora).mock.calls[0][0]).toMatchObject({ accion: 'conductor.respuestas_oficina_encendidas' });
  });
  it('sin la migración lo dice y no escribe', async () => {
    d.interruptorFlota = async () => 'no_disponible';
    expect(await cambiarInterruptorOficina({ ...CTX, rol: 'flota_admin' }, true, d)).toEqual({ ok: false, motivo: 'no_disponible' });
    expect(d.guardarInterruptor).not.toHaveBeenCalled();
  });
});
