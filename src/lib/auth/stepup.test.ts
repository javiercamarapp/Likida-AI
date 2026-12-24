import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  evaluarStepUpAccion, exigirStepUpAccion, rolConStepUp, topeSesionMfaMin, totpEscalonadoActivo, veredictoEscalonado, veredictoStepUp,
  ACCIONES_RIESGO, TOPE_SESION_MIN_POR_OMISION, cambioFiscalExigeStepUp, rolAsignableExigeStepUp,
} from './stepup';

const ON = { LIKIDA_TOTP_ESCALONADO: 'obligatorio' };
const AHORA = Date.UTC(2026, 10, 4, 12, 0, 0);
const seg = (msAtras: number) => Math.floor((AHORA - msAtras) / 1000);

type FactorFalso = { id: string; status: string; created_at?: string };
function sbCon(opts: { totp?: FactorFalso[]; aal?: string; metodos?: Array<{ method: string; timestamp: number }>; roto?: boolean }) {
  return async () => ({
    auth: {
      mfa: {
        listFactors: async () => (opts.roto ? { data: null, error: { message: '500' } } : { data: { totp: opts.totp ?? [] }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({
          data: { currentLevel: opts.aal ?? 'aal1', currentAuthenticationMethods: opts.metodos ?? [] }, error: null,
        }),
      },
    },
  } as unknown as SupabaseClient);
}
// F23: el factor del dueño se inscribió hace 30 días, MUCHO antes de que arrancara la sesión de cada prueba.
const iso = (msAtras: number) => new Date(AHORA - msAtras).toISOString();
const verificado: FactorFalso[] = [{ id: 'f1', status: 'verified', created_at: iso(30 * 86_400_000) }];

describe('palanca y tope', () => {
  it('apagado por omisión', () => {
    expect(totpEscalonadoActivo({})).toBe(false);
    expect(totpEscalonadoActivo({ LIKIDA_TOTP_ESCALONADO: 'si' })).toBe(false);
    expect(totpEscalonadoActivo(ON)).toBe(true);
  });
  it('tope: omisión, acotado y tolerante a basura', () => {
    expect(topeSesionMfaMin({})).toBe(TOPE_SESION_MIN_POR_OMISION);
    expect(topeSesionMfaMin({ LIKIDA_MFA_TOPE_SESION_MIN: 'x' })).toBe(TOPE_SESION_MIN_POR_OMISION);
    expect(topeSesionMfaMin({ LIKIDA_MFA_TOPE_SESION_MIN: '1' })).toBe(15);
    expect(topeSesionMfaMin({ LIKIDA_MFA_TOPE_SESION_MIN: '99999' })).toBe(1440);
    expect(topeSesionMfaMin({ LIKIDA_MFA_TOPE_SESION_MIN: '60' })).toBe(60);
  });
  it('solo dueño y contador', () => {
    expect(rolConStepUp('flota_admin')).toBe(true);
    expect(rolConStepUp('contador')).toBe(true);
    expect(rolConStepUp('encargado')).toBe(false);
    expect(rolConStepUp(null)).toBe(false);
  });
});

describe('veredictoEscalonado (pura)', () => {
  // La sesión arrancó hace 3 h; el factor existe desde hace 30 días (F23).
  const base = { legible: true, inscrito: true, aal: 'aal2', totpVerificadoEn: seg(10 * 60_000), inicioSesionEn: seg(3 * 3_600_000), factorMasNuevoEn: seg(30 * 86_400_000) };
  it('reciente pasa', () => expect(veredictoEscalonado(base, AHORA, 60)).toBe('ok'));
  it('vencido pide el código', () => expect(veredictoEscalonado({ ...base, totpVerificadoEn: seg(61 * 60_000) }, AHORA, 60)).toBe('retar'));
  it('AAL1 pide el código', () => expect(veredictoEscalonado({ ...base, aal: 'aal1' }, AHORA, 60)).toBe('retar'));
  it('sin factor pide inscribir (aquí no hay incrementalidad)', () => expect(veredictoEscalonado({ ...base, inscrito: false }, AHORA, 60)).toBe('inscribir'));
  it('ilegible cierra', () => expect(veredictoEscalonado({ ...base, legible: false }, AHORA, 60)).toBe('no_verificable'));
  it('AAL2 sin marca de tiempo no se prueba reciente', () => expect(veredictoEscalonado({ ...base, totpVerificadoEn: null }, AHORA, 60)).toBe('retar'));
  it('marca en el futuro lejano cierra', () => expect(veredictoEscalonado({ ...base, totpVerificadoEn: seg(-3_600_000) }, AHORA, 60)).toBe('retar'));
});

describe('veredictoStepUp / exigirStepUpAccion', () => {
  // F40 (escaneo 24-dic-2026): decía «apagado: ok sin tocar Supabase», o sea que a quien ya había inscrito su factor no se le pedía nunca.
  describe('sin la palanca «obligatorio»', () => {
    const nadie = async () => { throw new Error('no debe consultarse'); };
    const entro = { method: 'otp', timestamp: seg(3 * 3_600_000) };
    const v = (o: Parameters<typeof veredictoStepUp>[1]) => veredictoStepUp('flota_admin', { env: {}, ahoraMs: AHORA, ...o });

    it('sin factor inscrito no cambia nada', async () => {
      expect(await v({ sbDe: sbCon({ totp: [] }) })).toBe('ok');
      expect(await v({ sbDe: sbCon({ totp: [{ id: 'a-medias', status: 'unverified', created_at: iso(60_000) }] }) })).toBe('ok');
      expect(await v({ factorInscrito: false, sbDe: nadie })).toBe('ok');
    });
    it('con factor: sin el código (o con uno vencido) lo pide; con el código vigente pasa', async () => {
      expect(await v({ sbDe: sbCon({ totp: verificado, aal: 'aal1', metodos: [entro] }) })).toBe('retar');
      expect(await v({ sbDe: sbCon({ totp: verificado, aal: 'aal2', metodos: [entro, { method: 'totp', timestamp: seg(13 * 3_600_000) }] }) })).toBe('retar');
      expect(await v({ sbDe: sbCon({ totp: verificado, aal: 'aal2', metodos: [entro, { method: 'totp', timestamp: seg(5 * 60_000) }] }) })).toBe('ok');
    });
    it('quien acaba de inscribir su factor en esta sesión no se queda fuera', async () => {
      const sb = sbCon({ totp: [{ id: 'nuevo', status: 'verified', created_at: iso(4 * 60_000) }], aal: 'aal2', metodos: [entro, { method: 'totp', timestamp: seg(3 * 60_000) }] });
      expect(await v({ factorInscrito: true, sbDe: sb })).toBe('ok');
    });
    it('las pantallas operativas no lo piden y ni preguntan', async () => {
      expect(await v({ alcance: 'panel', factorInscrito: true, sbDe: nadie })).toBe('ok');
    });
    it('si Auth no contesta en una acción sensible, cierra', async () => {
      expect(await v({ sbDe: sbCon({ roto: true }) })).toBe('no_verificable');
      expect(await v({ factorInscrito: true, sbDe: nadie })).toBe('no_verificable');
    });
    it('el rechazo de la acción trae el texto y a dónde ir a verificar', async () => {
      const r = await evaluarStepUpAccion('contador', 'exporte_dinero', {}, { env: {}, ahoraMs: AHORA, sbDe: sbCon({ totp: verificado, aal: 'aal1', metodos: [entro] }) });
      expect(r).toMatchObject({ veredicto: 'retar', verificar: '/dashboard/mi-perfil?exige=retar' });
      expect(r!.mensaje).toMatch(/Escribe el código de tu app/);
    });
  });
  it('rol fuera del alcance: ok sin tocar Supabase', async () => {
    expect(await veredictoStepUp('encargado', { env: ON, sbDe: async () => { throw new Error('no'); } })).toBe('ok');
  });
  it('usuario sin factor: bloqueo en las cuatro acciones', async () => {
    for (const a of ACCIONES_RIESGO) {
      const m = await exigirStepUpAccion('contador', a, {}, { env: ON, ahoraMs: AHORA, sbDe: sbCon({ totp: [] }) });
      expect(m).toMatch(/segundo factor/);
      expect(m).toMatch(/Inscríbelo/);
    }
  });
  it('token AAL1 contra acción AAL2: bloqueo', async () => {
    const m = await exigirStepUpAccion('flota_admin', 'emitir_cfdi', {}, { env: ON, ahoraMs: AHORA, sbDe: sbCon({ totp: verificado, aal: 'aal1', metodos: [{ method: 'otp', timestamp: seg(3 * 3_600_000) }] }) });
    expect(m).toMatch(/Escribe el código de tu app/);
  });
  it('con factor, AAL2 reciente: pasa', async () => {
    const sb = sbCon({ totp: verificado, aal: 'aal2', metodos: [{ method: 'otp', timestamp: seg(9e6) }, { method: 'totp', timestamp: seg(5 * 60_000) }] });
    expect(await exigirStepUpAccion('flota_admin', 'llave_api', {}, { env: ON, ahoraMs: AHORA, sbDe: sb })).toBeNull();
  });
  it('con factor, AAL2 vencido: bloqueo por tope', async () => {
    const sb = sbCon({ totp: verificado, aal: 'aal2', metodos: [{ method: 'otp', timestamp: seg(14 * 3_600_000) }, { method: 'totp', timestamp: seg(13 * 3_600_000) }] });
    expect(await exigirStepUpAccion('flota_admin', 'cambio_rol', {}, { env: ON, ahoraMs: AHORA, sbDe: sb })).toMatch(/Escribe el código/);
  });
  it('Supabase roto o lanzando: falla cerrado', async () => {
    expect(await exigirStepUpAccion('contador', 'exporte_dinero', {}, { env: ON, sbDe: sbCon({ roto: true }) })).toMatch(/No pude comprobarlo/);
    expect(await exigirStepUpAccion('contador', 'exporte_dinero', {}, { env: ON, sbDe: async () => { throw new Error('x'); } })).toMatch(/No pude comprobarlo/);
  });
});

// F23 (escaneo 2-dic-2026): el AAL2 lo daba CUALQUIER factor, incluido el que inscribe quien solo tiene la cookie robada (Mi perfil deja
// inscribir y Auth acepta la inscripción con AAL1). Ahora todo factor TOTP verificado debe ser ANTERIOR al arranque de la sesión.
describe('F23: el factor tiene que ser anterior a la sesión', () => {
  const ARRANQUE = seg(3 * 3_600_000); // la sesión entró hace 3 h
  const base = { legible: true, inscrito: true, aal: 'aal2', totpVerificadoEn: seg(5 * 60_000), inicioSesionEn: ARRANQUE, factorMasNuevoEn: seg(30 * 86_400_000) };

  describe('veredictoEscalonado (pura)', () => {
    it('un factor anterior al arranque, con AAL2 reciente, pasa (el camino legítimo)', () => {
      expect(veredictoEscalonado(base, AHORA, 60)).toBe('ok');
    });
    it('un factor inscrito DESPUÉS de que arrancó la sesión no vale en ella, aunque el AAL2 sea de hace 5 minutos', () => {
      expect(veredictoEscalonado({ ...base, factorMasNuevoEn: seg(10 * 60_000) }, AHORA, 60)).toBe('factor_reciente');
    });
    it('el mismo segundo del arranque no cuenta como anterior', () => {
      expect(veredictoEscalonado({ ...base, factorMasNuevoEn: ARRANQUE }, AHORA, 60)).toBe('factor_reciente');
      expect(veredictoEscalonado({ ...base, factorMasNuevoEn: ARRANQUE - 1 }, AHORA, 60)).toBe('ok');
    });
    it('va antes que «retar»: en AAL1 o con el AAL2 vencido tampoco se pide un código que seguiría sin valer', () => {
      const nuevo = { ...base, factorMasNuevoEn: seg(10 * 60_000) };
      expect(veredictoEscalonado({ ...nuevo, aal: 'aal1' }, AHORA, 60)).toBe('factor_reciente');
      expect(veredictoEscalonado({ ...nuevo, totpVerificadoEn: seg(61 * 60_000) }, AHORA, 60)).toBe('factor_reciente');
    });
    it('lo que no se puede fechar no se prueba anterior: fecha del factor o arranque de la sesión ilegibles cierran', () => {
      expect(veredictoEscalonado({ ...base, factorMasNuevoEn: null }, AHORA, 60)).toBe('factor_reciente');
      expect(veredictoEscalonado({ ...base, inicioSesionEn: null }, AHORA, 60)).toBe('factor_reciente');
    });
    it('sin factor sigue siendo «inscribir» y una lectura caída sigue siendo «no_verificable» (no se pisan)', () => {
      expect(veredictoEscalonado({ ...base, inscrito: false, factorMasNuevoEn: null }, AHORA, 60)).toBe('inscribir');
      expect(veredictoEscalonado({ ...base, legible: false }, AHORA, 60)).toBe('no_verificable');
    });
  });

  describe('con el cliente de Supabase (factores con created_at y amr del JWT)', () => {
    const entro = { method: 'otp', timestamp: seg(3 * 3_600_000) };
    const verificoHaceCinco = { method: 'totp', timestamp: seg(5 * 60_000) };
    const pedir = (a: Parameters<typeof exigirStepUpAccion>[1], sb: ReturnType<typeof sbCon>) =>
      exigirStepUpAccion('flota_admin', a, {}, { env: ON, ahoraMs: AHORA, sbDe: sb });

    it('EL ATAQUE: el ladrón de la cookie inscribe SU factor en la sesión robada, llega a AAL2 fresco y aun así se le niega en TODAS las acciones', async () => {
      const sb = sbCon({
        totp: [{ id: 'del-ladron', status: 'verified', created_at: iso(8 * 60_000) }], aal: 'aal2', metodos: [entro, verificoHaceCinco],
      });
      for (const a of ACCIONES_RIESGO) {
        const m = await pedir(a, sb);
        expect(m, a).toMatch(/inscribió durante esta misma sesión/);
        expect(m, a).toMatch(/cierra sesión/);
      }
    });

    it('el dueño ya tenía su factor y el ladrón le suma otro dentro de la sesión: se mira el MÁS NUEVO y se niega', async () => {
      const sb = sbCon({
        totp: [{ id: 'del-dueno', status: 'verified', created_at: iso(30 * 86_400_000) }, { id: 'del-ladron', status: 'verified', created_at: iso(2 * 60_000) }],
        aal: 'aal2', metodos: [entro, verificoHaceCinco],
      });
      expect(await pedir('llave_api', sb)).toMatch(/inscribió durante esta misma sesión/);
    });

    it('el camino legítimo: factor de hace 30 días, sesión de hace 3 h y AAL2 de hace 5 min pasa, con las marcas del refresco sueltas', async () => {
      const sb = sbCon({
        totp: verificado, aal: 'aal2',
        // Auth renueva la marca del refresco en cada token nuevo: no puede mover el «arranque» (que es la más antigua).
        metodos: [entro, verificoHaceCinco, { method: 'token_refresh', timestamp: seg(60_000) }],
      });
      for (const a of ACCIONES_RIESGO) expect(await pedir(a, sb), a).toBeNull();
    });

    it('el dueño que inscribe su factor y vuelve a entrar: la sesión nueva es posterior al factor y ya vale', async () => {
      const sb = sbCon({
        totp: [{ id: 'f-nuevo', status: 'verified', created_at: iso(20 * 60_000) }], aal: 'aal2',
        metodos: [{ method: 'otp', timestamp: seg(5 * 60_000) }, { method: 'totp', timestamp: seg(2 * 60_000) }],
      });
      expect(await pedir('exporte_dinero', sb)).toBeNull();
    });

    it('amr sin marcas (formato RFC) no prueba nada: cierra; y un factor sin created_at tampoco', async () => {
      const rfc = (async () => ({ auth: { mfa: {
        listFactors: async () => ({ data: { totp: verificado }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2', currentAuthenticationMethods: ['otp', 'totp'] }, error: null }),
      } } } as unknown as SupabaseClient)) as ReturnType<typeof sbCon>;
      expect(await pedir('acceso_api', rfc)).toMatch(/inscribió durante esta misma sesión/);
      const sinFecha = sbCon({ totp: [{ id: 'f1', status: 'verified' }], aal: 'aal2', metodos: [entro, verificoHaceCinco] });
      expect(await pedir('acceso_api', sinFecha)).toMatch(/inscribió durante esta misma sesión/);
    });

    it('un factor sin verificar (inscripción a medias) no cuenta: no estorba ni cuenta como «más nuevo»', async () => {
      const sb = sbCon({
        totp: [...verificado, { id: 'a-medias', status: 'unverified', created_at: iso(60_000) }], aal: 'aal2', metodos: [entro, verificoHaceCinco],
      });
      expect(await pedir('cambio_rol', sb)).toBeNull();
    });
  });
});

describe('las dos acciones nuevas (F4 consentimiento MCP, F5 acceso por cookie a la API)', () => {
  it('existen en el catálogo y tienen su mensaje', () => {
    expect(ACCIONES_RIESGO).toContain('mcp_consentimiento');
    expect(ACCIONES_RIESGO).toContain('acceso_api');
  });
  it('sin factor: bloqueo con instrucciones; con AAL2 vigente y factor anterior: pasan', async () => {
    for (const a of ['mcp_consentimiento', 'acceso_api'] as const) {
      const sin = await exigirStepUpAccion('contador', a, {}, { env: ON, ahoraMs: AHORA, sbDe: sbCon({ totp: [] }) });
      expect(sin, a).toMatch(/segundo factor/);
      expect(sin, a).toMatch(/Inscríbelo/);
      const ok = await exigirStepUpAccion('contador', a, {}, {
        env: ON, ahoraMs: AHORA,
        sbDe: sbCon({ totp: verificado, aal: 'aal2', metodos: [{ method: 'otp', timestamp: seg(3 * 3_600_000) }, { method: 'totp', timestamp: seg(60_000) }] }),
      });
      expect(ok, a).toBeNull();
    }
  });
});

describe('cambioFiscalExigeStepUp (pura, R7-A3)', () => {
  const vigente = { rfc: 'AAA010101AAA', modo: 'sandbox' };
  it('RFC distinto, o ninguno previo, lo exige', () => {
    expect(cambioFiscalExigeStepUp(vigente, { rfc: 'BBB020202BBB', modo: 'sandbox' })).toBe(true);
    expect(cambioFiscalExigeStepUp(null, { rfc: 'AAA010101AAA', modo: 'sandbox' })).toBe(true);
    expect(cambioFiscalExigeStepUp({ rfc: null, modo: 'sandbox' }, { rfc: 'AAA010101AAA', modo: 'sandbox' })).toBe(true);
  });
  it('pasar a producción lo exige; seguir en producción o volver a sandbox no', () => {
    expect(cambioFiscalExigeStepUp(vigente, { rfc: 'aaa010101aaa', modo: 'produccion' })).toBe(true);
    expect(cambioFiscalExigeStepUp({ ...vigente, modo: 'produccion' }, { rfc: 'AAA010101AAA', modo: 'produccion' })).toBe(false);
    expect(cambioFiscalExigeStepUp({ ...vigente, modo: 'produccion' }, { rfc: 'AAA010101AAA', modo: 'sandbox' })).toBe(false);
  });
  it('mismo RFC (sin importar mayúsculas) y mismo ambiente: no', () => {
    expect(cambioFiscalExigeStepUp(vigente, { rfc: ' aaa010101aaa ', modo: 'sandbox' })).toBe(false);
  });
  it('perfil vigente ilegible (undefined): cierra', () => {
    expect(cambioFiscalExigeStepUp(undefined, { rfc: 'AAA010101AAA', modo: 'sandbox' })).toBe(true);
  });
});

describe('rolAsignableExigeStepUp (R7-A1)', () => {
  it('dueño y contador sí; encargado, nomina y vacío no', () => {
    expect(rolAsignableExigeStepUp('flota_admin')).toBe(true);
    expect(rolAsignableExigeStepUp('contador')).toBe(true);
    for (const r of ['encargado', 'nomina', 'superadmin', '', null, undefined]) expect(rolAsignableExigeStepUp(r)).toBe(false);
  });
});
