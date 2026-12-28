import type { TrPublico } from '@/lib/i18n/publico_tr';
import { fechaCorta, mxn, numero } from '@/lib/formato';
import { TOPE_FACTURAS_PORTAL, type ArchivoEnRevision } from '@/lib/likida/portal_proveedor/repo';
import type { EstadoPortal, FacturaPortal } from '@/lib/likida/portal_proveedor/puro';
import { Boton, Insignia, Tabla, type TonoInsignia } from '../ui-proto/piezas';
import { Icono } from '../ui-proto/iconos';
import { cambiarAccesoAccion, salirAccion } from './acciones';
import { FormaSubir } from './formas';
import './proveedor.css';

const TONO: Record<EstadoPortal, TonoInsignia> = { recibida: 'gris', en_revision: 'alerta', aprobada: 'ok', rechazada: 'critico' };

/** Síncrono y sin lecturas, para poder probar lo que se enseña y lo que no. */
export function ContenidoPanel({ facturas, hayMas, archivos, otros, tr }: {
  facturas: FacturaPortal[]; hayMas: boolean; archivos: ArchivoEnRevision[];
  otros: Array<{ id: string; rfc: string; flota: string | null }>; tr: TrPublico;
}) {
  const { t, idioma } = tr;
  const folio = (uuid: string) => uuid.slice(0, 8).toUpperCase();
  const pendientes = facturas.flatMap((f) => f.falta.map((q) => ({ clave: `${f.id}-${q}`, texto: t(`prv.falta.${q}`, { folio: folio(f.uuid) }) })));
  const faltantes = [
    ...pendientes,
    ...archivos.map((a) => ({ clave: a.id, texto: t('prv.falta.archivo', { nombre: a.nombre, fecha: fechaCorta(a.recibidoEn, idioma) }) })),
  ];
  return (
    <>
      <div className="prv-dos">
        {/* Sin nada recibido, lo dice la lista de facturas de abajo: aquí no se repite. */}
        {facturas.length > 0 || faltantes.length > 0 ? (
          <section aria-labelledby="prv-falta">
            <h2 id="prv-falta">{t('prv.falta.titulo')}</h2>
            {faltantes.length > 0
              ? <ul className="prv-falta">{faltantes.map((f) => <li key={f.clave}><Icono nombre="alert" /><span>{f.texto}</span></li>)}</ul>
              : <p className="muted">{t('prv.falta.nada')}</p>}
          </section>
        ) : null}
        <section aria-labelledby="prv-subir">
          <h2 id="prv-subir">{t('prv.subir.titulo')}</h2>
          <p className="muted">{t('prv.subir.texto')}</p>
          <FormaSubir />
        </section>
      </div>
      <section aria-labelledby="prv-facturas">
        <h2 id="prv-facturas">{t('prv.tabla.titulo')}</h2>
        <Tabla
          etiqueta={t('prv.tabla.titulo')}
          columnas={[
            // En un teléfono cada factura es una ficha: folio y total arriba; debajo, su estado, que es lo que el proveedor viene a ver.
            { titulo: t('prv.tabla.folio'), movil: 'a' }, { titulo: t('prv.tabla.estado'), movil: 'c' }, { titulo: t('prv.tabla.total'), num: true, movil: 'b' },
            { titulo: t('prv.tabla.emitida'), movil: 'd' }, { titulo: t('prv.tabla.recibida'), movil: 'no' },
          ]}
          filas={facturas.map((f) => ({
            clave: f.id,
            celdas: [
              <span key="u" title={f.uuid}>{folio(f.uuid)}</span>,
              <div key="e">
                <Insignia tono={TONO[f.estado]}>{t(`prv.e.${f.estado}`)}</Insignia>
                {f.estado === 'rechazada'
                  ? <div className="muted sm acceso-motivo">{f.motivoRechazo ? t('prv.motivo', { motivo: f.motivoRechazo }) : t('prv.motivo.sin')}</div>
                  : null}
              </div>,
              mxn(f.total, idioma),
              f.fecha ? fechaCorta(f.fecha, idioma) : '—',
              fechaCorta(f.recibidaEn, idioma),
            ],
          }))}
          vacio={{ titulo: t('prv.tabla.vacia'), sub: t('prv.tabla.vacia_sub') }}
        />
        {hayMas ? <p className="muted sm">{t('prv.tabla.mas', { n: numero(TOPE_FACTURAS_PORTAL, idioma) })}</p> : null}
        <p className="muted sm">{t('prv.tabla.pago')}</p>
      </section>
      {otros.length > 0 ? (
        <section aria-labelledby="prv-otros">
          <h2 id="prv-otros">{t('prv.cambiar')}</h2>
          {otros.map((o) => (
            <form key={o.id} action={cambiarAccesoAccion} className="row">
              <input type="hidden" name="acceso" value={o.id} />
              <span>{o.flota ? `${o.flota} · ${o.rfc}` : o.rfc}</span>
              <Boton type="submit">{t('prv.cambiar.boton')}</Boton>
            </form>
          ))}
        </section>
      ) : null}
      <form action={salirAccion}><Boton type="submit">{t('prv.salir')}</Boton></form>
    </>
  );
}
