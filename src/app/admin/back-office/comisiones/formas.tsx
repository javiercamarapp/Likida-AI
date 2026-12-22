'use client';

import { useActionState, useId, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { AccionDeForma, ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { Modal } from '@/app/ui-proto/capas';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { Boton } from '@/app/ui-proto/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { admin_backoffice } from '@/lib/i18n/es/admin_backoffice';
import { useNotificar } from '@/app/ui-proto/notificaciones';

/**
 * Un botón que abre un diálogo con lo que se va a hacer, sus campos y el botón que lo confirma. Todo lo de esta pantalla mueve o registra
 * dinero, así que nada se envía con un solo clic. Si la acción responde error, el diálogo se queda abierto con el motivo y lo capturado; si
 * responde bien, se cierra y avisa (el aviso sale de la acción, no del formulario: la fila puede cambiar de estado y desmontarlo).
 */
function FormaEnModal({ accion, texto, titulo, descripcion, confirmar, variante = 's', tam, icono, deshabilitadoPor, children }: {
  accion: AccionDeForma; texto: string; titulo: string; descripcion?: string; confirmar: string; variante?: 'p' | 's'; tam?: 'sm'; icono?: NombreIcono;
  /** Con razón, el botón se ve APAGADO y la dice (nunca desaparece sin explicación). */
  deshabilitadoPor?: string | null; children: ReactNode;
}) {
  const { t } = useT('admin_backoffice', admin_backoffice);
  const { notificar } = useNotificar();
  const [abierto, setAbierto] = useState(false);
  const [estado, enviar, pendiente] = useActionState<ResultadoAccion, FormData>(async (previo, fd) => {
    const r = await accion(previo, fd);
    if (r?.ok) { notificar({ tono: 'ok', mensaje: r.ok }); setAbierto(false); return null; }
    return r;
  }, null);
  return (
    <>
      <Boton variante={variante} tam={tam} icono={icono} aria-haspopup="dialog" disabled={Boolean(deshabilitadoPor)} title={deshabilitadoPor ?? undefined} onClick={() => setAbierto(true)}>{texto}</Boton>
      <Modal abierto={abierto} titulo={titulo} alCerrar={() => setAbierto(false)}>
        <form action={enviar}>
          {descripcion ? <p className="com-desc">{descripcion}</p> : null}
          {children}
          {estado?.error ? <p role="alert" className="com-error sm">{estado.error}</p> : null}
          <div className="row com-pie">
            <Boton onClick={() => setAbierto(false)}>{t('com21.cancelar')}</Boton>
            <Boton type="submit" variante="p" disabled={pendiente}>{pendiente ? t('com21.guardando') : confirmar}</Boton>
          </div>
        </form>
      </Modal>
    </>
  );
}

function Campo({ etiqueta, ayuda, ...resto }: { etiqueta: string; ayuda?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="fld">
      <label htmlFor={id}>{etiqueta}</label>
      <input id={id} className="inp" aria-describedby={ayuda ? `${id}-a` : undefined} {...resto} />
      {ayuda ? <span id={`${id}-a`} className="muted sm">{ayuda}</span> : null}
    </div>
  );
}

/** «Devengar periodo»: idempotente (repetirlo no duplica); también registra los ajustes (clawback) de facturas canceladas después. */
export function FormaDevengar({ accion, periodo, etiquetaMes, deshabilitadoPor }: { accion: AccionDeForma; periodo: string; etiquetaMes: string; deshabilitadoPor?: string | null }) {
  const { t } = useT('admin_backoffice', admin_backoffice);
  return (
    <FormaEnModal accion={accion} texto={t('comis.devengar')} icono="refresh" titulo={t('comis.devengar_titulo')} confirmar={t('comis.devengar_si')} deshabilitadoPor={deshabilitadoPor}
      descripcion={`${t('comis.devengar_desc', { mes: etiquetaMes })} ${t('comis.devengar_nota')}`}>
      <input type="hidden" name="periodo" value={periodo} readOnly />
    </FormaEnModal>
  );
}

export function FormaCfdi({ accion, vendedorId, periodo, hoy }: { accion: AccionDeForma; vendedorId: string; periodo: string; hoy: string }) {
  const { t } = useT('admin_backoffice', admin_backoffice);
  return (
    <FormaEnModal accion={accion} tam="sm" texto={t('vend_pago.registrar_cfdi')} titulo={t('vend_pago.registrar_cfdi')} descripcion={t('comis.c_pagos_nota')} confirmar={t('vend_pago.registrar_cfdi')}>
      <input type="hidden" name="vendedorId" value={vendedorId} readOnly />
      <input type="hidden" name="periodo" value={periodo} readOnly />
      <Campo etiqueta={t('vend_pago.f_uuid')} name="cfdiUuid" maxLength={36} required />
      <Campo etiqueta={t('vend_pago.f_recibido')} type="date" name="recibidoEn" defaultValue={hoy} max={hoy} required />
    </FormaEnModal>
  );
}

export function FormaAutorizar({ accion, pagoId, montoTexto }: { accion: AccionDeForma; pagoId: string; montoTexto: string }) {
  const { t } = useT('admin_backoffice', admin_backoffice);
  return (
    <FormaEnModal accion={accion} tam="sm" variante="p" texto={t('com21.autorizar')} titulo={t('vend_pago.autorizar_titulo')} descripcion={t('vend_pago.autorizar_desc', { monto: montoTexto })} confirmar={t('vend_pago.autorizar_si')}>
      <input type="hidden" name="pagoId" value={pagoId} readOnly />
      <Campo etiqueta={t('vend_pago.f_monto')} name="monto" inputMode="decimal" ayuda={t('vend_pago.f_monto_ayuda', { monto: montoTexto })} />
    </FormaEnModal>
  );
}

export function FormaPagado({ accion, pagoId, hoy, movimientos }: { accion: AccionDeForma; pagoId: string; hoy: string; movimientos: ReadonlyArray<{ id: string; etiqueta: string }> }) {
  const { t } = useT('admin_backoffice', admin_backoffice);
  const id = useId();
  return (
    <FormaEnModal accion={accion} tam="sm" variante="p" texto={t('vend_pago.marcar_pagado')} titulo={t('vend_pago.marcar_pagado')} descripcion={t('com21.pagado_desc')} confirmar={t('com21.pagado_si')}>
      <input type="hidden" name="pagoId" value={pagoId} readOnly />
      <Campo etiqueta={t('vend_pago.f_referencia')} name="referenciaBanco" maxLength={120} />
      <Campo etiqueta={t('vend_pago.f_pagado_en')} type="date" name="pagadoEn" defaultValue={hoy} max={hoy} required />
      {movimientos.length > 0 ? (
        <div className="fld">
          <label htmlFor={id}>{t('gastos.f_movimiento')}</label>
          <select id={id} className="sel" name="movimientoId" defaultValue="">
            <option value="">{t('gastos.f_sin_movimiento')}</option>
            {movimientos.map((m) => <option key={m.id} value={m.id}>{m.etiqueta}</option>)}
          </select>
        </div>
      ) : null}
    </FormaEnModal>
  );
}

/** El mes que se mira. Cambiarlo cambia la dirección (`?mes=AAAA-MM`): el enlace se puede compartir. */
export function SelectMes({ periodo, meses }: { periodo: string; meses: ReadonlyArray<{ valor: string; etiqueta: string }> }) {
  const { t } = useT('admin_backoffice', admin_backoffice);
  const router = useRouter();
  return (
    <select className="sel" aria-label={t('com21.mes')} value={periodo} onChange={(e) => router.push(`/admin/back-office/comisiones?mes=${e.target.value.slice(0, 7)}`, { scroll: false })}>
      {meses.map((m) => <option key={m.valor} value={m.valor}>{m.etiqueta}</option>)}
    </select>
  );
}
