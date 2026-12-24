import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
import type { Acceso } from '@/lib/likida/portal_proveedor/repo';
import { SeccionPortal } from './seccion_portal';

const nada = async () => null;
const ahora = new Date('2026-12-24T12:00:00Z');
const acceso = (x: Partial<Acceso>): Acceso => ({
  id: 'a', tenantId: 't', rfc: 'AAA010101AAA', nombre: null, correo: 'uno@x.mx', idioma: 'es', creadoEn: '2026-12-20T12:00:00Z', invitacionExpiraEn: '2026-12-27T12:00:00Z',
  invitacionEnviadaEn: '2026-12-20T12:00:00Z', activadoEn: null, ultimoAccesoEn: null, ...x,
});
const pintar = (accesos: Parameters<typeof SeccionPortal>[0]['accesos']) =>
  renderToStaticMarkup(<SeccionPortal accesos={accesos} ahora={ahora} acciones={{ invitar: nada, reenviar: nada, revocar: nada }} />);

describe('SeccionPortal', () => {
  it('distingue activo, invitado, vencida y correo que no salió', () => {
    const html = pintar([
      acceso({ id: '1', activadoEn: '2026-12-21T12:00:00Z', ultimoAccesoEn: '2026-12-22T18:00:00Z' }), acceso({ id: '2' }),
      acceso({ id: '3', invitacionExpiraEn: '2026-12-23T12:00:00Z' }), acceso({ id: '4', invitacionEnviadaEn: null }),
    ]);
    for (const t of ['Activo', 'Invitado', 'Invitación vencida', 'El correo no salió', 'Nunca', 'Revocar', 'Reenviar']) expect(html).toContain(t);
  });
  it('sin la 1045 o con la lectura caída no ofrece invitar', () => {
    expect(pintar('sin_migrar')).toContain('aún no está disponible');
    expect(pintar(null)).toContain('No se pudo leer');
    for (const a of ['sin_migrar', null] as const) expect(pintar(a)).not.toContain('name="rfc"');
    expect(pintar([])).toContain('name="rfc"');
  });
});
