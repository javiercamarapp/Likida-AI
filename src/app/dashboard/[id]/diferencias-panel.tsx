'use client';

import { useActionState, useState } from 'react';
import { Tarjeta } from '@/app/ui-proto/piezas';
import {
  Aviso, AvisoResultado, BarraFiltros, Boton, CampoTextarea, Disclosure, FechaRango, Fieldset, Radio, StatusChip, type ResultadoAccion, type TonoEstado,
} from '../agentes/piezas';
import { mxn, fechaHoraMx } from '@/lib/formato';
import { useT } from '@/lib/i18n/proveedor';
import { dinero } from '@/lib/i18n/es/dinero';
import type { Tr } from '@/lib/i18n/dinero_tr';
import type { DecisionDiferencia, DecisionesLiquidacion, DiferenciaDecidible, EstadoDiferencia } from '@/lib/likida/diferencia_decision';

// ═══════════════════════════════════════════════════════════════════════════
// LAS DIFERENCIAS DEL CUADRE Y QUÉ SE DECIDIÓ SOBRE CADA UNA (mig. 1046).
//
// Aprobar = la flota la absorbe. Proponer para descuento = una nota para el contador: aquí no se descuenta nada y la pantalla lo dice
// junto al límite de la LFT 110-I (`normas/lft-110-111-263.yaml`). Las dos exigen motivo y se revierten con motivo. Cambiar de una a
// otra pasa por revertir, para que el historial diga siempre qué se dejó sin efecto y por qué.
//
// `decisiones` null = no se pudieron leer: se ven las diferencias, sin botones y sin afirmar que están pendientes.
// ═══════════════════════════════════════════════════════════════════════════

type Accion = (previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>;

const TONO: Record<EstadoDiferencia, TonoEstado> = { pendiente: 'warn', aprobada: 'ok', descuento: 'info' };
const ESTADOS: readonly EstadoDiferencia[] = ['aprobada', 'descuento', 'pendiente'];

export function PanelDiferencias({ diferencias, decisiones, accion, exportar }: {
  diferencias: ReadonlyArray<{ nota: string; monto: number }>;
  decisiones: DecisionesLiquidacion | null;
  /** `null` = el rol ve las decisiones pero no las toma. */
  accion: Accion | null;
  /** El CSV del contador, solo si el rol puede exportar dinero. */
  exportar: { ocultos: ReadonlyArray<readonly [string, string]>; desde: string; hasta: string } | null;
}) {
  const { t: tr } = useT('dinero', dinero);
  if (diferencias.length === 0 && !decisiones?.anteriores.length) return null;
  // El cuadre pudo cambiar entre las dos lecturas: si no son las mismas diferencias, no se pega una decisión al renglón equivocado.
  const cruzan = decisiones !== null && decisiones.diferencias.length === diferencias.length
    && decisiones.diferencias.every((x, i) => x.monto === Number(diferencias[i].monto ?? 0));
  const hayDescuento = cruzan && decisiones.diferencias.some((x) => x.descuento === 'posible');

  return (
    <Tarjeta clase="mt" titulo={`${tr('liquidacion.detalle.diferenciasTitulo')} · ${diferencias.length}`}>
      {!cruzan && <Aviso tono="warn">{tr('liquidacion.decision.ilegible')}</Aviso>}
      {cruzan && diferencias.length > 0 && (
        <dl className="liqp-datos">
          {ESTADOS.map((e) => (
            <div key={e}>
              <dt>{tr(`liquidacion.decision.resumen.${e}`)}</dt>
              <dd>{decisiones.resumen[e].n}{decisiones.resumen[e].monto > 0 && <span className="muted"> · {mxn(decisiones.resumen[e].monto)}</span>}</dd>
            </div>
          ))}
        </dl>
      )}
      {cruzan && !decisiones.decidible && <p className="muted sm">{tr('liquidacion.decision.noVigente')}</p>}
      {cruzan && decisiones.decidible && !accion && diferencias.length > 0 && <p className="muted sm">{tr('liquidacion.decision.rolNoDecide')}</p>}

      {diferencias.length > 0 && (
        <ul className="liqp-lista mt">
          {diferencias.map((df, i) => (
            <Renglon key={cruzan ? decisiones.diferencias[i].huella : i} nota={df.nota} monto={Number(df.monto ?? 0)}
              decision={cruzan ? decisiones.diferencias[i] : null} accion={cruzan && decisiones.decidible ? accion : null} tr={tr} />
          ))}
        </ul>
      )}
      {hayDescuento && <p className="muted sm">{tr('liquidacion.decision.avisoDescuento')}</p>}

      {cruzan && decisiones.anteriores.length > 0 && (
        <Disclosure variante="linea" titulo={tr('liquidacion.decision.anterioresTitulo')} resumen={String(decisiones.anteriores.length)}>
          <p className="muted sm">{tr('liquidacion.decision.anterioresNota')}</p>
          <Historial filas={decisiones.anteriores} tr={tr} conNota />
        </Disclosure>
      )}

      {exportar && cruzan && (
        <BarraFiltros accion="/api/export/decisiones-diferencias" etiqueta={tr('liquidacion.decision.exportarEtiqueta')} ocultos={exportar.ocultos}>
          <FechaRango cual="desde" valor={exportar.desde} />
          <FechaRango cual="hasta" valor={exportar.hasta} />
          <Boton type="submit" tamano="sm">{tr('liquidacion.decision.exportar')}</Boton>
        </BarraFiltros>
      )}
    </Tarjeta>
  );
}

function Renglon({ nota, monto, decision, accion, tr }: {
  nota: string; monto: number; decision: DiferenciaDecidible | null; accion: Accion | null; tr: Tr;
}) {
  // El estado del envío vive en el renglón, no en la forma: al guardarse, la forma cambia (de decidir a revertir) y el aviso se queda.
  const [resultado, enviar, pendiente] = useActionState<ResultadoAccion, FormData>(accion ?? sinAccion, null);
  const v = decision?.vigente ?? null;
  return (
    <li className="liqp-dec">
      <div className="row liqp-dif">
        <span>{nota}</span>
        {monto > 0 && <span className="liqp-num">{mxn(monto)}</span>}
        {decision && <StatusChip tono={TONO[decision.estado]}>{tr(`liquidacion.decision.estado.${decision.estado}`)}</StatusChip>}
      </div>
      {v && <p className="muted sm">{tr('liquidacion.decision.decidio', { quien: v.quien, fecha: fechaHoraMx(v.en), motivo: v.motivo })}</p>}
      {decision && accion && (
        <Disclosure key={decision.ultimaId ?? 'nueva'} variante="linea" titulo={tr(v ? 'liquidacion.decision.revertir' : 'liquidacion.decision.decidir')}>
          <Forma decision={decision} nota={nota} enviar={enviar} pendiente={pendiente} tr={tr} />
        </Disclosure>
      )}
      {decision && decision.historial.length > (v ? 1 : 0) && (
        <Disclosure variante="linea" titulo={tr('liquidacion.decision.historial')} resumen={String(decision.historial.length)}>
          <Historial filas={decision.historial} tr={tr} />
        </Disclosure>
      )}
      <div aria-live="polite"><AvisoResultado estado={resultado} /></div>
    </li>
  );
}

async function sinAccion(previo: ResultadoAccion): Promise<ResultadoAccion> { return previo; }

function Forma({ decision, nota, enviar, pendiente, tr }: {
  decision: DiferenciaDecidible; nota: string; enviar: (fd: FormData) => void; pendiente: boolean; tr: Tr;
}) {
  const revertir = decision.vigente !== null;
  const [elegida, setElegida] = useState<'aprobar' | 'descuento' | ''>('');
  const [motivo, setMotivo] = useState('');
  const { descuento } = decision;
  return (
    <form action={enviar} className="ag-pila">
      <input type="hidden" name="huella" value={decision.huella} />
      <input type="hidden" name="previa" value={decision.ultimaId ?? ''} />
      {revertir ? <input type="hidden" name="accion" value="revertir" /> : (
        <>
          {/* Sin opción marcada de antemano: es una decisión de dinero y la toma la persona. */}
          <Fieldset leyenda={tr('liquidacion.decision.queHacer')}>
            <div className="row">
              <Radio name="accion" value="aprobar" required checked={elegida === 'aprobar'} onChange={() => setElegida('aprobar')} etiqueta={tr('liquidacion.decision.aprobar')} />
              {descuento === 'posible' && (
                <Radio name="accion" value="descuento" required checked={elegida === 'descuento'} onChange={() => setElegida('descuento')} etiqueta={tr('liquidacion.decision.proponer')} />
              )}
            </div>
          </Fieldset>
          {descuento !== 'posible' && <p className="muted sm">{tr(`liquidacion.decision.sinDescuento.${descuento}`)}</p>}
          {elegida === 'descuento' && <Aviso tono="warn">{tr('liquidacion.decision.avisoProponer', { monto: mxn(decision.monto) })}</Aviso>}
        </>
      )}
      <CampoTextarea name="motivo" rows={2} required maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)}
        etiqueta={tr(revertir ? 'liquidacion.decision.motivoRevertir' : 'liquidacion.decision.motivo')} />
      <div className="row">
        <Boton type="submit" tamano="sm" loading={pendiente} disabled={motivo.trim() === '' || (!revertir && elegida === '')}
          aria-label={tr(revertir ? 'liquidacion.decision.revertirDe' : 'liquidacion.decision.guardarDe', { nota })}>
          {pendiente ? tr('liquidacion.decision.guardando') : tr(revertir ? 'liquidacion.decision.revertir' : 'liquidacion.decision.guardar')}
        </Boton>
      </div>
    </form>
  );
}

function Historial({ filas, conNota = false, tr }: { filas: readonly DecisionDiferencia[]; conNota?: boolean; tr: Tr }) {
  return (
    <ul className="liqp-porque sm">
      {filas.map((x) => (
        <li key={x.id}>
          {conNota && <>{x.nota}{x.monto > 0 && <> · {mxn(x.monto)}</>}<br /></>}
          <b>{tr(`liquidacion.decision.hecho.${x.accion}`)}</b> · {tr('liquidacion.decision.decidio', { quien: x.quien, fecha: fechaHoraMx(x.en), motivo: x.motivo })}
        </li>
      ))}
    </ul>
  );
}
