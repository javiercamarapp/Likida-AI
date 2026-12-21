import { describe, it, expect, vi } from 'vitest';

const redirect = vi.hoisted(() => vi.fn((destino: string) => { throw new Error(`REDIRECT ${destino}`); }));
vi.mock('next/navigation', () => ({ redirect }));

import PaginaMapa from './page';

describe('/dashboard/mapa (fusionado con En vivo)', () => {
  it('redirige a En vivo conservando tenant y rol', async () => {
    await expect(PaginaMapa({ searchParams: Promise.resolve({ tenant: 't-1', rol: 'encargado' }) })).rejects.toThrow('REDIRECT /dashboard/viajes-en-vivo?tenant=t-1&rol=encargado');
  });
  it('sin parámetros redirige a En vivo a secas', async () => {
    await expect(PaginaMapa({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT /dashboard/viajes-en-vivo');
  });
});
