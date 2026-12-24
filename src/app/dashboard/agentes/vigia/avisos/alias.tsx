'use client';

import { useActionState } from 'react';
import { AvisoResultado, Boton, CampoSelect, LineaEstado, Tarjeta } from '@/app/dashboard/agentes/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import type { DatosAlias } from '@/lib/likida/vigia/aviso/alias';
import type { AccionConfig } from './configuracion';

// Qué cliente es cada nombre del programa de despacho (mig. 1047). El sistema nunca lo adivina: mientras un nombre no esté ligado,
// su aviso queda «sin destinatario». El servidor vuelve a comprobar que el cliente y la liga sean de la flota de la sesión.

/** `sin_migrar` = la base aún no tiene la tabla; `error` = no se pudo leer (nunca se pinta como «no hay»). */
export type LecturaAlias = DatosAlias | 'sin_migrar' | 'error';

export function TarjetaAlias({ lectura, puedeEditar, accion }: { lectura: LecturaAlias; puedeEditar: boolean; accion: AccionConfig }) {
  const { t: tx } = useT('agentes', agentesEs);
  const [estado, despachar, pendiente] = useActionState(accion, null);
  const titulo = tx('vgalias.titulo');
  if (lectura === 'error') return <Tarjeta id="cfg-alias" titulo={titulo} estado="error" mensaje={tx('vgalias.no_se_pudo_leer')} />;
  if (lectura === 'sin_migrar') return <Tarjeta id="cfg-alias" titulo={titulo}><LineaEstado tono="warn">{tx('rest.la_base_de_datos_todavia_no')}</LineaEstado></Tarjeta>;
  const { sinLigar, ligados, clientes } = lectura;
  return (
    <Tarjeta id="cfg-alias" titulo={titulo}>
      <div className="ag-pila" data-testid="alias">
        <p className="ag-nota">{tx('vgalias.explicacion')}</p>
        {sinLigar.length === 0 ? <LineaEstado tono="ok">{tx('vgalias.todo_ligado')}</LineaEstado>
          : clientes.length === 0 ? <LineaEstado tono="warn">{tx('vgalias.sin_clientes')}</LineaEstado>
            : !puedeEditar ? <ul className="ag-pila--s">{sinLigar.map((n) => <li key={n.texto} className="ag-nota">{n.texto} ({n.servicios})</li>)}</ul>
              : (
                <form action={despachar} className="ag-pila" aria-label={titulo}>
                  <input type="hidden" name="que" value="ligar" />
                  <div className="ag-cuad">
                    <CampoSelect id="alias-texto" etiqueta={tx('vgalias.nombre_del_programa', { n: sinLigar.length })} name="texto" required defaultValue="">
                      <option value="" disabled>{tx('vgalias.elige')}</option>
                      {sinLigar.map((n) => <option key={n.texto} value={n.texto}>{n.texto} ({n.servicios})</option>)}
                    </CampoSelect>
                    <CampoSelect id="alias-cliente" etiqueta={tx('vgalias.cliente')} name="cliente" required defaultValue="">
                      <option value="" disabled>{tx('vgalias.elige')}</option>
                      {clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                    </CampoSelect>
                  </div>
                  <div><Boton type="submit" loading={pendiente}>{tx('vgalias.ligar')}</Boton></div>
                </form>
              )}
        {ligados.length > 0 ? (
          <div className="ag-pila--s">
            <p className="ag-rotulo">{tx('vgalias.ligados')}</p>
            {ligados.map((l) => (
              <form key={l.id} action={despachar} className="row">
                <input type="hidden" name="que" value="quitar" />
                <input type="hidden" name="id" value={l.id} />
                <span>{l.texto}: {l.cliente}</span>
                {puedeEditar ? <Boton type="submit" tamano="sm" disabled={pendiente} aria-label={tx('vgalias.quitar_de', { nombre: l.texto })}>{tx('vgalias.quitar')}</Boton> : null}
              </form>
            ))}
          </div>
        ) : null}
        {estado ? <AvisoResultado estado={estado} /> : null}
      </div>
    </Tarjeta>
  );
}
