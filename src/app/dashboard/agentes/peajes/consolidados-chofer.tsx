'use client';

import { useActionState, useEffect, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { fechaCorta, mxn } from '@/lib/formato';
import type { ConsolidadoEnEspera } from '@/lib/likida/intake/consolidados_en_espera';
import { Boton } from '../piezas';
import './peajes.css';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';

export type EstadoConsolidadoChofer = { error?: string; ok?: string } | null;
export type AccionConsolidadoChofer = (prev: EstadoConsolidadoChofer, fd: FormData) => Promise<EstadoConsolidadoChofer>;

/** Los estados de cuenta que mandó un chofer: la oficina ve sus líneas y los aplica o los descarta, sin volver a subir el archivo. */
export function ConsolidadosDeChofer({ archivos, resolver }: { archivos: ConsolidadoEnEspera[] | null; resolver: AccionConsolidadoChofer }) {
  const { t: tx } = useT('agentes', agentesEs);
  const [estado, accion] = useActionState(resolver, null);
  const router = useRouter();
  useEffect(() => { if (estado?.ok) router.refresh(); }, [estado, router]);

  return (
    <section>
      <h3>{tx('pjc.titulo')}</h3>
      <p className="muted sm">{archivos === null ? tx('pjc.ilegible') : archivos.length === 0 ? tx('pjc.vacio') : tx('pjc.sub')}</p>
      {estado?.error && <p className="rv-pj-sub rv-pj-malo" role="alert">{estado.error}</p>}
      {estado?.ok && <p className="rv-pj-sub" role="status">{estado.ok}</p>}
      {(archivos ?? []).map((a) => <Archivo key={a.id} a={a} accion={accion} />)}
    </section>
  );
}

function Archivo({ a, accion }: { a: ConsolidadoEnEspera; accion: (fd: FormData) => void }) {
  const { t: tx, idioma } = useT('agentes', agentesEs);
  const [descartando, setDescartando] = useState(false);
  return (
    <div className="rv-pj-control">
      <p className="rv-pj-sub">
        <strong>{a.rfcEmisor ?? a.uuidCorto}</strong>{' · '}{a.total === null ? '—' : mxn(a.total, idioma)}{' · '}{tx('pjc.lineas', { n: a.totalLineas })}
        {a.recibido && <>{' · '}{tx('pjc.recibido', { fecha: fechaCorta(a.recibido, idioma) })}</>}
        {' · '}{tx(`pjc.sat.${a.estadoSat}`)}
      </p>
      <details>
        <summary>{tx('pjc.ver')}</summary>
        <ul>
          {a.lineas.map((l) => (
            <li key={l.indice}>{l.fecha ? fechaCorta(l.fecha, idioma) : tx('pjc.sin_fecha')}{' · '}{mxn(l.monto, idioma)}{l.descripcion ? ` · ${l.descripcion}` : ''}</li>
          ))}
        </ul>
        {a.totalLineas > a.lineas.length && <p className="muted sm">{tx('pjc.mas', { n: a.lineas.length, total: a.totalLineas })}</p>}
      </details>
      <form action={accion} className="row">
        <input type="hidden" name="id" value={a.id} />
        {!descartando && a.estadoSat !== 'cancelado' && <Enviar que="aplicar" />}
        {descartando
          ? <Enviar que="descartar" />
          : <Boton variante="ghost" tamano="sm" onClick={() => setDescartando(true)}>{tx('pjc.descartar')}</Boton>}
        {descartando && <Boton variante="ghost" tamano="sm" onClick={() => setDescartando(false)}>{tx('cobranza.controles.cancelar')}</Boton>}
      </form>
    </div>
  );
}

/** La intención viaja en un campo oculto: React no garantiza el `name` del botón al enviar una acción. */
function Enviar({ que }: { que: 'aplicar' | 'descartar' }) {
  const { t: tx } = useT('agentes', agentesEs);
  const { pending } = useFormStatus();
  return (
    <>
      <input type="hidden" name="que" value={que} />
      <Boton type="submit" variante={que === 'aplicar' ? 'primary' : 'ghost'} tamano="sm" loading={pending}>
        {que === 'descartar' ? tx('pjc.confirmar_descarte') : pending ? tx('pjc.aplicando') : tx('pjc.aplicar')}
      </Boton>
    </>
  );
}
