import { clienteAvisos } from '@/lib/avisos/cliente';
import { ahoraMs } from '@/lib/saludo';
import { resolverBandeja, type FuenteAvisos } from '@/lib/avisos/bandeja';
import { leerPreferencias, leerSilencio } from '@/lib/avisos/estado';
import { SILENCIO_POR_OMISION, type Ambito } from '@/lib/avisos/modelo';
import type { Destino } from '@/app/ui-v2/avisos/acciones';
import PanelAvisos from './panel-avisos';
import ConfigAvisos from './config-avisos';

/** Cuerpo de las dos pantallas de avisos (/admin/notificaciones y /dashboard/notificaciones): la lista o su configuración. El encabezado
 *  y las pestañas los pone cada página. */
export default async function PaginaAvisos({ destino, ambito, userId, fuente, sufijo, seccion }: {
  destino: Destino;
  ambito: Ambito;
  userId: string;
  fuente: FuenteAvisos;
  sufijo: string;
  seccion: 'avisos' | 'configuracion';
}) {
  const db = clienteAvisos();
  if (seccion === 'configuracion') {
    const [p, s] = await Promise.all([leerPreferencias(db, ambito, userId), leerSilencio(db, ambito, userId)]);
    return (
      <ConfigAvisos
        destino={destino} ambito={ambito.tipo} prefs={p.ok ? p.prefs : []} silencio={s.ok ? s.silencio : SILENCIO_POR_OMISION}
        errorPrefs={!p.ok} errorSilencio={!s.ok} ahoraMs={ahoraMs()}
      />
    );
  }
  const bandeja = await resolverBandeja(db, ambito, userId, fuente);
  return (
    <PanelAvisos
      destino={destino} ambito={ambito.tipo} avisos={bandeja.avisos} leidas={[...bandeja.leidas]} generadoEn={bandeja.generadoEn}
      sufijo={sufijo} errorLeidas={bandeja.errorLeidas !== null} errorPrefs={bandeja.errorPrefs !== null}
    />
  );
}
