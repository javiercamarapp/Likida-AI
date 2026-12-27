'use client';

// ═══════════════════════════════════════════════════════════════════════════
// LA PRECISIÓN DEL OCR DE UNA CORRIDA — la sección que pinta lo que
// `qa_foto_lectura` midió (migs. 0239/0246).
//
// Las cuatro reglas de esta pantalla, en orden de importancia:
//
//  1. UN `null` SE PINTA «sin medir», JAMÁS 0%. `exactitud: null` significa
//     que no hay ni un campo medido — afirmar 0% sería inventar el peor
//     número posible sobre una medición que no existe.
//  2. EL DESGLOSE POR CAMPO VALE MÁS QUE EL GLOBAL: un 90% global esconde un
//     folio que falla una de cada tres veces, y el folio es lo que el portal
//     de facturación exige. El peor campo se marca.
//  3. LOS NEGATIVOS VAN APARTE. Los papeles que NO son comprobante miden lo
//     único que puede hundir el producto — qué inventa el OCR cuando no hay
//     nada que leer — y diluirlos entre 90 fotos los esconde.
//  4. DEL NÚMERO SE LLEGA A LA FOTO. Cada fila se abre a su medición campo
//     por campo y a la foto firmada: un porcentaje sin poder abrir el caso
//     que lo bajó no se puede accionar.
//
// Moneda, número y porcentaje SOLO por lib/formato.ts.
// ═══════════════════════════════════════════════════════════════════════════

import { usdCorto } from '../usd-corto';
import { useMemo } from 'react';
import { FilaKpi, Insignia, Kpi, Tabla, Tarjeta } from '@/app/ui-proto/piezas';
import { AbrirFirma, AvisoQa, PlegadoQa } from './piezas-qa';
import '../qa.css';
import { mxn, numero, porcentaje, fechaCorta } from '@/lib/formato';
import { NOMBRE_CLAVE_VERDAD, type ClaveVerdad } from '@/lib/admin/qa-tipos';
import { esAlucinacion, type ResumenPrecisionCorrida } from '@/lib/admin/qa-verdad';
import type { FotoFirmada } from './corrida-viva';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { rico } from '@/lib/i18n/rico';

export function MedicionCorrida({ medicion, error, fotos, viva }: {
  medicion: ResumenPrecisionCorrida | null;
  error: string | null;
  fotos: FotoFirmada[];
  viva: boolean;
}) {
  const { t, idioma } = useT('admin_sistema', admin_sistemaEs);
  const urlPorFoto = useMemo(() => new Map(fotos.map((f) => [f.id, f.url])), [fotos]);

  // El campo que PEOR se lee: la exactitud mínima entre los que sí se
  // midieron. Empates: gana el que más errores absolutos tiene.
  const peorCampo = useMemo(() => {
    if (!medicion) return null;
    const medidos = medicion.porCampo.filter((c) => c.exactitud !== null);
    if (medidos.length === 0) return null;
    return medidos.reduce((peor, c) => {
      if (c.exactitud! < peor.exactitud!) return c;
      if (c.exactitud! === peor.exactitud! && c.mal > peor.mal) return c;
      return peor;
    });
  }, [medicion]);

  const sinMedir = <span className="sd">{t('qa_medicion_corrida.sin_medir')}</span>;
  const pct = (v: number | null) => (v === null ? null : porcentaje(v * 100, 1, idioma));

  return (
    <Tarjeta titulo={t('qa_medicion_corrida.la_precision_del_ocr_medida_contra')}>
      <div className="stack">
        {error !== null && <AvisoQa grave>{t('qa_medicion_corrida.la_medicion_no_se_pudo_leer', { error })}</AvisoQa>}

        {error === null && medicion === null && (
          <p className="muted sm">
            {viva
              ? t('qa_medicion_corrida.la_medicion_se_escribe_al_final')
              : t('qa_medicion_corrida.esta_corrida_termino_sin_medicion_escrita')}
          </p>
        )}

        {medicion !== null && (
          <>
            {/* ── Los números de arriba ─────────────────────────────────────── */}
            <div className="qa-texto">
              <FilaKpi columnas={5}>
                <Kpi icono="target"
                  etiqueta={t('qa_medicion_corrida.exactitud_global')}
                  valor={pct(medicion.global.exactitud) ?? sinMedir}
                  sub={medicion.global.exactitud === null
                    ? t('qa_medicion_corrida.ni_un_campo_medido_no_hay')
                    : t('qa_medicion_corrida.acertados_fallados_sobre', { ok: numero(medicion.global.ok, idioma), mal: numero(medicion.global.mal, idioma), medidos: numero(medicion.global.medidos, idioma) })}
                />
                {/* LA PONDERACIÓN DECLARADA, con los dos números a la vista: no
                    fallan igual de caro (un folio mal es un timbrado fallido; una
                    sucursal a medias, una etiqueta), y promediarlos escondería a
                    los dos. La vara por campo es la MISMA de siempre. */}
                <Kpi icono="doc"
                  etiqueta={t('qa_medicion_corrida.fiscales_descriptivos')}
                  valor={<>{pct(medicion.fiscales.exactitud) ?? sinMedir} · {pct(medicion.descriptivos.exactitud) ?? sinMedir}</>}
                  sub={t('qa_medicion_corrida.fiscales_rfc_folio_monto_fecha_medidos', { numero: numero(medicion.fiscales.medidos, idioma), numero2: numero(medicion.descriptivos.medidos, idioma) })}
                />
                <Kpi icono="alert"
                  etiqueta={t('qa_medicion_corrida.el_campo_que_peor_se_lee')}
                  valor={peorCampo === null ? sinMedir : NOMBRE_CLAVE_VERDAD[peorCampo.clave]}
                  sub={peorCampo === null
                    ? t('qa_medicion_corrida.sin_campos_medidos_todavia')
                    : t('qa_medicion_corrida.fallos_de_este_numero_vale_mas', { porcentaje: porcentaje(peorCampo.exactitud! * 100, 1, idioma), numero: numero(peorCampo.mal, idioma), numero2: numero(peorCampo.medidos, idioma) })}
                />
                <Kpi icono="ban"
                  etiqueta={t('qa_medicion_corrida.papeles_que_no_son_comprobante')}
                  valor={medicion.negativos.fotos === 0 ? t('qa_medicion_corrida.ninguno_en_la_corrida') : t('qa_medicion_corrida.de_con_alucinacion', { numero: numero(medicion.negativos.conAlucinacion, idioma), numero2: numero(medicion.negativos.fotos, idioma) })}
                  sub={medicion.negativos.fotos === 0
                    ? t('qa_medicion_corrida.esta_corrida_no_trae_casos_negativos')
                    : medicion.negativos.conAlucinacion === 0
                      ? t('qa_medicion_corrida.los_rechazo_todos_el_veredicto_correcto')
                      : t('qa_medicion_corrida.campo_s_inventados_sobre_papeles_sin', { numero: numero(medicion.negativos.camposAlucinados, idioma) })}
                />
                <Kpi icono="sliders" etiqueta={t('qa_medicion_corrida.fuera_del_denominador')} valor={numero(medicion.global.noMedidos, idioma)} sub={t('qa_medicion_corrida.campos_sin_vara_ilegibles_fallo_tecnico')} />
              </FilaKpi>
            </div>

            {/* ── El desglose por campo: null jamás se pinta como 0% ─────────── */}
            <Tabla
              etiqueta={t('qa_medicion_corrida.exactitud_por_campo')}
              columnas={[
                { titulo: t('qa_medicion_corrida.campo') }, { titulo: t('qa_medicion_corrida.acerto'), num: true }, { titulo: t('qa_medicion_corrida.fallo'), num: true },
                { titulo: t('qa_medicion_corrida.sin_medir'), num: true }, { titulo: t('qa_medicion_corrida.exactitud'), num: true },
              ]}
              filas={medicion.porCampo.map((c) => ({
                clave: c.clave,
                celdas: [
                  <span key="c" className="row">{NOMBRE_CLAVE_VERDAD[c.clave]}{peorCampo !== null && c.clave === peorCampo.clave ? <Insignia tono="critico">{t('qa_medicion_corrida.el_peor')}</Insignia> : null}</span>,
                  numero(c.ok, idioma),
                  <span key="m" className={c.mal > 0 ? 'qa-bad' : undefined}>{numero(c.mal, idioma)}</span>,
                  <span key="n" className="muted">{numero(c.noMedidos, idioma)}</span>,
                  pct(c.exactitud) ?? sinMedir,
                ],
              }))}
            />

            {/* ── Por qué salieron campos del denominador ───────────────────── */}
            {medicion.noMedidosPorMotivo.length > 0 && (
              <PlegadoQa titulo={t('qa_medicion_corrida.los_campos_fuera_del_denominador_por', { numero: numero(medicion.global.noMedidos, idioma) })}>
                <ul className="qa-lista">
                  {medicion.noMedidosPorMotivo.map((m, i) => (
                    <li key={i}>{t('qa_medicion_corrida.campo_2', { numero: numero(m.campos, idioma) })}{m.campos === 1 ? '' : 's'}: {m.motivo}</li>
                  ))}
                </ul>
              </PlegadoQa>
            )}

            {/* ── Foto por foto: del número al caso concreto ────────────────── */}
            <div>
              <p className="muted sm mb">{t('qa_medicion_corrida.las_fotos_medidas_cada_una_con', { numero: numero(medicion.fotos.length, idioma) })}</p>
              <div className="qa-fotos">
                {medicion.fotos.map((f) => {
                  const url = urlPorFoto.get(f.fotoId) ?? null;
                  const alucino = f.medicion.campos.some(esAlucinacion);
                  return (
                    <PlegadoQa
                      key={f.fotoId}
                      titulo={f.etiqueta}
                      resumen={(
                        <>
                          {f.clase === 'no_comprobante' && (
                            <Insignia tono={alucino ? 'critico' : 'gris'}>
                              {alucino ? t('qa_medicion_corrida.no_es_comprobante_y_alucino') : t('qa_medicion_corrida.no_es_comprobante_rechazada_correctamente')}
                            </Insignia>
                          )}
                          <span className="muted sm">{rico(t('qa_medicion_corrida.e0_acertados_fallados_sin_medir_e0', { camposOk: f.medicion.camposOk, camposMal: f.medicion.camposMal, camposNoMedidos: f.medicion.camposNoMedidos }), { e0: (c) => <span>{c}</span> })}</span>
                        </>
                      )}
                    >
                      <div className="row muted sm">
                        <span>{t('qa_medicion_corrida.modelo')} <span className="qa-mono">{f.modelo}</span></span>
                        <span>{t('qa_medicion_corrida.costo', { v: usdCorto(f.costoUsd) })}</span>
                        {url ? <AbrirFirma href={url}>{t('qa_medicion_corrida.abrir_la_foto_firma_60_s')}</AbrirFirma> : <span className="sd">{t('qa_medicion_corrida.foto_sin_firma_ahora_mismo')}</span>}
                      </div>
                      <Tabla
                        etiqueta={t('qa_medicion_corrida.campos_medidos_de_la_foto')}
                        columnas={[{ titulo: t('qa_medicion_corrida.campo') }, { titulo: t('qa_banco_verdad.esperado_la_persona') }, { titulo: t('qa_banco_verdad.leido_el_ocr') }, { titulo: t('qa_banco_verdad.veredicto') }]}
                        filas={f.medicion.campos.map((c) => ({
                          clave: c.clave,
                          celdas: [
                            NOMBRE_CLAVE_VERDAD[c.clave as ClaveVerdad],
                            <ValorCampo key="e" clave={c.clave} v={c.esperado} vacio="—" />,
                            <ValorCampo key="l" clave={c.clave} v={c.leido} vacio={t('qa_medicion_corrida.no_leyo_nada')} />,
                            <span key="v" className="qa-celda">
                              {c.veredicto === 'ok' ? t('qa_medicion_corrida.acerto_2') : c.veredicto === 'mal' ? (esAlucinacion(c) ? t('qa_medicion_corrida.alucino') : t('qa_medicion_corrida.fallo_2')) : t('qa_medicion_corrida.sin_medir')}
                              {c.motivo ? <span className="muted sm">{c.motivo}</span> : null}
                            </span>,
                          ],
                        }))}
                      />
                      {f.motivo && <p className="qa-warn sm">{f.motivo}</p>}
                    </PlegadoQa>
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
    </Tarjeta>
  );
}

/** Moneda y fecha SOLO por lib/formato.ts. */
function ValorCampo({ clave, v, vacio }: { clave: ClaveVerdad; v: string | number | null; vacio: string }) {
  if (v === null || v === undefined || v === '') {
    return <span className="sd">{vacio}</span>;
  }
  if (clave === 'monto') return <>{mxn(Number(v))}</>;
  if (clave === 'fecha') return <span className="nowrap">{fechaCorta(String(v))}</span>;
  return <span className="qa-rompe">{String(v)}</span>;
}
