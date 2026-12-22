'use client';

import { useState, useTransition } from 'react';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { Boton } from '../../ui-proto/piezas';
import { DialogoConfirmar } from '../ui/confirmar';
import { useNotificar } from '../ui/notificaciones';
import type { ResultadoAccion } from '../../vendedor/tablero';
import { nombreEtapa, siguienteEtapa } from './etapas';

// Dar seguimiento a un prospecto: mover de etapa, asignar vendedor, guardar la nota y pedir el primer correo a la cola de aprobación. Son las
// MISMAS server actions de siempre (`vendedores/acciones.ts`): cada una vuelve a pedir superadmin y MFA y vuelve a validar la transición.

export interface AccionesSeguimiento {
  mover: (id: string, a: string) => Promise<ResultadoAccion>;
  asignar: (id: string, vendedorId: string) => Promise<ResultadoAccion>;
  guardarNota: (id: string, nota: string) => Promise<ResultadoAccion>;
  redactar: (id: string) => Promise<ResultadoAccion>;
  transiciones: Readonly<Record<string, readonly string[]>>;
}
interface Sujeto { id: string; empresa: string; estado: string; vendedorId?: string | null }
const terminal = (e: string) => ['won', 'cerrado', 'lost', 'perdido'].includes(e);

function useAccion() {
  const { notificar } = useNotificar();
  const [pendiente, empezar] = useTransition();
  const correr = (accion: () => Promise<ResultadoAccion>, hecho: string, alSalirBien?: () => void) => empezar(async () => {
    const r = await accion();
    if (r.ok) { notificar({ tono: 'ok', mensaje: r.mensaje ?? hecho }); alSalirBien?.(); } else notificar({ tono: 'error', mensaje: r.error });
  });
  return { pendiente, correr };
}

/** Botones de etapa. `soloAvanzar`: únicamente el siguiente paso (el panel del mapa). Ganar no se deshace: pide confirmación. */
export function BotonesEtapa({ p, acciones, alCambiar, soloAvanzar = false }: {
  p: Sujeto; acciones: AccionesSeguimiento; alCambiar: (estado: string) => void; soloAvanzar?: boolean;
}) {
  const { t: tx } = useT('admin_sistema', admin_sistemaEs);
  const { pendiente, correr } = useAccion();
  const [ganar, setGanar] = useState(false);
  const siguiente = siguienteEtapa(p.estado, acciones.transiciones);
  const destinos = soloAvanzar ? (siguiente ? [siguiente] : []) : [...(acciones.transiciones[p.estado] ?? [])];
  if (destinos.length === 0) return soloAvanzar ? null : <p className="muted sm">{tx('ven21.etapa_final')}</p>;
  const mover = (a: string) => correr(() => acciones.mover(p.id, a), tx('ven21.etapa_actualizada'), () => alCambiar(a));
  return (
    <>
      {destinos.map((a) => (
        <Boton key={a} tam="sm" variante={a === siguiente ? 'p' : 's'} disabled={pendiente} title={nombreEtapa(a, tx)} onClick={() => (a === 'won' ? setGanar(true) : mover(a))}>
          {soloAvanzar ? tx('ven21.avanzar_etapa') : nombreEtapa(a, tx)}
        </Boton>
      ))}
      {ganar ? (
        <div data-ui="v2" className="tema-neutro sk-legado sk-capa-motor">
          <DialogoConfirmar abierto titulo={tx('ven21.ganar_titulo')} descripcion={tx('ven21.ganar_desc', { empresa: p.empresa })} etiquetaConfirmar={tx('ven21.ganar_si')}
            etiquetaCancelar={tx('ven21.cancelar')} tono="normal" onCancelar={() => setGanar(false)} onConfirmar={() => { setGanar(false); mover('won'); }} />
        </div>
      ) : null}
    </>
  );
}

/** El cuerpo de la tarjeta «Seguimiento» de la ficha. */
export function Seguimiento({ p, notas, vendedores, acciones, alCambiar }: {
  p: Sujeto; notas: string | null; vendedores: ReadonlyArray<{ id: string; nombre: string }> | null; acciones: AccionesSeguimiento;
  alCambiar: (cambio: { estado?: string; vendedorId?: string | null; notas?: string }) => void;
}) {
  const { t: tx } = useT('admin_sistema', admin_sistemaEs);
  const { pendiente, correr } = useAccion();
  const [nota, setNota] = useState(notas ?? '');
  return (
    <>
      <div className="fld">
        <span className="cer-rotulo">{tx('ven21.mover_a')}</span>
        <div className="row"><BotonesEtapa p={p} acciones={acciones} alCambiar={(estado) => alCambiar({ estado })} /></div>
      </div>
      {vendedores !== null ? (
        <div className="fld">
          <label htmlFor="seg-vendedor">{tx('cer17.filtro_vendedor')}</label>
          <select id="seg-vendedor" className="sel" value={p.vendedorId ?? ''} disabled={pendiente}
            onChange={(e) => { const v = e.target.value; correr(() => acciones.asignar(p.id, v), tx('ven21.vendedor_actualizado'), () => alCambiar({ vendedorId: v || null })); }}>
            <option value="">{tx('cer17.sin_vendedor')}</option>
            {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
          </select>
        </div>
      ) : null}
      <div className="fld">
        <label htmlFor="seg-nota">{tx('vendedores_tablero.nota')}</label>
        <textarea id="seg-nota" className="txt" rows={4} maxLength={2000} value={nota} onChange={(e) => setNota(e.target.value)} placeholder={tx('vendedores_tablero.nota_ayuda')} />
      </div>
      <div className="row">
        <Boton tam="sm" disabled={pendiente} onClick={() => correr(() => acciones.guardarNota(p.id, nota), tx('ven21.nota_guardada'), () => alCambiar({ notas: nota }))}>{tx('vendedores_tablero.guardar_nota')}</Boton>
        {!terminal(p.estado) ? (
          <Boton tam="sm" icono="mail" disabled={pendiente} onClick={() => correr(() => acciones.redactar(p.id), tx('ven21.correo_en_cola'))}>{tx('vendedores_tablero.redactar_correo_cola_de_aprobacion')}</Boton>
        ) : null}
      </div>
    </>
  );
}
