'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { BurbujaUsuario, RespuestaVista } from '../../dashboard/chat/mensajes';
import { useCopiloto } from '../../dashboard/chat/use-copiloto';
import { Boton, Tarjeta } from '../../ui-proto/piezas';
import { Legado } from '../bo/piezas-bo';
import { Control } from './control';
import '../../ui-v2/graficas.css';
import '../../ui-v2/movimiento.css';
import '../../ui-v2/chat.css';

const COPILOTO = '/api/admin/copiloto';
const MAX_PREGUNTA = 2_000;
/** Las contestan las herramientas `pipeline_ventas` y `adquisicion` del copiloto. Ninguna trae cifras: el dato lo pone la respuesta, con su fuente. */
const SUGERENCIAS = ['ven21.preg_embudo', 'ven21.preg_vendedores', 'ven21.preg_sin_vendedor', 'ven21.preg_acercamientos'] as const;

/**
 * «Pregúntale» dentro del Cerebro: la tarjeta del prototipo con el MISMO motor y las mismas respuestas del copiloto (/admin/copiloto):
 * fuentes, pasos y acciones que se confirman. `/api/admin/copiloto` vuelve a exigir superadmin en cada llamada.
 */
export function Preguntale() {
  const { t } = useT('admin_sistema', admin_sistemaEs);
  // `listaAlMontar` queda en su valor por omisión: en `false` este motor también oiría los atajos del panel lateral y cada pregunta saldría dos veces.
  const m = useCopiloto({ endpoint: COPILOTO });
  const [texto, setTexto] = useState('');
  const hilo = useRef<HTMLDivElement>(null);
  const ultimo = m.historial.at(-1);
  useEffect(() => {
    const caja = hilo.current;
    const turno = caja?.lastElementChild;
    if (caja && turno) caja.scrollTop += turno.getBoundingClientRect().top - caja.getBoundingClientRect().top;
  }, [ultimo?.id, ultimo?.r.pendiente]);

  const preguntar = (q: string) => {
    const limpia = q.trim().slice(0, MAX_PREGUNTA);
    if (limpia === '' || m.ocupado) return;
    setTexto('');
    m.preguntar(limpia);
  };

  return (
    <Tarjeta titulo={t('ven21.preg_titulo')} accion={<Link href="/admin/copiloto" className="cer-enlace sm">{t('ven21.preg_abrir')}</Link>}>
      <div className="chat"><div className="msg a">{t('ven21.preg_saludo')}</div></div>
      {m.historial.length > 0 ? (
        <Legado>
          <div className="cer-hilo" ref={hilo} role="log" aria-live="polite" aria-label={t('ven21.preg_hilo')} tabIndex={0}>
            {m.historial.map((turno, i) => (
              <div key={turno.id} className="rv-chat__turno">
                {turno.q.trim() !== '' ? <BurbujaUsuario turno={turno} /> : null}
                <RespuestaVista turno={turno} ultimo={i === m.historial.length - 1} ocupado={m.ocupado} fase={m.fasePensando} pasosVivos={m.pasosVivos}
                  onRepetir={m.repetir} acciones endpointAccion={COPILOTO} onEjecutada={m.anexarResultado} />
              </div>
            ))}
          </div>
        </Legado>
      ) : null}
      <div className="row cer-sugerencias" role="group" aria-label={t('ven21.preg_sugeridas')}>
        {SUGERENCIAS.map((k) => <Control key={k} clase="chip" disabled={m.ocupado} onClick={() => preguntar(t(k))}>{t(k)}</Control>)}
      </div>
      <form className="row cer-pregunta" aria-label={t('ven21.preg_titulo')} onSubmit={(e) => { e.preventDefault(); preguntar(texto); }}>
        <input className="inp" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={MAX_PREGUNTA} autoComplete="off"
          placeholder={t('ven21.preg_escribe')} aria-label={t('ven21.preg_escribe')} />
        {m.generando ? <Boton type="button" onClick={m.detener}>{t('ven21.preg_detener')}</Boton>
          : <Boton type="submit" variante="p" icono="send" disabled={m.ocupado || texto.trim() === ''}>{t('ven21.preg_enviar')}</Boton>}
      </form>
    </Tarjeta>
  );
}
