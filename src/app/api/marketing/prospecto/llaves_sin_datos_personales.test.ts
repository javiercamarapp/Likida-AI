import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// R3-8 (escaneo de seguridad, 2-dic-2026), a nivel de RUTA: lo que `POST /api/marketing/prospecto` le manda al limitador (y de ahí
// a Upstash) no lleva el correo ni el teléfono del visitante. Se corre la ruta REAL con el `rateLimit` doblado para ANOTAR cada
// llave que se cobra o se consulta; el tope por contacto se sigue cumpliendo con dos formas de escribir el mismo teléfono.
// ═══════════════════════════════════════════════════════════════════════════

const contadores = new Map<string, number>();
// Cada petición sale de una IP distinta: lo que se prueba es el tope POR CONTACTO, no el de la IP (5 por 10 min, 10 por día).
let ipActual = '203.0.113.7';
let nIp = 0;
const nuevaIp = (): void => { ipActual = `198.51.100.${++nIp}`; };
/** TODA llave que la ruta le pidió al limitador, en orden (cobrada o consultada). */
const llaves: string[] = [];
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (key: string, limit: number) => {
    llaves.push(key);
    const n = (contadores.get(key) ?? 0) + 1;
    contadores.set(key, n);
    return n <= limit;
  },
  cubetaActual: async (key: string) => { llaves.push(key); return contadores.get(key) ?? 0; },
  limiteAgotado: async (key: string, limit: number) => { llaves.push(key); return (contadores.get(key) ?? 0) >= limit; },
  clientIp: () => ipActual,
  bodyExcede: () => false,
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: async () => true }));

const creados: unknown[] = [];
const revisiones: unknown[] = [];
vi.mock('@/lib/likida/vendedores', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/likida/vendedores')>();
  return { ...real, crearProspecto: async (p: unknown, _f: unknown, _a: unknown, revision?: unknown) => { creados.push(p); revisiones.push(revision ?? null); return `prospecto-${creados.length}`; } };
});
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: () => ({ insert: async () => ({ error: null }) }) }),
}));

const { POST } = await import('./route');

const pedir = (cuerpo: unknown): Request => new Request('https://x/api/marketing/prospecto', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
});
const CIFRAS = { litrosDieselMes: 10000, gastoDieselMesMxn: null, gastoCasetasMesMxn: 116000, unidades: 35 };
const CORREO = 'Ana.Torres@Prueba-Transportes.mx';
const TELEFONO = '+52 999 370 0779';

beforeEach(() => { contadores.clear(); llaves.length = 0; creados.length = 0; revisiones.length = 0; nIp = 0; ipActual = '203.0.113.7'; });

describe('R3-8: las llaves de Redis de la calculadora no llevan datos personales', () => {
  it('con correo y teléfono, ninguna llave contiene el correo, su parte local, su dominio ni los dígitos del teléfono', async () => {
    const r = await POST(pedir({ nombre: 'Ana Torres', empresa: 'Transportes Prueba', correo: CORREO, telefono: TELEFONO, sitioWeb: '', cifras: CIFRAS }));
    expect(r.status).toBe(200);
    expect(creados, 'la captura sí se hizo').toHaveLength(1);

    const llavesDeContacto = llaves.filter((l) => l.startsWith('marketing-prospecto:correo:') || l.startsWith('marketing-prospecto:tel:'));
    expect(llavesDeContacto, 'se cobró el tope por correo y el tope por teléfono').toHaveLength(2);
    for (const llave of llavesDeContacto) expect(llave).toMatch(/^marketing-prospecto:(?:correo|tel):[0-9a-f]{32}$/);

    // Todas las llaves (la de la IP, el cupo global y el de avisos incluidas): ni rastro del visitante. «ana» solo se mira en las de
    // contacto, porque otras llaves fijas de la ruta ya la llevan dentro de otra palabra («ventana»).
    const todas = llaves.join('\n').toLowerCase();
    for (const rastro of ['torres', 'prueba-transportes', 'prueba', '@', '9993700779', '3700779', '999 370']) {
      expect(todas, `la llave a Redis lleva «${rastro}»`).not.toContain(rastro);
    }
    for (const llave of llavesDeContacto) expect(llave.toLowerCase(), 'la parte local del correo').not.toContain('ana');
  });

  it('solo con teléfono (sin correo) tampoco: la llave es la huella y nada más', async () => {
    const r = await POST(pedir({ nombre: 'Ana', empresa: 'Transportes Prueba', correo: '', telefono: '(999) 370-0779', sitioWeb: '', cifras: CIFRAS }));
    expect(r.status).toBe(200);
    const tel = llaves.filter((l) => l.startsWith('marketing-prospecto:tel:'));
    expect(tel).toHaveLength(1);
    expect(tel[0]).toMatch(/^marketing-prospecto:tel:[0-9a-f]{32}$/);
    expect(llaves.join('\n')).not.toContain('9993700779');
  });

  it('el tope por contacto SIGUE funcionando: el mismo teléfono escrito de dos formas gasta UNA sola cubeta (5 al día)', async () => {
    const formas = ['+52 999 370 0779', '999 370 0779', '(999) 370-0779', '52 999 370 0779', '9993700779'];
    for (let i = 0; i < 8; i++) {
      // Distinta empresa y distinto correo cada vez: lo único en común es el teléfono, en formas distintas de escribirse.
      nuevaIp();
      const r = await POST(pedir({ nombre: 'Ana', empresa: `Empresa ${i}`, correo: `ana${i}@prueba${i}.mx`, telefono: formas[i % formas.length], sitioWeb: '', cifras: CIFRAS }));
      expect(r.status, `envío #${i}`).toBe(200);
    }
    // F81: del sexto envío en adelante se guarda por revisar, no se descarta.
    expect(creados).toHaveLength(8);
    expect(revisiones).toEqual([null, null, null, null, null, 'repetido', 'repetido', 'repetido']);
    const llavesTel = new Set(llaves.filter((l) => l.startsWith('marketing-prospecto:tel:')));
    expect(llavesTel.size, 'las cinco formas del mismo teléfono comparten UNA llave').toBe(1);
  });

  it('el mismo correo con mayúsculas y espacios también cuenta contra UNA sola cubeta', async () => {
    const formas = ['ana@prueba.mx', 'ANA@PRUEBA.MX', ' Ana@Prueba.Mx '];
    for (let i = 0; i < 6; i++) {
      nuevaIp();
      const r = await POST(pedir({ nombre: 'Ana', empresa: `Empresa ${i}`, correo: formas[i % 3], telefono: '', sitioWeb: '', cifras: CIFRAS }));
      expect(r.status).toBe(200);
    }
    expect(revisiones).toEqual([null, null, null, null, null, 'repetido']);
    expect(new Set(llaves.filter((l) => l.startsWith('marketing-prospecto:correo:'))).size).toBe(1);
  });

  it('contactos distintos NO comparten cubeta: otro teléfono y otro correo capturan normal', async () => {
    for (let i = 0; i < 5; i++) { nuevaIp(); await POST(pedir({ nombre: 'Ana', empresa: `Empresa ${i}`, correo: 'ana@prueba.mx', telefono: '9993700779', sitioWeb: '', cifras: CIFRAS })); }
    const antes = creados.length;
    nuevaIp();
    await POST(pedir({ nombre: 'Luis', empresa: 'Otra', correo: 'luis@otra.mx', telefono: '9991112233', sitioWeb: '', cifras: CIFRAS }));
    expect(creados.length).toBe(antes + 1);
  });
});
