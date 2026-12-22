'use client';

import { useActionState } from 'react';
import { Boton } from '../../ui-proto/piezas';
import { Campo, CampoOpciones, RespuestaBo } from '../bo/campos';
import { useNotificar } from '../ui/notificaciones';
import './tablero.css';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';

// ═══════════════════════════════════════════════════════════════════════════
// Las tres formas de /admin/vendedores: `useActionState`; el error de captura sale VERBATIM (los `DatoInvalido` se
// escribieron para leerse aquí) y los catálogos llegan como PROPS para no importar nada que arrastre `supabaseAdmin` al bundle.
// Campos, botón y respuesta son los del prototipo (`bo/campos.tsx`).
// ═══════════════════════════════════════════════════════════════════════════

export type ResultadoForma = { ok: true; mensaje: string } | { ok: false; error: string } | null;
export type AccionForma = (previo: ResultadoForma, fd: FormData) => Promise<ResultadoForma>;

const respuesta = (e: ResultadoForma) => (e ? (e.ok ? { ok: e.mensaje } : { error: e.error }) : null);

/** Alta manual de un prospecto. Solo la empresa es obligatoria: el censo trae filas con puro nombre y vacante, y el resto se completa vendiendo. */
export function FormaProspecto({ accion, vendedores }: {
  accion: AccionForma;
  vendedores: Array<{ id: string; nombre: string }>;
}) {
  const { t } = useT('admin_sistema', admin_sistemaEs);
  const [estado, despachar, pendiente] = useActionState(accion, null);
  return (
    <form action={despachar} className="ven-forma">
      <div className="ven-forma__rejilla">
        <Campo etiqueta={t('vendedores_formas.empresa')} name="empresa" required maxLength={160} placeholder={t('vendedores_formas.transportes_del_norte_sa')} />
        <Campo etiqueta={t('vendedores_formas.vacante_la_senal')} name="vacante" maxLength={160} placeholder={t('vendedores_formas.analista_de_liquidaciones')}
          ayuda={t('vendedores_formas.el_puesto_que_la_empresa_publico')} />
        <Campo etiqueta={t('vendedores_formas.contacto_opcional')} name="contacto" maxLength={120} />
        <Campo etiqueta={t('vendedores_formas.telefono_opcional')} name="telefono" type="tel" maxLength={40} inputMode="tel" />
        <Campo etiqueta={t('vendedores_formas.correo_opcional')} name="correo" type="email" maxLength={160} />
        <Campo etiqueta={t('vendedores_formas.ciudad_opcional')} name="ciudad" maxLength={120} />
        <CampoOpciones etiqueta={t('vendedores_formas.vendedor_opcional')} name="vendedor" defaultValue="">
          <option value="">{t('vendedores_formas.sin_asignar_lo_toma_el_asignador')}</option>
          {vendedores.map((v) => (
            <option key={v.id} value={v.id}>{v.nombre}</option>
          ))}
        </CampoOpciones>
        <Campo etiqueta={t('vendedores_formas.notas_opcional')} name="notas" maxLength={2000} />
      </div>
      <RespuestaBo estado={respuesta(estado)} />
      <div className="ven-forma__pie">
        <Boton type="submit" variante="p" icono="building" disabled={pendiente}>{pendiente ? t('vendedores_formas.agregando') : t('vendedores_consola_vendedores.agregar_prospecto')}</Boton>
      </div>
    </form>
  );
}

/** Alta de un vendedor (cuenta de LIKIDA, tenant null). Sin teléfono a propósito: el vendedor no habla con el bot de ninguna flota. */
export function FormaInvitarVendedor({ accion }: { accion: AccionForma }) {
  const { t } = useT('admin_sistema', admin_sistemaEs);
  const [estado, despachar, pendiente] = useActionState(accion, null);
  return (
    <form action={despachar} className="ven-forma">
      <div className="ven-forma__rejilla">
        <Campo etiqueta={t('mapa_prospectos_detalle.correo')} name="email" type="email" required maxLength={160} placeholder="amigo@correo.com"
          ayuda={t('vendedores_formas.entra_a_vendedor_tecleando_este_correo')} />
        <Campo etiqueta={t('vendedores_formas.nombre_opcional')} name="nombre" maxLength={120} placeholder={t('vendedores_formas.como_quieres_verlo_en_el_tablero')} />
      </div>
      <RespuestaBo estado={respuesta(estado)} />
      <div className="ven-forma__pie">
        <Boton type="submit" icono="userplus" disabled={pendiente}>{pendiente ? t('vendedores_formas.invitando') : t('vendedores_consola_vendedores.invitar_vendedor')}</Boton>
      </div>
    </form>
  );
}

/** El botón del agente asignador. El aviso dice cuántos repartió y a quiénes, o por qué no repartió nada, que también es un resultado. */
export function BotonRepartir({ accion }: { accion: AccionForma }) {
  const { t } = useT('admin_sistema', admin_sistemaEs);
  const { notificar } = useNotificar();
  const [, despachar, pendiente] = useActionState(async (previo: ResultadoForma, fd: FormData) => {
    const r = await accion(previo, fd);
    if (r) notificar(r.ok ? { tono: 'ok', mensaje: r.mensaje } : { tono: 'error', mensaje: r.error });
    return r;
  }, null);
  return (
    <form action={despachar}>
      <Boton type="submit" icono="swap" disabled={pendiente} title={t('vendedores_consola_vendedores.reparte_los_prospectos_sin_vendedor_en')}>
        {pendiente ? t('vendedores_formas.repartiendo') : t('vendedores_formas.repartir_pendientes')}
      </Boton>
    </form>
  );
}
