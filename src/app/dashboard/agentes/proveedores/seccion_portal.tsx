import { Users } from 'lucide-react';
import type { Acceso } from '@/lib/likida/portal_proveedor/repo';
import { fechaCorta, fechaHoraMx } from '@/lib/formato';
import { type ColumnaBase, StatusChip, TablaBase, Tarjeta, type TonoEstado } from '@/app/dashboard/agentes/piezas';
import type { AccionProveedores } from './controles';
import { BotonesAcceso, FormaInvitar } from './controles_portal';
import { type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';

// El portal de proveedores (1045) del lado de la flota: a quién se invitó, en qué va y cuándo entró. Solo se monta para quien administra,
// y cada acción lo vuelve a comprobar en el servidor.

function estadoDe(a: Acceso, ahora: Date, tr: TrAgentes): { texto: string; tono: TonoEstado; nota?: string } {
  const { t: tx, idioma } = tr;
  if (a.activadoEn) return { texto: tx('ppv.e.activo'), tono: 'ok' };
  if (!a.invitacionEnviadaEn) return { texto: tx('ppv.e.no_salio'), tono: 'bad' };
  if (new Date(a.invitacionExpiraEn) <= ahora) return { texto: tx('ppv.e.vencida'), tono: 'warn' };
  return { texto: tx('ppv.e.invitado'), tono: 'neutral', nota: tx('ppv.vence', { fecha: fechaCorta(a.invitacionExpiraEn, idioma) }) };
}

export function SeccionPortal({ accesos, ahora, acciones, tr = TR_ES }: {
  /** `null` = la lectura falló; `sin_migrar` = la base de este entorno aún no trae la 1045. */
  accesos: Acceso[] | 'sin_migrar' | null;
  ahora: Date;
  acciones: { invitar: AccionProveedores; reenviar: AccionProveedores; revocar: AccionProveedores };
  tr?: TrAgentes;
}) {
  const { t: tx, idioma } = tr;
  const lista = Array.isArray(accesos) ? accesos : null;
  const columnas: readonly ColumnaBase<Acceso>[] = [
    {
      id: 'proveedor', titulo: tx('ppv.col_proveedor'), principal: true,
      celda: (a) => (
        <>
          <span className="ag-linea-b">{a.nombre ?? a.rfc}</span>
          <span className="ag-sub">{a.nombre ? `${a.rfc} · ${a.correo}` : a.correo}</span>
        </>
      ),
    },
    {
      id: 'estado', titulo: tx('ppv.col_estado'),
      celda: (a) => {
        const e = estadoDe(a, ahora, tr);
        return <><StatusChip tono={e.tono}>{e.texto}</StatusChip>{e.nota && <span className="ag-sub">{e.nota}</span>}</>;
      },
    },
    { id: 'acceso', titulo: tx('ppv.col_acceso'), celda: (a) => (a.ultimoAccesoEn ? fechaHoraMx(a.ultimoAccesoEn, idioma) : tx('ppv.nunca')) },
    {
      id: 'acciones', titulo: tx('ppv.col_acciones'),
      celda: (a) => <BotonesAcceso id={a.id} rfc={a.rfc} correo={a.correo} reenviar={acciones.reenviar} revocar={acciones.revocar} />,
    },
  ];
  return (
    <Tarjeta titulo={tx('ppv.titulo')} info="proveedores.portal" estado={accesos === null ? 'error' : lista ? 'ok' : 'vacio'} iconoVacio={Users}
      mensaje={accesos === null ? tx('ppv.falla') : tx('ppv.sin_migrar')} detalle={tx('ppv.sin_migrar_detalle')}>
      {lista && (
        <div className="ag-pila">
          <p className="ag-nota">{tx('ppv.nota')}</p>
          <FormaInvitar invitar={acciones.invitar} />
          {lista.length === 0
            ? <p className="ag-nota" data-tono="faint">{tx('ppv.vacio')}</p>
            : <TablaBase etiqueta={tx('ppv.lista')} columnas={columnas} filas={lista} idFila={(a) => a.id} densa tarjetaMovil />}
        </div>
      )}
    </Tarjeta>
  );
}
