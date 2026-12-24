'use client';

import { useActionState } from 'react';
import { Boton, FilaLista, Insignia, Lista } from '@/app/ui-proto/piezas';
import type { AccionDeForma, ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { AGENTES_CLIENTE, NOMBRE_AGENTE, type AgenteCliente } from '@/lib/auth/roles';
import { useT } from '@/lib/i18n/proveedor';
import { admin_flotas as admin_flotasEs } from '@/lib/i18n/es/admin_flotas';
import { RespuestaBo } from '../../bo/campos';
import { ConfirmarBo } from '../../bo/capas-bo';

/** Los seis agentes de la flota, cada uno con su estado y su botón. Poner «Próximamente» le quita la pantalla al cliente: se confirma. */
export function AgentesProximamente({ tenantId, marcados, accion }: { tenantId: string; marcados: readonly AgenteCliente[]; accion: AccionDeForma }) {
  const { t } = useT('admin_flotas', admin_flotasEs);
  const [estado, enviar, pendiente] = useActionState<ResultadoAccion, FormData>(accion, null);
  return (
    <div>
      <Lista>
        {AGENTES_CLIENTE.map((a) => {
          const puesto = marcados.includes(a);
          const nombre = NOMBRE_AGENTE[a];
          return (
            <FilaLista key={a} titulo={nombre} fin={(
              <>
                <Insignia tono={puesto ? 'alerta' : 'ok'}>{puesto ? t('prox.etiqueta') : t('prox.disponible')}</Insignia>
                <form action={enviar}>
                  <input type="hidden" name="tenantId" value={tenantId} />
                  <input type="hidden" name="agente" value={a} />
                  <input type="hidden" name="operacion" value={puesto ? 'quitar' : 'poner'} />
                  {puesto ? (
                    <Boton type="submit" variante="s" tam="sm" disabled={pendiente} aria-label={`${t('prox.quitar')}: ${nombre}`}>{t('prox.quitar')}</Boton>
                  ) : (
                    <ConfirmarBo etiqueta={t('prox.poner')} titulo={t('prox.poner_titulo', { agente: nombre })} descripcion={t('prox.poner_desc')}
                      etiquetaConfirmar={t('prox.poner_si')} deshabilitado={pendiente} />
                  )}
                </form>
              </>
            )} />
          );
        })}
      </Lista>
      <RespuestaBo estado={estado} />
    </div>
  );
}
