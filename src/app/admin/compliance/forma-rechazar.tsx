'use client';

import { useActionState } from 'react';
import type { AccionDeForma } from '@/app/ui-proto/logica/resultado';
import { useT } from '@/lib/i18n/proveedor';
import { resto } from '@/lib/i18n/es/resto';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { ConfirmarBo } from '../bo/capas-bo';
import { RespuestaBo, type ResultadoBo } from '../bo/campos';

// «RECHAZAR» UNA APP (cliente MCP) PENDIENTE. `decidirCliente(..., 'rechazado', ...)` revoca EN EL ACTO todos los tokens OAuth vivos de ese
// cliente: irreversible y con efecto en cualquier flota que ya le hubiera dado consentimiento. Por eso pasa por el ÚNICO sistema de confirmación
// del repo (`admin/ui/confirmar`) y el diálogo DICE a cuántos tokens afecta (`tokensVivos` lo cuenta `listarClientesPendientes` antes de decidir),
// con su singular, su plural y su caso cero: nunca «todos» sin cifra.

function descripcionTokens(tokensVivos: number, t: TrDe<'resto'>): string {
  if (tokensVivos === 0) return t('ctl.mcp_tokens_cero');
  return tokensVivos === 1 ? t('ctl.mcp_tokens_uno') : t('ctl.mcp_tokens_varios', { n: tokensVivos });
}

export function FormaRechazarCliente({ accion, clientId, nombre, tokensVivos }: {
  accion: AccionDeForma;
  clientId: string;
  /** Para que el diálogo diga A QUIÉN se rechaza, no «¿estás seguro?» a secas. */
  nombre: string;
  /** Cuántos tokens OAuth vivos tiene el cliente AHORA. */
  tokensVivos: number;
}) {
  const [estado, despachar] = useActionState(accion, null);
  const { t } = useT('resto', resto);
  return (
    <form action={despachar}>
      <input type="hidden" name="cliente" value={clientId} />
      <ConfirmarBo
        etiqueta={t('ctl.mcp_rechazar')} variante="d" tono="peligro" etiquetaConfirmar={t('ctl.mcp_rechazar_confirmar')}
        titulo={t('ctl.mcp_rechazar_titulo', { nombre })} descripcion={`${descripcionTokens(tokensVivos, t)} ${t('ctl.mcp_irreversible')}`}
      />
      <RespuestaBo estado={estado as ResultadoBo} />
    </form>
  );
}
