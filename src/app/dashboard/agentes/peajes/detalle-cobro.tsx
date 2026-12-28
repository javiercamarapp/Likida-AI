'use client';

import { Boton, Insignia, SinDato } from '@/app/ui-proto/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { vis_dinero as visEs } from '@/lib/i18n/es/vis_dinero';
import type { FilaCobro } from './cobros-modelo';

/** El cobro elegido: qué se cobró, dónde, a qué unidad y cuándo; y debajo, contra qué se comparó. Vive al lado de la tabla y, en pantallas angostas, en su cajón. */
export function DetalleCobro({ cobro, desglose, decidir }: { cobro: FilaCobro; desglose: string; decidir?: (fd: FormData) => Promise<void> }) {
  const { t: tx } = useT('agentes', agentesEs);
  const { t: v } = useT('vis_dinero', visEs);
  const cuando = [cobro.fecha, cobro.hora].filter(Boolean).join(' · ');
  return (
    <div className="pj-cobro">
      <div className="pj-cobro-h">
        <b className="pj-cobro-caseta">{cobro.caseta ?? <SinDato />}</b>
        <Insignia tono={cobro.tono}>{cobro.estado}</Insignia>
      </div>
      <p className="pj-cobro-monto">{cobro.cobrado}</p>
      <dl className="pj-cobro-datos">
        <div><dt>{tx('pjp.col.unidad')}</dt><dd>{cobro.unidad ?? <SinDato />}</dd></div>
        <div><dt>{tx('pjp.d.fecha')}</dt><dd>{cuando || <SinDato />}</dd></div>
        <div><dt>TAG</dt><dd>{cobro.tag ?? <SinDato />}</dd></div>
        <div><dt>{tx('pjp.d.clase')}</dt><dd>{cobro.clase ?? <SinDato />}</dd></div>
      </dl>
      <section className="pj-cobro-contra">
        <h3>{v('pj.cobro.comparo')}</h3>
        <ul>
          <li>
            <span><b>{v('pj.cobro.gasto')}</b><small>{cobro.viaje}</small></span>
            <span className="pj-cobro-r">{cobro.contraGasto ? v('pj.cobro.dif', { monto: cobro.contraGasto }) : <SinDato />}</span>
          </li>
          <li>
            <span><b>{tx('pjp.d.tarifa')}</b>{cobro.notaEsperado ? <small>{cobro.notaEsperado}</small> : null}</span>
            <span className="pj-cobro-r">{cobro.esperado ?? <SinDato />}{cobro.diferencia ? <small>{v('pj.cobro.dif', { monto: cobro.diferencia })}</small> : null}</span>
          </li>
          {cobro.bitacora !== undefined && (
            <li><span><b>{tx('pjp.b.rotulo')}</b></span><span className="pj-cobro-r">{cobro.bitacora ?? <SinDato />}</span></li>
          )}
        </ul>
        {cobro.nota && <p className="pj-cobro-nota">{cobro.nota}</p>}
      </section>
      {cobro.candidatos.map((c) => (
        <section key={c.categoria} className="pj-candidato">
          <div className="row"><h3>{c.etiqueta}</h3><Insignia tono={c.pendiente ? 'alerta' : 'gris'}>{c.estado}</Insignia></div>
          <p>{c.quePaso}</p>
          <p className="muted sm">{c.queHacer}</p>
          {c.pendiente && decidir && (
            <>
              {c.puedeReclamar && (
                <form action={decidir}>
                  <Campos desglose={desglose} indice={c.indice} categoria={c.categoria} accion="reclamado" />
                  <Boton type="submit" variante="p" icono="send">{tx('pjp.reclamar')}</Boton>
                </form>
              )}
              <form action={decidir}>
                <Campos desglose={desglose} indice={c.indice} categoria={c.categoria} accion="justificado" />
                <label className="fld"><span>{tx('pjp.motivo')}</span><input className="inp" name="motivo" required minLength={3} maxLength={300} /></label>
                <Boton type="submit" icono="check">{tx('pjp.correcto')}</Boton>
              </form>
            </>
          )}
        </section>
      ))}
      {cobro.candidatos.length === 0 && <p className="muted sm">{tx('pjp.sin_candidato')}</p>}
    </div>
  );
}

function Campos({ desglose, indice, categoria, accion }: { desglose: string; indice: number; categoria: string; accion: string }) {
  return (
    <>
      <input type="hidden" name="desglose" value={desglose} />
      <input type="hidden" name="modo" value="fila" />
      <input type="hidden" name="accion" value={accion} />
      <input type="hidden" name="indice" value={indice} />
      <input type="hidden" name="categoria" value={categoria} />
    </>
  );
}
