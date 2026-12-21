import { describe, it, expect, vi, beforeEach } from 'vitest';
import { crearBaseEnMemoria, type BaseEnMemoria, type Fila } from '@/lib/pruebas/tablas_en_memoria.fixture';

// ═══════════════════════════════════════════════════════════════════════════
// A70-AGE-02 (ALTO) — EL FRENO MAESTRO `'global'`, NO SÓLO EL DEL AGENTE.
//
// `cobranza_kill_switch_global.test.ts` (21-oct-2026) fijó el contrato del
// interruptor POR AGENTE y su cabecera ya decía «un agente apagado globalmente
// no corre ni a mano». Pero su doble es:
//
//     async (nombre) => nombre === 'agente:cobranza' && interruptor.apagado
//
// que devuelve `false` para CUALQUIER otro nombre — incluido `'global'`. Por
// construcción no podía detectar que el motor no preguntaba el freno MAESTRO
// (`interruptores.ts:38`, el de la promesa «apaga en cinco segundos»). En
// producción sólo lo leían `runner.ts:780` y
// `api/cron/facturar/cola/route.ts:99`; «Ejecutar ahora» del panel llama
// `ejecutarCobranza`/`ejecutarCobranzaGastos` DIRECTO, por fuera del runner,
// con `ignorarVentana: true`.
//
// El doble de ESTA suite contesta los DOS nombres con la verdad, que es la
// única forma de que la prueba pueda distinguir un freno del otro.
// ═══════════════════════════════════════════════════════════════════════════

const interruptor = vi.hoisted(() => ({ global: false, agente: false }));
const estaApagado = vi.hoisted(() => vi.fn(async (nombre: string) =>
  (nombre === 'global' && interruptor.global) || (nombre === 'agente:cobranza' && interruptor.agente)));
const frenoTemporalActivo = vi.hoisted(() => vi.fn(async () => false));
const marcarFrenoTemporal = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../interruptores', () => ({ estaApagado, frenoTemporalActivo, marcarFrenoTemporal }));

const estado = vi.hoisted(() => ({ db: null as unknown as BaseEnMemoria }));
const meta = vi.hoisted(() => ({ enviarTexto: vi.fn(), sendTemplate: vi.fn() }));
const alerta = vi.hoisted(() => vi.fn());
const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => estado.db.cliente }));
vi.mock('@/lib/logger', () => ({ logger }));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: alerta }));
vi.mock('../perfil/preguntas', () => ({ ventanaCobranzaDeclarada: () => null }));
vi.mock('../repo', () => ({ getPerfilCrudo: async () => null }));
vi.mock('./notificaciones', () => ({ avisarCorridasPorFlota: async () => {} }));
vi.mock('./corridas', () => ({ registrarCorrida: async () => {} }));
vi.mock('@/lib/likida/wa_ventana', () => ({
  ventanaDeContacto: async () => ({ estado: 'abierta' }),
  registrarDecisionEnvio: async () => {},
}));
vi.mock('@/lib/meta/client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  enviarTexto: (...a: unknown[]) => meta.enviarTexto(...a),
  sendTemplate: (...a: unknown[]) => meta.sendTemplate(...a),
}));

const { ejecutarCobranza } = await import('./cobranza');
const { ejecutarCobranzaGastos } = await import('./cobranza_gasto');

// Martes 2026-08-18, 17:00Z = 11:00 CDMX: dentro de la ventana default.
const AHORA = new Date('2026-08-18T17:00:00Z');
const OK = { ok: true, id: 'wamid.OK' };

const configViaje = (tenant: string): Fila => ({
  tenant_id: tenant, activo: true, tiers: [3, 7, 14], hora_inicio: 9, hora_fin: 18,
  dias_semana: [1, 2, 3, 4, 5, 6], instrucciones: '', firma: '', por_gasto: false,
});

const configGasto = (tenant: string): Fila => ({
  tenant_id: tenant, activo: true, tiers: [3, 7, 14], hora_inicio: 9, hora_fin: 18,
  dias_semana: [1, 2, 3, 4, 5, 6], instrucciones: '', firma: '', por_gasto: true,
  tiers_gasto: [1, 3, 7], max_mensajes_dia: 2, conceptos_cfdi: ['diesel'], umbral_foto: 0.5,
});

const viaje = (tenant: string, id: string, telefono: string): Fila => ({
  id, tenant_id: tenant, folio: `F-${id}`, fecha_inicio: '2026-08-15',
  avisado_en: '2026-08-15T10:00:00Z', recordatorio_comprobacion_en: null,
  estatus: 'abierto', operador_id: `op-${id}`, operador: { nombre: `Op-${id}`, telefono },
});

const gasto = (tenant: string, id: string, viajeId: string): Fila => ({
  id, tenant_id: tenant, viaje_id: viajeId, concepto: 'diesel', monto: 500,
  fecha: '2026-08-16', created_at: '2026-08-16T10:00:00Z', imagen_url: null,
  cfdi_uuid: null, ocr_confianza: null, cfdi_esquema_alterno: null, estado_sat: null,
});

function nuevaBase(inicial: Record<string, Fila[]>) {
  estado.db = crearBaseEnMemoria(
    { viaje: [], gasto: [], agente_cobranza_config: [], cobranza_contacto: [], cobranza_gasto_contacto: [], ...inicial },
    [
      { tabla: 'cobranza_contacto', nombre: 'cobranza_contacto_viaje_id_tier_key', columnas: ['viaje_id', 'tier'] },
      { tabla: 'cobranza_gasto_contacto', nombre: 'cobranza_gasto_contacto_gasto_tier_key', columnas: ['gasto_id', 'tier'] },
    ],
  );
}

beforeEach(() => {
  interruptor.global = false;
  interruptor.agente = false;
  estaApagado.mockClear();
  meta.enviarTexto.mockReset().mockResolvedValue(OK);
  meta.sendTemplate.mockReset().mockResolvedValue(OK);
  alerta.mockReset().mockResolvedValue(undefined);
});

describe('A70-AGE-02 · el freno MAESTRO `global` también para a la cobranza a mano', () => {
  it('`global` apagado: «Ejecutar ahora» no manda WhatsApp ni escribe una fila', async () => {
    interruptor.global = true; // el agente queda ENCENDIDO a propósito
    nuevaBase({ agente_cobranza_config: [configViaje('t1')], viaje: [viaje('t1', 'v1', '5210000001')] });

    // `ignorarVentana: true` es exactamente lo que pasa el botón del panel.
    const r = await ejecutarCobranza('t1', AHORA, { ignorarVentana: true });

    expect(r).toMatchObject({ revisados: 0, contactados: 0, cortadosPorReloj: 0 });
    expect(r.omitido).toBe('apagado por el interruptor global global');
    expect(meta.enviarTexto).not.toHaveBeenCalled();
    expect(meta.sendTemplate).not.toHaveBeenCalled();
    expect(estado.db.tabla('cobranza_contacto')).toHaveLength(0);
  });

  it('`global` apagado: el motor de GASTOS tampoco manda ni escribe', async () => {
    interruptor.global = true;
    nuevaBase({
      agente_cobranza_config: [configGasto('t1')],
      viaje: [viaje('t1', 'v1', '5210000001')],
      gasto: [gasto('t1', 'g1', 'v1')],
    });

    // Este motor no recibe `ignorarVentana`: la ventana y la pausa las decide
    // el llamador (`OpcionesCobranzaGasto` sólo trae venceEn/firma/instrucciones).
    const r = await ejecutarCobranzaGastos('t1', AHORA);

    expect(r.omitido).toBe('apagado por el interruptor global global');
    expect(meta.enviarTexto).not.toHaveBeenCalled();
    expect(meta.sendTemplate).not.toHaveBeenCalled();
    expect(estado.db.tabla('cobranza_gasto_contacto')).toHaveLength(0);
  });

  it('se pregunta el MAESTRO, no sólo el del agente', async () => {
    interruptor.global = true;
    nuevaBase({ agente_cobranza_config: [configViaje('t1')], viaje: [viaje('t1', 'v1', '5210000001')] });

    await ejecutarCobranza('t1', AHORA, { ignorarVentana: true });

    const preguntados = estaApagado.mock.calls.map((c) => c[0]);
    expect(preguntados).toContain('global');
  });

  it('el freno POR AGENTE sigue funcionando igual, y lo dice con su nombre', async () => {
    interruptor.agente = true; // el maestro ENCENDIDO
    nuevaBase({ agente_cobranza_config: [configViaje('t1')], viaje: [viaje('t1', 'v1', '5210000001')] });

    const r = await ejecutarCobranza('t1', AHORA, { ignorarVentana: true });

    // El texto histórico no cambia: la pantalla que lo muestra sigue leyendo igual.
    expect(r.omitido).toBe('apagado por el interruptor global agente:cobranza');
    expect(meta.enviarTexto).not.toHaveBeenCalled();
  });

  it('los dos encendidos: la corrida procede y SÍ contacta', async () => {
    nuevaBase({ agente_cobranza_config: [configViaje('t1')], viaje: [viaje('t1', 'v1', '5210000001')] });

    const r = await ejecutarCobranza('t1', AHORA, { ignorarVentana: true });

    // Si esto se pusiera en 0, la prueba de arriba no probaría nada: mediría
    // un motor que no corre nunca.
    expect(r.omitido).toBeUndefined();
    expect(r.revisados).toBeGreaterThan(0);
  });
});
