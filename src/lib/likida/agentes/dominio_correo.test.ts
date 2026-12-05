import { beforeEach, describe, expect, it, vi } from 'vitest';

const resolveMx = vi.fn();
const resolve4 = vi.fn();
vi.mock('node:dns/promises', () => ({ resolveMx: (d: string) => resolveMx(d), resolve4: (d: string) => resolve4(d) }));
import { dominioRecibeCorreo } from './dominio_correo';

const falla = (code: string) => Promise.reject(Object.assign(new Error(code), { code }));

describe('dominioRecibeCorreo', () => {
  beforeEach(() => { resolveMx.mockReset(); resolve4.mockReset(); });

  it('con MX, o sin MX pero con dirección, sí recibe', async () => {
    resolveMx.mockResolvedValueOnce([{ exchange: 'mx' }]);
    expect(await dominioRecibeCorreo('a@bien.mx')).toBe(true);
    resolveMx.mockReturnValueOnce(falla('ENODATA'));
    resolve4.mockResolvedValueOnce(['1.1.1.1']);
    expect(await dominioRecibeCorreo('a@solo-a.mx')).toBe(true);
  });

  it('solo un DNS que confirma que no existe lo descarta; un fallo de red no', async () => {
    resolveMx.mockReturnValueOnce(falla('ENOTFOUND'));
    resolve4.mockReturnValueOnce(falla('ENOTFOUND'));
    expect(await dominioRecibeCorreo('a@no-existe.mx')).toBe(false);
    resolveMx.mockReturnValueOnce(falla('ESERVFAIL'));
    expect(await dominioRecibeCorreo('a@dudoso.mx')).toBe(true);
    expect(await dominioRecibeCorreo('sin-arroba')).toBe(false);
  });
});
