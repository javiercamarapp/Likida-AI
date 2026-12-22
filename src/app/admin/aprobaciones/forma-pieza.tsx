'use client';

import { useActionState, useState } from 'react';
import { fechaHoraMx } from '@/lib/formato';
import { Boton, Etiqueta, Insignia } from '@/app/ui-proto/piezas';
import { Campo, CampoArea, RespuestaBo } from '../bo/campos';
import { ConfirmarBo } from '../bo/capas-bo';
import { paresLegibles } from '../valor-legible';
import type { PiezaEnCola } from '@/lib/likida/agentes/cola';
import '../bo/bo.css';

import { useT } from '@/lib/i18n/proveedor';
import { admin_inicio as admin_inicioEs } from '@/lib/i18n/es/admin_inicio';
import { admin_dinero as admin_dineroEs } from '@/lib/i18n/es/admin_dinero';
export type ResultadoPieza = { ok?: string; error?: string } | null;
export type AccionPieza = (previo: ResultadoPieza, fd: FormData) => Promise<ResultadoPieza>;

/**
 * UNA pieza de la cola con sus TRES acciones — aprobar tal cual, editar y
 * aprobar (el textarea aparece al pedirlo y la versión editada es la que
 * sale), rechazar con motivo obligatorio. El borrador se muestra COMPLETO:
 * aprobar algo que no se leyó entero no es aprobación.
 */
export function FormaPieza({ pieza, accion }: { pieza: PiezaEnCola; accion: AccionPieza }) {
  const { t } = useT('admin_inicio', admin_inicioEs);
  const { t: td } = useT('admin_dinero', admin_dineroEs);
  const [estado, enviar, pendiente] = useActionState<ResultadoPieza, FormData>(accion, null);
  const [editando, setEditando] = useState(false);
  const [rechazando, setRechazando] = useState(false);
  // Objetos → resumen legible; null/vacío → se omite (nunca «[object Object]» ni «null»).
  const paresFuentes = paresLegibles(pieza.fuentes);

  if (estado?.ok) return <article className="card bo-pieza" role="status"><Insignia tono="ok">{estado.ok}</Insignia></article>;

  return (
    <article className="card bo-pieza">
      <div className="row mb">
        <Insignia tono="acc">{pieza.tipo}</Insignia>
        {pieza.prioridad === 'urgente' ? <Insignia tono="alerta">{t('aprobaciones.sla_en_minutos')}</Insignia> : null}
        <span className="sp" />
        <span className="muted sm">{fechaHoraMx(pieza.creadoEn)} · {pieza.agente}</span>
      </div>
      <p className="bo-asunto">{pieza.titulo}{pieza.prospectoEmpresa ? <span className="muted"> · {pieza.prospectoEmpresa}</span> : null}</p>

      {/* El borrador COMPLETO, con scroll propio — nunca truncado. */}
      <pre className="bo-borrador" tabIndex={0} aria-label={pieza.titulo}>{pieza.cuerpo}</pre>
      {paresFuentes.length > 0 && (
        <p className="muted sm mb">{td('neg5.ap_fuentes')} {paresFuentes.map(([k, v]) => `${k}: ${v}`).join(' · ')}</p>
      )}

      <form action={enviar}>
        <input type="hidden" name="pieza" value={pieza.id} />
        {editando && <CampoArea etiqueta={t('aprobaciones_forma_pieza.texto_que_debe_salir')} name="cuerpoEditado" defaultValue={pieza.cuerpo} rows={6} />}
        {rechazando && <Campo etiqueta={t('aprobaciones_forma_pieza.motivo_del_rechazo')} required name="motivo" />}
        <div className="row">
          {!editando && !rechazando && (
            <Boton variante="g" tam="sm" onClick={() => setEditando(true)}>{t('aprobaciones_forma_pieza.editar_y_aprobar')}</Boton>
          )}
          <span className="sp" />
          {rechazando ? (
            <>
              <Boton tam="sm" onClick={() => setRechazando(false)}>{td('neg5.mk_cancelar')}</Boton>
              <Boton type="submit" name="operacion" value="rechazar" variante="d" tam="sm" disabled={pendiente}>{td('neg5.mk_rechazar')}</Boton>
            </>
          ) : (
            <>
              <Boton tam="sm" onClick={() => { setRechazando(true); setEditando(false); }}>{td('neg5.mk_rechazar')}</Boton>
              <Boton type="submit" name="operacion" value="aprobar" variante="p" tam="sm" icono="check" disabled={pendiente}>
                {editando ? t('aprobaciones_forma_pieza.aprobar_con_mi_edicion') : t('aprobaciones_forma_pieza.aprobar')}
              </Boton>
            </>
          )}
        </div>
        <RespuestaBo estado={estado} />
      </form>
    </article>
  );
}

/** AGB-4 (auditoría 24, 1-sep-2026): réplica de `TIPOS_ENVIABLES` de cola.ts
 *  — solo COSMÉTICA (esconder el botón), no el candado real. El candado que
 *  de verdad importa es el de servidor: `aprobadasSinEnviar` ya excluye estos
 *  tipos de la lista, y `enviarPiezaPorCorreo` los rechaza aunque de algún
 *  modo llegaran aquí (página vieja sin recargar). No se importa la constante
 *  real porque `cola.ts` es un módulo de servidor (supabaseAdmin) y este
 *  archivo es 'use client'. Mantener en sincronía con cola.ts si cambia. */
const TIPOS_ENVIABLES_UI = new Set(['correo_frio', 'correo_seguimiento']);

/**
 * El paso de ENVÍO de una aprobada (0120): un click aparte con claim
 * anti-doble-click en el servidor. Dice a quién sale y con qué versión;
 * sin correo del prospecto, lo dice en vez de ofrecer un botón muerto. Un
 * tipo INTERNO (ficha/brief/propuesta — AGB-4) tampoco ofrece botón: esas
 * piezas son un expediente sobre el prospecto, no algo que se le manda.
 *
 * AUDITORÍA ADVERSARIAL, HALLAZGO MEDIO: "Enviar por correo" manda un correo
 * REAL a un prospecto externo vía Resend con un solo clic — efecto
 * irreversible FUERA del sistema (a diferencia de "Rechazar" en `FormaPieza`,
 * que ya exige un paso intermedio propio para revelar el motivo). Se envuelve
 * con el ÚNICO sistema de confirmación del repo (`admin/ui/confirmar`,
 * DESIGN.md §3), mismo molde que `FormaRechazarCliente` (admin/mcp-clientes,
 * PR #583): `BotonConfirmar`/`DialogoConfirmar` con `tono="peligro"`, y el
 * diálogo DICE a qué correo y a quién se va a enviar — no "¿estás seguro?" a
 * secas.
 */
export function FormaEnvio({ pieza, accion }: { pieza: PiezaEnCola; accion: AccionPieza }) {
  const { t } = useT('admin_inicio', admin_inicioEs);
  const { t: td } = useT('admin_dinero', admin_dineroEs);
  const [estado, enviar, pendiente] = useActionState<ResultadoPieza, FormData>(accion, null);
  const enviable = TIPOS_ENVIABLES_UI.has(pieza.tipo);

  if (estado?.ok) return <article className="card bo-pieza" role="status"><Insignia tono="ok">{estado.ok}</Insignia></article>;
  return (
    <article className="card bo-pieza">
      <div className="row mb">
        <Insignia tono="acc">{pieza.tipo}</Insignia>
        {pieza.cuerpoFinal && <Etiqueta>{t('aprobaciones_forma_pieza.con_edicion')}</Etiqueta>}
        <span className="sp" />
        <span className="muted sm">{fechaHoraMx(pieza.creadoEn)} · {pieza.agente}</span>
      </div>
      <p className="bo-asunto">{pieza.titulo}</p>
      {pieza.envioError && <p className="mb"><Insignia tono="critico">{td('neg5.ap_ultimo_intento', { error: pieza.envioError })}</Insignia></p>}
      <form action={enviar} className="row">
        <input type="hidden" name="pieza" value={pieza.id} />
        <span className="muted sm">
          {pieza.prospectoEmpresa ?? td('neg5.ap_sin_prospecto')}{pieza.prospectoCorreo ? ` · ${pieza.prospectoCorreo}` : ''}
        </span>
        <span className="sp" />
        {!enviable ? (
          <span className="muted sm">{t('aprobaciones_forma_pieza.pieza_interna_no_se')}</span>
        ) : pieza.prospectoCorreo ? (
          <ConfirmarBo
            etiqueta={pendiente ? t('aprobaciones_forma_pieza.enviando') : t('aprobaciones_forma_pieza.enviar_por_correo')}
            variante="p" deshabilitado={pendiente}
            etiquetaConfirmar={td('neg5.ap_si_enviar')}
            titulo={t('aprobaciones_forma_pieza.enviar_por_correo')}
            descripcion={t('aprobaciones_forma_pieza.se_va_a_mandar', { titulo: pieza.titulo, prospectoEmpresa: pieza.prospectoEmpresa ? `${pieza.prospectoEmpresa} · ` : '' })
              + td('neg5.ap_envio_aviso', { correo: pieza.prospectoCorreo })}
          />
        ) : (
          <span className="muted sm">{t('aprobaciones_forma_pieza.sin_correo_capturado_se')}</span>
        )}
      </form>
      <RespuestaBo estado={estado} />
    </article>
  );
}

/**
 * A36-R11-01 — salida del envío AMBIGUO (timeout de Resend). Solo se ofrece
 * cuando la pieza tiene `enviado_en`, no tiene id del proveedor y su error
 * empieza con «AMBIGUO». Confirmar = afirmar que se verificó en Resend que el
 * correo NO salió; el diálogo lo dice sin rodeos.
 */
export function FormaLiberarAmbiguo({ pieza, accion }: { pieza: PiezaEnCola; accion: AccionPieza }) {
  const { t } = useT('admin_inicio', admin_inicioEs);
  const { t: td } = useT('admin_dinero', admin_dineroEs);
  const [estado, liberar, pendiente] = useActionState<ResultadoPieza, FormData>(accion, null);
  if (estado?.ok) return <RespuestaBo estado={estado} />;
  return (
    <form action={liberar}>
      <input type="hidden" name="pieza" value={pieza.id} />
      <ConfirmarBo
        etiqueta={pendiente ? t('aprobaciones_forma_pieza.liberando') : t('aprobaciones_forma_pieza.confirmar_que_no_salio')}
        deshabilitado={pendiente}
        etiquetaConfirmar={td('neg5.ap_si_verifique')}
        titulo={t('aprobaciones_forma_pieza.liberar_el_envio_ambiguo')}
        descripcion={t('aprobaciones_forma_pieza.verifica_primero_en_resend', { titulo: pieza.titulo })}
      />
      <RespuestaBo estado={estado} />
    </form>
  );
}
