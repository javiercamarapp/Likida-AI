'use client';

// ═══════════════════════════════════════════════════════════════════════════
// LA CORRIDA EN VIVO + EL VEREDICTO — /admin/qa/<id> (Fase A).
//
// Polling corto (2.5 s, diseño §2.b) contra /api/admin/qa/<id>/estado
// mientras la corrida sigue viva; para al llegar a un estado terminal. El
// veredicto usa el formato de tabla del diseño del ejército
// (INVARIANTE / ESTADO / SEVERIDAD) con cada fila expandible: esperado vs
// real —el mismo patrón esperado/real de sobre_politica—, la conversación
// como burbujas de solo lectura, las fotos y el PDF con URL firmada.
//
// Fallar cerrado en la lectura: si el polling no puede leer, se dice; si el
// motor lleva >90 s sin latido y sigue "corriendo", se dice que pudo haber
// muerto sin escribir su aborto — nunca un spinner eterno con cara de avance.
// ═══════════════════════════════════════════════════════════════════════════

import { usdCorto } from '../usd-corto';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { fechaHoraMx } from '@/lib/formato';
import { Boton, BotonEnlace, EncabezadoPagina, FilaKpi, FilaLista, Insignia, Kpi, Lista, Rejilla, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import '../../bo/bo.css';
import '../qa.css';
import { pillCorrida } from '../pill-corrida';
import { escenarioPorId } from '@/lib/admin/qa-escenarios';
import type { CorridaQA, EstadoPaso, PasoQA, FilaVeredicto } from '@/lib/admin/qa-tipos';
import type { ResumenPrecisionCorrida } from '@/lib/admin/qa-verdad';
import { MedicionCorrida } from './medicion-corrida';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import { rico } from '@/lib/i18n/rico';
import { AbrirFirma, AvisoQa, PlegadoQa } from './piezas-qa';

export interface FotoFirmada { id: string; etiqueta: string; url: string | null }
export interface PdfFirmado { path: string; url: string | null }

const pillPaso = (tx: TSistema = T_SISTEMA_ES): Record<EstadoPaso, { estado: TonoInsignia; etiqueta: string }> => ({
  pendiente: { estado: 'gris', etiqueta: tx('qa_corrida_viva.pendiente') },
  corriendo: { estado: 'gris', etiqueta: tx('qa_corrida_viva.corriendo') },
  ok: { estado: 'ok', etiqueta: 'ok' },
  warn: { estado: 'alerta', etiqueta: 'warn' },
  bad: { estado: 'critico', etiqueta: 'bad' },
});

const pillOraculo = (tx: TSistema = T_SISTEMA_ES): Record<'ok' | 'fallo' | 'no_verificado', { estado: TonoInsignia; etiqueta: string }> => ({
  ok: { estado: 'ok', etiqueta: 'ok' },
  fallo: { estado: 'critico', etiqueta: tx('qa_corrida_viva.fallo') },
  no_verificado: { estado: 'alerta', etiqueta: tx('qa_corrida_viva.no_verificado') },
});

const TERMINALES = new Set(['ok', 'parcial', 'fallo', 'abortada']);

function json(v: unknown): string {
  return typeof v === 'string' ? v : JSON.stringify(v, null, 1);
}

function CuerpoCorrida({ corridaInicial, fotosIniciales, pdfsIniciales, medicionInicial = null, medicionErrorInicial = null }: {
  corridaInicial: CorridaQA;
  fotosIniciales: FotoFirmada[];
  pdfsIniciales: PdfFirmado[];
  medicionInicial?: ResumenPrecisionCorrida | null;
  medicionErrorInicial?: string | null;
}) {
  const { t: tx, idioma } = useT('admin_sistema', admin_sistemaEs);
  const [corrida, setCorrida] = useState(corridaInicial);
  const [fotos, setFotos] = useState(fotosIniciales);
  const [pdfs, setPdfs] = useState(pdfsIniciales);
  const [medicion, setMedicion] = useState<ResumenPrecisionCorrida | null>(medicionInicial);
  const [medicionError, setMedicionError] = useState<string | null>(medicionErrorInicial);
  const [errorLectura, setErrorLectura] = useState<string | null>(null);
  // FE-20: `useState(() => Date.now())` se evalúa en el SERVIDOR al pintar el
  // HTML y otra vez en el NAVEGADOR al hidratar, con dos relojes distintos —
  // React reporta mismatch y "lleva Ns sin dar señales" salta a otro número
  // delante de quien lo está leyendo. `null` hasta que el efecto lo llene: en
  // el primer render los dos lados coinciden porque ninguno tiene reloj, y el
  // aviso de "pudo haber muerto" simplemente no se pinta todavía (no afirma
  // nada en falso, que es la regla).
  const [ahora, setAhora] = useState<number | null>(null);

  const viva = !TERMINALES.has(corrida.estado);

  // El primer reloj, ya en el cliente. Va aparte del polling para que también
  // lo tenga una corrida TERMINADA (donde el intervalo no arranca).
  //
  // Dentro de un `setTimeout` y no en el cuerpo del efecto: `setAhora(...)`
  // síncrono ahí dispara un render en cascada y lo prohíbe
  // `react-hooks/set-state-in-effect` — la regla pide que el estado se mueva
  // desde el CALLBACK de la fuente externa, y aquí la fuente externa es el
  // reloj. Cero de retraso: aterriza en el tick inmediatamente posterior a la
  // hidratación, con el HTML ya idéntico al del servidor, que es todo lo que
  // este arreglo necesita.
  useEffect(() => {
    const t = setTimeout(() => setAhora(Date.now()), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!viva) return;
    const timer = setInterval(async () => {
      setAhora(Date.now());
      try {
        const res = await fetch(`/api/admin/qa/${corrida.id}/estado`, { cache: 'no-store' });
        const cuerpo = await res.json().catch(() => null) as {
          corrida?: CorridaQA; fotos?: FotoFirmada[]; pdfs?: PdfFirmado[];
          medicion?: ResumenPrecisionCorrida | null; medicionError?: string | null; error?: string;
        } | null;
        if (!res.ok || !cuerpo?.corrida) {
          setErrorLectura(cuerpo?.error ?? tx('qa_corrida_viva.no_se_pudo_leer_el_estado', { status: res.status }));
          return;
        }
        setErrorLectura(null);
        setCorrida(cuerpo.corrida);
        if (cuerpo.fotos) setFotos(cuerpo.fotos);
        if (cuerpo.pdfs) setPdfs(cuerpo.pdfs);
        // Una medición ya pintada NO se borra por un poll que venga sin ella:
        // sería cambiar una medición por la ausencia de una.
        if (cuerpo.medicion) setMedicion(cuerpo.medicion);
        setMedicionError(cuerpo.medicionError ?? null);
      } catch (e) {
        setErrorLectura(e instanceof Error ? e.message : String(e));
      }
    }, 2_500);
    return () => clearInterval(timer);
  }, [viva, corrida.id, tx]);

  // ═════════════════════════════════════════════════════════════════════════
  // EL CARRIL COMPLETO — esta pantalla es la que EMPUJA las pasadas.
  //
  // Una corrida de 91 fotos no cabe en una invocación, así que avanza en
  // pasadas y alguien tiene que pedir la siguiente. Lo hace aquí y no un cron
  // a propósito: la corrida es una herramienta de QA que se mira mientras
  // corre, y un cron cada N minutos convertiría siete pasadas en media hora de
  // espera. El precio está DICHO en pantalla (si cierras esto, la corrida se
  // queda pausada donde iba, sin perder nada).
  //
  // El candado contra dos empujones a la vez no vive aquí: la ruta toma la
  // corrida con un UPDATE condicional y la segunda llamada responde sin
  // gastar. El `ref` sólo evita el ruido de pedirlo mil veces.
  // ═════════════════════════════════════════════════════════════════════════
  const empujando = useRef(false);
  const [avisoPasada, setAvisoPasada] = useState<string | null>(null);
  const [errorPasada, setErrorPasada] = useState<string | null>(null);

  useEffect(() => {
    if (!viva || corrida.carril !== 'completo') return;
    let montado = true;
    const empujar = async () => {
      if (empujando.current || !montado) return;
      empujando.current = true;
      try {
        const res = await fetch(`/api/admin/qa/${corrida.id}/continuar`, { method: 'POST', cache: 'no-store' });
        const cuerpo = await res.json().catch(() => null) as { motivo?: string; error?: string } | null;
        if (!montado) return;
        if (!res.ok) {
          setErrorPasada(cuerpo?.error ?? tx('qa_corrida_viva.la_pasada_no_pudo_correr_http', { status: res.status }));
          return;
        }
        setErrorPasada(null);
        setAvisoPasada(cuerpo?.motivo ?? null);
      } catch (e) {
        if (montado) setErrorPasada(e instanceof Error ? e.message : String(e));
      } finally {
        empujando.current = false;
      }
    };
    // El primer empujón sale del `setTimeout` y no del cuerpo del efecto, por
    // la misma razón que el reloj de arriba: la regla `set-state-in-effect`
    // pide que el estado se mueva desde el callback de la fuente externa.
    const t = setTimeout(() => { void empujar(); }, 0);
    const timer = setInterval(() => { void empujar(); }, 5_000);
    return () => { montado = false; clearTimeout(t); clearInterval(timer); };
  }, [viva, corrida.carril, corrida.id, tx]);

  const pill = pillCorrida(tx)[corrida.estado] ?? { estado: 'gris' as TonoInsignia, etiqueta: corrida.estado };
  const sinLatidoS = useMemo(() => {
    if (ahora === null) return null;   // todavía sin reloj del cliente
    const t = new Date(corrida.latidoEn).getTime();
    return Number.isFinite(t) ? Math.round((ahora - t) / 1000) : null;
  }, [corrida.latidoEn, ahora]);
  const enPasada = corrida.pasadaEnVuelo !== null;
  // «Sin señales» sólo alarma cuando de verdad DEBERÍA haberlas: en el carril
  // rápido siempre, y en el completo únicamente mientras una pasada tiene la
  // corrida tomada. Una corrida completa PAUSADA entre pasadas no da señales y
  // eso no es que se haya muerto — pintarlo en rojo enseñaría a ignorar el
  // aviso, que es la peor manera de perder una alarma que sí importa.
  const posiblementeMuerta = viva && sinLatidoS !== null && sinLatidoS > 90
    && (corrida.carril === 'rapido' || enPasada);
  const av = corrida.avance;

  const vacioVeredicto = viva ? tx('qa_corrida_viva.los_oraculos_corren_al_final_de') : tx('qa_corrida_viva.esta_corrida_termino_sin_veredicto_los');
  const etiquetaDeFoto = (fid: string) => fotos.find((f) => f.id === fid)?.etiqueta ?? fid;

  return (
    <div className="stack">
      {/* ── Avisos de lectura (fallar cerrado, dicho) ─────────────────── */}
      {errorLectura && <AvisoQa grave>{tx('qa_corrida_viva.no_se_pudo_leer_el_estado_2', { errorLectura })}</AvisoQa>}
      {posiblementeMuerta && <AvisoQa grave>{tx('qa_corrida_viva.el_motor_lleva_s_sin_dar', { sinLatidoS, tenantNombre: corrida.tenantNombre })}</AvisoQa>}

      {/* ── El renglón resumen ────────────────────────────────────────── */}
      <div className="qa-texto">
        <FilaKpi>
          <Kpi icono="pulse" etiqueta={tx('salud_sistema.estado')} valor={<Insignia tono={pill.estado}>{pill.etiqueta}</Insignia>} sub={corrida.motivo ?? undefined} />
          <Kpi icono="route"
            etiqueta={tx('qa_corrida_viva.carril')}
            valor={corrida.carril === 'completo' ? tx('qa_corrida_viva.completo_en_varias_pasadas') : tx('qa_corrida_viva.rapido_en_un_solo_proceso')}
            sub={corrida.carril === 'completo'
              ? `${tx('qa_corrida_viva.pasada', { pasadas: corrida.pasadas })} ${enPasada ? tx('qa_corrida_viva.trabajando_ahora') : viva ? tx('qa_corrida_viva.pausada_entre_pasadas') : tx('qa_corrida_viva.terminada')}`
              : undefined}
          />
          <Kpi icono="coins" etiqueta={tx('qa_corrida_viva.costo_hasta_ahora_real')} valor={usdCorto(corrida.costoUsdTotal ?? 0)} sub={tx('qa_corrida_viva.costo_registrado_nunca_estimado')} />
          <Kpi icono="building"
            etiqueta={tx('qa_corrida_viva.flota_de_prueba')} valor={corrida.tenantNombre}
            sub={`${corrida.inicio ? tx('qa_corrida_viva.inicio', { v: fechaHoraMx(corrida.inicio, idioma) }) : tx('qa_corrida_viva.sin_arrancar')}${corrida.fin ? ` · ${tx('qa_corrida_viva.fin', { v: fechaHoraMx(corrida.fin, idioma) })}` : ''}`}
          />
        </FilaKpi>
      </div>

      {/* ── EL AVANCE DEL CARRIL COMPLETO ─────────────────────────────
          Cuántas van, cuántas faltan, y —si se cortó— POR QUÉ y CUÁLES
          quedaron sin turno. Todo medido: cada número sale de una fila de
          `qa_corrida_foto`, ninguno de una resta a ojo. */}
      {corrida.carril === 'completo' && av !== null && (
        <Tarjeta titulo={tx('qa_corrida_viva.el_avance_foto_por_foto')}>
          <div className="stack">
            <div className="row sm">
              <span className="qa-gran"><b>{av.ok}</b> <span className="muted">{tx('qa_corrida_viva.de_fotos_procesadas', { total: av.total })}</span></span>
              {av.sinTurno > 0 && <span className="muted">{tx('qa_corrida_viva.sin_turno_todavia', { sinTurno: av.sinTurno })}</span>}
              {av.enVuelo > 0 && <span className="muted">{tx('qa_corrida_viva.en_vuelo', { enVuelo: av.enVuelo })}</span>}
              {av.bad > 0 && <span className="qa-bad">{tx('qa_corrida_viva.con_fallo', { bad: av.bad })}</span>}
              {av.interrumpidas > 0 && (
                <span className="qa-warn">{tx(av.interrumpidas === 1 ? 'qa_corrida_viva.interrumpida_una' : 'qa_corrida_viva.interrumpida_varias', { interrumpidas: av.interrumpidas })}{' '}{tx('qa_corrida_viva.una_pasada_murio_con_ellas_en')}</span>
              )}
            </div>
            <progress className="qa-barra" value={av.ok + av.bad} max={Math.max(av.total, 1)} aria-label={tx('qa_corrida_viva.avance_de_la_corrida')} />

            {corrida.corte !== null && (
              <AvisoQa grave={corrida.corte === 'dinero'}>
                {corrida.corte === 'dinero'
                  ? tx('qa_corrida_viva.la_ultima_pasada_paro_por_dinero')
                  : tx('qa_corrida_viva.la_ultima_pasada_paro_por_reloj')}
              </AvisoQa>
            )}

            {av.sinTurnoIds.length > 0 && (
              <PlegadoQa titulo={tx('qa_corrida_viva.las_que_no_han_tenido_turno', { length: av.sinTurnoIds.length })}>
                <ul className="qa-lista qa-alto">{av.sinTurnoIds.map((fid) => <li key={fid}>{etiquetaDeFoto(fid)}</li>)}</ul>
              </PlegadoQa>
            )}

            {viva && <p className="muted sm">{tx('qa_corrida_viva.esta_pantalla_es_la_que_empuja')}</p>}
            {avisoPasada && <p className="muted qa-mono">{avisoPasada}</p>}
            {errorPasada && <AvisoQa grave>{tx('qa_corrida_viva.la_pasada_no_pudo_correr', { errorPasada })}</AvisoQa>}
          </div>
        </Tarjeta>
      )}

      {/* ── Los pasos (el ledger en vivo) ─────────────────────────────── */}
      <Tarjeta variante="flush" titulo={tx('qa_corrida_viva.la_corrida_paso_a_paso')}>
        <Tabla
          etiqueta={tx('qa_corrida_viva.la_corrida_paso_a_paso')}
          columnas={[{ titulo: '#' }, { titulo: tx('qa_corrida_viva.paso') }, { titulo: tx('qa_pantalla.costo_real'), num: true }, { titulo: tx('salud_sistema.estado') }]}
          filas={corrida.pasos.map((p: PasoQA) => {
            const pp = pillPaso(tx)[p.estado] ?? pillPaso(tx).pendiente;
            return {
              clave: String(p.n),
              celdas: [
                p.n,
                <span key="p" className="qa-celda">{p.nombre}{p.detalle ? <span className="muted sm">{p.detalle}</span> : null}</span>,
                p.costoUsd > 0 ? usdCorto(p.costoUsd) : '—',
                <Insignia key="e" tono={pp.estado}>{pp.etiqueta}</Insignia>,
              ],
            };
          })}
          vacio={{ titulo: tx('qa_corrida_viva.todavia_no_arranca_el_primer_paso'), sub: viva ? tx('qa_corrida_viva.esta_pantalla_se_actualiza_sola_cada') : undefined, icono: 'clock' }}
        />
      </Tarjeta>

      {/* ── El veredicto: cada invariante se abre a lo esperado y lo real ── */}
      <Tarjeta variante="flush" titulo={tx('qa_corrida_viva.el_veredicto_el_llm_explora_el')}>
        {corrida.veredicto === null ? <Vacio titulo={vacioVeredicto} icono="checkc" /> : (
          <Tabla
            etiqueta={tx('qa_corrida_viva.veredicto_por_invariante')}
            columnas={[{ titulo: tx('qa_corrida_viva.invariante') }, { titulo: tx('salud_sistema.estado') }, { titulo: tx('trust_safety.severidad') }]}
            filas={corrida.veredicto.map((v: FilaVeredicto) => {
              const pv = pillOraculo(tx)[v.estado];
              return {
                clave: v.invariante,
                celdas: [
                  <PlegadoQa key="i" titulo={v.invariante}>
                    <span><b>{tx('qa_corrida_viva.esperado')}</b> <code className="qa-mono">{json(v.esperado)}</code></span>
                    <span><b>{tx('qa_corrida_viva.real')}</b> <code className="qa-mono">{json(v.real)}</code></span>
                    {v.detalle ? <span className="muted">{v.detalle}</span> : null}
                    <span className="muted qa-mono">{v.oraculo}</span>
                  </PlegadoQa>,
                  <Insignia key="e" tono={pv.estado}>{pv.etiqueta}</Insignia>,
                  v.estado === 'ok' ? '—' : v.severidad,
                ],
              };
            })}
          />
        )}
      </Tarjeta>

      {/* ── La precisión del OCR, medida ──────────────────────────────── */}
      <MedicionCorrida medicion={medicion} error={medicionError} fotos={fotos} viva={viva} />

      {/* ── Evidencia clicable ────────────────────────────────────────── */}
      <Rejilla cols="g2">
        <Tarjeta titulo={tx('qa_corrida_viva.la_conversacion_evidencia_solo_lectura')}>
          {corrida.turnos.length === 0
            ? <Vacio icono="chat" titulo={viva ? tx('qa_corrida_viva.los_turnos_aparecen_al_cierre_de') : tx('qa_corrida_viva.no_quedo_conversacion_registrada')} />
            : (
              <div className="chat qa-chat qa-alto" tabIndex={0} role="group" aria-label={tx('qa_corrida_viva.la_conversacion_evidencia_solo_lectura')}>
                {corrida.turnos.map((t, i) => (
                  <div key={i} className={t.rol === 'user' ? 'msg u' : 'msg a'}><b>{t.rol === 'user' ? tx('qa_corrida_viva.chofer_sintetico') : 'Likida'}</b>{t.texto}</div>
                ))}
              </div>
            )}
        </Tarjeta>

        <Tarjeta titulo={tx('qa_corrida_viva.fotos_y_pdf_de_esta_corrida')}>
          <Lista etiqueta={tx('qa_corrida_viva.fotos_y_pdf_de_esta_corrida')}>
            {fotos.map((f) => (
              <FilaLista key={f.id} icono="eye" titulo={f.etiqueta}
                fin={f.url ? <AbrirFirma href={f.url}>{tx('qa_corrida_viva.abrir_firma_60_s')}</AbrirFirma> : <span className="sd">{tx('qa_corrida_viva.sin_firma')}</span>} />
            ))}
            {pdfs.map((p) => (
              <FilaLista key={p.path} icono="doc" titulo={<span className="qa-mono">{p.path.split('/').pop()}</span>}
                fin={p.url ? <AbrirFirma href={p.url}>{tx('qa_corrida_viva.abrir_pdf_firma_60_s')}</AbrirFirma> : <span className="sd">{tx('qa_corrida_viva.borrado_con_el_tenant_retencion_conservar')}</span>} />
            ))}
          </Lista>
          {(corrida.pdfs ?? []).length === 0 ? <p className="muted sm mt">{viva ? tx('qa_corrida_viva.el_pdf_aparece_si_el_cierre') : tx('qa_corrida_viva.no_quedo_pdf_registrado_en_esta')}</p> : null}
        </Tarjeta>
      </Rejilla>

      {/* ── La limpieza, dicha ────────────────────────────────────────── */}
      {corrida.limpieza && (
        <AvisoQa icono="checkc">{rico(tx('qa_corrida_viva.e0_limpieza_e0', { limpieza: corrida.limpieza }), { e0: (c) => <strong>{c}</strong> })}</AvisoQa>
      )}
    </div>
  );
}

/** La pantalla de una corrida: UN solo marco (encabezado y cuerpo). Si la lectura de la corrida falló (`errorLectura`), lo dice en lugar del cuerpo: no es que no exista, es que no se pudo mirar. */
export function CorridaViva({ corridaInicial = null, errorLectura = null, ...resto }: {
  corridaInicial?: CorridaQA | null;
  errorLectura?: string | null;
  fotosIniciales?: FotoFirmada[];
  pdfsIniciales?: PdfFirmado[];
  medicionInicial?: ResumenPrecisionCorrida | null;
  medicionErrorInicial?: string | null;
}) {
  const { t: tx } = useT('admin_sistema', admin_sistemaEs);
  const router = useRouter();
  return (
    <>
      <EncabezadoPagina
        titulo={corridaInicial ? tx('qa_corrida_viva.corrida', { v: corridaInicial.id.slice(0, 8) }) : tx('qa_corrida_viva.calidad')}
        sub={corridaInicial
          ? tx('qa_corrida_viva.escenario_el_avance_el_veredicto_y', { v: escenarioPorId(corridaInicial.escenario)?.nombre ?? corridaInicial.escenario })
          : tx('qa_corrida_viva.la_corrida_de_pruebas_reales_no')}
        acciones={<BotonEnlace href="/admin/corridas">{tx('corridas_id.volver_a_corridas')}</BotonEnlace>}
      />
      {corridaInicial ? (
        <CuerpoCorrida corridaInicial={corridaInicial} fotosIniciales={resto.fotosIniciales ?? []} pdfsIniciales={resto.pdfsIniciales ?? []} medicionInicial={resto.medicionInicial} medicionErrorInicial={resto.medicionErrorInicial} />
      ) : (
        <div role="alert">
          <Tarjeta>
            <Vacio icono="alert" titulo={tx('qa_corrida_viva.no_se_pudo_leer_la_corrida', { v: errorLectura ?? '' })}>
              <Boton icono="refresh" onClick={() => router.refresh()}>{tx('qa_corrida_viva.reintentar')}</Boton>
            </Vacio>
          </Tarjeta>
        </div>
      )}
    </>
  );
}
