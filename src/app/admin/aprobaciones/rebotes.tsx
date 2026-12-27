import { fechaHoraMx } from '@/lib/formato';
// SOLO TIPOS de `cola.ts`: ese módulo importa `supabaseAdmin`, y esta vista
// tiene que poder renderizarse en una prueba sin base — mismo criterio que
// `unidades/forma.tsx` con `operacion.ts`.
import type { PiezaEnCola, CorreoSuprimido } from '@/lib/likida/agentes/cola';
import { FilaLista, Insignia, Lista, Vacio } from '@/app/ui-proto/piezas';

import type { RespuestaPendiente } from '@/lib/correo/respuesta_pendiente';
import type { AccionPieza } from './forma-pieza';
import { FormaRespuesta } from './por-confirmar';
import { TOPE_POR_CONFIRMAR } from './tope-por-confirmar';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { trAdminInicioEs } from '@/lib/i18n/tr_admin';
/**
 * REBOTES Y BAJAS — lo que Resend ya sabía y nadie enseñaba.
 *
 * Dos listas juntas porque cuentan la misma historia en dos tiempos: la pieza
 * que rebotó (el hecho) y la dirección que por eso quedó suprimida (la
 * consecuencia). Cada una cae por su lado; `null` se pinta como «no se pudo
 * leer», jamás como «no hay».
 *
 * Exportada para poder probar el render sin Next (patrón
 * `seccion-credenciales.test.tsx`).
 */
export function RebotesYBajas({ rebotes, suprimidos, porConfirmar = [], decidir, t = trAdminInicioEs }: {
  rebotes: PiezaEnCola[] | null;
  suprimidos: CorreoSuprimido[] | null;
  porConfirmar?: RespuestaPendiente[] | null; decidir?: AccionPieza; t?: TrDe<'admin_inicio'>;
}) {
  return (
    <>
      <h3 className="mb">{t('aprobaciones_rebotes.por_confirmar_titulo')}</h3>
      {porConfirmar === null ? (
        <Vacio icono="alert" titulo={t('aprobaciones_rebotes.por_confirmar_ilegible')} />
      ) : porConfirmar.length === 0 ? (
        <p className="muted">{t('aprobaciones_rebotes.por_confirmar_vacio')}</p>
      ) : (
        <>
          <p className="muted mb">{t('aprobaciones_rebotes.por_confirmar_sub')}</p>
          <Lista>{porConfirmar.map((r) => <FormaRespuesta key={r.id} respuesta={r} accion={decidir} />)}</Lista>
          {porConfirmar.length >= TOPE_POR_CONFIRMAR ? <p className="muted sm">{t('aprobaciones_rebotes.por_confirmar_tope', { n: TOPE_POR_CONFIRMAR })}</p> : null}
        </>
      )}

      <h3 className="mt mb">{t('aprobaciones_rebotes.rebotes_quejas_y_bajas_2')}</h3>
      <p className="muted mb">{t('aprobaciones_rebotes.lo_que_el_proveedor')}</p>
      {rebotes === null ? (
        <Vacio icono="alert" titulo={t('aprobaciones_rebotes.no_se_pudieron_leer')} />
      ) : rebotes.length === 0 ? (
        <Vacio icono="mail" titulo={t('aprobaciones_rebotes.ninguna_pieza_enviada_ha')} />
      ) : (
        <Lista>
          {/* Queja de spam y rebote NO son lo mismo y no se funden: el rebote suele ser una dirección muerta; la queja es una persona que
              marcó el correo, y esa pesa mucho más. */}
          {rebotes.map((p) => (
            <FilaLista
              key={p.id} icono="mail" titulo={p.prospectoCorreo ?? p.titulo}
              sub={[p.prospectoEmpresa, p.entregaEventoEn ? fechaHoraMx(p.entregaEventoEn) : null].filter(Boolean).join(' · ')}
              fin={<Insignia tono="critico">{p.entregaEstado === 'queja' ? t('aprobaciones_rebotes.queja_de_spam') : t('aprobaciones_rebotes.reboto')}</Insignia>}
            />
          ))}
        </Lista>
      )}

      <h3 className="mt mb">{t('aprobaciones_rebotes.lista_de_bajas_a')}</h3>
      {suprimidos === null ? (
        <Vacio icono="alert" titulo={t('aprobaciones_rebotes.no_se_pudo_leer')} />
      ) : suprimidos.length === 0 ? (
        <p className="muted">{t('aprobaciones_rebotes.nadie_en_la_lista')}</p>
      ) : (
        <Lista>{suprimidos.map((s) => <FilaLista key={s.correo} icono="ban" titulo={s.correo} sub={`${s.motivo} · ${fechaHoraMx(s.creadoEn)}`} />)}</Lista>
      )}
      <p className="muted sm mt">{t('aprobaciones_rebotes.aqui_no_hay_boton')}</p>
    </>
  );
}

/**
 * /admin/aprobaciones — la cola de aprobación genérica (0117 + 0120). DOS
 * bandejas con CONSULTA PROPIA cada una (auditoría externa: la urgente tiene
 * SLA en minutos y no puede depender de la salud de la normal), la cola de
 * salida (aprobadas → envío REAL por Resend, con claim anti-doble-click), y
 * las tres acciones por pieza — ni una más.
 */
