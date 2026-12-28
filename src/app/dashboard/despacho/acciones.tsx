'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Send, UserPlus, RefreshCw } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { AvisoCompacto, Boton, CampoTexto, Icono, Tooltip } from '@/app/dashboard/agentes/piezas';
import { ComboCatalogo, type BuscarCatalogo } from '../combo-catalogo';
import './despacho.css';
import { useT } from '@/lib/i18n/proveedor';
import { operacion as operacionEs } from '@/lib/i18n/es/operacion';

export type AccionDespacho = (
  prev: { error?: string } | null,
  fd: FormData,
) => Promise<{ error?: string } | null>;

function BotonEnviar({ texto, pendienteTexto, icono }: { texto: string; pendienteTexto: string; icono: LucideIcon }) {
  const { pending } = useFormStatus();
  return (
    <Boton type="submit" variante="primary" disabled={pending} icono={<Icono icono={icono} tam={16} />}>
      {pending ? pendienteTexto : texto}
    </Boton>
  );
}

function ErrorDeAccion({ estado }: { estado: { error?: string } | null }) {
  return estado?.error ? <AvisoCompacto tono="error" resumen={estado.error} /> : null;
}

/** Una fila de "Por asignar": elegir operador y asignar+avisar en un paso.
 *  La acción vive en el servidor (re-verifica sesión/rol/tenant); aquí solo
 *  se pinta el par buscador+botón con su error inline.
 *
 *  FE-2 (22-ago-2026): era un `<select>` con el catálogo COMPLETO de choferes
 *  POR FILA — doce filas × 7,500 `<option>` ≈ 1.5-2 MB de HTML en cada carga
 *  del despacho, y recortado a 1,000 en silencio por PostgREST encima. Ahora
 *  cada fila trae un buscador que pide 20 al servidor cuando se usa: la
 *  página arranca con cero opciones en el HTML. */
export function AsignarFila({ viajeId, buscarCatalogo, totalOperadores, asignarYAvisar }: {
  viajeId: string;
  buscarCatalogo: BuscarCatalogo;
  /** Cuántos choferes activos hay — solo para la pista "20 de N"; `null` si
   *  no se pudo contar, y entonces no se enseña ninguna cifra. */
  totalOperadores: number | null;
  asignarYAvisar: AccionDespacho;
}) {
  const { t } = useT('operacion', operacionEs);
  const [estado, accion] = useActionState(asignarYAvisar, null);
  return (
    <div>
      <form action={accion} className="rv-dsp__fila-accion">
        <input type="hidden" name="viajeId" value={viajeId} />
        <div className="rv-dsp__crece">
          <ComboCatalogo tipo="operador" name="operadorId" buscar={buscarCatalogo} requerido
            aria-label={t('dsp.operador')} etiquetaVacia="Escribe el nombre del chofer…"
            total={totalOperadores} className="inp" />
        </div>
        <BotonEnviar texto={t('dsp.asignar.avisar')} pendienteTexto="Asignando…" icono={Send} />
      </form>
      <ErrorDeAccion estado={estado} />
    </div>
  );
}

/** El gemelo de `AsignarFila`, para la unidad, en "En curso": el viaje ya
 *  tiene chofer y le falta (o se le cambia) el tractocamión. El select
 *  arranca en la unidad ACTUAL — un control que siempre dijera "sin unidad"
 *  sobre un viaje que sí la trae sería un rótulo falso. La opción vacía
 *  desasigna: `viaje.unidad_id` es nullable y quitar una unidad mal puesta
 *  es una corrección legítima. */
export function AsignarUnidadFila({ viajeId, unidadId, unidadEco, buscarCatalogo, totalUnidades, asignarUnidadViaje }: {
  viajeId: string;
  /** La unidad que el viaje trae HOY, o `null`. */
  unidadId: string | null;
  /** Su número económico — viene con el viaje (`ViajeRow.unidadEco`), así que
   *  el control arranca diciendo la verdad sin pedirle nada al catálogo. */
  unidadEco: string | null;
  buscarCatalogo: BuscarCatalogo;
  totalUnidades: number | null;
  asignarUnidadViaje: AccionDespacho;
}) {
  const { t } = useT('operacion', operacionEs);
  const [estado, accion] = useActionState(asignarUnidadViaje, null);
  // Con unidad puesta se lee la unidad; el campo sale al pedir el cambio. Se recuerda PARA QUÉ unidad se abrió: al cambiarla, se cierra solo.
  const [abiertoPara, abrirPara] = useState<string | null>(null);
  if (unidadId && abiertoPara !== unidadId) {
    return (
      <div className="rv-dsp__puesta">
        <b className="nowrap">{unidadEco ?? t('vj.sindato')}</b>
        <Boton tamano="sm" variante="ghost" onClick={() => abrirPara(unidadId)} aria-label={t('dsp.unidad.aria', { texto: t('dsp.cambiar') })}>{t('dsp.cambiar')}</Boton>
      </div>
    );
  }
  return (
    <div>
      <form action={accion} className="rv-dsp__fila-accion">
        <input type="hidden" name="viajeId" value={viajeId} />
        <div className="rv-dsp__crece">
          <ComboCatalogo tipo="unidad" name="unidadId" buscar={buscarCatalogo}
            aria-label={t('dsp.unidad')} etiquetaVacia="Sin unidad"
            valorInicial={unidadId} textoInicial={unidadEco ?? ''} total={totalUnidades}
            className="inp" />
        </div>
        <BotonAsignarUnidad texto={unidadId ? t('dsp.cambiar') : t('dsp.asignar')} />
      </form>
      <ErrorDeAccion estado={estado} />
    </div>
  );
}

function BotonAsignarUnidad({ texto }: { texto: string }) {
  const { t } = useT('operacion', operacionEs);
  const { pending } = useFormStatus();
  return (
    <Tooltip texto={t('dsp.unidad.titulo')}>
      <Boton type="submit" tamano="sm" disabled={pending} aria-label={t('dsp.unidad.aria', { texto })}>
        {pending ? t('dsp.asignando') : texto}
      </Boton>
    </Tooltip>
  );
}

/** Mandar (o re-mandar) el aviso de WhatsApp a un chofer que no ha
 *  aceptado. El primer aviso manda el sello y un reaviso no lo reinicia —
 *  el rótulo distingue los dos casos: "Avisar" cuando nunca salió (el fallo
 *  silencioso al crear el viaje), "Reavisar" cuando se insiste. */
export function BotonReenviar({ viajeId, yaAvisado, reenviarAviso }: {
  viajeId: string;
  yaAvisado: boolean;
  reenviarAviso: AccionDespacho;
}) {
  const { t } = useT('operacion', operacionEs);
  const [estado, accion] = useActionState(reenviarAviso, null);
  return (
    <div className="rv-dsp__der">
      <form action={accion}>
        <input type="hidden" name="viajeId" value={viajeId} />
        <BotonInsistir texto={yaAvisado ? t('dsp.reavisar') : t('dsp.avisar')} />
      </form>
      <ErrorDeAccion estado={estado} />
    </div>
  );
}

function BotonInsistir({ texto }: { texto: string }) {
  const { t } = useT('operacion', operacionEs);
  const { pending } = useFormStatus();
  return (
    <Tooltip texto={t('dsp.aviso.titulo')}>
      <Boton type="submit" tamano="sm" disabled={pending} aria-label={t('dsp.aviso.aria', { texto })}
        icono={<Icono icono={RefreshCw} />}>
        {pending ? t('dsp.enviando') : texto}
      </Boton>
    </Tooltip>
  );
}

/** Alta rápida de operador — nombre y WhatsApp, sin brincar de página a
 *  media captura. La validación fuerte (lada 52, duplicados ENTRE flotas)
 *  vive en el servidor y sus mensajes se enseñan tal cual. */
export function AltaOperador({ altaOperador }: { altaOperador: AccionDespacho }) {
  const { t } = useT('operacion', operacionEs);
  const [estado, accion] = useActionState(altaOperador, null);
  return (
    <form action={accion} className="ag-pila">
      <CampoTexto etiqueta={t('dsp.alta.nombre')} name="nombre" required />
      <div className="rv-dsp__alta">
        <CampoTexto etiqueta={t('dsp.alta.whatsapp')} name="telefono" required inputMode="tel" />
        <BotonEnviar texto={t('dsp.alta.boton')} pendienteTexto="Guardando…" icono={UserPlus} />
      </div>
      <ErrorDeAccion estado={estado} />
    </form>
  );
}
