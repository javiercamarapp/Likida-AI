import type { ReactNode } from 'react';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { filaCsvSegura } from '@/lib/csv_seguro';
import { Icono } from '@/app/ui-proto/iconos';
import { Pestanas } from '@/app/ui-proto/piezas';

// Lo que comparten las pantallas del back-office y no trae `ui-proto`: las pestañas de cada grupo, la descarga de un CSV y la envoltura para
// un formulario que todavía usa los campos de ui-v2. Sin datos y sin 'use client'.

export type TBo = TrDe<'admin_bo'>;

/** Los grupos de pantallas hermanas: cada pestaña es una ruta con su dirección (hay enlaces en correos y WhatsApp ya enviados). */
const GRUPOS = {
  bandeja: [['/admin/aprobaciones', 'tab.por_decidir'], ['/admin/escalaciones', 'tab.escalaciones'], ['/admin/soporte', 'tab.tickets']],
  salud: [
    ['/admin/salud-sistema', 'tab.estado'], ['/admin/agentes', 'tab.agentes'], ['/admin/corridas', 'tab.corridas'], ['/admin/crons', 'tab.tareas'],
    ['/admin/integraciones', 'tab.conexiones'], ['/admin/bitacora', 'tab.bitacora'], ['/admin/compliance', 'tab.cumplimiento'],
  ],
  facturas: [['/admin/facturas', 'tab.facturas'], ['/admin/cobranza', 'tab.cobranza'], ['/admin/costos-facturacion', 'tab.planes']],
  contabilidad: [
    ['/admin/back-office/contabilidad', 'tab.resultados'], ['/admin/back-office/contabilidad?tab=conciliacion', 'tab.conciliacion'],
    ['/admin/back-office/contabilidad?tab=calendario', 'tab.calendario'], ['/admin/back-office/entidad', 'tab.fiscales'],
  ],
  gastos: [['/admin/back-office/gastos', 'tab.gastos'], ['/admin/back-office/contratistas', 'tab.proveedores']],
  reportes: [['/admin/back-office/cierre', 'tab.cierre'], ['/admin/back-office', 'tab.inversionistas'], ['/admin/crecimiento', 'tab.adquisicion']],
} as const;
export type GrupoBo = keyof typeof GRUPOS;

/** `conteos`: solo los que se leyeron (`null` = no se pudo leer: no se pinta número, nunca un 0). */
export function PestanasBo({ grupo, activa, conteos = {}, t }: { grupo: GrupoBo; activa: string; conteos?: Record<string, number | null | undefined>; t: TBo }) {
  return (
    <Pestanas
      etiqueta={t('comun.secciones')}
      items={GRUPOS[grupo].map(([href, clave]) => ({ href, nombre: t(clave), activo: href === activa, n: conteos[href] || null }))}
    />
  );
}

export const csvBo = (encabezado: readonly string[], filas: ReadonlyArray<readonly unknown[]>): string =>
  [encabezado, ...filas].map((f) => filaCsvSegura(f)).join('\n');

/** Descarga de un texto que el servidor ya armó (CSV, Markdown), con el botón del prototipo. */
export function Descarga({ archivo, contenido, tipo = 'text/csv', tam, children }: {
  archivo: string; contenido: string; tipo?: string; tam?: 'sm'; children: ReactNode;
}) {
  return (
    <a className={tam ? 'btn btn-s btn-sm' : 'btn btn-s'} download={archivo} href={`data:${tipo};charset=utf-8,${encodeURIComponent(`\uFEFF${contenido}`)}`}>
      <Icono nombre="download" />{children}
    </a>
  );
}

/** Un formulario que conserva sus campos y su acción de siempre dentro de una pantalla ya rehecha (los tokens de ui-v2 cuelgan de aquí). */
export function Legado({ children }: { children: ReactNode }) {
  return <div data-ui="v2" className="tema-neutro sk-legado">{children}</div>;
}

export type ParamsPagina = Record<string, string | string[] | undefined>;
export const uno = (v: string | string[] | undefined): string => (typeof v === 'string' ? v : '');

/** La misma dirección con unos parámetros cambiados (`null` quita). */
export function conParams(base: string, sp: ParamsPagina, cambios: Record<string, string | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (typeof v === 'string' && v && !(k in cambios)) q.set(k, v);
  for (const [k, v] of Object.entries(cambios)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${base}?${s}` : base;
}
