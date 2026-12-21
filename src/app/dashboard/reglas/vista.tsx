import { trEs, type Tr } from '@/lib/i18n/dinero_tr';
import { fechaHoraMx } from '@/lib/formato';
import type { ReactNode } from 'react';
import { Insignia, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import type { ReglaEnPantalla } from '@/lib/likida/reglas/repo';
import { BotonDeRegla, BorrarRegla, FormaFrecuencia, type AccionForma } from './forma';

// ═══════════════════════════════════════════════════════════════════════════
// LA LISTA DE REGLAS — presentacional, en el servidor.
//
// Lo que esta vista NO hace: rellenar. Una regla que nunca ha disparado dice
// "todavía no ha sonado", no "0 avisos" — un cero se lee como medición y esto
// es la ausencia de una. Es la misma distinción que `null ≠ 0` sostiene en
// vigencias.ts y en todo el motor.
// ═══════════════════════════════════════════════════════════════════════════

export interface AccionesRegla {
  confirmar: AccionForma;
  pausar: AccionForma;
  reanudar: AccionForma;
  borrar: AccionForma;
  frecuencia: AccionForma;
}

const canal = (tr: Tr): Record<string, string> => ({
  dinero: tr('reglas.vista.teLlegaATi'),
  operacion: tr('reglas.vista.leLlegaAlJefe'),
});
function Evidencias({ regla, tr = trEs }: { regla: ReglaEnPantalla; tr?: Tr }) {
  if (regla.ultimasEvidencias.length === 0) {
    return (
      <p className="muted sm">
        {regla.ultimaCorridaEn
          ? tr('reglas.vista.revisadaElTodaviaNo', { v: fechaHoraMx(regla.ultimaCorridaEn) })
          : tr('reglas.vista.todaviaNoLaReviso')}
      </p>
    );
  }
  return (
    <div className="cta-arriba">
      <p className="li-t">{tr('reglas.vista.ultimasVecesQueSono')}</p>
      {regla.ultimasEvidencias.map((e) => (
        <p key={`${e.disparadoEn}-${e.evidencia.slice(0, 24)}`} className="sm">
          <span className="muted">{fechaHoraMx(e.disparadoEn)}</span>{' '}
          {e.evidencia}
        </p>
      ))}
    </div>
  );
}

const via = (tr: Tr): Record<string, string> => ({
  texto: tr('reglas.vista.mensajeDeWhatsapp'), botones: tr('reglas.vista.viaBotones'), plantilla: tr('reglas.vista.viaPlantilla'),
});
/** El historial de AVISOS (0520): cada vez que la regla intentó avisar, salió o
 *  no, y por qué canal. Distinto de «Últimas veces que sonó», que cita los casos. */
function HistorialAvisos({ regla, tr = trEs }: { regla: ReglaEnPantalla; tr?: Tr }) {
  if (regla.ultimosAvisos.length === 0) {
    return <p className="muted sm">{tr('reglas.vista.todaviaNoHaMandado')}</p>;
  }
  return (
    <div className="cta-arriba">
      {regla.ultimosAvisos.map((a) => (
        <p key={`${a.enviadoEn}-${a.resultado}`} className="sm">
          <span className="muted">{fechaHoraMx(a.enviadoEn)}</span>{' '}
          {a.resultado === 'enviado'
            ? tr('reglas.vista.avisoCasoPor', { casos: a.casos, v: a.casos === 1 ? '' : 's', v2: via(tr)[a.via ?? ''] ?? 'WhatsApp' })
            : <span>{tr('reglas.vista.noSalioCasoSe', { casos: a.casos, v: a.casos === 1 ? '' : 's', v2: a.error ?? tr('reglas.vista.whatsappLoRechazo') })}</span>}
        </p>
      ))}
    </div>
  );
}

/** Una regla: la frase con su estado, la cita y la evidencia, y las acciones de ESTA regla. Nada se inventa: una regla que nunca sonó dice
 *  «todavía no ha sonado», no «0 avisos». */
function casoDeRegla(regla: ReglaEnPantalla, acciones: AccionesRegla, tr: Tr): ReactNode {
  const pendiente = regla.estado === 'pendiente';
  const activa = regla.estado === 'activa';
  const tono: TonoInsignia = pendiente ? 'alerta' : activa ? 'ok' : 'gris';
  return (
    <article key={regla.id} className="cta-caso">
      <div className="row">
        <span className="cta-frase">{regla.frase}</span>
        <Insignia tono={tono}>{pendiente ? tr('reglas.vista.esperandoTuConfirmacion') : activa ? tr('reglas.vista.vigilando') : tr('reglas.vista.pausada')}</Insignia>
      </div>
      {/* La cita de lo que la persona escribió: para que pueda juzgar la traducción, no porque el sistema la vuelva a leer. */}
      <p className="muted sm">{tr('reglas.vista.tuEscribiste', { texto: regla.textoOriginal })}</p>
      <p className="muted sm">{regla.titulo} · {canal(tr)[regla.canal] ?? regla.canal}</p>
      {pendiente ? null : <Evidencias tr={tr} regla={regla} />}
      <div className="row cta-arriba">
        {pendiente
          ? <BotonDeRegla accion={acciones.confirmar} id={regla.id} etiqueta={tr('reglas.vista.siVigilalo')} variante="p" />
          : activa
            ? <BotonDeRegla accion={acciones.pausar} id={regla.id} etiqueta={tr('reglas.vista.pausar')} />
            : <BotonDeRegla accion={acciones.reanudar} id={regla.id} etiqueta={tr('reglas.vista.reanudar')} />}
        <BorrarRegla accion={acciones.borrar} id={regla.id} />
      </div>
      {pendiente ? null : (
        <details className="cta-det">
          <summary>{tr('reglas.vista.historialDeAvisosY')}</summary>
          <HistorialAvisos tr={tr} regla={regla} />
          <FormaFrecuencia accion={acciones.frecuencia} id={regla.id}
            maxAvisosDia={regla.maxAvisosDia} minHorasEntreAvisos={regla.minHorasEntreAvisos} />
        </details>
      )}
    </article>
  );
}

/** Las reglas de la flota: primero las que esperan confirmación, luego las vigentes y pausadas. */
export function casosDeReglas(reglas: readonly ReglaEnPantalla[], acciones: AccionesRegla, tr: Tr = trEs): ReactNode {
  if (reglas.length === 0) return <Vacio icono="bell" titulo={tr('reglas.vista.sinReglasConfirmadas')} sub={tr('reglas.vista.escribeArribaDeQue')} />;
  const orden = [...reglas.filter((r) => r.estado === 'pendiente'), ...reglas.filter((r) => r.estado !== 'pendiente')];
  return orden.map((r) => casoDeRegla(r, acciones, tr));
}
