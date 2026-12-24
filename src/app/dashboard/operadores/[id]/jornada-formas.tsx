'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import {
  AvisoResultado, Boton, BotonCajon, BotonConfirmar, CampoSelect, CampoTexto, Disclosure,
} from '../../agentes/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { operacion as operacionEs } from '@/lib/i18n/es/operacion';
import { fechaHoraMx } from '@/lib/formato';
import type { Asiento, JornadaCompuesta } from '@/lib/likida/jornada/modelo';
import type { RiesgoDia } from '@/lib/likida/jornada/riesgo';

// ═══════════════════════════════════════════════════════════════════════════
// LAS CORRECCIONES DE LA JORNADA: ninguna sobreescribe una hora.
//
// Corregir son DOS actos: ANULAR la marca con su motivo (se queda en el expediente, con quién y cuándo) y AGREGAR la correcta, que queda
// firmada. Un registro laboral que se edita sin dejar rastro deja de probar lo que dice (LFT 805). Por eso las anuladas se enseñan y la
// hora nunca viene precargada: una hora por omisión, firmada sin mirar, es una cifra inventada.
// ═══════════════════════════════════════════════════════════════════════════

export type ResultadoJornada = { ok: true; mensaje: string } | { ok: false; error: string } | null;
export type AccionJornada = (previo: ResultadoJornada, fd: FormData) => Promise<ResultadoJornada>;
export interface AccionesJornada { anular: AccionJornada; capturar: AccionJornada; cerrar: AccionJornada }

export interface FilaJornada {
  jornadaId: string;
  dia: string;
  estado: 'abierto' | 'cerrado';
  cerradoPorEmail: string | null;
  conformeOperadorEn: string | null;
  jornada: JornadaCompuesta;
  riesgo: RiesgoDia;
}

const useTr = () => useT('operacion', operacionEs);

function Guardar({ texto }: { texto: string }) {
  const { pending } = useFormStatus();
  const { t } = useTr();
  return <Boton type="submit" variante="primary" tamano="sm" loading={pending}>{pending ? t('opj.guardando') : texto}</Boton>;
}

/** El detalle de UN día: lo que vio el motor, sus marcas y, si el rol y el patio lo permiten, las correcciones. */
export function PanelDia({ fila, acciones }: { fila: FilaJornada; acciones: AccionesJornada | null }) {
  const { t, tp, idioma } = useTr();
  const { jornada: j, riesgo } = fila;
  // El resultado de anular y de cerrar vive AQUÍ y no en su formulario: al salir bien, ese formulario desaparece y se llevaría el aviso.
  const [estado, corregir] = useActionState(async (previo: ResultadoJornada, fd: FormData): Promise<ResultadoJornada> => {
    if (!acciones) return null;
    return fd.get('correccion') === 'cerrar' ? acciones.cerrar(previo, fd) : acciones.anular(previo, fd);
  }, null);
  // `sueltos` va en la lista: una marca viva que no encajó y no se enseñara sería imposible de anular.
  const vivos: Asiento[] = [
    ...(j.inicio ? [j.inicio] : []),
    ...j.descansos.flatMap((d) => [d.inicio, ...(d.fin ? [d.fin] : [])]),
    ...j.sueltos,
    ...(j.fin ? [j.fin] : []),
  ];
  return (
    <div className="ag-pila">
      <p className="muted sm">
        {fila.estado === 'cerrado' ? t('opj.dia.cerrado', { quien: fila.cerradoPorEmail ?? t('opj.sin_firma') }) : t('opj.dia.abierto')}{' '}
        {fila.conformeOperadorEn ? t('opj.dia.conforme') : t('opj.dia.sin_conforme')}
      </p>
      {j.huecos.length + riesgo.senales.length + riesgo.noEvaluado.length > 0 ? (
        <ul className="liqp-porque">
          {j.huecos.map((h) => <li key={h.clase}>{h.dice}</li>)}
          {riesgo.senales.map((s, i) => <li key={`${s.clase}-${i}`}>{s.esExceso ? <b>{s.dice}</b> : s.dice}{s.fundamento ? <span className="muted sm"> {s.fundamento}</span> : null}</li>)}
          {riesgo.noEvaluado.map((n) => <li key={n} className="muted sm">{n}</li>)}
        </ul>
      ) : null}
      <AvisoResultado estado={estado} />
      {vivos.length === 0 ? <p>{t('opj.sin_marcas')}</p> : <ListaMarcas vivos={vivos} corregir={acciones ? corregir : null} />}
      {j.anulados.length > 0 ? (
        <Disclosure variante="linea" titulo={tp('opj.anuladas', j.anulados.length)}>
          <ul className="liqp-lista">
            {j.anulados.map((a) => (
              <li key={a.id}>
                <s>{t(`opj.tipo.${a.tipo}`)} · {fechaHoraMx(a.momento, idioma)}</s>
                <span className="muted sm liqp-ayuda">
                  {t('opj.anulada_por', { quien: a.anuladoPorEmail ?? t('opj.sin_firma'), cuando: fechaHoraMx(a.anuladoEn, idioma), motivo: a.anuladoMotivo ?? '' })}
                </span>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      {acciones ? (
        <>
          <FormaMarca jornadaId={fila.jornadaId} anulados={j.anulados} capturar={acciones.capturar} />
          {fila.estado === 'abierto' ? (
            <form action={corregir} className="liqp-bloque">
              <input type="hidden" name="correccion" value="cerrar" />
              <input type="hidden" name="jornadaId" value={fila.jornadaId} />
              <BotonConfirmar tono="normal" etiqueta={t('opj.cerrar')} titulo={t('opj.cerrar')} descripcion={t('opj.cerrar.texto')} etiquetaConfirmar={t('opj.cerrar.si')} />
            </form>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function ListaMarcas({ vivos, corregir }: { vivos: Asiento[]; corregir: ((fd: FormData) => void) | null }) {
  const { t, idioma } = useTr();
  return (
    <ul className="liqp-lista">
      {vivos.map((a) => (
        <li key={a.id}>
          <b>{t(`opj.tipo.${a.tipo}`)}</b> · {fechaHoraMx(a.momento, idioma)}
          <span className="muted sm liqp-ayuda">
            {[t(`opj.proc.${a.procedencia}`), a.registradoPorEmail, a.nota, a.corrigeA ? t('opj.corrige') : null].filter(Boolean).join(' · ')}
          </span>
          {corregir ? (
            <Disclosure variante="linea" titulo={t('opj.anular')}>
              <form action={corregir} className="liqp-forma">
                <input type="hidden" name="correccion" value="anular" />
                <input type="hidden" name="asientoId" value={a.id} />
                <CampoTexto name="motivo" etiqueta={t('opj.motivo')} obligatorio minLength={5} maxLength={300} placeholder={t('opj.motivo.ph')} autoComplete="off" />
                <BotonConfirmar etiqueta={t('opj.anular')} titulo={t('opj.anular.titulo')} descripcion={t('opj.anular.texto')} etiquetaConfirmar={t('opj.anular.si')} />
              </form>
            </Disclosure>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Agregar una marca: en un día con expediente (`jornadaId`) o en el día de la fecha que se escriba. */
export function FormaMarca({ jornadaId, anulados = [], capturar }: { jornadaId?: string; anulados?: Asiento[]; capturar: AccionJornada }) {
  const { t, idioma } = useTr();
  const [estado, accion] = useActionState(capturar, null);
  return (
    <form action={accion} className="liqp-bloque">
      {jornadaId ? <><b>{t('opj.agregar')}</b><input type="hidden" name="jornadaId" value={jornadaId} /></> : null}
      <p className="muted sm">{t('opj.agregar.nota')}{jornadaId ? null : ` ${t('opj.agregar.nuevo_dia')}`}</p>
      <div className="ag-cuad">
        <CampoSelect name="tipo" etiqueta={t('opj.que')} defaultValue="inicio_jornada">
          <option value="inicio_jornada">{t('opj.tipo.inicio_jornada')}</option>
          <option value="inicio_descanso">{t('opj.tipo.inicio_descanso')}</option>
          <option value="fin_descanso">{t('opj.tipo.fin_descanso')}</option>
          <option value="fin_jornada">{t('opj.tipo.fin_jornada')}</option>
        </CampoSelect>
        <CampoTexto name="momento" tipo="datetime-local" etiqueta={t('opj.cuando')} obligatorio />
        {/* Solo se ofrece corregir lo YA anulado: el vínculo dice cuál de las anuladas sustituye esta hora. */}
        {anulados.length > 0 ? (
          <CampoSelect name="corrigeA" etiqueta={t('opj.corrige.q')} defaultValue="">
            <option value="">{t('opj.corrige.no')}</option>
            {anulados.map((a) => <option key={a.id} value={a.id}>{t(`opj.tipo.${a.tipo}`)} · {fechaHoraMx(a.momento, idioma)}</option>)}
          </CampoSelect>
        ) : null}
        <CampoTexto name="nota" etiqueta={t('opj.nota')} obligatorio minLength={5} maxLength={300} placeholder={t('opj.nota.ph')} autoComplete="off" />
      </div>
      <AvisoResultado estado={estado} />
      <Guardar texto={t('opj.guardar')} />
    </form>
  );
}

/** El botón de cada renglón: abre el día en un cajón (`?abrir=<jornadaId>` también lo abre: es a donde llevan los avisos). */
export function BotonDia({ fila, rotuloDia, acciones }: { fila: FilaJornada; rotuloDia: string; acciones: AccionesJornada | null }) {
  const { t } = useTr();
  return (
    <BotonCajon id={fila.jornadaId} titulo={t('opj.dia.titulo', { dia: rotuloDia })}
      disparador={<>{acciones ? t('opj.revisar') : t('opj.ver')}<span className="sr"> {rotuloDia}</span></>}>
      <PanelDia fila={fila} acciones={acciones} />
    </BotonCajon>
  );
}

export function BotonAgregarMarca({ capturar }: { capturar: AccionJornada }) {
  const { t } = useTr();
  return <BotonCajon id="jornada-marca" titulo={t('opj.agregar')} disparador={t('opj.agregar')}><FormaMarca capturar={capturar} /></BotonCajon>;
}
