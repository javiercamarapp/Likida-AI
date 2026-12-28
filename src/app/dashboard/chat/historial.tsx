'use client';

import { useMemo, useState, type RefObject } from 'react';
import { Cajon } from '@/app/ui-proto/capas';
import { Icono } from '@/app/ui-proto/iconos';
import { Boton } from '@/app/ui-proto/piezas';
import { fechaCorta, numero } from '@/lib/formato';
import type { Conversacion } from './use-analista';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import { rico } from '@/lib/i18n/rico';
import { Ilustracion } from '@/app/ui-proto/visual/ilustracion';
import LogoV2 from '../shell/logo-v2';

/** El `MAX_LISTA` de los dos listados del servidor (lib/likida/chat/conversaciones.ts y lib/agents/copiloto-historial.ts): la pantalla confiesa el tope. */
export const TOPE_CONVERSACIONES = 100;
const GRUPOS = ['hoy', 'ayer', 'semana', 'mes', 'antes'] as const;
type Grupo = (typeof GRUPOS)[number];
const plano = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A qué grupo cae una conversación según su última actividad (días calendario locales, como Vexa). */
export function grupoDe(iso: string, ahora: number): Grupo {
  const d = new Date(iso);
  const hoy = new Date(ahora); hoy.setHours(0, 0, 0, 0);
  const dia = new Date(d); dia.setHours(0, 0, 0, 0);
  const dif = Math.round((hoy.getTime() - dia.getTime()) / 86_400_000);
  if (dif <= 0) return 'hoy';
  if (dif === 1) return 'ayer';
  if (dif <= 7) return 'semana';
  if (dif <= 30) return 'mes';
  return 'antes';
}

/** El botón «Historial» con el conteo real. */
export function BotonHistorial({ convs, expandido, onClick, boton }: {
  convs: Conversacion[] | 'error' | null; expandido: boolean; onClick: () => void; boton: RefObject<HTMLButtonElement | null>;
}) {
  const { t, idioma } = useT('resto', restoEs);
  return (
    <button ref={boton} type="button" className="btn btn-s rv-chat__hist-boton" aria-haspopup="dialog"
      aria-expanded={expandido} aria-label={t('ch.historial_de_conversaciones')} onClick={onClick}>
      <Icono nombre="clock" />{rico(t('ch.e0_historial_e0'), { e0: (c) => <span>{c}</span> })}{Array.isArray(convs) && <span className="rv-chat__hist-cuenta">{convs.length >= TOPE_CONVERSACIONES ? `${TOPE_CONVERSACIONES}+` : numero(convs.length, idioma)}</span>}
    </button>
  );
}

/** El contenido del historial: cuántas hay, chat nuevo junto al buscador y las conversaciones guardadas por día. */
function CuerpoHistorial({ convs, activa, errorCarga, onNuevo, onAbrir }: {
  convs: Conversacion[] | 'error' | null; activa: string | null; errorCarga: string | null; onNuevo: () => void; onAbrir: (id: string) => void;
}) {
  const { t, idioma } = useT('resto', restoEs);
  const [busqueda, setBusqueda] = useState('');
  // `ahora` se fija al montar el panel (la lista es de la sesión; un Date.now() en el render rompería la pureza).
  const [ahora] = useState(() => Date.now());
  const filtradas = useMemo(
    () => (Array.isArray(convs) ? convs.filter((c) => !busqueda.trim() || plano(c.titulo).includes(plano(busqueda))) : []),
    [convs, busqueda],
  );
  const grupos = useMemo(
    () => GRUPOS.map((g) => [g, filtradas.filter((c) => grupoDe(c.actualizadoEn, ahora) === g)] as const).filter(([, l]) => l.length > 0),
    [filtradas, ahora],
  );
  return (
    <>
      {Array.isArray(convs) && (
        <p className="rv-chat__hist-sub">
          {convs.length === 0 ? t('cta.pr.conv_cero') : convs.length === 1 ? t('cta.pr.conv_una') : t('cta.pr.conv_varias', { n: convs.length >= TOPE_CONVERSACIONES ? `${TOPE_CONVERSACIONES}+` : numero(convs.length, idioma) })}
        </p>
      )}
      <div className="rv-chat__hist-top">
        <Boton onClick={onNuevo} data-autofocus className="rv-chat__hist-nuevo">
          <Icono nombre="plus" />{rico(t('ch.e0_nuevo_chat_e0'), { e0: (c) => <span>{c}</span> })}</Boton>
        <label className="rv-chat__hist-buscar">
          <Icono nombre="search" />{rico(t('ch.e0_buscar_chats_e0'), { e0: (c) => <span className="sr">{c}</span> })}<input type="search" className="bg-transparent border-0" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder={t('ch.buscar_chats')} aria-label={t('ch.buscar_chats')} data-anillo="envolvente" />
        </label>
      </div>
      {errorCarga && <p className="rv-chat__hist-error" role="alert">{errorCarga}</p>}
      <div className="rv-chat__hist-lista">
        {convs === null && (
          <div className="rv-chat__hist-carga" aria-hidden="true">
            <div className="skeleton h-4 rounded" /><div className="skeleton h-4 rounded w-4/5" /><div className="skeleton h-4 rounded w-3/5" />
          </div>
        )}
        {convs === 'error' && (
          <p className="rv-chat__hist-ayuda" role="status">{t('ch.no_se_pudo_leer_el_historial_2')}</p>
        )}
        {Array.isArray(convs) && filtradas.length === 0 && (
          <div className="rv-chat__hist-vacio" role="status">
            <Ilustracion nombre="bandeja" lado={96} />
            <p className="rv-chat__hist-ayuda">{convs.length === 0 ? t('cta.pr.conv_vacio') : t('cta.pr.conv_nada', { q: busqueda.trim() })}</p>
          </div>
        )}
        {Array.isArray(convs) && convs.length >= TOPE_CONVERSACIONES && (
          <p className="rv-chat__hist-ayuda" role="note">{t('ch.las_mas_recientes_las_anteriores_siguen', { topeConversaciones: TOPE_CONVERSACIONES })}</p>
        )}
        {grupos.map(([grupo, lista]) => (
          <section key={grupo} aria-label={t(`ch.grupo.${grupo}`)} className="rv-chat__hist-grupo">
            <p className="rv-chat__hist-titulo" role="heading" aria-level={3}>{t(`ch.grupo.${grupo}`)}</p>
            <ul>
              {lista.map((c) => (
                <li key={c.id}>
                  <button type="button" className="rv-chat__hist-fila" title={c.titulo} aria-current={c.id === activa ? 'true' : undefined} onClick={() => onAbrir(c.id)}>
                    <span className="rv-chat__hist-nombre">{c.titulo}</span>
                    <span className="rv-chat__hist-fecha">{fechaCorta(c.actualizadoEn, idioma)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <footer className="rv-chat__hist-pie">
        <p>{t('cta.pr.conv_pie')}</p>
        <LogoV2 variante="horizontal" alto={13} decorativo />
      </footer>
    </>
  );
}

/** El panel Historial, igual que en Atiende (28-dic-2026): el cajón del motor único de overlays en todos los anchos (velo, Esc, foco
 *  atrapado y retorno de foco al botón «Historial»); en el teléfono, su hoja inferior. Todo con clases: sin `style=`. */
export default function PanelHistorial({ abierto, onCerrar, ...cuerpo }: {
  abierto: boolean; onCerrar: () => void;
  convs: Conversacion[] | 'error' | null; activa: string | null; errorCarga: string | null; onNuevo: () => void; onAbrir: (id: string) => void;
}) {
  const { t } = useT('resto', restoEs);
  return (
    <Cajon abierto={abierto} alCerrar={onCerrar} titulo={t('ch.historial')}>
      <div className="rv-historial rv-chat__hist-cuerpo"><CuerpoHistorial {...cuerpo} /></div>
    </Cajon>
  );
}
