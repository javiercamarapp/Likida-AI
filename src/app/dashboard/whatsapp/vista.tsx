import Link from 'next/link';
import { numero } from '@/lib/formato';
import { AccionesEnlace } from './acciones';
import type { NumeroWhatsApp } from '@/lib/likida/arranque_whatsapp';
import { Icono } from '@/app/ui-proto/iconos';
import { EncabezadoPagina, Rejilla, Tarjeta } from '@/app/ui-proto/piezas';
import { Anillo } from '@/app/ui-proto/visual/graficas-visual';
import { CuadroVisual } from '@/app/ui-proto/visual/ilustracion';
import { trVisCuenta } from '@/app/dashboard/agentes/vis-cuenta-tr';
import './whatsapp.css';
import type { operacion as operacionEs } from '@/lib/i18n/es/operacion';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

export interface DatosArranque {
  numero: NumeroWhatsApp;
  nombreFlota: string;
  /** El enlace wa.me con texto prellenado; null si no hay número que enlazar. */
  enlace: string | null;
  /** El SVG del QR (ya armado en el servidor); null si no hay enlace o no cupo. */
  qrSvg: string | null;
  /** Cuántos operadores activos hay y cuántos esperan invitación; null = no se pudo contar. */
  operadores: { activos: number; pendientesDeInvitar: number } | null;
  /** CT-A345-19: el perfil de la flota. Con `cinco_agentes` la guía NO describe el flujo clásico (fotos de tickets, «LISTO», liquidación por el chat). */
  perfil?: 'cinco_agentes' | null;
}

/** Cada paso es una pareja de claves del diccionario (título, detalle): el módulo no puede traducir, la vista sí. */
type ClaveOp = keyof typeof operacionEs;
type Paso = readonly [ClaveOp, ClaveOp];
const PASOS_CHOFER = [
  ['wa.paso.alta.t', 'wa.paso.alta.d'],
  ['wa.paso.guarda.t', 'wa.paso.guarda.d'],
  ['wa.paso.privacidad.t', 'wa.paso.privacidad.d'],
  ['wa.paso.tickets.t', 'wa.paso.tickets.d'],
  ['wa.paso.listo.t', 'wa.paso.listo.d'],
] as const satisfies ReadonlyArray<Paso>;

/**
 * CT-A345-19: bajo el perfil `cinco_agentes` el chat del chofer NO recibe fotos de tickets para liquidar ni entrega la
 * liquidación por «LISTO»: esas promesas son del flujo clásico y aquí serían falsas. Se dice qué sí hace el chat.
 */
export const PASOS_CHOFER_CINCO_AGENTES: ReadonlyArray<Paso> = [
  PASOS_CHOFER[0], PASOS_CHOFER[1], PASOS_CHOFER[2],
  ['wa.paso.avisos.t', 'wa.paso.avisos.d'],
  ['wa.paso.nolisto.t', 'wa.paso.nolisto.d'],
];

/**
 * LA GUÍA DE ARRANQUE DEL CHOFER (W2 «producto»). Responde la pregunta que ninguna
 * pantalla contestaba —«¿a qué número le escribe mi chofer?»— y le da al dueño
 * tres formas de repartirlo: el enlace, el QR y un cartel para imprimir.
 */
export function VistaArranqueWhatsApp({ tr = TR_OPERACION_ES, datos, hrefOperadores, hrefAyuda }: { tr?: TrOperacion;
  datos: DatosArranque;
  hrefOperadores: string;
  hrefAyuda: string;
}) {
  const { t } = tr;
  const n = datos.numero;
  const cartel = n.estado === 'configurado' && datos.enlace ? { numero: n.visible, enlace: datos.enlace, esPrueba: n.esPrueba } : null;
  const pasos: ReadonlyArray<Paso> = datos.perfil === 'cinco_agentes' ? PASOS_CHOFER_CINCO_AGENTES : PASOS_CHOFER;
  const o = datos.operadores;
  const avance = (
    <p className="muted">
      {o === null ? t('wa.avance.nocuenta') : o.activos === 0 ? (
        <>{t('wa.avance.ninguno')} <Link href={hrefOperadores} className="wa-enlace">{t('wa.avance.alta')}</Link>{t('wa.avance.alta.post')}</>
      ) : (
        <>
          {t('wa.avance.tienes')} <strong>{numero(o.activos)}</strong> {t('wa.avance.activos')}
          {o.pendientesDeInvitar > 0
            ? <> {t('comun.y')} <strong>{numero(o.pendientesDeInvitar)}</strong> {t('wa.avance.pendientes')} <Link href={hrefOperadores} className="wa-enlace">{t('wa.avance.invita')}</Link>{cartel ? t('wa.avance.invita.post') : t('wa.avance.invita.post.sinenlace')}</>
            : t('wa.avance.todos')}
        </>
      )}
    </p>
  );
  return (
    <>
      <EncabezadoPagina titulo={t('wa.titulo')} sub={t('wa.apoyo')} />
      <div className="stack">
        {n.estado === 'sin_configurar' && (
          <div className="sk-aviso" role="alert">
            <Icono nombre="alert" />
            <span><b>{t('wa.sinconfig.titulo')}</b> {t('wa.sinconfig.pre')} <Link href={hrefAyuda} className="wa-enlace">{t('wa.sinconfig.ayuda')}</Link>{t('wa.sinconfig.post')}</span>
          </div>
        )}
        {n.estado === 'invalido' && <div className="sk-aviso" role="alert"><Icono nombre="alert" /><span>{t('wa.invalido', { motivo: n.motivo })}</span></div>}
        {n.estado === 'configurado' && n.esPrueba && <div className="sk-aviso" role="status"><Icono nombre="alert" /><span>{t('wa.prueba.aviso')}</span></div>}
        <Rejilla cols={cartel ? 'g2' : 'g12'} clase={cartel ? undefined : 'wa-una'}>
          {cartel ? (
            <Tarjeta titulo={t('wa.cartel.titulo')}>
              {/* El cartel imprimible es el ÚNICO bloque que sale al imprimir (whatsapp.css). */}
              <div id="cartel-whatsapp">
                {/* A36-R15-06: la leyenda va DENTRO del cartel; el CSS de impresión oculta todo lo de fuera, y un cartel de prueba sin marca se pegaba en los patios. */}
                {cartel.esPrueba && <p className="wa-prueba">{t('wa.cartel.prueba')}</p>}
                <div className="wa-cartel">
                  {datos.qrSvg && (
                    // El SVG lo arma `lib/qr.ts` en el servidor desde un texto que SALE de nuestra configuración (número + nombre de la
                    // flota, ya codificados): no es HTML de un usuario.
                    <div className="wa-qr" dangerouslySetInnerHTML={{ __html: datos.qrSvg }} />
                  )}
                  <div className="wa-texto">
                    <p className="wa-numero">{cartel.numero}</p>
                    <p className="muted sm">{t('wa.cartel.escanea.pre')} {datos.nombreFlota}{t('wa.cartel.escanea.post')}</p>
                    <p className="sm"><a href={cartel.enlace} className="wa-enlace" rel="noopener noreferrer">{cartel.enlace}</a></p>
                  </div>
                </div>
                <div className="wa-acciones mt"><AccionesEnlace enlace={cartel.enlace} esPrueba={cartel.esPrueba} /></div>
              </div>
            </Tarjeta>
          ) : null}
          {/* Con cartel va el avance de invitados; sin él, el hueco lo ocupa el recuadro con su imagen. */}
          {cartel ? (
            <Tarjeta titulo={t('wa.avance.titulo')}>
              {o && o.activos > 0 && o.pendientesDeInvitar <= o.activos
                ? <Anillo hecho={o.activos - o.pendientesDeInvitar} total={o.activos} aria={trVisCuenta(tr.idioma)('whatsapp.anillo')} sub={avance} /> : avance}
            </Tarjeta>
          ) : <CuadroVisual render="telefono" titulo={t('wa.avance.titulo')}>{avance}</CuadroVisual>}
        </Rejilla>
        <Tarjeta titulo={t('wa.flujo.titulo')}>
          <ol className="wa-pasos">
            {pasos.map(([titulo, detalle]) => <li key={titulo}><b>{t(titulo)}</b><p className="muted sm">{t(detalle)}</p></li>)}
          </ol>
        </Tarjeta>
      </div>
    </>
  );
}
