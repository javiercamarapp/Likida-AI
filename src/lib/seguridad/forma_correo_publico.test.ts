import { describe, it, expect } from 'vitest';
import { correoConFormaDeCorreo, hrefMailtoSeguro } from './forma_correo_publico';

// F29 (escaneo 2-dic-2026): el correo de un formulario público llegaba SIN codificar al `mailto:` del CRM. Lo que se fija
// aquí es la forma (qué es un correo para un visitante anónimo) y que el href jamás deje abrir cabeceras del cliente de correo.

describe('correoConFormaDeCorreo — un correo legítimo pasa', () => {
  it.each([
    'a@gal.mx',
    'ana.perez@transportes-gal.com.mx',
    'ana_perez+demo@gal.mx',
    "o'brien@gal.mx",
    'josé.núñez@gal.mx', // letras de cualquier alfabeto: los nombres de México no son ASCII
    'ventas@xn--espaol-zwa.com', // dominio internacionalizado (punycode)
    'X@Y.IO',
    `${'a'.repeat(64)}@gal.mx`,
  ])('acepta %s', (correo) => {
    expect(correoConFormaDeCorreo(correo)).toBe(true);
  });
});

describe('correoConFormaDeCorreo — lo que arma una URL, una cabecera o un marcado NO pasa', () => {
  it.each([
    ['cabecera bcc', 'a@gal.mx?bcc=atacante%40evil.example'],
    ['cabecera cc y cuerpo', 'a@gal.mx&cc=x@evil.example&body=hola'],
    ['asunto', 'a@gal.mx?subject=Pague aqui'],
    ['fragmento', 'a@gal.mx#frag'],
    ['porcentaje', 'a%40evil.example@gal.mx'],
    ['espacio', 'a b@gal.mx'],
    ['salto de línea (inyección de cabecera)', 'a@gal.mx\r\nBcc: x@evil.example'],
    ['tabulador', 'a\t@gal.mx'],
    ['varias direcciones con coma', 'a@gal.mx,otro@evil.example'],
    ['varias direcciones con punto y coma', 'a@gal.mx;otro@evil.example'],
    ['paréntesis y dos puntos', 'javascript:alert(1)@gal.mx'],
    ['marcado', '<a@gal.mx>'],
    ['comillas dobles', '"a"@gal.mx'],
    ['barra', 'a/b@gal.mx'],
    ['barra invertida', 'a\\b@gal.mx'],
    ['sin arroba', 'gal.mx'],
    ['dos arrobas', 'a@b@gal.mx'],
    ['sin dominio con punto', 'a@gal'],
    ['dominio que empieza con guion', 'a@-gal.mx'],
    ['punto final', 'a@gal.mx.'],
    ['parte local vacía', '@gal.mx'],
    ['parte local de más de 64', `${'a'.repeat(65)}@gal.mx`],
    ['más de 254 caracteres', `a@${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(60)}.${'e'.repeat(60)}.${'f'.repeat(60)}.mx`],
    ['cero ancho (invisible)', 'a​@gal.mx'],
    ['inversión de texto', 'a@gal.mx‮'],
    ['NUL', 'a\u0000@gal.mx'],
    ['cadena vacía', ''],
  ])('rechaza %s', (_motivo, correo) => {
    expect(correoConFormaDeCorreo(correo)).toBe(false);
  });

  it('no es una cadena: no pasa', () => {
    for (const v of [null, undefined, 42, {}, ['a@gal.mx']]) expect(correoConFormaDeCorreo(v)).toBe(false);
  });

  it('una cadena patológica se rechaza en tiempo acotado (sin retroceso catastrófico)', () => {
    const t0 = Date.now();
    correoConFormaDeCorreo(`${'a'.repeat(60)}@${'b-'.repeat(30)}!`);
    correoConFormaDeCorreo(`a@${'b.'.repeat(120)}`);
    expect(Date.now() - t0).toBeLessThan(200);
  });
});

describe('hrefMailtoSeguro — el href nunca abre cabeceras del cliente de correo', () => {
  it('un correo legítimo queda como siempre: mailto:dirección (la arroba legible)', () => {
    expect(hrefMailtoSeguro('dg@fletes.mx')).toBe('mailto:dg@fletes.mx');
    expect(hrefMailtoSeguro('ana_perez+demo@gal.mx')).toBe('mailto:ana_perez%2Bdemo@gal.mx');
  });

  it('el apóstrofo y las letras no ASCII van codificados, no sueltos', () => {
    expect(hrefMailtoSeguro("o'brien@gal.mx")).toBe("mailto:o'brien@gal.mx");
    expect(hrefMailtoSeguro('josé@gal.mx')).toBe('mailto:jos%C3%A9@gal.mx');
  });

  it.each([
    'a@gal.mx?bcc=atacante%40evil.example',
    'a@gal.mx&cc=x@evil.example&body=hola',
    'a@gal.mx?subject=Pague aqui',
    'a@gal.mx\r\nBcc: x@evil.example',
    'a@gal.mx,otro@evil.example',
  ])('un valor hostil (%j) NO produce enlace: se muestra como texto', (hostil) => {
    expect(hrefMailtoSeguro(hostil)).toBeNull();
  });

  it('sin correo no hay enlace', () => {
    expect(hrefMailtoSeguro(null)).toBeNull();
    expect(hrefMailtoSeguro(undefined)).toBeNull();
    expect(hrefMailtoSeguro('')).toBeNull();
  });

  it('un href producido, sea cual sea la entrada, no trae ? ni & ni espacios (no hay cabeceras que abrir)', () => {
    const entradas = ['a@gal.mx', 'a+b@gal.mx', "o'brien@gal.mx", 'josé@gal.mx', 'a@gal.mx?x=1', 'a@gal.mx&y=2', 'a b@gal.mx'];
    for (const e of entradas) {
      const href = hrefMailtoSeguro(e);
      if (href !== null) expect(href).not.toMatch(/[?&\s#<>"]/);
    }
  });
});
