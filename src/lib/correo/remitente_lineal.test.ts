import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: vi.fn() }));
vi.mock('@/lib/likida/agentes/enviador', () => ({ suprimirCorreo: vi.fn() }));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { contenidoEntreAngulos, direccionDeEncabezado, direccionDeRemitente } from './remitente';
import { esRespuestaACampana, extraerCorreo } from './respuesta_campana';
import { planDeRespuesta, verificarRemitenteDeRespuesta } from './respuesta_campana_remitente';

// ═══════════════════════════════════════════════════════════════════════════
// N-1 (escaneo de seguridad, 2-dic-2026): `From`, `To` y `Cc` los escribe quien manda el correo y la ruta de entrada no los acota
// (solo el cuerpo entero, 256 KB). `direccionDeEncabezado` tenía tres expresiones que, con un delimitador SIN cerrar, reintentaban
// hasta el final desde cada comilla, paréntesis o letra: 96 KB de `"x\"` repetido tardaban ~3 s POR LLAMADA, y la ruta la corre dos veces
// con el `From` y una por cada `to`/`cc`. Lo mismo hacía `/<([^>]+)>/` en los buzones por token (se prueba en sus propias pruebas).
//
// Aquí: (1) tiempo con 96 KB hostiles, (2) la misma respuesta que la versión anterior en los formatos de verdad y en 60 000
// cadenas al azar (la versión anterior va copiada abajo, tal cual, como referencia), (3) lo que hace la ruta con ellos.
// ═══════════════════════════════════════════════════════════════════════════

// ── La versión ANTERIOR, tal cual: solo sirve de referencia (es cuadrática: nunca se llama con más de unos miles de caracteres) ──
const RE_DIRECCION_ANTERIOR = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
function direccionDeEncabezadoAnterior(encabezado: string | null | undefined): string | null {
  const limpio = (encabezado ?? '').replace(/"(?:[^"\\]|\\.)*"/g, ' ').replace(/\((?:[^()\\]|\\.)*\)/g, ' ');
  const angulo = /<([^<>]*)>/.exec(limpio);
  if (angulo) { const m = RE_DIRECCION_ANTERIOR.exec(angulo[1]); return m ? m[0].toLowerCase() : null; }
  const m = RE_DIRECCION_ANTERIOR.exec(limpio);
  return m ? m[0].toLowerCase() : null;
}
const entreAngulosAnterior = (t: string): string | null => /<([^>]+)>/.exec(t)?.[1] ?? null;

const ms = (f: () => unknown): number => { const t0 = performance.now(); f(); return performance.now() - t0; };
const repetir = (unidad: string, n: number): string => unidad.repeat(Math.ceil(n / unidad.length)).slice(0, n);
const MAX_MS = 200;
const GRANDE = 96_000;

const HOSTILES: Record<string, (n: number) => string> = {
  'comilla sin cerrar y x\\" repetido (la de R3-2)': (n) => '"' + repetir('x\\"', n),
  'paréntesis sin cerrar y x\\( repetido': (n) => '(' + repetir('x\\(', n),
  'letras sin arroba': (n) => repetir('a', n),
  'tramo local larguísimo y «@b»': (n) => repetir('a', n) + '@b',
  'dominio de puntos': (n) => 'x@' + repetir('a.', n),
  '«<» sin cerrar y letras': (n) => '<' + repetir('a', n),
  'arrobas repetidas': (n) => repetir('a@', n),
  '«<» repetido': (n) => repetir('<', n),
  '«<a@» repetido y «>» al final': (n) => repetir('<a@', n) + '>',
  'comillas sueltas': (n) => repetir('"', n),
  'paréntesis sueltos': (n) => repetir('(', n),
  'dirección válida repetida con comas': (n) => repetir('a@b.mx, ', n),
};

describe('N-1: direccionDeEncabezado ya no es cuadrática', () => {
  it.each(Object.keys(HOSTILES))('96 KB de «%s» tardan menos de 200 ms', (nombre) => {
    const hostil = HOSTILES[nombre](GRANDE);
    expect(hostil.length).toBeGreaterThanOrEqual(GRANDE);
    expect(ms(() => direccionDeEncabezado(hostil))).toBeLessThan(MAX_MS);
  });

  it('con las mismas familias a 3 000 caracteres da exactamente lo que daba la versión anterior', () => {
    for (const [nombre, generar] of Object.entries(HOSTILES)) {
      const s = generar(3_000);
      expect(direccionDeEncabezado(s), nombre).toBe(direccionDeEncabezadoAnterior(s));
    }
  });
});

describe('N-1: los formatos de verdad dan lo mismo que antes', () => {
  const FORMATOS: Array<[string, string | null]> = [
    ['a@b.mx', 'a@b.mx'],
    ['<a@b.mx>', 'a@b.mx'],
    ['Nombre <A@B.MX>', 'a@b.mx'],
    ['  Nombre Apellido <ana.perez+demo@transportes-gal.com.mx>  ', 'ana.perez+demo@transportes-gal.com.mx'],
    // nombre visible entre comillas con comillas escapadas adentro (y con una coma)
    ['"Pérez \\"El Jefe\\", García" <a@b.mx>', 'a@b.mx'],
    ['"compras@cliente.test" <x@evil.test>', 'x@evil.test'],
    ['compras@cliente.test (jefe) <X@Evil.test>', 'x@evil.test'],
    ['"abc\\"def" a@b.mx', 'a@b.mx'],
    // una lista: se queda con la primera
    ['a@b.mx, c@d.mx', 'a@b.mx'],
    ['Ana <a@b.mx>, Beto <c@d.mx>', 'a@b.mx'],
    ['avisos@mail.likida.ai', 'avisos@mail.likida.ai'],
    // sin dirección o con el nombre visible como único portador
    ['"a@b.mx"', null],
    ['(a@b.mx)', null],
    ['sin direccion', null],
    ['', null],
    ['<>', null],
    // comilla sin cerrar: no se quita nada (igual que antes)
    ['"sin cerrar a@b.mx', 'a@b.mx'],
    ['(sin cerrar a@b.mx', 'a@b.mx'],
    // el paréntesis anidado no se cierra con el de afuera (igual que antes)
    ['(uno (dos) tres) a@b.mx', 'a@b.mx'],
    ['(a@b.mx (dos) <c@d.mx>', 'c@d.mx'],
  ];
  it.each(FORMATOS)('%j → %j', (entrada, esperado) => {
    expect(direccionDeEncabezado(entrada)).toBe(esperado);
    expect(direccionDeEncabezado(entrada)).toBe(direccionDeEncabezadoAnterior(entrada));
  });

  it('nulo e indefinido dan null', () => {
    expect(direccionDeEncabezado(null)).toBeNull();
    expect(direccionDeEncabezado(undefined)).toBeNull();
  });
});

// Generador pseudoaleatorio con semilla (mulberry32): la misma tanda en cada corrida, y si alguna vez falla se imprime la cadena.
function aleatorio(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Piezas que tocan todos los bordes: delimitadores, escapes, saltos de línea que `.` no cruza, la K de Kelvin y la «ſ» (que con
// la bandera `i` sin `u` NO son letras), un par sustituto, direcciones completas y a medias.
const PIEZAS = [
  '"', '\\', '(', ')', '<', '>', '@', '.', '-', '_', '%', '+', 'a', 'b', 'z', 'A', 'Z', '0', '9', ' ', ',', '\n', '\r',
  ' ', ' ', 'é', 'K', 'ſ', '😀', 'a@b.mx', 'x@y.com', '.mx', 'ab', '@b.', '\\"', '\\(', '\\\\', '"a@b.mx"', '<c@d.mx>',
];
function cadenaAlAzar(rnd: () => number): string {
  const n = Math.floor(rnd() * 26);
  let s = '';
  for (let i = 0; i < n; i++) s += PIEZAS[Math.floor(rnd() * PIEZAS.length)];
  return s;
}

describe('N-1: comparación con la versión anterior sobre cadenas al azar', () => {
  it('60 000 cadenas con delimitadores, escapes y direcciones dan el mismo resultado', () => {
    const rnd = aleatorio(0xa4b01);
    const distintas: string[] = [];
    for (let i = 0; i < 60_000; i++) {
      const s = cadenaAlAzar(rnd);
      if (direccionDeEncabezado(s) !== direccionDeEncabezadoAnterior(s)) distintas.push(JSON.stringify(s));
    }
    expect(distintas.slice(0, 5)).toEqual([]);
  });

  it('contenidoEntreAngulos da lo mismo que /<([^>]+)>/ en 60 000 cadenas al azar', () => {
    const rnd = aleatorio(0xa4b02);
    const distintas: string[] = [];
    for (let i = 0; i < 60_000; i++) {
      const s = cadenaAlAzar(rnd);
      if (contenidoEntreAngulos(s) !== entreAngulosAnterior(s)) distintas.push(JSON.stringify(s));
    }
    expect(distintas.slice(0, 5)).toEqual([]);
  });
});

describe('N-1: contenidoEntreAngulos (el ayudante de los buzones por token)', () => {
  it('lo de entre «<» y «>», con otros «<» adentro, y null si no hay', () => {
    expect(contenidoEntreAngulos('Nombre <a@b.mx>')).toBe('a@b.mx');
    expect(contenidoEntreAngulos('x <<a@b.mx>')).toBe('<a@b.mx');
    expect(contenidoEntreAngulos('<>')).toBeNull();
    expect(contenidoEntreAngulos('<><a>')).toBe('a');
    expect(contenidoEntreAngulos('sin ángulos')).toBeNull();
    expect(contenidoEntreAngulos('<sin cerrar')).toBeNull();
  });
  it.each(['«<» repetido', '«<» sin cerrar y letras', '«<a@» repetido y «>» al final'])('96 KB de «%s» tardan menos de 200 ms', (nombre) => {
    const hostil = HOSTILES[nombre](GRANDE);
    expect(ms(() => contenidoEntreAngulos(hostil))).toBeLessThan(MAX_MS);
  });
  it('96 KB de «<» seguidos de un «>» dan todo lo de en medio', () => {
    const r = contenidoEntreAngulos(repetir('<', GRANDE) + '>');
    expect(r).toHaveLength(GRANDE - 1);
  });
});

describe('N-1: direccionDeRemitente y remitenteReconocido ya eran lineales (auditoría): se fija', () => {
  it.each(Object.keys(HOSTILES))('96 KB de «%s» tardan menos de 200 ms', (nombre) => {
    const hostil = HOSTILES[nombre](GRANDE);
    expect(ms(() => direccionDeRemitente(hostil))).toBeLessThan(MAX_MS);
  });
});

describe('N-1: lo que hace la ruta de la campaña con un encabezado hostil', () => {
  const BUZON = 'avisos@mail.likida.ai';

  it('esRespuestaACampana con tres «to» hostiles de 96 KB: rápido y NO es respuesta de campaña', () => {
    const a = HOSTILES['comilla sin cerrar y x\\" repetido (la de R3-2)'](GRANDE);
    const b = HOSTILES['letras sin arroba'](GRANDE);
    const c = HOSTILES['dominio de puntos'](GRANDE);
    let r = true;
    expect(ms(() => { r = esRespuestaACampana([a, b, c], BUZON); })).toBeLessThan(MAX_MS);
    expect(r).toBe(false);
  });

  it('el «to» hostil no tapa al buzón de campaña que va a su lado, y al revés', () => {
    expect(esRespuestaACampana([HOSTILES['letras sin arroba'](GRANDE), `Avisos <${BUZON}>`], BUZON)).toBe(true);
    expect(esRespuestaACampana(['Ana <ana@x.mx>', BUZON], BUZON)).toBe(true);
    expect(esRespuestaACampana(['Ana <ana@x.mx>'], BUZON)).toBe(false);
  });

  it('extraerCorreo con 96 KB hostiles: rápido y sin dirección', () => {
    const hostil = HOSTILES['paréntesis sin cerrar y x\\( repetido'](GRANDE);
    let r: string | null = 'x';
    expect(ms(() => { r = extraerCorreo(hostil); })).toBeLessThan(MAX_MS);
    expect(r).toBeNull();
  });

  it('un «From» hostil con dmarc «pass» NO se verifica (falla cerrado) y la BAJA queda en revisión, rápido', () => {
    const from = HOSTILES['comilla sin cerrar y x\\" repetido (la de R3-2)'](GRANDE);
    let v: ReturnType<typeof verificarRemitenteDeRespuesta> | undefined;
    expect(ms(() => { v = verificarRemitenteDeRespuesta({ from, authentication: { dmarc: 'pass' } }); })).toBeLessThan(MAX_MS);
    expect(v).toEqual({ verificado: false, motivo: 'sin_informacion' });
    let plan: ReturnType<typeof planDeRespuesta> | undefined;
    expect(ms(() => { plan = planDeRespuesta({ from, subject: 'BAJA', authentication: { dmarc: 'pass' } }); })).toBeLessThan(MAX_MS);
    expect(plan?.revisionManual).toBe(true);
    expect(plan?.opciones).toEqual({ bajaSinVerificar: true, verificacion: 'rechazado' });
  });
});
