import { fechaCorta, fechaHoraMx, numero } from '@/lib/formato';
import { importe } from '@/lib/likida/liquidacion_externa/presentacion';
import { MOTIVO_MAXIMO, MOTIVO_MINIMO, type LecturaCorreccion, type VistaCorreccion } from '@/lib/likida/liquidacion_externa/corregir_cancelar';
import { BotonEnlace as Enlace, Tabla, Tarjeta } from '@/app/ui-proto/piezas';
import type { TAgentes } from '@/app/dashboard/agentes/i18n-agentes';
import { Aviso } from '../piezas/basicas';
import { BotonConfirmar, CampoTextarea } from '../piezas/cliente';
import { enmascararCorreo, type FueraDetalle, type RolDetalle } from './detalle_desglose';

// Corregir y cancelar una bitácora, dentro de su detalle. Las acciones las define la puerta (`page.tsx`), que vuelve a comprobar la sesión y el
// permiso; aquí solo se pinta lo que se va a confirmar. Un correo se enseña enmascarado, como en el resto del detalle.

type Accion = (fd: FormData) => Promise<void>;

/** Cancelada o reemplazada: qué pasó y, si hay otra versión, a dónde ir. */
export function AvisoFuera({ fuera, hrefVersion, tx }: { fuera: FueraDetalle; hrefVersion: (id: string) => string; tx: TAgentes }) {
  if (fuera.tipo === 'reemplazada') {
    return (
      <Tarjeta variante="soft">
        <b>{tx('liqc.reemplazada')}</b>
        <p className="sm">{tx('liqc.reemplazada_sub')}</p>
        {fuera.vigenteId ? <Enlace href={hrefVersion(fuera.vigenteId)} tam="sm">{tx('liqc.ver_vigente')}</Enlace> : null}
      </Tarjeta>
    );
  }
  return (
    <Tarjeta variante="soft">
      <b>{tx('liqc.cancelada')}</b>
      <p className="sm">{tx('liqc.cancelada_quien', { quien: fuera.por ?? tx('atn.det.alguien'), cuando: fuera.en ? fechaHoraMx(fuera.en) : '—' })}</p>
      {fuera.motivo ? <p className="sm">{tx('liqc.cancelada_motivo', { motivo: fuera.motivo })}</p> : null}
      <p className="muted sm">{tx('liqc.no_revierte')}</p>
    </Tarjeta>
  );
}

function aQuien(v: VistaCorreccion, rotuloRol: Record<RolDetalle, string>, tx: TAgentes): React.ReactNode {
  if (v.omitida) return <p className="sm">{tx('liqc.nadie_corte')}</p>;
  if (v.retenida) return <p className="sm">{tx('liqc.nadie_retenida')}</p>;
  if (v.destinatarios.length === 0) return <p className="sm">{tx('liqc.nadie')}</p>;
  return (
    <ul className="liqp-lista">
      {v.destinatarios.map((d) => <li key={`${d.rol}-${d.correo}`} className="sm"><b>{rotuloRol[d.rol as RolDetalle] ?? d.rol}</b>{' '}<span className="muted">{enmascararCorreo(d.correo)}</span></li>)}
    </ul>
  );
}

/** La versión distinta que mandó el sistema de la flota, contra la vigente, y el formulario para mandarla como corrección. */
export function SeccionCorreccion({ lectura, liquidacionId, bitacora, corregir, rotuloRol, tx }: {
  lectura: LecturaCorreccion; liquidacionId: string; bitacora: string; corregir: Accion; rotuloRol: Record<RolDetalle, string>; tx: TAgentes;
}) {
  if (lectura.estado === 'sin_propuesta') return null;
  const marco = (c: React.ReactNode) => <section id="correccion"><h3 className="liqp-h">{tx('liqc.titulo')}</h3>{c}</section>;
  if (lectura.estado === 'error') return marco(<Aviso tono="error">{tx('liqc.error')}</Aviso>);
  if (lectura.estado === 'bloqueada') return marco(<p className="sm">{tx(lectura.por === 'sin_poliza' ? 'liqc.bloqueada_poliza' : 'liqc.bloqueada_operador')}</p>);
  const v = lectura.vista;
  const m = (x: number | null) => (x === null ? '—' : importe(x, v.moneda));
  const signo = (tipo: 'percepcion' | 'deduccion', x: number | null) => (x === null ? null : tipo === 'deduccion' ? -x : x);
  const periodo = (p: { desde: string; hasta: string }) => `${fechaCorta(p.desde)} – ${fechaCorta(p.hasta)}`;
  const cambioPeriodo = v.periodoAntes.desde !== v.periodoDespues.desde || v.periodoAntes.hasta !== v.periodoDespues.hasta;
  return marco(
    <>
      <p className="sm">{tx('liqc.explica', { fecha: fechaHoraMx(v.recibidaEn) })}</p>
      <Tabla etiqueta={tx('liqc.titulo')}
        columnas={[{ titulo: tx('liqc.cambio') }, { titulo: tx('liqc.antes'), num: true }, { titulo: tx('liqc.despues'), num: true }]}
        filas={[
          ...v.cambios.map((c, i) => ({ clave: `c${i}`, celdas: [c.descripcion, m(signo(c.tipo, c.antes)), m(signo(c.tipo, c.despues))] })),
          ...(v.cambios.length === 0 ? [{ clave: 'nada', celdas: [<span key="s" className="muted">{tx('liqc.sin_cambios')}</span>, '', ''] }] : []),
          { clave: 'neto', celdas: [<b key="n">{tx('atn.det.neto')}</b>, <b key="a">{m(v.netoAntes)}</b>, <b key="d" className={v.netoDespues < 0 ? 'liqp-neg' : undefined}>{m(v.netoDespues)}</b>] },
        ]} />
      <p className="sm">{tx('liqc.operador', { operador: v.operadorDespues })}{cambioPeriodo ? ` ${tx('liqc.periodo', { antes: periodo(v.periodoAntes), despues: periodo(v.periodoDespues) })}` : ''}</p>
      <h4 className="liqp-h">{tx('liqc.a_quien')}</h4>
      {aQuien(v, rotuloRol, tx)}
      <form action={corregir} className="liqp-bloque">
        <input type="hidden" name="id" value={liquidacionId} />
        <input type="hidden" name="huella" value={v.huella} />
        <CampoTextarea id="liqc-motivo-correccion" name="motivo" etiqueta={tx('liqc.motivo_correccion')} obligatorio required minLength={MOTIVO_MINIMO} maxLength={MOTIVO_MAXIMO} rows={2} />
        <BotonConfirmar
          etiqueta={tx('liqc.corregir')} titulo={tx('liqc.corregir')} etiquetaConfirmar={tx('liqc.corregir_si')} tono="normal" className="btn btn-p"
          descripcion={tx(v.destinatarios.length === 1 ? 'liqc.corregir_desc_uno' : 'liqc.corregir_desc', { bitacora, antes: m(v.netoAntes), despues: m(v.netoDespues), n: numero(v.destinatarios.length) })}
        />
      </form>
    </>,
  );
}

/** Cancelar la bitácora, también una ya enviada. */
export function SeccionCancelar({ liquidacionId, bitacora, cancelar, tx }: { liquidacionId: string; bitacora: string; cancelar: Accion; tx: TAgentes }) {
  return (
    <details className="liqp-mas">
      <summary>{tx('liqc.cancelar')}</summary>
      <form action={cancelar} className="liqp-bloque">
        <input type="hidden" name="id" value={liquidacionId} />
        <p className="sm">{tx('liqc.cancelar_explica')} <b>{tx('liqc.no_revierte')}</b></p>
        <CampoTextarea id="liqc-motivo-cancelar" name="motivo" etiqueta={tx('liqc.motivo_cancelar')} obligatorio required minLength={MOTIVO_MINIMO} maxLength={MOTIVO_MAXIMO} rows={2} />
        <BotonConfirmar
          etiqueta={tx('liqc.cancelar')} titulo={tx('liqc.cancelar')} descripcion={tx('liqc.cancelar_desc', { bitacora })} etiquetaConfirmar={tx('liqc.cancelar_si')}
          tono="peligro" className="btn btn-d"
        />
      </form>
    </details>
  );
}
