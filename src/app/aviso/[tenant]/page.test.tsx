import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA OLA 1, #10 — /aviso/<flota> NO da 404 por un dato que le toca capturar
// a la empresa. 404 solo para «esa flota no existe» (y para un id sin forma de UUID).
// ═══════════════════════════════════════════════════════════════════════════

const d = vi.hoisted(() => ({ datos: null as unknown }));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND'); } }));
vi.mock('@/lib/likida/repo', () => ({ getDatosResponsable: async () => d.datos }));

process.env.LIKIDA_AVISO_SECRET = 'secreto-de-prueba-del-aviso';
import AvisoIntegral from './page';
import { firmarAvisoFlota } from '@/lib/likida/privacidad_liga';

const TENANT = '11111111-1111-4111-8111-111111111111';
const base = { urlAvisoIntegral: `https://app.likida.ai/aviso/${TENANT}`, contactoPrivacidad: null, gps: 'sin_conector' };
/** `k` omitido = la liga firmada de esa flota; `null` = sin firma. */
const render = async (tenant = TENANT, k: string | null = firmarAvisoFlota(tenant)) =>
  renderToStaticMarkup(await AvisoIntegral({ params: Promise.resolve({ tenant }), searchParams: Promise.resolve(k === null ? {} : { k }) }));

beforeEach(() => { d.datos = null; });

describe('/aviso/<flota>', () => {
  it('«id:<hex>» es la huella que el logger pone en lugar del UUID, no una liga: 404 sin tocar la base', async () => {
    d.datos = { ...base, razonSocial: 'X', nombreFlota: 'X', domicilio: 'Y' };
    await expect(render('id:c155f09940d2')).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('con los datos completos pinta la razón social y SIN el banner de pendientes de identidad', async () => {
    d.datos = { ...base, razonSocial: 'TRANSPORTES PÉREZ SA DE CV', nombreFlota: 'Pérez', domicilio: 'Calle 1, Mérida' };
    const html = await render();
    expect(html).toContain('TRANSPORTES PÉREZ SA DE CV');
    expect(html).not.toContain('Su razón social inscrita');
  });

  it('SIN razón social: renderiza (no 404), nombra a la flota por su nombre de alta y señala el dato como pendiente', async () => {
    d.datos = { ...base, razonSocial: '', nombreFlota: 'Transportes Pérez', domicilio: 'Calle 1, Mérida' };
    const html = await render();
    expect(html).toContain('Transportes Pérez');
    expect(html).toMatch(/razón social inscrita/);
    expect(html).toMatch(/Pendiente de capturar/);
    expect(html).toMatch(/PRIVACIDAD/);
  });

  it('sin razón social ni nombre de alta: «la empresa», jamás vacío', async () => {
    d.datos = { ...base, razonSocial: '', nombreFlota: null, domicilio: '' };
    const html = await render();
    expect(html).toContain('la empresa');
    expect(html).not.toMatch(/undefined|>null</);
  });

  it('una flota que NO existe sigue siendo 404 (y no distingue «a medias» de «inexistente»)', async () => {
    d.datos = null;
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('un id sin forma de UUID es 404 sin consultar la base', async () => {
    d.datos = { ...base, razonSocial: 'X', domicilio: 'Y' };
    await expect(render('no-es-uuid')).rejects.toThrow('NEXT_NOT_FOUND');
  });

  // C30 · H13-01 (auditoría 30-nov-2026): el id de una flota ya no basta para leer su razón social.
  // N4 (re-auditoría 1-dic-2026): la liga vieja SIN firma (ya enviada a operadores) explica que caducó, sin datos ni base.
  it('con el id pero SIN la firma de la liga: página de liga caducada, sin datos de la flota y sin consultar la base', async () => {
    let consultas = 0;
    d.datos = new Proxy({}, { get: () => { consultas += 1; return 'TRANSPORTES PÉREZ SA DE CV'; } });
    const html = await render(TENANT, null);
    expect(html).toContain('Esta liga ya no está vigente');
    expect(html).toContain('/privacidad');
    expect(html).not.toContain('TRANSPORTES PÉREZ');
    expect(html).not.toContain(TENANT);
    expect(consultas).toBe(0);
  });

  it('una liga caducada de una flota que NO existe se ve igual (no distingue «existe» de «no existe»)', async () => {
    d.datos = null;
    const otra = await render('33333333-3333-4333-8333-333333333333', null);
    d.datos = { ...base, razonSocial: 'X', nombreFlota: 'X', domicilio: 'Y' };
    expect(await render(TENANT, null)).toBe(otra);
  });

  it('con una firma de OTRA flota o alterada es 404', async () => {
    d.datos = { ...base, razonSocial: 'TRANSPORTES PÉREZ SA DE CV', nombreFlota: 'Pérez', domicilio: 'Calle 1, Mérida' };
    const otra = firmarAvisoFlota('22222222-2222-4222-8222-222222222222')!;
    await expect(render(TENANT, otra)).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(render(TENANT, `${firmarAvisoFlota(TENANT)}x`)).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
