import type { ReactNode } from 'react';
import { BotonEnlace, FilaLista, Insignia, Lista, Rejilla, SinDato, Tarjeta, type TonoInsignia } from '@/app/ui-proto/piezas';
import type { EstadoLinea } from '@/lib/meta/linea_repo';
import type { ResumenPlantillas } from '@/lib/meta/registro_insertado';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';
import { MarcoConexiones } from '../marco-conexiones';

export interface NumeroPantalla {
  id: string; numero: string | null; nombre: string | null; estado: EstadoLinea;
  /** null = Meta no contestó (o el permiso ya no sirve): se dice, no se pinta un cero. */
  plantillas: ResumenPlantillas | null;
}
export interface BotonesLinea { preparar: boolean; usar: boolean; dejar: boolean }

const TONO: Record<EstadoLinea, TonoInsignia> = { pendiente: 'alerta', activa: 'ok', pausada: 'gris', token_vencido: 'alerta' };

/** Qué se puede hacer con un número según lo medido. «Usar» solo con todas las plantillas ya resueltas por Meta. */
export function botonesDe(n: NumeroPantalla): BotonesLinea {
  const p = n.plantillas;
  return {
    usar: (n.estado === 'pendiente' || n.estado === 'pausada') && p !== null && p.listas > 0 && p.faltan === 0 && p.enRevision === 0,
    preparar: n.estado !== 'token_vencido' && (p === null || p.faltan > 0),
    dejar: n.estado !== 'pendiente',
  };
}

export function VistaConectarWhatsApp({ numeros, boton, acciones, hrefVolver, t = T_RESTO_ES }: {
  numeros: NumeroPantalla[] | null; boton: ReactNode; acciones: (n: NumeroPantalla, b: BotonesLinea) => ReactNode; hrefVolver: string; t?: TResto;
}) {
  const avance = (n: NumeroPantalla) => {
    const p = n.plantillas;
    if (!p) return n.estado === 'token_vencido' ? null : t('cxwa.plantillas.nodato');
    return [
      t('cxwa.plantillas', { listas: p.listas, total: p.total }),
      p.enRevision > 0 ? t('cxwa.plantillas.revision', { n: p.enRevision }) : null,
      p.faltan > 0 ? t('cxwa.plantillas.faltan', { n: p.faltan }) : null,
      p.rechazadas.length > 0 ? t('cxwa.plantillas.rechazadas', { nombres: p.rechazadas.join(', ') }) : null,
    ].filter(Boolean).join(' · ');
  };
  return (
    <MarcoConexiones titulo={t('cxwa.titulo')} sub={t('cxwa.sub')} t={t} acciones={<BotonEnlace icono="plug" href={hrefVolver}>{t('cxwa.volver')}</BotonEnlace>}>
      <Rejilla cols="g2">
        <Tarjeta titulo={t('cxwa.como')}>
          <Lista>
            <FilaLista icono="user" titulo={t('cxwa.paso1')} sub={t('cxwa.paso1.sub')} />
            <FilaLista icono="wa" titulo={t('cxwa.paso2')} sub={t('cxwa.paso2.sub')} />
            <FilaLista icono="clock" titulo={t('cxwa.paso3')} sub={t('cxwa.paso3.sub')} />
            <FilaLista icono="wallet" titulo={t('cxwa.paso4')} sub={t('cxwa.paso4.sub')} />
          </Lista>
          <p className="mt"><a className="btn btn-s btn-sm" href="https://business.facebook.com/wa/manage/home/" target="_blank" rel="noopener noreferrer">{t('cxwa.paso4.abrir')}</a></p>
        </Tarjeta>
        <Tarjeta titulo={t('cxwa.numeros')}>
          {numeros === null ? <p role="alert">{t('cxwa.no_lineas')}</p> : numeros.map((n) => (
            <div key={n.id} className="cx-num mb">
              <div className="cx-cab">
                <div className="sp">
                  <h2>{n.numero ?? <SinDato texto={t('cxwa.sin_numero')} />}</h2>
                  {n.nombre ? <div className="muted">{n.nombre}</div> : null}
                </div>
                <Insignia tono={TONO[n.estado]}>{t(`cxwa.estado.${n.estado}`)}</Insignia>
              </div>
              {avance(n) ? <p className="muted sm mt-s mb">{avance(n)}</p> : null}
              {acciones(n, botonesDe(n))}
            </div>
          ))}
          <p className="mb">{t('cxwa.mientras')}</p>
          {boton}
        </Tarjeta>
      </Rejilla>
    </MarcoConexiones>
  );
}
