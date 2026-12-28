'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AvisoResultado } from '@/app/ui-proto/resultado';
import { Boton, Insignia, Tarjeta } from '@/app/ui-proto/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { avisos as avisosEs } from '@/lib/i18n/es/avisos';
import { CANALES, CATEGORIAS, enSilencio, estaActivo, validarSilencio, type Canal, type Categoria, type Preferencia, type Silencio } from '@/lib/avisos/modelo';
import { guardarPreferenciaAviso, guardarSilencioAviso, type Destino } from '@/app/ui-v2/avisos/acciones';
import { ConLogo } from '../logo-marca';
import './avisos.css';

/** El envío por correo y WhatsApp aún no tiene un despachador que lea esta lista: se dice «pendiente», no se finge «disponible». */
const DISPONIBLE: Record<Canal, boolean> = { app: true, correo: false, whatsapp: false };

/**
 * La configuración de avisos: qué tipos de aviso recibir por cada canal y el horario de silencio.
 * Es por persona y ámbito (mig. 1002). Lo que no se pudo leer se dice: la pantalla no presenta el valor por omisión como si fuera lo guardado.
 */
export default function ConfigAvisos({ destino, ambito, prefs: prefsIniciales, silencio: silencioInicial, errorPrefs, errorSilencio, ahoraMs }: {
  destino: Destino;
  ambito: 'admin' | 'flota';
  prefs: Preferencia[];
  silencio: Silencio;
  errorPrefs: boolean;
  errorSilencio: boolean;
  ahoraMs: number;
}) {
  const { t } = useT('avisos', avisosEs);
  const router = useRouter();
  const [ocupado, empezar] = useTransition();
  const [prefs, setPrefs] = useState<Preferencia[]>(prefsIniciales);
  const [silencio, setSilencio] = useState<Silencio>(silencioInicial);
  const [aviso, setAviso] = useState<{ tono: 'ok' | 'error'; texto: string } | null>(null);

  const cambiar = (categoria: Categoria, canal: Canal, activo: boolean) => {
    const antes = prefs;
    setPrefs((p) => [...p.filter((x) => !(x.categoria === categoria && x.canal === canal)), { categoria, canal, activo }]);
    setAviso(null);
    empezar(async () => {
      const r = await guardarPreferenciaAviso(destino, categoria, canal, activo).catch(() => ({ ok: false as const, error: 'red' }));
      if (!r.ok) { setPrefs(antes); setAviso({ tono: 'error', texto: t('notif.err.accion') }); return; }
      setAviso({ tono: 'ok', texto: t('notif.cfg.guardado') });
      router.refresh();
    });
  };

  const guardarHorario = () => {
    setAviso(null);
    if (!validarSilencio(silencio)) { setAviso({ tono: 'error', texto: t('notif.err.horario') }); return; }
    empezar(async () => {
      const r = await guardarSilencioAviso(destino, silencio).catch(() => ({ ok: false as const, error: 'red' }));
      setAviso(r.ok ? { tono: 'ok', texto: t('notif.cfg.silencio.guardado') } : { tono: 'error', texto: t('notif.err.accion') });
    });
  };

  const rotuloCanal = (c: Canal) => t(`notif.cfg.canal.${c}` as 'notif.cfg.canal.app');
  const rotuloTipo = (cat: Categoria) => t(`notif.cat.${cat}` as 'notif.cat.sistema');

  return (
    <div className="av-pila">
      {errorPrefs ? <AvisoResultado estado={{ ok: false, error: t('notif.cfg.err.prefs') }} /> : null}
      {errorSilencio ? <AvisoResultado estado={{ ok: false, error: t('notif.cfg.err.silencio') }} /> : null}
      {aviso ? <AvisoResultado estado={aviso.tono === 'ok' ? { ok: true, mensaje: aviso.texto } : { ok: false, error: aviso.texto }} /> : null}

      <Tarjeta variante="flush" titulo={t('notif.cfg.titulo')}>
        <p className="av-cuerpo muted">{t('notif.cfg.apoyo')}</p>
        <div className="tbl-w">
          <table className="tbl av-tabla" aria-label={t('notif.cfg.titulo')}>
            <thead>
              <tr>
                <th scope="col">{t('notif.cfg.tipo')}</th>
                {CANALES.map((c) => <th key={c} scope="col">{c === 'whatsapp' ? <ConLogo nombre="WhatsApp">{rotuloCanal(c)}</ConLogo> : rotuloCanal(c)}{DISPONIBLE[c] ? null : <Insignia tono="gris">{t('notif.cfg.estado.pendiente')}</Insignia>}</th>)}
              </tr>
            </thead>
            <tbody>
              {CATEGORIAS[ambito].map((cat) => (
                <tr key={cat}>
                  <td>{rotuloTipo(cat)}</td>
                  {CANALES.map((c) => (
                    <td key={c}>
                      {/* La etiqueta es el blanco del dedo: la caja mide 18 px y sola no se alcanza en el teléfono. */}
                      <label className="av-blanco">
                        <input type="checkbox" aria-label={t('notif.cfg.activar', { tipo: rotuloTipo(cat), canal: rotuloCanal(c) })}
                          checked={estaActivo(prefs, cat, c)} disabled={ocupado} onChange={(e) => cambiar(cat, c, e.target.checked)} />
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="av-cuerpo muted sm">
          {CANALES.map((c) => <p key={c}>{t(`notif.cfg.nota.${c}` as 'notif.cfg.nota.app')}</p>)}
        </div>
      </Tarjeta>

      <Tarjeta titulo={t('notif.cfg.silencio.titulo')}>
        <p className="muted av-chk">{t('notif.cfg.silencio.apoyo')}</p>
        <label className="av-chk">
          <input type="checkbox" checked={silencio.activo} onChange={(e) => setSilencio((s) => ({ ...s, activo: e.target.checked }))} />
          {t('notif.cfg.silencio.activar')}
        </label>
        <div className="frow av-horas">
          <div className="fld"><label htmlFor="av-desde">{t('notif.cfg.silencio.desde')}</label>
            <input id="av-desde" type="time" className="inp" value={silencio.desde} onChange={(e) => setSilencio((s) => ({ ...s, desde: e.target.value }))} /></div>
          <div className="fld"><label htmlFor="av-hasta">{t('notif.cfg.silencio.hasta')}</label>
            <input id="av-hasta" type="time" className="inp" value={silencio.hasta} onChange={(e) => setSilencio((s) => ({ ...s, hasta: e.target.value }))} /></div>
        </div>
        <label className="av-chk">
          <input type="checkbox" checked={silencio.permiteCriticos} onChange={(e) => setSilencio((s) => ({ ...s, permiteCriticos: e.target.checked }))} />
          {t('notif.cfg.silencio.criticos')}
        </label>
        <div className="row">
          <Boton variante="p" disabled={ocupado} onClick={guardarHorario}>{t('notif.cfg.silencio.guardar')}</Boton>
          {silencio.activo && validarSilencio(silencio)
            ? <span className="muted sm" role="status">{enSilencio(silencio, ahoraMs) ? t('notif.cfg.silencio.dentro') : t('notif.cfg.silencio.fuera')}</span>
            : null}
        </div>
      </Tarjeta>
    </div>
  );
}
