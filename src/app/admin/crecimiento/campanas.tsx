'use client';

import { useState, useTransition } from 'react';
import { Boton, Insignia, Tabla, type TonoInsignia } from '@/app/ui-proto/piezas';
import { DialogoConfirmar } from '../ui/confirmar';
import { numero, fechaCorta, usd } from '@/lib/formato';
import { RespuestaBo } from '../bo/campos';
import { cplAgregado } from './cpl';
import type { Campana } from '@/lib/admin/campanas';
import { useT } from '@/lib/i18n/proveedor';
import { admin_flotas as admin_flotasEs } from '@/lib/i18n/es/admin_flotas';

// ═══════════════════════════════════════════════════════════════════════════
// EL CONTROL DE CAMPAÑAS (0123, §4) — la parte interactiva: pausar y refrescar el gasto. TODO LO QUE DECIDE VIVE EN EL SERVIDOR (server
// actions re-gateadas, con su paso extra de superadmin): aquí solo botones y la verdad en pantalla — el CPL real solo se calcula con gasto
// MEDIDO y leads reales, jamás proyectado. Pausar tiene efecto externo (la campaña deja de gastar en Meta): pide confirmación que lo dice.
// ═══════════════════════════════════════════════════════════════════════════

const TONO: Record<string, TonoInsignia> = { activa: 'ok', pausada: 'alerta', terminada: 'gris' };

export type AccionCampana = { ok: true; mensaje: string } | { ok: false; error: string };

export function ControlCampanas({ campanas, integracion, leadsAds, pausar, refrescar }: {
  campanas: Campana[];
  integracion: { metaConfigurada: boolean };
  /** Leads con fuente `ads` — el denominador REAL del CPL. */
  leadsAds: number;
  pausar: (id: string) => Promise<AccionCampana>;
  refrescar: () => Promise<AccionCampana>;
}) {
  const { t } = useT('admin_flotas', admin_flotasEs);
  const [pendiente, empezar] = useTransition();
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [porPausar, setPorPausar] = useState<Campana | null>(null);

  const correr = (fn: () => Promise<AccionCampana>) => {
    setAviso(null);
    empezar(async () => {
      const r = await fn();
      setAviso(r.ok ? { ok: true, texto: r.mensaje } : { ok: false, texto: r.error });
    });
  };
  const agg = cplAgregado(campanas, leadsAds);

  return (
    <>
      <p className="muted sm bo-pie">{integracion.metaConfigurada ? t('cf6.camp_meta_conectada') : t('cf6.camp_meta_sin_conexion')}</p>
      <Tabla
        etiqueta={t('cf6.camp_etiqueta')}
        columnas={[{ titulo: t('cf6.camp_col_campana') }, { titulo: t('cf6.camp_col_presupuesto'), num: true }, { titulo: t('cf6.camp_col_gasto'), num: true }, { titulo: t('cf6.camp_col_cpl') }, { titulo: t('cf6.camp_col_estado') }]}
        vacio={{ titulo: t('cf6.camp_vacio_titulo'), sub: t('cf6.camp_vacio_texto'), icono: 'target' }}
        filas={campanas.map((c) => ({
          clave: c.id,
          celdas: [
            <span key="c" className="bo-dos"><b>{c.nombre}</b><span className="muted sm">{c.canal}{c.aprobadoPorEmail ? ` · ${t('cf6.camp_aprobada_por', { email: c.aprobadoPorEmail })}` : ''}</span></span>,
            usd(c.presupuestoAprobadoUsd),
            c.gastoRealUsd !== null
              ? <span key="g" className="bo-dos">{usd(c.gastoRealUsd)}<span className="muted sm">{t('cf6.camp_medido', { fecha: c.gastoMedidoEn ? fechaCorta(c.gastoMedidoEn) : '' })}</span></span>
              : <span key="g" className="sd">{t('cf6.camp_sin_medir')}</span>,
            // A37-S06-04: los leads no se atribuyen por campaña; el CPL solo existe agregado (abajo).
            `${c.gastoRealUsd === null ? t('cf6.camp_sin_gasto_medido') : t('cf6.camp_ver_cpl_agregado')}${c.cplObjetivoUsd !== null ? ` · ${t('cf6.camp_objetivo', { usd: usd(c.cplObjetivoUsd) })}` : ''}`,
            <span key="e" className="row">
              <Insignia tono={TONO[c.estado] ?? 'gris'}>{c.estado === 'activa' || c.estado === 'pausada' || c.estado === 'terminada' ? t(`cf6.camp_estado_${c.estado}`) : c.estado}</Insignia>
              {c.estado === 'activa' ? <Boton variante="d" tam="sm" disabled={pendiente} onClick={() => setPorPausar(c)}>{t('cf6.camp_pausar')}</Boton> : null}
            </span>,
          ],
        }))}
      />
      <div className="bo-pie">
        {campanas.length > 0 ? (
          <p className="muted sm">
            {agg
              ? t('cf6.camp_cpl_agregado', { cpl: usd(agg.cplUsd), gasto: usd(agg.gastoUsd), medidas: agg.medidas, total: agg.total, leads: numero(leadsAds) })
              : leadsAds > 0 ? t('cf6.camp_cpl_sin_gasto') : t('cf6.camp_cpl_sin_leads')}
          </p>
        ) : null}
        {integracion.metaConfigurada && campanas.some((c) => c.canal === 'meta' && c.idExterno) ? (
          <Boton tam="sm" icono="refresh" disabled={pendiente} onClick={() => correr(refrescar)}>{pendiente ? t('cf6.camp_midiendo') : t('cf6.camp_actualizar')}</Boton>
        ) : null}
        <RespuestaBo estado={aviso ? (aviso.ok ? { ok: aviso.texto } : { error: aviso.texto }) : null} />
      </div>
      <div data-ui="v2" className="tema-neutro sk-legado sk-capa-motor">
      <DialogoConfirmar
        abierto={porPausar !== null}
        titulo={t('cf6.camp_dlg_titulo')}
        descripcion={porPausar ? t(integracion.metaConfigurada && porPausar.idExterno ? 'cf6.camp_dlg_desc_meta' : 'cf6.camp_dlg_desc_local', { nombre: porPausar.nombre, canal: porPausar.canal }) : ''}
        etiquetaConfirmar={t('cf6.camp_dlg_confirmar')}
        tono="peligro"
        pendiente={pendiente}
        onCancelar={() => setPorPausar(null)}
        onConfirmar={() => { const c = porPausar; setPorPausar(null); if (c) correr(() => pausar(c.id)); }}
      />
      </div>
    </>
  );
}
