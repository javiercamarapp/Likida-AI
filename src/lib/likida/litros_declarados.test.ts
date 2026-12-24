import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Gasto } from '@/types/likida';
import type { Procedencia } from './intake/procedencia_cfdi';

// F5/F152: los litros que declara una factura no cuentan para el estímulo si el ticket decía otra cosa, hasta que la oficina los
// confirme. De la escritura del gasto al cuadre.

const { base } = await vi.hoisted(async () => ({ base: (await import('./intake/base_falsa')).crearBaseFalsa() }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => base.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const { litrosDistintos, litrosPorConfirmar, toleranciaLitros } = await import('./litros_declarados');
const { updateGastoCfdiXml } = await import('./repo');
const { cuadrarViaje } = await import('./cuadre/engine');
const { hallazgosFirmados } = await import('./cuadre/vigencia_cfdi');
const { SOLO_CONTRALOR } = await import('./cuadre/resumen');

const VIGENTE = { estadoSat: 'vigente', efos: false, receptorEsFlota: true } as const;
const DE: Record<string, Procedencia> = {
  chofer: { origen: 'chofer', confianza: 2, ...VIGENTE }, correo: { origen: 'correo', confianza: 2, ...VIGENTE },
  oficina: { origen: 'oficina', confianza: 3, ...VIGENTE }, sat: { origen: 'sat', confianza: 4, estadoSat: null, receptorEsFlota: true },
};
const extra = () => base.de('gasto')[0].ocr_extra as Record<string, unknown>;
const conTicket = (ocr: unknown) => { base.vaciar(); base.de('gasto').push({ id: 'g1', tenant_id: 't', viaje_id: 'v', monto: 5400, ocr_extra: ocr, xml_verificado: null }); };
const llegaXml = (quien: string, cantidad: number) => updateGastoCfdiXml('t', 'g1', { claveUnidad: 'LTR', cantidad, total: 5400 }, DE[quien]);

const cuadre = (ocrExtra: Record<string, unknown>, firmadas?: unknown) => cuadrarViaje({
  viajeId: 'v', anticipo: 6000, empresaRfc: 'EKU9003173C9', politica: [], tarjetasEmpresa: true, estimulos: { clavesDieselIeps: ['15101505'], peajeFactor: 0.5, viaticosTopeFiscalDiarioMxn: 750, efectivoTopeMxn: 2000, precioDieselPorDefecto: 27 },
  firmado: hallazgosFirmados(firmadas),
  gastos: [{
    id: 'g1', concepto: 'diesel', monto: 5400, fecha: '2026-10-01', cfdiUuid: 'aaaaaaaa-1111-4222-8333-000000000001', estadoSat: 'vigente',
    xmlVerificado: true, rfcReceptor: 'EKU9003173C9', claveProdServ: '15101505', formaPago: '03', subTotal: 4655.17, ivaTraslado: 744.83, iepsTraslado: 100, ocrExtra,
  } as Gasto],
});
const hallazgo = (r: ReturnType<typeof cuadre>) => r.diferencias.find((d) => d.tipo === 'litros_no_coinciden');

beforeEach(() => conTicket({ litros: 150, estacion: 'x' }));

describe('lo que queda en el gasto', () => {
  it.each(['chofer', 'correo'])('XML por %s con más litros que el ticket: por confirmar, con las dos cifras', async (quien) => {
    await llegaXml(quien, 200);
    expect(extra()).toMatchObject({ litros: 200, litrosTicket: 150, estacion: 'x' });
    expect(litrosPorConfirmar(extra())).toEqual({ factura: 200, ticket: 150 });
  });

  it.each(['oficina', 'sat'])('el de %s no se coteja, y resuelve el que había dejado un chofer', async (quien) => {
    await llegaXml(quien, 200);
    expect(litrosPorConfirmar(extra())).toBeNull();
    conTicket({ litros: 150 });
    await llegaXml('chofer', 200);
    await llegaXml(quien, 180);
    expect(extra().litros).toBe(180);
    expect(litrosPorConfirmar(extra())).toBeNull();
  });

  it('sin litros leídos no hay con qué cotejar', async () => {
    conTicket(null);
    await llegaXml('chofer', 200);
    expect(litrosPorConfirmar(extra())).toBeNull();
  });

  it('un segundo archivo no borra lo que decía el ticket', async () => {
    await llegaXml('chofer', 200);
    base.de('gasto')[0].xml_verificado = null;
    await llegaXml('correo', 210);
    expect(litrosPorConfirmar(extra())).toEqual({ factura: 210, ticket: 150 });
  });

  it('el redondeo de la lectura no es una diferencia', () => {
    const d = (litros: number, litrosTicket: number) => litrosDistintos({ litros, litrosTicket, litrosDeclaradosPor: 'chofer' });
    expect(d(150.482, 150)).toBeNull();
    expect(d(904, 900)).toBeNull();
    expect(d(152, 150)).not.toBeNull();
    expect(toleranciaLitros(900)).toBe(4.5);
  });
});

describe('el cuadre', () => {
  const PENDIENTE = { litros: 200, litrosTicket: 150, litrosDeclaradosPor: 'chofer' };
  const CONFIRMADO = { ...PENDIENTE, litrosConfirmados: { factura: 200, ticket: 150, por: 'u1' } };

  it('no cuentan para el estímulo; el total, la deducción y la diferencia del operador no se mueven', () => {
    const limpio = cuadre({ litros: 200 });
    const r = cuadre(PENDIENTE);
    expect(limpio.litrosDieselAcreditables).toBe(200);
    expect(r.litrosDieselAcreditables).toBe(0);
    expect(hallazgo(r)).toMatchObject({ monto: 0, gastoId: 'g1' });
    expect(hallazgo(r)!.nota).toMatch(/200 L.*150 L/);
    for (const k of ['totalComprobado', 'totalAnticipo', 'diferencia', 'totalDeducible', 'ivaAcreditable'] as const) expect(r[k]).toBe(limpio[k]);
    expect(r.estatus).toBe('revisar');
    expect(SOLO_CONTRALOR).toContain('litros_no_coinciden');
  });

  it('confirmados cuentan; si después cambian, vuelven a esperar', () => {
    expect(cuadre(CONFIRMADO).litrosDieselAcreditables).toBe(200);
    expect(hallazgo(cuadre(CONFIRMADO))).toBeUndefined();
    expect(cuadre({ ...CONFIRMADO, litros: 230 }).litrosDieselAcreditables).toBe(0);
  });

  it('una liquidación cerrada conserva lo que observó: ni aparece el hallazgo ni lo borra una confirmación posterior', () => {
    expect(cuadre(PENDIENTE, []).litrosDieselAcreditables).toBe(200);
    const firmadas = [{ tipo: 'litros_no_coinciden', gastoId: 'g1' }];
    expect(cuadre(CONFIRMADO, firmadas).litrosDieselAcreditables).toBe(0);
    expect(hallazgo(cuadre(CONFIRMADO, firmadas))).toBeDefined();
  });
});
