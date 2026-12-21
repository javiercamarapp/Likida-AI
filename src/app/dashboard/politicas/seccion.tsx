import { getT, idiomaActual } from '@/lib/i18n/servidor';
import { rico } from '@/lib/i18n/rico';
import { revalidatePath } from 'next/cache';
import { getConfig } from '@/lib/likida/config';
import { etiquetaConcepto as etiquetaConceptoEs } from '@/lib/likida/cuadre/engine';
import { guardarPolitica, armarPolitica, mensajeParaPantalla } from '@/lib/likida/administracion';
import { mxn } from '@/lib/utils';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { Insignia, Tabla } from '@/app/ui-proto/piezas';
import { AvisoCompacto, CampoTexto, Casilla, EstadoError, FormaConAviso, Tarjeta, type ResultadoAccion } from '../agentes/piezas';
import '../agentes/liquidacion/proto.css';
/** Los conceptos que el motor sabe etiquetar (`label()` en engine.ts). Un
 *  concepto fuera de esta lista no rompe nada, pero tampoco tiene renglón: por
 *  eso los que ya estén guardados se conservan aunque no aparezcan aquí. */
const CLAVE_CONCEPTO = {
  diesel: 'pol.concepto.diesel', caseta: 'pol.concepto.caseta', factura: 'pol.concepto.factura', alimentacion: 'pol.concepto.alimentacion',
  hospedaje: 'pol.concepto.hospedaje', transporte: 'pol.concepto.transporte', flete: 'pol.concepto.flete', viaticos: 'pol.concepto.viaticos', otro: 'pol.concepto.otro',
} as const;
const CONCEPTOS = ['diesel', 'caseta', 'factura', 'alimentacion', 'hospedaje', 'transporte', 'flete', 'viaticos', 'otro'] as const;

/**
 * Políticas (PASO 23) — los topes REALES contra los que el motor cuadra cada
 * viaje de esta flota, leídos de `tenant.config.politica` con `getConfig()`,
 * que es la misma función que usa el motor. No es una pantalla informativa:
 * es la regla que decide si un gasto sale marcado.
 *
 * `politica_gasto` (la tabla) NO se lee aquí a propósito: está MUERTA — su
 * propio comentario en el esquema lo dice, no la lee nadie. Enseñarla haría
 * que el dueño edite mentalmente una regla que el motor no aplica.
 *
 * SE PUEDE EDITAR DESDE AQUÍ (antes se cambiaba con SQL a mano). Dos cuidados
 * que no son obvios:
 *
 *  1. `fusionarConfig` REEMPLAZA los arreglos completos, no los fusiona renglón
 *     por renglón. Así que lo que se guarda es la política entera, y por eso el
 *     formulario tiene que mandar TODOS los renglones vigentes, no solo el que
 *     se tocó.
 *  2. Por (1), las reglas POR RUTA se perderían: este formulario se indexa por
 *     concepto y no tiene dónde ponerlas. Se conservan aparte, verbatim, y se
 *     enseñan como de solo lectura. Borrarle a una flota su tope de casetas de
 *     una ruta concreta —en silencio, por guardar otra cosa— es el tipo de daño
 *     que nadie relaciona con esta pantalla tres semanas después.
 */
export async function SeccionPolitica({ sp, tenantId, rol }: { sp: { vista?: string; tenant?: string; rol?: string }; tenantId: string; rol: string }) {
  const { t: tr } = await getT('dinero');
  const { t: tb } = await getT('dashboard_b');
  const etiquetaConcepto = (c: string) => { const k = c as keyof typeof CLAVE_CONCEPTO; return k in CLAVE_CONCEPTO ? tb(CLAVE_CONCEPTO[k]) : etiquetaConceptoEs(c); };
  const puedeEditar = puedeAdministrar(rol);

  let config;
  try {
    config = await getConfig(tenantId);
  } catch {
    config = null;
  }

  // ¿La política que se ve es SUYA o la heredada de la base? `getConfig` ya las
  // fusionó y no lo distingue, así que se pregunta por la fila cruda. Importa
  // decirlo: al guardar por primera vez, la flota deja de seguir la base.
  //
  // H35 (auditoría 24): esta lectura no comprobaba `error` — una consulta
  // caída se leía IGUAL que "no tiene política propia" (`data` undefined →
  // `Array.isArray(undefined)` → `false`), y la pantalla afirmaba «Heredada
  // de la base» sobre una flota que quizás SÍ tiene la suya: no es lo mismo
  // «no se pudo saber» que «usa la de la base», y la primera lectura, mal
  // etiquetada como la segunda, empuja al dueño a guardar de nuevo creyendo
  // que apenas está declarando su primera política.
  let politicaPropia = false;
  let politicaPropiaFalloLectura = false;
  if (config) {
    const { data, error } = await supabaseAdmin().from('tenant').select('config').eq('id', tenantId).maybeSingle();
    if (error) {
      politicaPropiaFalloLectura = true;
    } else {
      const cfg = data?.config as { politica?: unknown } | null;
      politicaPropia = Array.isArray(cfg?.politica);
    }
  }

  const politica = config?.politica ?? [];
  const porRuta = politica.filter((p) => p.ruta);
  const generales = politica.filter((p) => !p.ruta);
  const deConcepto = (c: string) => generales.find((p) => p.concepto === c);

  async function accionGuardar(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    // A37-S20-02: el MISMO resolutor que la página (con `sp`): `?vista=demo`,
    // `?tenant=` y la cookie del selector se resuelven igual al pintar y al
    // guardar. Antes la action leía solo la sesión y, con `?vista=demo`,
    // escribía la política de la demo en la flota elegida en el selector.
    const s = await resolverTenantAtadoOLanza('/dashboard/politicas', sp, tenantId);
    if (!puedeAdministrar(s.rol)) {
      return { error: tr('politicas.page.tuRolNoPuede') };
    }
    const t = s.tenantId;

    // `armarPolitica` repone las reglas por ruta, que este formulario no edita
    // y que guardar sin ellas borraría. Vive en administracion.ts porque puede
    // perder datos y eso tiene que estar probado, no confiado a la vista.
    let completa;
    let porRutaVigente: ReturnType<typeof armarPolitica> = [];
    try {
      // A37-S20-02: las reglas por ruta se releen AQUÍ, de la flota que se va a
      // escribir — la copia del render puede estar obsoleta si otra sesión las
      // cambió, y guardar con ella las borraría o resucitaría en silencio.
      const vigente = await getConfig(t);
      porRutaVigente = vigente.politica.filter((p) => p.ruta);
      completa = armarPolitica(
        CONCEPTOS.map((c) => ({
          concepto: c,
          tope: String(fd.get(`tope_${c}`) ?? ''),
          exigeCfdi: fd.get(`cfdi_${c}`) === 'on',
        })),
        porRutaVigente,
      );
      await guardarPolitica(t, completa);
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'guardar la política', await idiomaActual()) };
    }

    revalidatePath('/dashboard/politicas');
    revalidatePath('/dashboard/agentes/liquidacion/configuracion');
    const propios = completa.length - porRutaVigente.length;
    return {
      ok: tr('politicas.page.politicaGuardadaConceptoS', { propios, v: porRutaVigente.length > 0 ? tr('politicas.page.masPorRutaQue', { length: porRutaVigente.length }) : '' }),
    };
  }

  if (config === null) {
    return <section id="politica" className="liqp-sec"><Tarjeta titulo={tr('politicas.page.topesPorConcepto')}><EstadoError reintentar>{tr('politicas.page.noSePudoLeer')}</EstadoError></Tarjeta></section>;
  }
  type FilaFiscal = { concepto: string; valor: string; nota: string };
  const filasFiscales: FilaFiscal[] = [
    { concepto: tr('politicas.page.topeDiarioDeAlimentacion'), valor: mxn(config.estimulos.viaticosTopeFiscalDiarioMxn), nota: tr('politicas.page.lisrArt28V') },
    { concepto: tr('politicas.page.topeDeGastoEn'), valor: mxn(config.estimulos.efectivoTopeMxn), nota: tr('politicas.page.lisrArt27Iii') },
    { concepto: tb('pol.peaje'), valor: `${Math.round(config.estimulos.peajeFactor * 100)}%`, nota: tr('politicas.page.estimuloDeAutopistasLif') },
    { concepto: tr('politicas.page.desviacionDeConsumo'), valor: `${Math.round(config.tabulador.umbralDesviacion * 100)}%`, nota: tr('politicas.page.aPartirDeAqui') },
  ];
  const estado = politicaPropiaFalloLectura
    ? <Insignia tono="alerta">{tr('politicas.page.noSePudoSaber')}</Insignia>
    : !politicaPropia ? <Insignia>{tr('politicas.page.heredadaDeLaBase')}</Insignia> : undefined;
  const sinTope = <span className="muted">{tr('politicas.page.sinTope')}</span>;
  return (
    <section id="politica" className="stack liqp-sec">
      <Tarjeta titulo={tr('politicas.page.topesPorConcepto')} acciones={estado}>
        {puedeEditar ? (
          <>
            <FormaConAviso accion={accionGuardar} boton={tr('politicas.page.guardarPolitica')} columnas="md:grid-cols-1">
              <Tabla etiqueta={tr('politicas.page.topesPorComprobanteMxn')}
                columnas={[{ titulo: tr('politicas.page.concepto') }, { titulo: tr('politicas.page.topePorComprobanteMxn') }, { titulo: tr('politicas.page.exigeFacturaCfdi') }]}
                filas={CONCEPTOS.map((c) => ({
                  clave: c,
                  celdas: [
                    etiquetaConcepto(c),
                    <CampoTexto key="t" id={`tope_${c}`} name={`tope_${c}`} tipo="number" step="0.01" min="0" etiqueta={tr('politicas.page.topeDe', { concepto: etiquetaConcepto(c) })} etiquetaOculta
                      defaultValue={deConcepto(c)?.topeMonto ?? ''} placeholder={tr('politicas.page.sinTope')} />,
                    <Casilla key="f" id={`cfdi_${c}`} name={`cfdi_${c}`} etiqueta={tr('politicas.page.exigirCfdiPara', { concepto: etiquetaConcepto(c) })} defaultChecked={deConcepto(c)?.requiereCfdi ?? false} />,
                  ],
                }))} />
            </FormaConAviso>
            <p className="muted sm liqp-pie">
              {rico(tr('politicas.page.vacioEsNota'), { strong: (c) => <strong>{c}</strong>, strong2: (c) => <strong>{c}</strong> })}
              {politicaPropiaFalloLectura
                ? ' ' + tr('politicas.page.noSePudoLeer2')
                : !politicaPropia && ' ' + tr('politicas.page.estaFlotaTodaviaUsa')}
            </p>
          </>
        ) : (
          <Tabla etiqueta={tr('politicas.page.topesPorComprobantePor')}
            columnas={[{ titulo: tr('politicas.page.concepto') }, { titulo: tr('politicas.page.topePorComprobante'), num: true }, { titulo: tr('politicas.page.exigeFacturaCfdi') }]}
            filas={politica.map((p) => ({
              clave: `${p.concepto}-${p.ruta ?? ''}`,
              celdas: [etiquetaConcepto(p.concepto), p.topeMonto === undefined ? sinTope : mxn(p.topeMonto), p.requiereCfdi ? <Insignia key="s" tono="alerta">{tr('politicas.page.si')}</Insignia> : tr('politicas.page.no')],
            }))}
            vacio={{ titulo: tr('politicas.page.sinTopesConfigurados'), sub: tr('politicas.page.estaFlotaNoTiene') }} />
        )}
      </Tarjeta>
      <div className="grid g2">
        {porRuta.length > 0 ? (
          <Tarjeta titulo={tr('politicas.page.reglasPorRuta')}>
            <Tabla etiqueta={tr('politicas.page.reglasPorRuta')}
              columnas={[{ titulo: tr('politicas.page.concepto') }, { titulo: tr('politicas.page.ruta') }, { titulo: tr('politicas.page.tope'), num: true }]}
              filas={porRuta.map((p) => ({ clave: `${p.concepto}-${p.ruta}`, celdas: [etiquetaConcepto(p.concepto), p.ruta, p.topeMonto === undefined ? '—' : mxn(p.topeMonto)] }))} />
            <p className="muted sm liqp-pie">{tr('politicas.page.deSoloLecturaEl')}</p>
          </Tarjeta>
        ) : null}
        <Tarjeta titulo={tr('politicas.page.topesFiscalesQueAplica')}>
          <Tabla etiqueta={tr('politicas.page.topesFiscales')}
            columnas={[{ titulo: tr('politicas.page.concepto') }, { titulo: tr('politicas.page.tope'), num: true }, { titulo: tb('pol.fundamento') }]}
            filas={filasFiscales.map((f) => ({ clave: f.concepto, celdas: [f.concepto, f.valor, <span key="n" className="muted">{f.nota}</span>] }))} />
          <AvisoCompacto tono="info" resumen={tr('politicas.page.losTopesFiscalesDe')} mas={tr('politicas.page.losViaticosPorRuta')} />
        </Tarjeta>
      </div>
    </section>
  );
}
