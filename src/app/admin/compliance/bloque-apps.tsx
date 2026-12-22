import type { ClienteParaRevision } from '@/lib/mcp/oauth';
import { fechaHoraMx } from '@/lib/formato';
import type { TSistema } from '@/lib/i18n/sistema_tr';
import type { AccionDeForma } from '@/app/ui-proto/logica/resultado';
import { Insignia, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { FormaBo, type ResultadoBo } from '../bo/campos';
import type { TBo } from '../bo/piezas-bo';
import { FormaRechazarCliente } from './forma-rechazar';

/**
 * APPS CON ACCESO POR APROBAR (0440). El registro dinámico (RFC 7591) es abierto: un cliente cuya dirección de regreso no es uno de los callbacks
 * oficiales ni loopback NO puede recibir consentimiento ni canjear códigos hasta que el superadmin lo apruebe aquí. Aprobar un dominio desconocido
 * le da la posibilidad de recibir accesos de lectura de CUALQUIER flota cuyo usuario consienta, así que la tarjeta dice a dónde iría el código.
 */
export function BloqueApps({ pendientes, accionAprobar, accionRechazar, t, tb }: {
  pendientes: ClienteParaRevision[] | null; accionAprobar: AccionDeForma; accionRechazar: AccionDeForma; t: TSistema; tb: TBo;
}) {
  if (pendientes === null) return <Tarjeta><Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('mcp_clientes.error_lectura')} icono="alert" /></Tarjeta>;
  if (pendientes.length === 0) return <Tarjeta><Vacio titulo={t('mcp_clientes.vacio_titulo')} sub={t('mcp_clientes.vacio_texto')} icono="plug" /></Tarjeta>;
  return (
    <>
      {/* El riesgo se dice antes de la lista: aquí se decide qué dominio puede leer flotas. */}
      <p className="muted mb">{t('mcp_clientes.aviso')}</p>
      {pendientes.map((c) => (
        <Tarjeta key={c.clientId} titulo={c.nombre ?? t('mcp_clientes.sin_nombre')} clase="mb" accion={<Insignia>{tb('cum.tokens_vivos', { n: c.tokensVivos ?? 0 })}</Insignia>}>
          <p className="muted">{t('mcp_clientes.registrado', { fecha: fechaHoraMx(c.creadoEn) })} <b>{c.anfitriones.join(', ') || t('mcp_clientes.direccion_invalida')}</b></p>
          <ul className="bo-uris sm">{c.redirectUris.map((u) => <li key={u}>{u}</li>)}</ul>
          <div className="row mt">
            <FormaBo accion={accionAprobar as (p: ResultadoBo, fd: FormData) => Promise<ResultadoBo>} boton={t('mcp_clientes.aprobar')}>
              <input type="hidden" name="cliente" value={c.clientId} />
            </FormaBo>
            <FormaRechazarCliente accion={accionRechazar} clientId={c.clientId} nombre={c.nombre ?? t('mcp_clientes.sin_nombre')} tokensVivos={c.tokensVivos} />
          </div>
        </Tarjeta>
      ))}
    </>
  );
}
