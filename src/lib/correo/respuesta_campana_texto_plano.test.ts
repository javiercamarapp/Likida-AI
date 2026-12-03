import { describe, it, expect, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// R3-2 (escaneo de seguridad, 2-dic-2026): `textoPlano` quitaba lo citado y las etiquetas con expresiones PEREZOSAS
// (`<style[\s\S]*?</style>`, `<blockquote…`, `<div[^>]*class=…[\s\S]*$`, `<[^>]+>`), cuadráticas con muchas aperturas y ningún
// cierre, sobre un `html` SIN tope, y la ruta la corría dos veces por correo. El buzón de campaña (avisos@) está abierto a
// cualquiera: un solo mensaje de unos cientos de KB ocupaba el servidor segundos (medido por R3: `'<style'` repetido, 64 KB =
// 0.38 s, 128 KB = 1.5 s). Ahora la entrada se acota y el recorrido es lineal; el criterio de BAJA para correos normales no cambia.
// ═══════════════════════════════════════════════════════════════════════════

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/likida/agentes/enviador', () => ({ suprimirCorreo: vi.fn(async () => {}) }));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: vi.fn(async () => {}) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { textoPlano, esBaja, MAX_CARACTERES_CUERPO } = await import('./respuesta_campana');

/** La implementación de ANTES (perezosa), solo como referencia para comparar el resultado en entradas chicas. */
function textoPlanoDeReferencia(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, ' ')
    .replace(/<div[^>]*class=["'][^"']*(?:gmail_quote|yahoo_quoted|moz-cite)[^"']*["'][\s\S]*$/i, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
}

/** Cuánto tarda `f` en ms. */
function medir(f: () => unknown): number {
  const t0 = performance.now();
  f();
  return performance.now() - t0;
}

describe('R3-2: una entrada hostil no ocupa el servidor', () => {
  // Cada familia es una forma de hacer que una expresión perezosa recorra el resto del texto desde CADA apertura.
  const HOSTILES: Array<[string, string]> = [
    ['<style repetido, sin cierre (el caso de R3)', '<style'.repeat(60_000)],
    ['<blockquote repetido, sin cierre', '<blockquote'.repeat(40_000)],
    ['<div class=" repetido, sin cierre', '<div class="'.repeat(30_000)],
    ['<div class="gmail_quote repetido, sin comilla de cierre', '<div class="gmail_quote'.repeat(20_000)],
    ['<div sin > (cada apertura recorre hasta el final)', '<div '.repeat(100_000)],
    ['<div> repetido', '<div>'.repeat(100_000)],
    ['< repetido, sin > (cada < recorre hasta el final)', '<'.repeat(400_000)],
    ['<a sin >', '<a '.repeat(150_000)],
    ['<> repetido', '<>'.repeat(200_000)],
    ['class=\' repetido dentro de una sola etiqueta', `<div ${"class='x' ".repeat(40_000)}`],
    ['mezcla de aperturas sin cierre', `<style<blockquote<div class='<`.repeat(20_000)],
    ['un cierre al final, tras miles de aperturas', `${'<style'.repeat(30_000)}</style>`],
  ];

  for (const [nombre, html] of HOSTILES) {
    it(`${nombre}: termina en < 500 ms`, () => {
      expect(medir(() => textoPlano(undefined, html))).toBeLessThan(500);
    });
  }

  it('el caso de R3 con la llamada tal cual: textoPlano(\'<style\'.repeat(60_000), …) por el camino del texto y por el del HTML', () => {
    expect(medir(() => textoPlano('<style'.repeat(60_000), undefined))).toBeLessThan(500);
    expect(medir(() => textoPlano('   ', '<style'.repeat(60_000)))).toBeLessThan(500);
  });

  it('un cuerpo de varios MB se acota: el resultado nunca pasa del tope', () => {
    const enorme = `${'palabra '.repeat(1_000_000)}`;
    expect(textoPlano(enorme, undefined).length).toBeLessThanOrEqual(MAX_CARACTERES_CUERPO);
    expect(textoPlano(undefined, `<p>${enorme}</p>`).length).toBeLessThanOrEqual(MAX_CARACTERES_CUERPO);
    expect(medir(() => textoPlano(undefined, `<p>${enorme}</p>`))).toBeLessThan(500);
  });

  it('no lanza con entradas que no son cadena (el JSON del webhook es de otro)', () => {
    expect(textoPlano(123 as unknown as string, null as unknown as string)).toBe('');
    expect(textoPlano({} as unknown as string, [] as unknown as string)).toBe('');
    expect(textoPlano(undefined, undefined)).toBe('');
  });
});

describe('R3-2: el criterio de BAJA para correos normales no cambia', () => {
  it('«BAJA» en el texto nuevo de un HTML de Gmail se detecta; lo citado debajo no cuenta', () => {
    const nuevo = '<div dir="ltr">BAJA</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">El lun, 1 dic escribió:<br></div>'
      + '<blockquote class="gmail_quote" style="margin:0"><p>Responde BAJA y no volveremos a escribirte</p></blockquote></div>';
    expect(esBaja('Re: propuesta', textoPlano(undefined, nuevo))).toBe(true);
    const soloCitado = '<div dir="ltr">Me interesa, llámame</div><br><div class="gmail_quote"><blockquote class="gmail_quote"><p>baja</p></blockquote></div>';
    expect(esBaja('Re: propuesta', textoPlano(undefined, soloCitado))).toBe(false);
  });

  it('un HTML de Outlook con bloque <style> grande y la palabra BAJA fuera de él: se detecta; dentro del <style>, no', () => {
    const css = '<style>p.MsoNormal { margin: 0cm; } .baja { color: red }</style>';
    expect(esBaja('Re: hola', textoPlano(undefined, `<html><head>${css}</head><body><p class=MsoNormal>Quiero darme de baja, gracias</p></body></html>`))).toBe(true);
    expect(esBaja('Re: hola', textoPlano(undefined, `<html><head>${css}</head><body><p class=MsoNormal>Me interesa</p></body></html>`))).toBe(false);
  });

  it('Yahoo y Thunderbird: el hilo citado (yahoo_quoted, moz-cite) se corta; lo de arriba cuenta', () => {
    expect(esBaja('Re: x', textoPlano(undefined, '<div>BAJA</div><div class="yahoo_quoted"><p>baja</p></div>'))).toBe(true);
    expect(esBaja('Re: x', textoPlano(undefined, '<div>Gracias</div><div class="moz-cite-prefix">baja</div>'))).toBe(false);
  });

  it('el texto plano gana al HTML cuando hay texto (como siempre)', () => {
    expect(textoPlano('BAJA', '<p>otra cosa</p>')).toBe('BAJA');
    expect(esBaja('Re: x', textoPlano('quiero darme de baja', '<p>hola</p>'))).toBe(true);
    expect(textoPlano('   ', '<p>BAJA</p>')).toBe(' BAJA ');
  });

  it('una petición de BAJA al inicio de un cuerpo enorme se sigue detectando (el tope solo recorta lo que de todos modos no se lee)', () => {
    // En un cuerpo largo la palabra suelta no basta (A37-S25-01): hace falta una petición explícita, y esa va al inicio.
    const largo = `<p>Quiero darme de baja</p>${'<p>relleno</p>'.repeat(20_000)}`;
    expect(esBaja('Re: x', textoPlano(undefined, largo))).toBe(true);
    // Y lo de siempre en un cuerpo largo: la palabra suelta sin petición NO cuenta (no se borra a quien solo contestó).
    expect(esBaja('Re: x', textoPlano(undefined, `<p>baja</p>${'<p>relleno</p>'.repeat(20_000)}`))).toBe(false);
  });

  it('da lo MISMO que la implementación perezosa de antes en HTML normal (entradas chicas)', () => {
    const muestras = [
      '<p>Hola</p>',
      '<html><head><style>a{b:c}</style></head><body><p>BAJA</p></body></html>',
      '<STYLE>x</STYLE>texto<Style>y</Style> más',
      '<blockquote>citado</blockquote>nuevo<BLOCKQUOTE class="x">otro</BLOCKQUOTE>fin',
      '<div class="gmail_quote">todo esto se corta</div>',
      'antes <div id="a" class=\'moz-cite-prefix\'>después</div> y más',
      'a < b y c > d',
      '<>texto<>',
      '<<a>>x',
      'sin etiquetas   con   espacios\n\ny saltos',
      '<div class="solo">no es cita</div> texto',
      '<style>sin cierre y texto',
      '<blockquote>sin cierre y texto',
      '<div class="gmail_quote',
      '<div class="a" data-x=">" class="gmail_quote">raro</div>',
    ];
    for (const m of muestras) expect(textoPlano(undefined, m), m).toBe(textoPlanoDeReferencia(m));
  });

  it('da lo MISMO que la implementación perezosa de antes en sopa de etiquetas aleatoria (semilla fija)', () => {
    // Un generador congruencial simple: la prueba es determinista.
    let semilla = 20_261_203;
    const al = (n: number): number => { semilla = (Math.imul(semilla, 1_664_525) + 1_013_904_223) >>> 0; return semilla % n; };
    const trozos = [
      '<style>', '</style>', '<STYLE', '<style', '<blockquote>', '</blockquote>', '<blockquote class="x">', '<BLOCKQUOTE',
      '<div class="gmail_quote">', '<div class=\'yahoo_quoted\'', '<div class="moz-cite-prefix">', '<div>', '</div>', '<div ', '<DIV class="a"',
      '<br>', '<p>', '</p>', '<span style="x">', '<a href="u">', '<>', '<', '>', '<<', '>>', 'class=', 'class="', "class='", '"', "'",
      'gmail_quote', 'yahoo_quoted', 'moz-cite', 'baja', 'BAJA', ' texto ', '\n', '  ', 'x', '=',
    ];
    for (let caso = 0; caso < 4_000; caso++) {
      const largo = 1 + al(30);
      let html = '';
      for (let i = 0; i < largo; i++) html += trozos[al(trozos.length)];
      expect(textoPlano(undefined, html), JSON.stringify(html)).toBe(textoPlanoDeReferencia(html));
    }
  });
});
