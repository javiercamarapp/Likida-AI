import { describe, it, expect, vi, afterEach } from 'vitest';
import { correoEmisorDeFlota, correoEmisorEnFormaValida, esDireccionDeLikida, nombreRemitenteSeguro, REMITENTE_DE_SISTEMA } from './remitente_flota_correo';
import { REMITENTE_LOTE_RH } from './entrega_correo';
import { remitenteCompletoValido } from '@/lib/correo/enviar';

// F27 (escaneo de seguridad del 2-dic-2026): lo que una flota puede elegir del remitente de su correo. Todo sintético.

afterEach(() => { vi.unstubAllEnvs(); });

describe('F27 · el remitente del sistema es el de siempre', () => {
  it('es ventas@likida.ai y el lote de RH lo sigue exportando con el mismo valor', () => {
    expect(REMITENTE_DE_SISTEMA).toBe('ventas@likida.ai');
    expect(REMITENTE_LOTE_RH).toBe(REMITENTE_DE_SISTEMA);
  });
});

describe('F27 · esDireccionDeLikida', () => {
  it.each([
    'ceo@likida.ai', 'seguridad@likida.ai', 'ventas@likida.ai', 'VENTAS@LIKIDA.AI', ' soporte@likida.ai ', 'cualquiera+etiqueta@likida.ai',
    'x@mail.likida.ai', 'x@a.b.likida.ai',
  ])('con el dominio de envío mail.likida.ai: %s es de Likida', (correo) => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    expect(esDireccionDeLikida(correo)).toBe(true);
  });

  it.each([
    'envios@flota.ejemplo.test', 'nomina@flota-piloto.test', 'x@evil-likida.ai', 'x@likida.ai.evil.test', 'x@notlikida.ai', 'x@likida.com',
    'sin-arroba', '', '   ', 'dos@@likida.ai', 'Nombre <ceo@likida.ai>',
  ])('%s NO es de Likida', (correo) => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    expect(esDireccionDeLikida(correo)).toBe(false);
  });

  it('sin RESEND_EMAIL_DOMAIN (desarrollo, pruebas) el dominio del remitente del sistema sigue contando como de Likida', () => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', '');
    expect(esDireccionDeLikida('ceo@likida.ai')).toBe(true);
    expect(esDireccionDeLikida('envios@flota.ejemplo.test')).toBe(false);
  });

  it('el dominio DEDICADO de los desgloses y sus subdominios también cuentan como de Likida', () => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    vi.stubEnv('RESEND_EMAIL_DOMAIN_LIQUIDACIONES', 'desgloses.envio-sintetico.test');
    expect(esDireccionDeLikida('nomina@desgloses.envio-sintetico.test')).toBe(true);
    expect(esDireccionDeLikida('nomina@a.desgloses.envio-sintetico.test')).toBe(true);
    expect(esDireccionDeLikida('nomina@envio-sintetico.test')).toBe(false);
  });
});

describe('F27 · la regla de «es de Likida» cubre TODO lo que el envío real honraría como remitente', () => {
  const DIRECCIONES = [
    'ceo@likida.ai', 'ventas@likida.ai', 'x@mail.likida.ai', 'x@a.mail.likida.ai', 'x@a.b.likida.ai', 'x@evil-likida.ai', 'x@likida.com',
    'envios@flota.ejemplo.test', 'x@envio-sintetico.test', 'x@desgloses.envio-sintetico.test', 'x@ai', 'x@mail.ai', 'x@MAIL.likida.AI',
  ];
  it.each(['mail.likida.ai', 'likida.ai', 'avisos.envio-sintetico.test', 'envio-sintetico.test', ''])(
    'con RESEND_EMAIL_DOMAIN=%j: si enviarCorreo honra la dirección como remitente, esDireccionDeLikida la reconoce', (dominio) => {
      vi.stubEnv('RESEND_EMAIL_DOMAIN', dominio);
      for (const d of DIRECCIONES) {
        if (remitenteCompletoValido(d) !== null) expect(esDireccionDeLikida(d), `${d} con ${dominio || '(vacío)'}`).toBe(true);
      }
    },
  );
});

describe('F27 · correoEmisorDeFlota', () => {
  it('sin correo configurado ⇒ null (el llamador usa el remitente del sistema)', () => {
    for (const v of [null, undefined, '', '   ']) expect(correoEmisorDeFlota(v)).toBeNull();
  });

  it('una dirección del dominio de Likida se sustituye por el remitente del sistema, la elija quien la elija', () => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    for (const v of ['ceo@likida.ai', 'seguridad@likida.ai', 'x@mail.likida.ai', 'CEO@LIKIDA.AI']) expect(correoEmisorDeFlota(v)).toBe(REMITENTE_DE_SISTEMA);
  });

  it('el propio remitente del sistema y las direcciones de la flota quedan como estaban (sin espacios)', () => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    expect(correoEmisorDeFlota('ventas@likida.ai')).toBe('ventas@likida.ai');
    expect(correoEmisorDeFlota('  envios@flota.ejemplo.test ')).toBe('envios@flota.ejemplo.test');
  });
});

describe('F27 · nombreRemitenteSeguro', () => {
  it.each([
    ['Nómina Prueba', 'Nómina Prueba'],
    ['Flota Piloto', 'Flota Piloto'],
    ['Transportes Pérez, S.A. de C.V.', 'Transportes Pérez, S.A. de C.V.'],
    ['  Flota   Sintética  ', 'Flota Sintética'],
    ['Ñandú & Hijos #1', 'Ñandú & Hijos #1'],
  ])('un nombre legítimo pasa: %s', (entrada, salida) => {
    expect(nombreRemitenteSeguro(entrada)).toBe(salida);
  });

  it('quita control, saltos de línea, comillas, <> y diagonal inversa (inyección de cabeceras) y corta a 60', () => {
    expect(nombreRemitenteSeguro('Flota\r\nBcc: x\u0000')).toBe('Flota Bcc: x');
    expect(nombreRemitenteSeguro('Flota "Norte" <x>\\')).toBe('Flota Norte x');
    expect(nombreRemitenteSeguro('a'.repeat(100))).toBe('a'.repeat(60));
  });

  it('quita los caracteres de formato y de dirección de escritura (cero-ancho, RLO) en vez de dejarlos colarse', () => {
    expect(nombreRemitenteSeguro('Nómina‮ Prueba')).toBe('Nómina Prueba');
    expect(nombreRemitenteSeguro('Flota​Norte')).toBe('Flota Norte');
  });

  it.each([null, undefined, '', '   ', '<>', '​‮'])('sin nombre utilizable (%j) ⇒ undefined', (n) => {
    expect(nombreRemitenteSeguro(n)).toBeUndefined();
  });

  it.each([
    'Likida', 'Likida Seguridad', 'LIKIDA', 'Líkida', 'L1k!da', 'l.i.k.i.d.a', 'Li​kida', 'Soporte Likida', 'Equipo likida.ai',
    'Seguridad de L1KIDA',
  ])('la marca «Likida» (aun disfrazada) no se usa como nombre: %s', (n) => {
    expect(nombreRemitenteSeguro(n)).toBeUndefined();
  });

  it.each([
    'ceo@likida.ai', 'seguridad@flota.test', 'Soporte (ayuda@banco.test)', 'https://evil.test', 'ingresa a www.evil.test',
  ])('una dirección de correo o una liga dentro del nombre no se usa: %s', (n) => {
    expect(nombreRemitenteSeguro(n)).toBeUndefined();
  });

  it.each(['Пaypal Seguridad', 'Ηοmе Banco', '银行 Seguridad'])('letras de otra escritura (homoglifos) no se usan: %s', (n) => {
    expect(nombreRemitenteSeguro(n)).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// R4-T7: LISTA BLANCA del correo emisor. La lista negra sobre el texto crudo no reconocía el mismo dominio escrito de otra manera, y la copia a
// la oficina y el aviso de la corrida (que salen AL correo emisor) llegaban a un buzón de Likida.
// ═══════════════════════════════════════════════════════════════════════════

/** El dominio de Likida escrito de otra manera: punto final (FQDN), ancho completo, carácter de ancho cero (dentro o al final). */
const EVASIONES_DE_LIKIDA = [
  'seguridad@likida.ai.', 'seguridad@likida.ai..', 'seguridad@mail.likida.ai.', 'seguridad@LIKIDA.AI.', 'seguridad@ｌｉｋｉｄａ.ai',
  'seguridad@likida.ai\u200b', 'seguridad@li\u200bkida.ai', 'seguridad@likida.ai\u2060', 'seguridad@likida.ai\ufeff', 'seguridad@li\u212Aida.ai',
];
/** Otras formas que el envío real NO honra como remitente (no son ASCII estricto), de un dominio que no es de Likida. */
const FORMAS_NO_ESTRICTAS = [
  'nómina@flota.ejemplo.test', 'envios@flota.ejemplo.test.', 'envios@flota.ejemplo.test\u200b', 'envios@flota', 'envios@flota_ejemplo.test',
  'a b@flota.ejemplo.test', '"envios"@flota.ejemplo.test', 'Nombre <envios@flota.ejemplo.test>', 'envios@ﬂota.ejemplo.test', 'envios@flota.ejemplo.t',
];

describe('R4-T7 · correoEmisorDeFlota es una lista blanca', () => {
  it.each(EVASIONES_DE_LIKIDA)('%j: se reconoce como de Likida y NO se usa como correo emisor (sale el remitente del sistema)', (correo) => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    expect(esDireccionDeLikida(correo)).toBe(true);
    expect(correoEmisorDeFlota(correo)).toBe(REMITENTE_DE_SISTEMA);
  });

  it.each(FORMAS_NO_ESTRICTAS)('%j: no es ASCII estricto, así que tampoco se usa (sale el remitente del sistema)', (correo) => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    expect(correoEmisorEnFormaValida(correo)).toBeNull();
    expect(correoEmisorDeFlota(correo)).toBe(REMITENTE_DE_SISTEMA);
  });

  it('lo legítimo sigue igual: su dominio, normalizado a minúsculas y sin espacios; un dominio que solo se parece al de Likida no se confunde con él', () => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    for (const [entrada, salida] of [
      ['envios@flota.ejemplo.test', 'envios@flota.ejemplo.test'],
      [' Nomina.RH+x@Flota-Ejemplo.test ', 'nomina.rh+x@flota-ejemplo.test'],
      ['x@evil-likida.ai', 'x@evil-likida.ai'],
      ['x@likida.ai.evil.test', 'x@likida.ai.evil.test'],
    ] as const) expect(correoEmisorDeFlota(entrada)).toBe(salida);
    expect(esDireccionDeLikida('x@likida.ai.evil.test')).toBe(false);
  });

  it('sin correo emisor configurado todo queda idéntico: null (el llamador usa ventas@ por omisión)', () => {
    for (const vacio of [null, undefined, '', '   ']) expect(correoEmisorDeFlota(vacio)).toBeNull();
    expect(correoEmisorEnFormaValida(null)).toBeNull();
  });

  it('PROPIEDAD: lo que `correoEmisorDeFlota` devuelve siempre tiene la forma que el envío real honra (la misma `remitenteCompletoValido`)', () => {
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    for (const entrada of [...EVASIONES_DE_LIKIDA, ...FORMAS_NO_ESTRICTAS, 'envios@flota.ejemplo.test', 'ceo@likida.ai', ' VENTAS@Likida.ai ', 'x@a.b.likida.ai']) {
      const e = correoEmisorDeFlota(entrada);
      expect(e, JSON.stringify(entrada)).not.toBeNull();
      expect(remitenteCompletoValido(e!, e!.split('@')[1]), JSON.stringify(entrada)).toBe(e);
    }
  });
});
