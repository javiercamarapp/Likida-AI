import { fechaMx, fechaHoraMx } from '@/lib/formato';
import type { ClienteMcpConectado, SesionMcpUsuario } from '@/lib/mcp/sesiones';
import { ROL_LABEL, type RolAppUser } from '@/lib/auth/provisionar';
import { Tabla, Tarjeta } from '@/app/ui-proto/piezas';
import { FormaCortar, type AccionForma } from './forma';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';
import { ConLogo } from '@/app/ui-proto/logo-marca';

/**
 * La lista de sesiones MCP, PURA PROPS — mismo corte que `ListaLlaves` en
 * llaves-api: la página es la puerta y las server actions, esto se puede mirar
 * con fixtures sin sesión, y la verificación de render del repo depende de eso.
 *
 * Aquí van las de toda la flota; las propias se ven en /dashboard/mi-perfil.
 */

/** El rótulo del cliente. El nombre lo eligió quien se registró por DCR, no
 *  Likida — la pantalla de consentimiento ya lo advierte y aquí se sostiene
 *  la misma advertencia en vez de presentarlo como un hecho verificado. */
function rotuloCliente(c: ClienteMcpConectado, t: TResto): string {
  return c.cliente ?? t('cfg.cliente_mcp_sin_nombre');
}

export function ListaSesionesMcp({ sesiones, cortarSesiones, t = T_RESTO_ES }: {
  sesiones: SesionMcpUsuario[];
  cortarSesiones: AccionForma; t?: TResto;
}) {
  return (
    <Tarjeta variante="flush" clase="mt" titulo={t('cfg.sesiones_mcp_conectadas')}>
      <Tabla
        etiqueta={t('cfg.sesiones_mcp_conectadas')}
        columnas={[
          { titulo: t('e26.mcp_persona') }, { titulo: t('e26.mcp_rol') }, { titulo: t('e26.mcp_clientes') }, { titulo: t('e26.mcp_ultimo_uso') },
          { titulo: <span className="sr">{t('e26.mcp_acceso')}</span>, num: true },
        ]}
        filas={sesiones.map((s) => ({
          clave: s.userId,
          celdas: [
            <span key="p"><b>{s.nombre ?? s.email ?? t('cfg.usuario_de_la_flota')}</b><br /><span className="muted sm">{s.email ?? t('cfg.sin_correo_en_el_padron')}</span></span>,
            ROL_LABEL[s.rol as RolAppUser] ?? s.rol,
            <span key="c">{s.clientes.map((c) => <span key={c.familia}><ConLogo nombre={rotuloCliente(c, t)} /> <span className="muted sm">· {t('llaves.vence')} {fechaMx(c.expiraEn)}</span><br /></span>)}</span>,
            // La verdad, no un guion: «nunca» es la respuesta a «¿lo puedo cortar sin romperle nada a nadie?».
            s.ultimoUsoEn === null ? t('e26.mcp_nunca') : fechaHoraMx(s.ultimoUsoEn),
            <FormaCortar key="a" accion={cortarSesiones} usuarioId={s.userId} quien={s.nombre ?? s.email ?? t('cfg.usuario_de_la_flota')} cuantos={s.clientes.length} />,
          ],
        }))}
        vacio={{ titulo: t('cfg.nadie_tiene_un_cliente_conectado'), sub: t('cfg.ni_claude_ni_chatgpt_estan_leyendo'), icono: 'plug' }}
      />
    </Tarjeta>
  );
}
