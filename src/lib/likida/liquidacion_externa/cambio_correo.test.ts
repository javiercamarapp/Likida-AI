import { describe, expect, it, vi } from 'vitest';
import { claveCambioCorreo, reemplazarCorreoRebotado, retenerCambioDeCorreo, type DepsRetenerCambio } from './cambio_correo';
import { armarItems, motivoDeExcepcion, MOTIVO_CAMBIO_CORREO } from './atencion';
import { decidirAtencion, type DependenciasDecision } from './atencion_decision';
import type { Excepcion } from './repo_correo';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

// El correo registrado de un operador no lo cambia la llave de solo ingesta: queda retenido hasta que quien administra decida. Datos sintéticos.

const T = 'tenant-sintetico';
const P = { operadorId: 'op-1', numeroEmpleado: '1001', correo: 'nuevo@ejemplo.test', bitacora: 'B-1', llaveId: 'llave-1' };

/** Las excepciones en memoria, con las mismas reglas que la tabla (una abierta por clave; la decisión exige que siga abierta). */
function mundo() {
  const filas: Excepcion[] = []; const auditoria: Array<{ accion: string; detalle: unknown }> = []; const guardados: string[][] = [];
  const retener: DepsRetenerCambio = {
    listar: async (_t, clave) => ({ ok: true, valor: filas.filter((x) => x.claveExterna === clave) }),
    abrir: async (_t, claveExterna, tipo, detalle, ahora) => {
      filas.push({ id: filas.length + 1, claveExterna, tipo, detalle, primeraVez: ahora.toISOString(), ultimaVez: ahora.toISOString(), resueltaEn: null });
      return { id: filas.length, nueva: true };
    },
    auditar: async (_t, _o, accion, detalle) => { auditoria.push({ accion, detalle }); },
    ahora: () => new Date('2026-12-24T12:00:00Z'),
  };
  const decidir = {
    leerExcepcion: async (_t: string, id: number) => filas.find((x) => x.id === id) ?? null,
    anotarDecisionExcepcion: async (_t: string, x: Excepcion, d: Record<string, unknown>, cerrar: boolean, ahora: Date) => {
      const i = filas.findIndex((f) => f.id === x.id && f.resueltaEn === null);
      if (i < 0) return false;
      filas[i] = { ...filas[i], detalle: { ...x.detalle, decisiones: [d] }, resueltaEn: cerrar ? ahora.toISOString() : null };
      return true;
    },
    correoDisponible: vi.fn(async () => true),
    guardarCorreo: async (_t: string, op: string, c: string) => { guardados.push([op, c]); },
    auditar: retener.auditar, ahora: retener.ahora,
  };
  return { filas, auditoria, guardados, retener, decidir, deps: decidir as unknown as DependenciasDecision };
}
const ADMIN = { userId: 'u-1', rol: 'flota_admin' };
const exc = (id = 1) => ({ tipo: 'excepcion' as const, id });

describe('retener', () => {
  it('abre una excepción visible en la bandeja y deja auditoría con la llave, sin el correo', async () => {
    const m = mundo();
    expect(await retenerCambioDeCorreo(T, P, m.retener)).toBe('retenido');
    expect(m.filas[0]).toMatchObject({ claveExterna: claveCambioCorreo('op-1'), tipo: 'correccion_pendiente', detalle: { motivo: MOTIVO_CAMBIO_CORREO } });
    const [item] = armarItems({ retenidas: [], marcas: new Map(), otras: new Map(), decisiones: new Map(), excepciones: m.filas });
    expect(item).toMatchObject({ tipo: 'excepcion', estado: 'sin_revisar', numeroEmpleado: '1001', motivos: [{ tipo: 'cambio_correo', correo: 'nuevo@ejemplo.test' }] });
    expect(m.auditoria).toEqual([{ accion: 'operador.cambio_correo_retenido', detalle: { excepcion: 1, llave: 'llave-1' } }]);
  });

  it('con uno abierto, otro correo no lo sustituye: se aprueba lo que se vio', async () => {
    const m = mundo();
    await retenerCambioDeCorreo(T, P, m.retener);
    expect(await retenerCambioDeCorreo(T, { ...P, correo: 'otro@ejemplo.test' }, m.retener)).toBe('ya_pendiente');
    expect(m.filas).toHaveLength(1);
    expect(m.filas[0].detalle.correoPropuesto).toBe('nuevo@ejemplo.test');
  });

  it('si no se puede leer lo pendiente, lanza (quien llama no guarda nada)', async () => {
    const m = mundo();
    m.retener.listar = async () => ({ ok: false }) as never;
    await expect(retenerCambioDeCorreo(T, P, m.retener)).rejects.toThrow();
  });
});

describe('decidir', () => {
  it('quien administra aprueba: se guarda ese correo, se audita y el propuesto se borra de la excepción', async () => {
    const m = mundo();
    await retenerCambioDeCorreo(T, P, m.retener);
    expect(await decidirAtencion(T, exc(), 'liberar', ADMIN, null, m.deps)).toEqual({ estado: 'ok', accion: 'liberar', correo: true });
    expect(m.guardados).toEqual([['op-1', 'nuevo@ejemplo.test']]);
    expect(JSON.stringify(m.filas)).not.toContain('ejemplo.test');
    expect(motivoDeExcepcion(m.filas[0])).toMatchObject({ tipo: 'cambio_correo', correo: null });
    expect(m.auditoria.at(-1)?.accion).toBe('operador.cambio_correo_aprobado');
    expect(await decidirAtencion(T, exc(), 'liberar', ADMIN, null, m.deps)).toMatchObject({ motivo: 'ya_decidida' });
  });

  it('Nómina y RH no lo aprueba ni lo descarta, pero sí puede dejar nota', async () => {
    const m = mundo(); const nomina = { userId: 'u-2', rol: 'nomina' };
    await retenerCambioDeCorreo(T, P, m.retener);
    for (const a of ['liberar', 'descartar'] as const) expect(await decidirAtencion(T, exc(), a, nomina, 'lo reviso', m.deps)).toEqual({ estado: 'rechazado', motivo: 'sin_permiso' });
    expect(await decidirAtencion(T, exc(), 'pendiente', nomina, 'lo reviso', m.deps)).toMatchObject({ estado: 'ok' });
    expect(m.guardados).toEqual([]);
  });

  it('descartado: conserva el registrado y el mismo correo no se vuelve a preguntar; otro distinto sí', async () => {
    const m = mundo();
    await retenerCambioDeCorreo(T, P, m.retener);
    expect(await decidirAtencion(T, exc(), 'descartar', ADMIN, 'no lo reconoce', m.deps)).toMatchObject({ estado: 'ok' });
    expect(m.guardados).toEqual([]);
    expect(await retenerCambioDeCorreo(T, P, m.retener)).toBe('descartado');
    expect(await retenerCambioDeCorreo(T, { ...P, correo: 'otro@ejemplo.test' }, m.retener)).toBe('retenido');
  });

  it('un correo que ya es de otro operador o rebotó no se aprueba y sigue pendiente', async () => {
    const m = mundo();
    await retenerCambioDeCorreo(T, P, m.retener);
    m.decidir.correoDisponible.mockResolvedValueOnce(false);
    expect(await decidirAtencion(T, exc(), 'liberar', ADMIN, null, m.deps)).toEqual({ estado: 'rechazado', motivo: 'correo_no_disponible' });
    expect(m.filas[0].resueltaEn).toBeNull();
  });
});

describe('el registrado ya rebotaba', () => {
  it('se guarda, se audita y deja un aviso que cualquiera de Nómina da por visto; no bloquea un cambio posterior', async () => {
    const m = mundo();
    const registrar = vi.fn(async () => true);
    const deps = { ...m.retener, registrar, enmascarar: () => 'n***@ejemplo.test' };
    expect(await reemplazarCorreoRebotado(T, P, deps)).toBe(true);
    expect(registrar).toHaveBeenCalledWith(T, 'op-1', 'nuevo@ejemplo.test');
    expect(m.auditoria).toEqual([{ accion: 'operador.correo_rebotado_reemplazado', detalle: { llave: 'llave-1' } }]);
    expect(motivoDeExcepcion(m.filas[0])).toEqual({ tipo: 'correo_reemplazado', numeroEmpleado: '1001', correo: 'n***@ejemplo.test' });
    expect(await decidirAtencion(T, exc(), 'liberar', { userId: 'u-2', rol: 'nomina' }, null, m.deps)).toEqual({ estado: 'ok', accion: 'liberar' });
    expect(m.filas[0].resueltaEn).not.toBeNull();
    expect(m.guardados).toEqual([]);
    expect(await retenerCambioDeCorreo(T, { ...P, correo: 'otro@ejemplo.test' }, m.retener)).toBe('retenido');
  });

  it('si entre tanto alguien puso uno que funciona, no se toca ni se avisa', async () => {
    const m = mundo();
    expect(await reemplazarCorreoRebotado(T, P, { ...m.retener, registrar: async () => false, enmascarar: (c) => c })).toBe(false);
    expect(m.filas).toHaveLength(0);
    expect(m.auditoria).toEqual([]);
  });
});
