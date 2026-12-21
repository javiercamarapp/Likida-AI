import { fechaHoraMx } from '@/lib/formato';
import type { MensajeHilo } from '@/lib/likida/soporte';
import { Insignia } from '@/app/ui-proto/piezas';
import '../bo/bo.css';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';

/**
 * El hilo de un ticket para el EQUIPO. La nota interna se pinta distinta y con su rótulo: este componente NO decide qué se ve (`getHilo(..., { verInternas })`
 * ya excluyó las internas de la consulta del cliente); el candado de aquí es para que quien SÍ las ve no confunda una nota consigo
 * mismo hablándole al cliente.
 */
export function HiloTicket({ mensajes, vacio, t = T_SISTEMA_ES }: { mensajes: MensajeHilo[]; vacio: React.ReactNode; t?: TSistema }) {
  if (mensajes.length === 0) return <p className="muted mb">{vacio}</p>;
  return (
    <ol className="bo-hilo" aria-label={t('soporte_hilo.mensajes_del_ticket')}>
      {mensajes.map((m) => (
        <li key={m.id} data-interna={m.interna ? '' : undefined}>
          <div className="row">
            {/* El nombre puede faltar (la cuenta se dio de baja). Se dice «—», no se inventa un autor. */}
            <b>{m.autorNombre ?? '—'}</b>
            <span className="muted sm">{m.deLikida ? t('soporte_hilo.likida') : t('soporte_hilo.la_flota')} · {fechaHoraMx(m.creadoEn)}</span>
            {m.interna ? <Insignia tono="alerta">{t('soporte_hilo.nota_interna')}</Insignia> : null}
          </div>
          <p>{m.cuerpo}</p>
        </li>
      ))}
    </ol>
  );
}
