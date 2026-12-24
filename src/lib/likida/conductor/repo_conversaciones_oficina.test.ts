import { beforeEach, describe, expect, it, vi } from 'vitest';

// 1044: lo que se lee de la bandeja durable (sin `tenant_id`) no cruza flotas, y sin la migración nada se rompe.
type R = { data: unknown; error: { code?: string; message: string } | null };
const respuestas: Record<string, R> = {};
vi.mock('@/lib/supabase/admin', () => {
  const cadena = (tabla: string): unknown => new Proxy({}, {
    get: (_o, k) => k === 'then' ? (ok: (r: R) => unknown, mal: (e: unknown) => unknown) => Promise.resolve(respuestas[tabla] ?? { data: [], error: null }).then(ok, mal) : () => cadena(tabla),
  });
  return { supabaseAdmin: () => ({ from: cadena, rpc: cadena }) };
});
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { encolarMensajeOficina, hayPersonaAtendiendo, leerEntrantesDelOperador, leerInterruptorOficina, leerMensajesOficina } from './repo_conversaciones';

const NO_EXISTE = { data: null, error: { code: 'PGRST205', message: 'no existe' } };
const CAIDA = { data: null, error: { code: '57014', message: 'timeout' } };
const evento = (id: string, texto: string, flota: string | null) => ({ id, recibido_en: '2026-12-20T17:00:00.000Z', tipo: 'text', texto, flota, hora: 1_797_786_000_000 });
beforeEach(() => { for (const k of Object.keys(respuestas)) delete respuestas[k]; });

describe('leerEntrantesDelOperador', () => {
  const leer = () => leerEntrantesDelOperador('t1', '525500000441', '2026-12-20T10:00:00.000Z');
  it('los de la línea de otra flota nunca se ven; los de plataforma, solo si el teléfono no es de otra flota', async () => {
    respuestas.wa_evento_pendiente = { data: [evento('a', 'mío', 't1'), evento('b', 'ajeno', 't2'), evento('c', 'plataforma', null)], error: null };
    expect((await leer())?.map((m) => m.id)).toEqual(['a', 'c']);
    for (const tabla of ['operador', 'app_user', 'vigia_contacto']) {
      respuestas[tabla] = { data: [{ id: 'x9' }], error: null };
      expect((await leer())?.map((m) => m.id), tabla).toEqual(['a']);
      delete respuestas[tabla];
    }
  });
  it('un dato de seguridad se marca y su texto no sale del servidor', async () => {
    respuestas.wa_evento_pendiente = { data: [evento('a', 'mi clave de amago es 1234', 't1')], error: null };
    expect(await leer()).toMatchObject([{ reservado: true, texto: null }]);
  });
  it('si no se pudo saber de quién es el teléfono, no enseña nada y lo dice', async () => {
    respuestas.operador = CAIDA;
    expect(await leer()).toBeNull();
  });
});

describe('sin la migración 1044 todo sigue como hoy', () => {
  beforeEach(() => { respuestas.conductor_mensaje_oficina = NO_EXISTE; respuestas.conductor_oficina_config = NO_EXISTE; });
  it('hilo sin mensajes, interruptor no disponible y el agente no se frena', async () => {
    expect(await leerMensajesOficina('t1', 'v1')).toEqual([]);
    expect(await leerInterruptorOficina('t1')).toBe('no_disponible');
    expect(await hayPersonaAtendiendo('t1', '525500000441')).toBe(false);
  });
});

describe('con la base caída', () => {
  beforeEach(() => { respuestas.conductor_mensaje_oficina = CAIDA; respuestas.conductor_oficina_config = CAIDA; respuestas.encolar_mensaje_oficina = CAIDA; });
  it('el hilo dice que no pudo leer y las compuertas lanzan (quien llama no envía)', async () => {
    expect(await leerMensajesOficina('t1', 'v1')).toBeNull();
    await expect(leerInterruptorOficina('t1')).rejects.toThrow();
    await expect(hayPersonaAtendiendo('t1', '525500000441')).rejects.toThrow();
    await expect(encolarMensajeOficina({ tenantId: 't1', viajeId: 'v', autorId: 'u', texto: 'x', llave: 'k', payload: {}, venceEn: new Date() })).rejects.toThrow();
  });
});
