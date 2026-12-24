import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// F6 (escaneo de seguridad, 2-dic-2026): ¿QUIÉN ESCRIBIÓ DE VERDAD la respuesta a la campaña?
//
// El `From` se falsifica con dos líneas y la firma Svix del webhook solo prueba que Resend nos entregó el evento.
// Una BAJA por respuesta suprimía la dirección y borraba los datos del prospecto SIN verificar al remitente. Aquí se
// fija la regla pura que decide si se le cree: el `authentication.dmarc` 'pass' que calcula el servidor receptor del
// proveedor, o la liga de baja FIRMADA de nuestro propio correo; si no, falla cerrado y queda en revisión.
//
// R3-1: la vía de «cabeceras» (leer `Authentication-Results`) era FALSIFICABLE —el remitente escribe sus propias
// cabeceras y nada fijaba quién antepuso cuál— y se quitó: ningún `Authentication-Results` cuenta, venga donde venga.
// La prueba de la ruta (`api/correo/entrante/route.test.ts`) corre la `procesarRespuestaCampana` real.
// ═══════════════════════════════════════════════════════════════════════════

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/likida/agentes/enviador', () => ({ suprimirCorreo: vi.fn(async () => {}) }));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: vi.fn(async () => {}) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
// El espía conserva la verificación REAL: lo que se mide es CUÁNTAS veces se calcula el HMAC.
vi.mock('@/lib/correo/baja', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/correo/baja')>();
  return { ...real, verificarBaja: vi.fn(real.verificarBaja) };
});

const { verificarRemitenteDeRespuesta, planDeRespuesta } = await import('./respuesta_campana_remitente');
type RespuestaCampanaEntrante = import('./respuesta_campana_remitente').RespuestaCampanaEntrante;
const { textoPlano, extraerCorreo } = await import('./respuesta_campana');
const { direccionDeRemitente } = await import('./remitente');
const { urlBaja, verificarBaja } = await import('./baja');

const DE = 'Persona <persona@empresa.mx>';
const AR = (valor: string) => [{ name: 'Authentication-Results', value: valor }];
/** Un evento con cabeceras, como lo armaría un remitente (o un proveedor que las incluya): el tipo ya no las acepta, y justo eso se prueba. */
const conCabeceras = (d: RespuestaCampanaEntrante, headers: unknown): RespuestaCampanaEntrante => ({ ...d, headers }) as RespuestaCampanaEntrante;

const secretoAntes = process.env.LIKIDA_BAJA_SECRET;
beforeEach(() => {
  process.env.LIKIDA_BAJA_SECRET = 'secreto-de-prueba-suficientemente-largo';
  vi.mocked(verificarBaja).mockClear();
});
afterEach(() => {
  if (secretoAntes === undefined) delete process.env.LIKIDA_BAJA_SECRET; else process.env.LIKIDA_BAJA_SECRET = secretoAntes;
});

describe('vía 1: el authentication que calculó el proveedor (dmarc EXACTAMENTE «pass»)', () => {
  it('authentication con dmarc «pass» verifica, con o sin spf y dkim', () => {
    expect(verificarRemitenteDeRespuesta({ from: DE, authentication: { dmarc: 'pass' } }))
      .toEqual({ verificado: true, via: 'autenticacion_del_proveedor' });
    expect(verificarRemitenteDeRespuesta({ from: DE, authentication: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } }))
      .toEqual({ verificado: true, via: 'autenticacion_del_proveedor' });
  });

  it('cualquier otro dmarc NO verifica: gray, fail, PASS, processing_failed, unknown, vacío o ausente', () => {
    for (const dmarc of ['gray', 'fail', 'PASS', 'Pass', ' pass', 'pass ', 'processing_failed', 'unknown', '', undefined, null, true, 1]) {
      const r = verificarRemitenteDeRespuesta({ from: DE, authentication: { spf: 'pass', dkim: 'pass', dmarc } });
      expect(r, String(dmarc)).toEqual({ verificado: false, motivo: 'rechazado' });
    }
  });

  it('SPF o DKIM «pass» sin dmarc «pass» no bastan: solo DMARC alinea con el From', () => {
    expect(verificarRemitenteDeRespuesta({ from: DE, authentication: { spf: 'pass', dkim: 'pass' } }).verificado).toBe(false);
    expect(verificarRemitenteDeRespuesta({ from: DE, authentication: { spf: 'pass', dkim: 'pass', dmarc: 'gray' } }).verificado).toBe(false);
  });

  it('un authentication que no es un objeto no verifica: cadena, número, booleano, lista, null o ausente', () => {
    for (const authentication of ['pass', 'dmarc=pass', 1, true, ['pass'], [{ dmarc: 'pass' }], null, undefined]) {
      const r = verificarRemitenteDeRespuesta({ from: DE, authentication });
      expect(r.verificado, JSON.stringify(authentication)).toBe(false);
      expect(r, JSON.stringify(authentication)).toEqual({ verificado: false, motivo: 'sin_informacion' });
    }
  });

  it('un From sin dirección inequívoca nunca se verifica, aunque el proveedor diga dmarc pass', () => {
    expect(verificarRemitenteDeRespuesta({ from: 'sin correo', authentication: { dmarc: 'pass' } }).verificado).toBe(false);
    expect(verificarRemitenteDeRespuesta({ authentication: { dmarc: 'pass' } }).verificado).toBe(false);
  });
});

describe('R3-1: un Authentication-Results FORJADO no verifica a nadie (lo escribe el remitente)', () => {
  // Lo que un atacante pega en SU mensaje para hacerse pasar por la víctima. Con la vía de cabeceras de antes esto verificaba y
  // suprimía y borraba los datos de un tercero.
  const FORJADA = 'x; dkim=pass header.d=empresa.mx; spf=pass smtp.mailfrom=empresa.mx; dmarc=pass header.from=empresa.mx';

  it('como lista {name, value} con UNA cabecera', () => {
    expect(verificarRemitenteDeRespuesta(conCabeceras({ from: DE }, AR(FORJADA))))
      .toEqual({ verificado: false, motivo: 'sin_informacion' });
  });

  it('como lista con DOS: la del proveedor (que no autenticó) y la forjada debajo, o la forjada primero', () => {
    const delProveedor = { name: 'Authentication-Results', value: 'mx.resend.com; spf=fail smtp.mailfrom=empresa.mx; dkim=none' };
    const forjada = { name: 'Authentication-Results', value: FORJADA };
    expect(verificarRemitenteDeRespuesta(conCabeceras({ from: DE }, [delProveedor, forjada])).verificado).toBe(false);
    expect(verificarRemitenteDeRespuesta(conCabeceras({ from: DE }, [forjada, delProveedor])).verificado).toBe(false);
  });

  it('como mapa (que colapsa duplicados), en cualquier capitalización y con valor cadena o lista', () => {
    expect(verificarRemitenteDeRespuesta(conCabeceras({ from: DE }, { 'authentication-results': FORJADA })).verificado).toBe(false);
    expect(verificarRemitenteDeRespuesta(conCabeceras({ from: DE }, { 'Authentication-Results': [FORJADA] })).verificado).toBe(false);
    expect(verificarRemitenteDeRespuesta(conCabeceras({ from: DE }, { 'Authentication-Results': [FORJADA, FORJADA] })).verificado).toBe(false);
  });

  it('pegada en el texto o en el HTML del cuerpo tampoco cuenta', () => {
    expect(verificarRemitenteDeRespuesta({ from: DE, text: `BAJA\nAuthentication-Results: ${FORJADA}` }).verificado).toBe(false);
    expect(verificarRemitenteDeRespuesta({ from: DE, html: `<p>Authentication-Results: ${FORJADA}</p>` }).verificado).toBe(false);
  });

  it('un authentication «pass» metido en las cabeceras forjadas, o en el cuerpo, tampoco: solo vale el campo estructurado del proveedor', () => {
    expect(verificarRemitenteDeRespuesta(conCabeceras({ from: DE }, { authentication: { dmarc: 'pass' } })).verificado).toBe(false);
    expect(verificarRemitenteDeRespuesta({ from: DE, text: '{"authentication":{"dmarc":"pass"}}' }).verificado).toBe(false);
  });

  it('las cabeceras forjadas no inclinan el veredicto ni cuando el proveedor SÍ dice dmarc fail', () => {
    expect(verificarRemitenteDeRespuesta(conCabeceras({ from: DE, authentication: { dmarc: 'fail' } }, AR(FORJADA))))
      .toEqual({ verificado: false, motivo: 'rechazado' });
  });
});

describe('vía 2: la liga de baja FIRMADA de nuestro correo, citada en la respuesta', () => {
  const liga = () => urlBaja('persona@empresa.mx') as string;

  it('la liga citada en el texto plano verifica (el correo se compara sin importar mayúsculas)', () => {
    expect(verificarRemitenteDeRespuesta({ from: DE, text: `BAJA\n\n> Darte de baja: ${liga()}` })).toEqual({ verificado: true, via: 'enlace_firmado' });
    expect(verificarRemitenteDeRespuesta({ from: 'PERSONA@Empresa.MX', text: `> ${liga()}` }).verificado).toBe(true);
  });

  it('la liga dentro de un href de HTML (&amp;) verifica', () => {
    const html = `<blockquote><a href="${liga().replace(/&/g, '&amp;')}">darte de baja</a></blockquote>`;
    expect(verificarRemitenteDeRespuesta({ from: DE, html }).verificado).toBe(true);
  });

  it('la liga envuelta por un reescritor de ligas (Safe Links de Microsoft) verifica', () => {
    const envuelta = `https://nam12.safelinks.protection.outlook.com/?url=${encodeURIComponent(liga())}&data=05%7C02%7Cx&reserved=0`;
    expect(verificarRemitenteDeRespuesta({ from: DE, text: `> ${envuelta}` }).verificado).toBe(true);
  });

  it('la liga firmada para OTRA dirección no sirve: el atacante solo tiene la suya', () => {
    const r = verificarRemitenteDeRespuesta({ from: DE, text: `BAJA\n> ${urlBaja('atacante@otro.mx')}` });
    expect(r).toEqual({ verificado: false, motivo: 'sin_informacion' });
  });

  it('un token tocado un carácter, o inventado, no verifica', () => {
    const tocada = liga().replace(/t=(.)/, (_m, c: string) => `t=${c === 'A' ? 'B' : 'A'}`);
    expect(verificarRemitenteDeRespuesta({ from: DE, text: `> ${tocada}` }).verificado).toBe(false);
    expect(verificarRemitenteDeRespuesta({ from: DE, text: '> https://app.likida.ai/api/correo/baja?e=persona%40empresa.mx&t=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }).verificado).toBe(false);
  });

  it('sin secreto configurado no hay prueba que valga: falla cerrado', () => {
    const l = liga();
    delete process.env.LIKIDA_BAJA_SECRET;
    expect(verificarRemitenteDeRespuesta({ from: DE, text: `> ${l}` }).verificado).toBe(false);
  });

  it('R3-10: un cuerpo hostil lleno de ligas falsas PARA ESA dirección revisa unas pocas (tope de 5 por variante), no las 500', () => {
    // Las 500 ligas son de la dirección del remitente y traen un token inválido: cada una llegaría al HMAC. Medir milisegundos no
    // prueba nada (500 HMAC son pocos); lo que se mide es cuántas veces se calcula.
    const falsas = Array.from({ length: 500 }, (_v, i) => `https://app.likida.ai/api/correo/baja?e=persona%40empresa.mx&t=${'x'.repeat(20)}${i}`).join('\n');
    expect(verificarRemitenteDeRespuesta({ from: DE, text: falsas }).verificado).toBe(false);
    const calculos = vi.mocked(verificarBaja).mock.calls.length;
    expect(calculos, 'el espía tiene que estar enchufado: sin llamadas esta prueba no mide nada').toBeGreaterThan(0);
    expect(calculos).toBeLessThanOrEqual(10);
  });

  it('el tope no estorba al camino legítimo: la liga buena que viene DESPUÉS de unas pocas falsas pero dentro del tope verifica', () => {
    const falsas = Array.from({ length: 3 }, (_v, i) => `https://app.likida.ai/api/correo/baja?e=persona%40empresa.mx&t=${'x'.repeat(20)}${i}`).join('\n');
    expect(verificarRemitenteDeRespuesta({ from: DE, text: `${falsas}\n${liga()}` }).verificado).toBe(true);
  });
});

describe('planDeRespuesta — qué se le entrega a procesarRespuestaCampana y cómo', () => {
  const cuerpoDeBaja = { from: DE, subject: 'BAJA', text: 'quiero darme de baja, soy Persona' };

  it('una BAJA que no se puede verificar viaja con bajaSinVerificar y SIN el asunto ni el cuerpo del remitente', () => {
    const plan = planDeRespuesta(cuerpoDeBaja);
    expect(plan.revisionManual).toBe(true);
    expect(plan.verificacion).toEqual({ verificado: false, motivo: 'sin_informacion' });
    expect(plan.opciones).toEqual({ bajaSinVerificar: true, verificacion: 'sin_informacion' });
    // Solo la dirección (hace falta para ubicar al prospecto): nada más del remitente viaja.
    expect(plan.evento).toEqual({ from: DE });
    expect(JSON.stringify(plan)).not.toContain('quiero darme de baja');
  });

  it('una BAJA con el remitente verificado por el proveedor se entrega INTACTA: el comportamiento de siempre', () => {
    const plan = planDeRespuesta({ ...cuerpoDeBaja, authentication: { dmarc: 'pass' } });
    expect(plan.revisionManual).toBe(false);
    expect(plan.verificacion).toEqual({ verificado: true, via: 'autenticacion_del_proveedor' });
    expect(plan.evento).toEqual({ from: DE, subject: 'BAJA' });
    expect(plan.opciones).toEqual({ cuerpo: 'quiero darme de baja, soy Persona' });
  });

  it('una BAJA con la liga firmada también se entrega intacta', () => {
    const plan = planDeRespuesta({ from: DE, subject: 'BAJA', text: `BAJA\n> ${urlBaja('persona@empresa.mx')}` });
    expect(plan.revisionManual).toBe(false);
    expect(plan.verificacion).toEqual({ verificado: true, via: 'enlace_firmado' });
    expect(plan.opciones.bajaSinVerificar).toBeUndefined();
  });

  it('las cabeceras forjadas no cambian el plan: la BAJA sigue sin verificar', () => {
    const plan = planDeRespuesta(conCabeceras(cuerpoDeBaja, AR('x; dkim=pass header.d=empresa.mx')));
    expect(plan.revisionManual).toBe(true);
    expect(plan.opciones).toEqual({ bajaSinVerificar: true, verificacion: 'sin_informacion' });
  });

  it('F92: una respuesta que NO pide la baja y no se puede verificar tampoco pasa: queda por confirmar, sin asunto ni cuerpo; verificada pasa intacta', () => {
    const r = { from: DE, subject: 'Re: propuesta', text: 'sí, llámame mañana' };
    const sin = planDeRespuesta(r);
    expect(sin).toMatchObject({ evento: { from: DE }, opciones: { sinVerificar: true, verificacion: 'sin_informacion' }, revisionManual: true });
    expect(JSON.stringify(sin)).not.toContain('llámame');
    const plan = planDeRespuesta({ ...r, authentication: { dmarc: 'pass' } });
    expect(plan.revisionManual).toBe(false);
    expect(plan.evento).toEqual({ from: DE, subject: 'Re: propuesta' });
    expect(plan.opciones).toEqual({ cuerpo: 'sí, llámame mañana' });
  });

  it('R3-2: el texto plano viaja ya calculado en las opciones (no se vuelve a calcular), igual al de textoPlano', () => {
    const html = '<p>Me interesa, <b>llámame</b></p><blockquote>BAJA citada</blockquote>';
    const plan = planDeRespuesta({ from: DE, subject: 'Re: hola', html, authentication: { dmarc: 'pass' } });
    expect(plan.opciones.cuerpo).toBe(textoPlano(undefined, html));
    expect(plan.opciones.cuerpo).toContain('llámame');
    expect(plan.revisionManual).toBe(false);
  });

  it('«rebaja», «trabaja» y la incapacidad laboral no son BAJA', () => {
    for (const texto of ['me interesa la rebaja de precios', 'aquí se trabaja duro', 'estoy de baja médica, regreso el lunes']) {
      expect(planDeRespuesta({ from: DE, subject: 'Re: hola', text: texto }).opciones.bajaSinVerificar, texto).toBeUndefined();
    }
  });

  it('el HTML cuenta igual que el texto: una BAJA solo en HTML también viaja sin verificar y sin su HTML', () => {
    const plan = planDeRespuesta({ from: DE, subject: 'Re: hola', html: '<p>BAJA</p>' });
    expect(plan.revisionManual).toBe(true);
    expect(plan.evento).toEqual({ from: DE });
  });

  it('solo un rechazo expreso cuenta como «rechazado» para lo pendiente: un dominio sin política (gray) no', () => {
    const v = (dmarc: string) => planDeRespuesta({ from: DE, subject: 'BAJA', authentication: { dmarc } }).opciones.verificacion;
    expect([v('fail'), v('gray'), v('unknown')]).toEqual(['rechazado', 'sin_informacion', 'sin_informacion']);
  });

  it('el asunto solo (lo que trae el webhook si no se pudo leer el correo) basta para detectar la BAJA y mandarla a revisión', () => {
    const plan = planDeRespuesta({ from: DE, subject: 'Re: BAJA por favor' });
    expect(plan.revisionManual).toBe(true);
    expect(plan.opciones).toEqual({ bajaSinVerificar: true, verificacion: 'sin_informacion' });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// N-2 (escaneo de seguridad, 2-dic-2026): lo que AUTORIZA una acción lee el From con la dirección ESTRICTA (`direccionDeRemitente`),
// no con la TOLERANTE que se hizo para enrutar (`extraerCorreo`, que adivina). Y lo que se verifica tiene que ser lo MISMO que después
// suprime `procesarRespuestaCampana` (que lee el From con la tolerante): si las dos lecturas no coinciden, no se le cree a nadie.
// ═══════════════════════════════════════════════════════════════════════════
describe('N-2: la verificación lee el From con la dirección estricta', () => {
  const DMARC_PASS = { dmarc: 'pass' };
  const NO_VERIFICADO = { verificado: false, motivo: 'sin_informacion' };

  it('«<victima@empresa.mx@evil.com>» con dmarc «pass» NO verifica: la tolerante leía «victima@empresa.mx»', () => {
    for (const from of ['<victima@empresa.mx@evil.com>', 'Persona <victima@empresa.mx@evil.com>', 'victima@empresa.mx@evil.com']) {
      expect(verificarRemitenteDeRespuesta({ from, authentication: DMARC_PASS }), from).toEqual(NO_VERIFICADO);
    }
  });

  it('la BAJA de ese From llega a revisión manual (bajaSinVerificar), no a suprimir', () => {
    const plan = planDeRespuesta({ from: '<victima@empresa.mx@evil.com>', subject: 'BAJA', authentication: DMARC_PASS });
    expect(plan.revisionManual).toBe(true);
    expect(plan.opciones).toEqual({ bajaSinVerificar: true, verificacion: 'rechazado' });
  });

  it('con dos direcciones en ángulo la estricta lee la ÚLTIMA y la tolerante la PRIMERA: lo verificado no sería lo suprimido, no verifica', () => {
    const from = '<victima@empresa.mx> <atacante@evil.mx>';
    expect(direccionDeRemitente(from), 'la estricta lee la última').toBe('atacante@evil.mx');
    expect(extraerCorreo(from), 'la tolerante, la primera: es la que suprimiría procesarRespuestaCampana').toBe('victima@empresa.mx');
    expect(verificarRemitenteDeRespuesta({ from, authentication: DMARC_PASS })).toEqual(NO_VERIFICADO);
    expect(verificarRemitenteDeRespuesta({ from, text: `BAJA\n> ${urlBaja('victima@empresa.mx')}` }), 'ni con la liga de la víctima').toEqual(NO_VERIFICADO);
  });

  it('las formas normales siguen verificando: «Nombre <a@b.mx>», «a@b.mx», «<a@b.mx>», con espacios y con nombre entre comillas con comillas escapadas', () => {
    for (const from of ['Nombre <a@b.mx>', 'a@b.mx', '<a@b.mx>', '  Nombre <A@B.MX>  ', '"Pérez \\"El Jefe\\", García" <a@b.mx>']) {
      expect(verificarRemitenteDeRespuesta({ from, authentication: DMARC_PASS }), from).toEqual({ verificado: true, via: 'autenticacion_del_proveedor' });
    }
  });

  it('y la dirección que verifica es la misma que lee procesarRespuestaCampana (estricta = tolerante) en todas ellas', () => {
    for (const from of ['Nombre <a@b.mx>', 'a@b.mx', '<a@b.mx>', '  Nombre <A@B.MX>  ', '"Pérez \\"El Jefe\\", García" <a@b.mx>']) {
      expect(direccionDeRemitente(from), from).toBe(extraerCorreo(from));
    }
  });
});
