'use client';

import { useActionState, useState } from 'react';
import { RespuestaBo } from '@/app/admin/bo/campos';
import { Confirmar } from '@/app/ui-proto/capas';
import { Boton } from '@/app/ui-proto/piezas';
import '@/app/admin/bo/bo.css';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';

/**
 * El botón de cortar accesos MCP. Mismo molde que `FormaRevocar` de
 * llaves-api, y por la misma razón: son la misma clase de acto sobre la misma
 * clase de credencial.
 */

export type ResultadoForma =
  | { ok: true; mensaje: string }
  | { ok: false; error: string }
  | null;
export type AccionForma = (previo: ResultadoForma, fd: FormData) => Promise<ResultadoForma>;

/**
 * Cortar, siempre con confirmación (el diálogo del sistema, nunca `confirm()`).
 *
 * `cuantos` va en el texto porque el botón corta TODAS las conexiones de esa
 * persona de un tiro —es lo que hace `revocar_mcp_oauth_usuario` (0265)— y un
 * rótulo que no lo dijera prometería una precisión que la función no tiene.
 */
export function FormaCortar({ accion, usuarioId, quien, cuantos }: {
  accion: AccionForma;
  usuarioId: string;
  quien: string;
  cuantos: number;
}) {
  const { t } = useT('resto', restoEs);
  const [estado, despachar, pendiente] = useActionState(accion, null);
  const [abierto, setAbierto] = useState(false);

  return (
    <form action={despachar}>
      <input type="hidden" name="usuarioId" value={usuarioId} />
      <Boton variante="d" tam="sm" disabled={pendiente} aria-haspopup="dialog" onClick={() => setAbierto(true)}>{cuantos === 1 ? t('cfg.cortar_el_acceso') : t('cfg.cortar_los_n_accesos', { cuantos })}</Boton>
      <Confirmar
        abierto={abierto} tipoConfirmar="submit" onConfirmar={() => setAbierto(false)} onCancelar={() => setAbierto(false)}
        etiquetaConfirmar={t('cfg.si_cortar_el_acceso')}
        titulo={cuantos === 1 ? t('cfg.cortar_el_acceso_de', { quien }) : t('cfg.cortar_los_accesos_de', { cuantos, quien })}
        descripcion={cuantos === 1 ? t('cfg.mcp_cortar_uno', { quien }) : t('cfg.mcp_cortar_varios', { cuantos, quien })}
      />
      {/* El error del servidor llega VERBATIM. */}
      <RespuestaBo estado={estado === null ? null : estado.ok ? { ok: estado.mensaje } : { error: estado.error }} />
    </form>
  );
}
