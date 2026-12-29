import { numero, fechaCorta } from '@/lib/formato';
import { clasificarVigencia } from '@/lib/likida/vigencias';
import type { ContactoEnRegistro } from '@/lib/likida/liquidacion_externa/repo_correo';
import type { InvitacionDeOperador } from '@/lib/likida/invitacion_operador';
import type { TelefonoPorConfirmar } from '@/lib/likida/telefono_pendiente';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';
import { Boton, BotonEnlace, FilaKpi, Insignia, Kpi, SinDato, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { AvisoCompacto, BotonCajon, EstadoError } from '../agentes/piezas';
import { CajonUrl } from '../agentes/liquidacion/cajon-url';
import '../agentes/liquidacion/proto.css';
import { urlRegistro, type PaginaRegistroUI } from '../paginar-registro';
import { ImportadorMasivo, type AccionImportacion } from '../importador-masivo';
import { FormaOperador, FormaAltaOperador, type AccionForma, type PatioOpcion } from './forma';
import { InvitarPendientes, InvitarUno, type AccionInvitar } from './invitaciones';

const RUTA = '/dashboard/operadores';

/** La fila del registro — SIN el dinero que `OperadorDetalle` trae (ver
 *  encabezado de page.tsx: la fuga del 4-ago). `licencia` y `rfc` SÍ viajan:
 *  no son dinero, y el formulario de edición (A2) los necesita para
 *  precargarse. */
export interface FilaOperador {
  operadorId: string;
  nombre: string;
  telefono: string | null;
  /** El número capturado que su titular no ha confirmado (1049). */
  telefonoPorConfirmar?: TelefonoPorConfirmar | null;
  numeroEmpleado: string | null;
  activo: boolean;
  viajes: number;
  licencia: string | null;
  licenciaTipo: string | null;
  /** ISO AAAA-MM-DD, o null = NO CAPTURADA (≠ vencida). */
  licenciaVence: string | null;
  /** RFC del trabajador (mig. 0080, RLISR 57). */
  rfc: string | null;
  /** El patio (W2): uuid y nombre, o null = sin patio. */
  terminalId: string | null;
  terminalNombre: string | null;
  /** El patio no se pudo leer: se dice, y la forma no trae el selector (vacío, guardar otro dato lo borraría). */
  patioIlegible?: boolean;
  /** La invitación por WhatsApp (W2); null = no se pudo leer. */
  invitacion: InvitacionDeOperador | null;
  /** Correo y coordinador; null = no se pudieron leer (no es «sin correo»). */
  contacto: ContactoEnRegistro | null;
  /** ¿ESTA fila cae dentro del alcance del usuario? Un jefe con patio solo edita
   *  los de su patio; lo decide el servidor con el patio leído de la base. */
  editable: boolean;
}

/** A cuántos días de hoy vence — comparación lexicográfica de ISO AAAA-MM-DD
 *  contra el día de México que manda la página. */
function diasParaVencer(vence: string, hoy: string): number {
  return Math.round((Date.parse(`${vence}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / 86_400_000);
}

// El umbral y las FRONTERAS de estado son compartidos con `/dashboard/unidades`
// (vigencias.ts): "por vencer" tiene que querer decir lo mismo en las dos
// pantallas, o el gerente aprende dos reglas para el mismo concepto. Lo que NO
// se comparte es el TEXTO: aquí se enseña la fecha real ("vigente hasta 12 mar
// 2027"), que dice más que un conteo de días cuando hay una sola fecha que
// mirar. En Unidades son tres papeles y ahí gana el conteo.

/** Las iniciales del avatar: primera letra de las dos primeras palabras. */
export function iniciales(nombre: string): string {
  return nombre.trim().split(/\s+/).slice(0, 2).map((x) => x.charAt(0).toUpperCase()).join('') || '·';
}

/** Los dos botones del encabezado: carga masiva y alta, cada uno en su cajón (`?abrir=carga|alta` también los abre). */
export function AccionesOperadores({ tr = TR_OPERACION_ES, patios, patioDelJefe, sinWhatsApp, altaOperador, cargarOperadores, plantillaCsv, hrefPatios }: {
  tr?: TrOperacion;
  patios: PatioOpcion[];
  /** El nombre del patio de un jefe CON patio (carga y altas caen ahí); null = toda la flota. */
  patioDelJefe: string | null;
  /** La flota entrega el desglose por correo (0932): el alta admite operadores sin WhatsApp. */
  sinWhatsApp: boolean;
  altaOperador: AccionForma;
  cargarOperadores: AccionImportacion;
  /** El CSV de la plantilla (con BOM), armado en el servidor. */
  plantillaCsv: string;
  hrefPatios: string;
}) {
  const { t } = tr;
  return (
    <>
      <BotonCajon id="carga" titulo={t('op.carga.titulo')} disparador={t('op.carga.titulo')} tamano="md">
        <ImportadorMasivo
          entidad="operadores" accion={cargarOperadores} plantillaCsv={plantillaCsv} archivoPlantilla="plantilla-operadores.csv"
          columnas={sinWhatsApp ? t('op.carga.cols.sinwa') : t('op.carga.cols.wa')}
          hrefPatios={hrefPatios} ofrecerInvitacion patioDelJefe={patioDelJefe} tope={2_000}
        />
      </BotonCajon>
      <BotonCajon id="alta" titulo={t('op.alta.titulo')} disparador={t('op.alta.titulo')} variante="primary" tamano="md">
        <p className="muted sm">{t('op.alta.nota')}</p>
        <FormaAltaOperador accion={altaOperador} patios={patios} terminalFijo={patioDelJefe} sinWhatsApp={sinWhatsApp} />
      </BotonCajon>
    </>
  );
}

/**
 * Operadores: quién maneja, su correo (a donde llega su desglose), su coordinador y su teléfono. El nombre abre su cajón (`?editar=`) con
 * licencia, patio, invitación y, si el alcance lo permite, la forma de corrección: el formulario existe solo para el que se abre (FE-12).
 */
export function VistaOperadores({ tr = TR_OPERACION_ES, filas, pag, totalConocido, hoy, puedeEditar, guardarOperador, ilegible = false, sufijo, camposOcultos,
  patios, patioDelJefe, invitar, invitaciones, hrefGuia }: {
  tr?: TrOperacion;
  /** Las filas de ESTA página. Ya vienen cortadas por la base. */
  filas: FilaOperador[];
  /** La página, con el `total` y el `filtrados` que CONTÓ la base. */
  pag: PaginaRegistroUI<FilaOperador>;
  /** ¿Se sabe cuántos hay en el padrón entero? Si no, el pie no dice «de N». */
  totalConocido: boolean;
  hoy: string;
  sufijo: string;
  camposOcultos: Array<[string, string]>;
  /** La lectura del registro falló (FE-3): se dice, no se pinta un vacío que invite a dar de alta gente que ya está. */
  ilegible?: boolean;
  puedeEditar: boolean;
  guardarOperador: AccionForma;
  patios: PatioOpcion[];
  patioDelJefe: string | null;
  invitar: AccionInvitar;
  /** Pendientes de invitar y con fallo, o null si no se pudieron contar. */
  invitaciones: { pendientes: number; conFallo: number } | null;
  hrefGuia?: string;
}) {
  const { t, idioma } = tr;
  const hayFiltro = pag.q !== '';
  const url = (c: Record<string, string | number | null>) => urlRegistro(RUTA, sufijo, { q: pag.q || null, p: pag.pagina, editar: null, ...c });
  const abierto = pag.editando ? filas.find((f) => f.operadorId === pag.editando) : undefined;
  const conteo = hayFiltro && !totalConocido
    ? t('opp.coinciden', { n: numero(pag.filtrados, idioma) })
    : t('opp.de', { a: numero(filas.length, idioma), b: numero(pag.filtrados, idioma) });
  return (
    <>
      {puedeEditar && invitaciones ? (
        <div className="liqp-avisos"><InvitarPendientes pendientes={invitaciones.pendientes} conFallo={invitaciones.conFallo} accion={invitar} hrefGuia={hrefGuia} /></div>
      ) : null}
      {ilegible ? <Tarjeta><EstadoError reintentar>{t('op.error')}</EstadoError></Tarjeta> : (
        <>
          <form method="get" action={RUTA} className="toolbar" role="search">
            {camposOcultos.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <input className="inp" type="search" name="q" defaultValue={pag.q} maxLength={80} placeholder={t('opp.buscar')} aria-label={t('opp.buscar')} />
            <Boton type="submit">{t('opp.buscar_boton')}</Boton>
            {hayFiltro ? <BotonEnlace href={url({ q: null, p: null })} variante="g">{t('opp.limpiar')}</BotonEnlace> : null}
            <span className="sp" />
            <span className="muted sm">{conteo}</span>
          </form>
          <Tarjeta variante="flush">
            {filas.length === 0 ? (
              hayFiltro
                ? <Vacio icono="user" titulo={t('op.vacio.sincoincidencias')} sub={t('op.vacio.busqueda', { q: pag.q })} />
                : <Vacio icono="user" titulo={t('op.vacio.titulo')} sub={puedeEditar ? t('op.vacio.admin') : t('op.vacio.otro')} />
            ) : (
              <Tabla etiqueta={t('op.tabla.etiqueta')}
                columnas={[{ titulo: t('op.col.operador'), movil: 'a' }, { titulo: t('opf.correo'), movil: 'no' }, { titulo: t('opp.coordinador'), movil: 'c' }, { titulo: t('op.col.telefono'), movil: 'd' }]}
                filas={filas.map((f) => ({
                  clave: f.operadorId,
                  href: url({ editar: f.operadorId }),
                  celdas: [
                    <span key="n" className="liqp-persona">
                      <span className="av" aria-hidden="true">{iniciales(f.nombre)}</span>
                      <span><b>{f.nombre}</b>{f.numeroEmpleado ? <span className="muted sm liqp-ayuda">Nº {f.numeroEmpleado}</span> : null}</span>
                      {f.activo ? null : <Insignia>{t('op.inactivo')}</Insignia>}
                    </span>,
                    <Contacto key="c" c={f.contacto} dato="correo" tr={tr} />,
                    <Contacto key="d" c={f.contacto} dato="coordinador" tr={tr} />,
                    <Telefono key="t" f={f} tr={tr} />,
                  ],
                }))} />
            )}
          </Tarjeta>
          {pag.paginas > 1 ? (
            <nav className="row liqp-pie" aria-label={t('opp.paginas')}>
              <span className="muted sm">{t('opp.pagina', { a: pag.pagina, b: pag.paginas })}</span>
              <span className="sp" />
              {pag.pagina > 1 ? <BotonEnlace href={url({ p: pag.pagina - 1 })} tam="sm">{t('opp.anterior')}</BotonEnlace> : null}
              {pag.pagina < pag.paginas ? <BotonEnlace href={url({ p: pag.pagina + 1 })} tam="sm">{t('opp.siguiente')}</BotonEnlace> : null}
            </nav>
          ) : null}
        </>
      )}
      {abierto ? (
        <CajonUrl titulo={t('op.col.operador')} hrefCerrar={url({})} pie={(
          <>
            <BotonEnlace href={`${RUTA}/${abierto.operadorId}${sufijo}`}>{t('opp.ver_ficha')}</BotonEnlace>
            {abierto.editable && abierto.activo && (abierto.telefono || abierto.telefonoPorConfirmar?.estado === 'por_confirmar') && abierto.invitacion && abierto.invitacion.estado !== 'enviada' ? (
              <InvitarUno operadorId={abierto.operadorId} nombre={abierto.nombre} reintento={abierto.invitacion.estado === 'fallo'} accion={invitar} />
            ) : null}
          </>
        )}>
          <div className="liqp-det">
            <div className="row">
              <span className="av liqp-av" aria-hidden="true">{iniciales(abierto.nombre)}</span>
              <div><b className="liqp-nombre">{abierto.nombre}</b><div className="muted sm">{abierto.numeroEmpleado ? `Nº ${abierto.numeroEmpleado}` : t('opf.sin_dato')}</div></div>
              <Insignia tono={abierto.activo ? 'ok' : 'gris'}>{abierto.activo ? t('op.activo') : t('op.inactivo')}</Insignia>
            </div>
            <FilaKpi columnas={3}>
              <Kpi etiqueta={t('op.col.viajes')} icono="route" valor={numero(abierto.viajes, idioma)} />
              <Kpi etiqueta={t('op.col.licencia')} icono="shield" valor={<InsigniaLicencia f={abierto} hoy={hoy} tr={tr} />} />
              <Kpi etiqueta={t('op.col.patio')} icono="map" valor={<span className="sm">{abierto.terminalNombre ?? (abierto.patioIlegible ? t('vj.noleyo') : t('op.sinpatio'))}</span>} />
            </FilaKpi>
            <dl className="liqp-datos">
              <div><dt>{t('opf.correo')}</dt><dd><Contacto c={abierto.contacto} dato="correo" tr={tr} /></dd></div>
              <div><dt>{t('opp.coordinador')}</dt><dd><Contacto c={abierto.contacto} dato="coordinador" tr={tr} /></dd></div>
              <div><dt>{t('op.col.telefono')}</dt><dd><Telefono f={abierto} tr={tr} /></dd></div>
              {abierto.invitacion ? <div><dt>{t('op.inv.titulo')}</dt><dd><InsigniaInvitacion i={abierto.invitacion} tr={tr} /></dd></div> : null}
            </dl>
            {puedeEditar && abierto.editable ? (
              <section>
                <h3 className="liqp-h">{t('op.corregir', { nombre: abierto.nombre })}</h3>
                {/* La fila COMPLETA: `actualizarOperador` reemplaza los campos que recibe. */}
                <FormaOperador
                  accion={guardarOperador} operadorId={abierto.operadorId} idPrefijo={`operador-${abierto.operadorId}`} patios={abierto.patioIlegible ? [] : patios} patioFijo={patioDelJefe !== null}
                  inicial={{
                    nombre: abierto.nombre,
                    // El que espera confirmación va en el campo: así guardar otro dato no lo retira.
                    telefono: (abierto.telefonoPorConfirmar && abierto.telefonoPorConfirmar.estado !== 'rechazado' ? abierto.telefonoPorConfirmar.telefono : abierto.telefono) ?? '', numeroEmpleado: abierto.numeroEmpleado ?? '', licencia: abierto.licencia ?? '',
                    licenciaTipo: abierto.licenciaTipo ?? '', licenciaVence: abierto.licenciaVence ?? '', rfc: abierto.rfc ?? '', activo: abierto.activo,
                    terminalId: abierto.terminalId ?? '',
                  }}
                />
              </section>
            ) : puedeEditar ? <AvisoCompacto tono="info" resumen={t('opp.otro_patio')} /> : null}
          </div>
        </CajonUrl>
      ) : null}
    </>
  );
}

/** Un dato de contacto. Tres verdades distintas: el dato, «sin registrar» y «no se pudo leer». */
/** El número vigente y, si hay uno esperando a su titular, ese también: nunca se enseña como si ya sirviera. */
function Telefono({ f, tr }: { f: FilaOperador; tr: TrOperacion }) {
  const p = f.telefonoPorConfirmar;
  if (!p) return f.telefono ? <>{f.telefono}</> : <SinDato texto={tr.t('op.sintelefono')} />;
  return <>{f.telefono}<span className={f.telefono ? 'muted sm liqp-ayuda' : 'muted sm'}>{tr.t(`op.tel.${p.estado}`, { telefono: p.telefono })}</span></>;
}

function Contacto({ c, dato, tr }: { c: ContactoEnRegistro | null; dato: keyof ContactoEnRegistro; tr: TrOperacion }) {
  if (c === null) return <SinDato texto={tr.t('opp.no_leido')} />;
  return c[dato] ? <>{c[dato]}</> : <SinDato texto={tr.t('opf.sin_dato')} />;
}

/** «Enviada» es que Meta ACEPTÓ el mensaje (no que el chofer lo haya leído). */
function InsigniaInvitacion({ i, tr }: { i: InvitacionDeOperador; tr: TrOperacion }) {
  const { t } = tr;
  if (i.estado === 'enviada') return <Insignia tono="ok">{t('op.inv.enviada')}</Insignia>;
  if (i.estado === 'fallo') return <><Insignia tono="critico">{t('op.inv.fallo')}</Insignia>{i.fallo ? <span className="muted sm liqp-ayuda">{i.fallo}</span> : null}</>;
  return <Insignia>{t('op.inv.sininvitar')}</Insignia>;
}

/** Vencida / por vencer / vigente / SIN REGISTRAR: el null no marca a nadie. Mismas fronteras que Unidades (`vigencias.ts`). */
function InsigniaLicencia({ f, hoy, tr }: { f: FilaOperador; hoy: string; tr: TrOperacion }) {
  const { t, idioma } = tr;
  if (f.licenciaVence === null) return <Insignia>{t('op.lic.sinregistrar')}</Insignia>;
  const dias = diasParaVencer(f.licenciaVence, hoy);
  const estado = clasificarVigencia(dias, 'Licencia').estado;
  const tipo = f.licenciaTipo ? `${f.licenciaTipo} · ` : '';
  if (estado === 'vencido') return <Insignia tono="critico">{t('op.lic.vencida', { tipo, fecha: fechaCorta(f.licenciaVence, idioma) })}</Insignia>;
  if (estado === 'por_vencer') return <Insignia tono="alerta">{dias === 0 ? t('op.lic.hoy', { tipo }) : t('op.lic.dias', { tipo, n: numero(dias, idioma) })}</Insignia>;
  return <Insignia tono="ok">{t('op.lic.vigente', { tipo, fecha: fechaCorta(f.licenciaVence, idioma) })}</Insignia>;
}
