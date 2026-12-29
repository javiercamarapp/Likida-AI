import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A85-LEG-02: el WhatsApp que confirma la cancelación omitía un dato que la propia constancia de la base (1035) sí declara conservado —el
// correo congelado como firma— y afirmaba «se quitó tu foto» aunque el archivo siguiera en Storage.

const d = vi.hoisted(() => ({
  rpc: vi.fn(), enviar: vi.fn(), quitarFoto: vi.fn(),
  solicitud: {} as Record<string, unknown>,
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({
  rpc: d.rpc,
  auth: { admin: { deleteUser: vi.fn(async () => ({ error: null })), updateUserById: vi.fn() } },
  storage: { from: () => ({ remove: d.quitarFoto }) },
  from: (tabla: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'update', 'delete', 'eq', 'neq', 'in', 'is', 'or', 'like', 'ilike', 'order', 'limit']) {
      b[m] = () => b;
    }
    b.maybeSingle = async () => ({ data: tabla === 'solicitud_arco' ? d.solicitud : null, error: null });
    b.then = (res: (v: unknown) => unknown) => res({ data: [], error: null });
    return b;
  },
}) }));
vi.mock('@/lib/meta/client', async (importar) => ({ ...await importar<typeof import('@/lib/meta/client')>(), enviarRespuestaArco: d.enviar }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { ejecutarCancelacionArco } from './repo';

beforeEach(() => {
  vi.clearAllMocks();
  d.solicitud = { titular_ref: '+52 999 000 0001', tipo: 'cancelacion', titular_user_id: null, operador_id: 'op-1' };
  d.rpc.mockResolvedValue({ data: { ok: true }, error: null });
  d.quitarFoto.mockResolvedValue({ error: null });
  d.enviar.mockResolvedValue({ ok: true });
});

describe('ejecutarCancelacionArco — lo que se le dice al titular de una cuenta', () => {
  beforeEach(() => { d.solicitud = { ...d.solicitud, titular_user_id: 'u-1', operador_id: null }; });

  it('declara los correos que se conservan como firma y el registro técnico, igual que la resolución de la base', async () => {
    await ejecutarCancelacionArco('t-1', 's-1');
    const texto = d.enviar.mock.calls[0][1] as string;
    expect(texto).toMatch(/y tu foto/);
    expect(texto).toMatch(/correo con el que firmaste o revisaste/);
    expect(texto).toMatch(/30 días/);
  });

  it('si el archivo de la foto no se borró, no afirma que se quitó', async () => {
    d.quitarFoto.mockResolvedValue({ error: { message: 'storage caído' } });
    await ejecutarCancelacionArco('t-1', 's-1');
    const texto = d.enviar.mock.calls[0][1] as string;
    expect(texto).not.toMatch(/teléfono y tu foto/);
    expect(texto).toMatch(/foto de perfil todavía no se pudo borrar/);
  });

  it('al operador también se le dice qué pasa con el registro técnico de sus mensajes', async () => {
    d.solicitud = { ...d.solicitud, titular_user_id: null, operador_id: 'op-1' };
    await ejecutarCancelacionArco('t-1', 's-1');
    expect(d.enviar.mock.calls[0][1]).toMatch(/registro técnico de los mensajes que mandaste se borra solo a los 30 días/);
  });
});

describe('la pantalla ARCO dice todo lo que la cancelación no pudo hacer', () => {
  it('cada `error…` que devuelve ejecutarCancelacionArco se muestra en /dashboard/arco', () => {
    const firma = /export async function ejecutarCancelacionArco\([\s\S]*?\): Promise<\{([^}]*)\}>/.exec(readFileSync('src/lib/likida/repo.ts', 'utf8'))?.[1] ?? '';
    const errores = [...firma.matchAll(/\b(error\w+)\?:/g)].map((m) => m[1]);
    expect(errores.length).toBeGreaterThan(4);
    const pagina = readFileSync('src/app/dashboard/arco/page.tsx', 'utf8');
    expect(errores.filter((e) => !pagina.includes(`{ ${e}: r.${e} }`) && !pagina.includes(`r.${e} ?`))).toEqual([]);
  });
});
