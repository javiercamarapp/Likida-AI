'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pause, Play } from 'lucide-react';
import { Boton } from '@/app/ui-proto/piezas';
import './en-vivo.css';
import { CADA_SEG_POR_OMISION, puedeRefrescar } from './refresco';
import { useT } from '@/lib/i18n/proveedor';
import { operacion as operacionEs } from '@/lib/i18n/es/operacion';

/**
 * «Viajes en vivo» se refresca solo (P6): cada `cadaSeg` segundos pide al servidor el tablero de nuevo (`router.refresh()`, que conserva lo que la persona
 * esté escribiendo en la caja del asistente: el estado del cliente no se pierde). Reglas, para no gastar ni estorbar:
 *   · NO refresca con la pestaña oculta; al volver a verla refresca de inmediato si ya tocaba.
 *   · NO refresca mientras hay un campo con foco (alguien escribiendo o con un menú abierto).
 *   · Un solo temporizador; se limpia al salir.
 *   · Lleva su botón «Actualizar ahora» y dice cuándo fue la última vez, de modo que un tablero detenido no se vea como vivo.
 */
export function ActualizarSolo({ cadaSeg = CADA_SEG_POR_OMISION }: { cadaSeg?: number }) {
  const { t } = useT('operacion', operacionEs);
  const router = useRouter();
  const [ultima, setUltima] = useState<Date | null>(null);
  const [pausado, setPausado] = useState(false);
  const refrescando = useRef(false);

  const refrescar = useCallback((forzar: boolean) => {
    const activo = typeof document !== 'undefined' ? document.activeElement : null;
    if (!puedeRefrescar({
      forzar, refrescando: refrescando.current,
      visible: typeof document === 'undefined' || document.visibilityState !== 'hidden', tagActivo: activo ? activo.tagName : null,
    })) return;
    refrescando.current = true;
    try { router.refresh(); setUltima(new Date()); } finally { setTimeout(() => { refrescando.current = false; }, 1_000); }
  }, [router]);

  useEffect(() => {
    if (pausado || cadaSeg <= 0) return undefined;
    const id = setInterval(() => refrescar(false), cadaSeg * 1_000);
    const alVolver = () => { if (document.visibilityState === 'visible') refrescar(false); };
    document.addEventListener('visibilitychange', alVolver);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', alVolver); };
  }, [cadaSeg, pausado, refrescar]);

  return (
    <div className="rv-vv__estado" aria-live="off">
      <span>{pausado ? t('vv.act.pausa') : t('vv.act.cada', { n: cadaSeg })}{ultima ? t('vv.act.ultima', { hora: ultima.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }) : ''}</span>
      <Boton icono="refresh" onClick={() => refrescar(true)}>{t('vv.act.ahora')}</Boton>
      <Boton variante="g" aria-label={pausado ? t('vv.act.reanudar') : t('vv.act.pausar')} title={pausado ? t('vv.act.reanudar') : t('vv.act.pausar')}
        aria-pressed={pausado} onClick={() => setPausado((p) => !p)}>{pausado ? <Play size={15} strokeWidth={1.75} aria-hidden /> : <Pause size={15} strokeWidth={1.75} aria-hidden />}</Boton>
    </div>
  );
}
