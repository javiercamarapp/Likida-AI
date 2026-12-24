'use client';

import { startTransition, useActionState, useEffect, useRef, useState } from 'react';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { Send } from 'lucide-react';
import { Aviso, AvisoResultado, Boton, Icono, type ResultadoUI } from '@/app/dashboard/agentes/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import type { EstadoRespuesta } from '@/lib/likida/conductor/responder';

// ═══════════════════════════════════════════════════════════════════════════
// EL CAMPO DE RESPUESTA AL OPERADOR (1044). El servidor ya dijo si se puede (`estado`): si no, se explica y no hay campo. Quien decide
// de verdad es la acción, que lo vuelve a comprobar al enviar.
// ═══════════════════════════════════════════════════════════════════════════

export type AccionRespuesta = (fd: FormData) => Promise<ResultadoUI>;
export interface PropsResponder {
  viajeId: string;
  estado: EstadoRespuesta;
  /** Hasta cuándo se le puede escribir, ya en la zona de la flota; `null` = no consta. */
  hasta: string | null;
  /** Quien administra la flota ve el interruptor. */
  puedeConfigurar: boolean;
  maximo: number;
  minutosPausa: number;
  /** Hay un mensaje guardado que aún no sale: la pantalla se refresca sola hasta saber en qué quedó. */
  enCola: boolean;
  responder: AccionRespuesta;
  cambiarInterruptor: AccionRespuesta;
}

const REFRESCO_MS = 15_000;
/** La salida vence a los 10 minutos: pasado eso ya hay un resultado que enseñar. */
const REFRESCOS_MAX = 44;

/** Sigue siendo solo de red: un `redirect` del servidor se deja pasar. */
async function conRespaldo(accion: AccionRespuesta, fd: FormData, error: string): Promise<ResultadoUI> {
  try { return await accion(fd); } catch (e) {
    unstable_rethrow(e);
    return { ok: false, error };
  }
}

export function ResponderOperador({ viajeId, estado, hasta, puedeConfigurar, maximo, minutosPausa, enCola, responder, cambiarInterruptor }: PropsResponder) {
  const { t: tx } = useT('agentes', agentesEs);
  const router = useRouter();
  const [texto, setTexto] = useState('');
  // Una llave por mensaje escrito: dos clics, o reintentar tras un corte, llevan la misma y el servidor guarda uno solo.
  const llave = useRef<string | null>(null);

  const [resultado, enviar, enviando] = useActionState(async (_p: ResultadoUI, fd: FormData): Promise<ResultadoUI> => {
    const r = await conRespaldo(responder, fd, tx('cop.resp.no.fallo'));
    if (r?.ok) {
      llave.current = null;
      startTransition(() => setTexto(''));
    }
    return r;
  }, null);
  const [cambio, cambiar, cambiando] = useActionState(async (_p: ResultadoUI, fd: FormData): Promise<ResultadoUI> => conRespaldo(cambiarInterruptor, fd, tx('cop.resp.no.ilegible')), null);

  useEffect(() => {
    if (!enCola) return;
    let n = 0;
    const id = setInterval(() => {
      n += 1;
      if (n > REFRESCOS_MAX) clearInterval(id);
      else if (document.visibilityState === 'visible') router.refresh();
    }, REFRESCO_MS);
    return () => clearInterval(id);
  }, [enCola, router]);

  const apagado = !estado.puede && estado.motivo === 'apagado';
  // Si no se pudo leer nada no se sabe si está encendido: no se ofrece un interruptor a ciegas.
  const encendido = estado.puede || !['apagado', 'no_disponible', 'ilegible', 'sin_permiso', 'fuera_de_patio'].includes(estado.motivo);

  return (
    <div className="ag-responder">
      <p className="ag-rotulo" id="conv-resp-titulo">{tx('cop.resp.titulo')}</p>
      {estado.puede ? (
        <form
          action={(fd) => {
            fd.set('llave', (llave.current ??= crypto.randomUUID()));
            enviar(fd);
          }}
        >
          <input type="hidden" name="viajeId" value={viajeId} />
          <div className="ag-responder-fila">
            <textarea name="texto" className="txt" rows={2} required maxLength={maximo} value={texto} readOnly={enviando} placeholder={tx('cop.resp.placeholder')}
              aria-labelledby="conv-resp-titulo" aria-describedby="conv-resp-nota"
              onChange={(e) => { llave.current = null; setTexto(e.target.value); }} />
            <Boton type="submit" variante="primary" loading={enviando} disabled={texto.trim() === ''} icono={<Icono icono={Send} tam={14} />}>
              {enviando ? tx('cop.resp.enviando') : tx('cop.resp.enviar')}
            </Boton>
          </div>
          <p id="conv-resp-nota" className="ag-micro">
            {hasta ? tx('cop.resp.hasta', { hora: hasta }) : tx('cop.resp.sin_hora')} {tx('cop.resp.pausa_agente', { n: String(minutosPausa) })}
          </p>
        </form>
      ) : (
        <Aviso tono={estado.motivo === 'emergencia' || estado.motivo === 'ilegible' ? 'warn' : 'info'}>
          {apagado && puedeConfigurar ? tx('cop.resp.encender_nota') : tx(`cop.resp.no.${estado.motivo}`)}
        </Aviso>
      )}
      <AvisoResultado estado={resultado} />
      {puedeConfigurar && (apagado || encendido) ? (
        <form action={cambiar}>
          <input type="hidden" name="responde" value={apagado ? 'si' : 'no'} />
          <Boton type="submit" variante={apagado ? 'primary' : 'ghost'} tamano="sm" loading={cambiando}>{apagado ? tx('cop.resp.encender') : tx('cop.resp.apagar')}</Boton>
        </form>
      ) : null}
      <AvisoResultado estado={cambio} />
    </div>
  );
}
