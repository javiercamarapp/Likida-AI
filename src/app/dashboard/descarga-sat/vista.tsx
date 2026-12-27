import { PestanasSat } from './pestanas';
import { getT } from '@/lib/i18n/servidor';
import { type Tr } from '@/lib/i18n/dinero_tr';
import { rico } from '@/lib/i18n/rico';
import { revalidatePath } from 'next/cache';
import Link from 'next/link';
import { FileQuestion, Scale3d } from 'lucide-react';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { exigirStepUpAccion } from '@/lib/auth/stepup';
import { mensajeParaPantalla } from '@/lib/likida/administracion';
import { estadoDescargaSat } from '@/lib/likida/sat_descarga';
import { leerDescargaSat, TOPE_SOLICITUDES, type ConfigFlotaVista, type ConteosVista, type VistaDescargaSat } from '@/lib/likida/sat_descarga/lectura';
import {
  guardarConfigDescarga, verificarCredencial, pedirRangoManual,
} from '@/lib/likida/sat_descarga/escritura';
import { VENTANA_MAX_DIAS } from '@/lib/likida/sat_descarga/ciclo';
import { DIAS_AVISO_DEFECTO } from '@/lib/likida/sat_descarga/peaje_cierre';
import { fechaMx, hoyMx, numero } from '@/lib/formato';
import { sufijoTenant } from '../sufijo';
import {
  Boton,AvisoCompacto, CampoFecha, CampoSelect, CampoTexto, type ColumnaBase, Disclosure, EstadoVacio, FilaTarjetas, FormaConAviso, Icono, PantallaAgente, type PropsCifra, type ResultadoAccion, StatusChip, TablaBase, Tarjeta,
} from '@/app/dashboard/agentes/piezas';
import { CajonConfigFiscal } from '../contador/cajon-config';
import { type Hito, Recorrido } from '@/app/ui-proto/visual/graficas-visual';
import type { TrDe } from '@/lib/i18n/tr_tipos';

/**
 * DESCARGA DEL SAT (0231) — la pantalla del contralor.
 *
 * LO QUE ESTA PANTALLA TIENE QUE DECIR AUNQUE INCOMODE:
 *
 *  1. QUÉ FALTA Y QUIÉN LO DESTRABA. Sin contrato del PAC no hay descarga, y
 *     eso es acto de Javier; sin e.firma en la bóveda del PAC tampoco, y eso
 *     es acto de la flota. Un "no configurado" a secas manda al contralor a
 *     abrir un ticket para que le digan lo que la pantalla ya sabía.
 *  2. QUE LA e.firma NO VIVE AQUÍ. Es la pregunta que un contador va a hacer
 *     antes de subir nada, y la respuesta vende: su firma electrónica se queda
 *     en la bóveda del PAC, igual que su CSD.
 *  3. QUÉ NO CAE SOLO. La descarga recoge lo que el comercio ya timbró. Lo que
 *     exige un alta previa (TeleVía) o una modalidad concreta (PASE mensual)
 *     NO llega aunque el TAG esté activo — y eso el contralor lo tiene que
 *     accionar. Ése es el checklist de abajo, y es honestidad y venta a la vez.
 *
 * NULL NO ES CERO en ninguna tarjeta: "no se ha descargado nunca" y "se
 * descargó y no había nada" son cosas distintas, y en esta pantalla las dos
 * pasan.
 */

const t = (v: FormDataEntryValue | null): string => String(v ?? '').trim();

/** Lo que la flota tiene que hacer POR SU CUENTA para que estos comprobantes
 *  lleguen solos. Verificado en las fuentes de cada proveedor. */
const checklist = (tr: Tr): Array<{ que: string; porque: string; cae: boolean }> => [
  {
    que: tr('descargaSat.vista.darDeAltaTus'),
    porque: tr('descargaSat.vista.cuandoPagasConMonedero'),
    cae: true,
  },
  {
    que: tr('descargaSat.vista.darDeAltaTus2'),
    porque: tr('descargaSat.vista.conElAltaHecha'),
    cae: true,
  },
  {
    que: tr('descargaSat.vista.pedirAPase'),
    porque: tr('descargaSat.vista.soloEnEsaModalidad'),
    cae: true,
  },
  {
    que: tr('descargaSat.vista.facturarEnElPortal'),
    porque: tr('descargaSat.vista.yHayPrisaPase'),
    cae: false,
  },
];
export async function VistaDescargaSat({ searchParams, tenantExiste = true }: {
  searchParams: { vista?: string; tenant?: string; rol?: string };
  tenantExiste?: boolean;
}) {
  const { t: tr } = await getT('dinero');
  const { t: ta } = await getT('dashboard_a');
  const { t: v } = await getT('vis_dinero');
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/descarga-sat', searchParams);
  const proveedor = estadoDescargaSat();
  const datos: VistaDescargaSat = tenantExiste
    ? await leerDescargaSat(tenantId)
    : { config: null, solicitudes: [], conteos: null, incompleta: false };
  const hoy = hoyMx(new Date());

  async function guardar(_p: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr, idioma } = await getT('dinero');
    // El rol del render NO es el de la acción: se re-gatea adentro, mismo
    // criterio que Políticas y el estímulo de peaje.
    const s = await resolverTenantAtadoOLanza('/dashboard/descarga-sat', searchParams, tenantId);
    if (!puedeVerRuta(s.rol, '/dashboard/descarga-sat')) {
      return { error: tr('descargaSat.vista.tuRolNoPuede') };
    }
    // R7-A3: declarar OTRO RFC para el buzón del SAT (o el primero) exige segundo factor reciente. Se compara contra lo guardado ahora;
    // si no se pudo leer, se cierra. Pausar/reanudar o ajustar el aviso con el mismo RFC no lo pide.
    // `leerDescargaSat` no lanza: marca `incompleta` cuando alguna lectura falló (no se prueba que el RFC sea el mismo → cierra).
    const vigente = await leerDescargaSat(s.tenantId);
    if (vigente.incompleta || (vigente.config?.rfc ?? '').trim().toUpperCase() !== t(fd.get('rfc')).toUpperCase()) {
      const pasoMfa = await exigirStepUpAccion(s.rol, 'perfil_fiscal', { tenantId: s.tenantId, userId: s.userId });
      if (pasoMfa) return { error: pasoMfa };
    }
    try {
      await guardarConfigDescarga(s.tenantId, {
        rfc: t(fd.get('rfc')),
        modo: t(fd.get('modo')) || 'webservice',
        peajeDiasAviso: Number(t(fd.get('peajeDiasAviso')) || DIAS_AVISO_DEFECTO),
        activa: t(fd.get('activa')) !== 'pausada',
      }, { id: s.userId });
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'guardar la configuración de descarga', idioma) };
    }
    revalidatePath('/dashboard/descarga-sat');
    return { ok: tr('descargaSat.vista.configuracionGuardadaElSigui') };
  }

  async function verificar(): Promise<ResultadoAccion> {
    'use server';
    const { t: tr, idioma } = await getT('dinero');
    const s = await resolverTenantAtadoOLanza('/dashboard/descarga-sat', searchParams, tenantId);
    if (!puedeVerRuta(s.rol, '/dashboard/descarga-sat')) {
      return { error: tr('descargaSat.vista.tuRolNoPuede2') };
    }
    try {
      const r = await verificarCredencial(s.tenantId, { id: s.userId });
      revalidatePath('/dashboard/descarga-sat');
      // El mensaje del proveedor TAL CUAL cuando dice que no: "no se pudo
      // verificar" no le dice a nadie que le falta subir su e.firma.
      return r.ok ? { ok: r.mensaje } : { error: r.mensaje };
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'verificar la e.firma con el proveedor', idioma) };
    }
  }

  async function pedir(_p: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr, idioma } = await getT('dinero');
    const s = await resolverTenantAtadoOLanza('/dashboard/descarga-sat', searchParams, tenantId);
    if (!puedeVerRuta(s.rol, '/dashboard/descarga-sat')) {
      return { error: tr('descargaSat.vista.tuRolNoPuede3') };
    }
    try {
      const r = await pedirRangoManual(s.tenantId, {
        desde: t(fd.get('desde')),
        hasta: t(fd.get('hasta')),
        tipo: t(fd.get('tipo')) === 'emitidos' ? 'emitidos' : 'recibidos',
      }, { id: s.userId });
      revalidatePath('/dashboard/descarga-sat');
      return r.ok ? { ok: r.mensaje } : { error: r.mensaje };
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'pedir el rango al SAT', idioma) };
    }
  }

  const cfg = datos.config;
  const c = datos.conteos;
  type Solicitud = (typeof datos.solicitudes)[number];
  const columnas: ColumnaBase<Solicitud>[] = [
    { id: 'periodo', titulo: tr('descargaSat.vista.periodo'), principal: true, celda: (s) => `${fechaMx(s.desde)} → ${fechaMx(s.hasta)}` },
    { id: 'buzon', titulo: tr('descargaSat.vista.buzon'), celda: (s) => s.tipo },
    { id: 'estado', titulo: tr('descargaSat.vista.estado'), celda: (s) => <StatusChip tono="neutral">{s.estado}</StatusChip> },
    // NULL = no se ha ingerido; 0 = se ingirió y no había nada.
    { id: 'nuevos', titulo: tr('descargaSat.vista.cfdiNuevos'), alinear: 'der', celda: (s) => (s.cfdisNuevos === null ? <span className="muted" title={tr('descargaSat.vista.todaviaNoSeHa')}>—</span> : s.cfdisNuevos) },
    // El mensaje del proveedor TAL CUAL.
    { id: 'sat', titulo: tr('descargaSat.vista.loQueDijoEl'), celda: (s) => <span className="muted">{s.mensaje ?? ''}</span> },
  ];
  const sufijoBandeja = sufijoTenant(searchParams) ? `&${sufijoTenant(searchParams).slice(1)}` : '';

  const cifrasBase: PropsCifra[] = [
    { etiqueta: tr('descargaSat.vista.cfdiBajadosDelBuzon'), placa: 'download', info: 'descarga_sat.bajados', valor: c?.descargados ?? null, nota: tr('descargaSat.vista.foliosFiscalesUnicosEl') },
    { etiqueta: tr('descargaSat.vista.casaronSolosConUn'), placa: 'checkc', info: 'descarga_sat.casados', valor: c?.casados ?? null, nota: tr('descargaSat.vista.quedaronFacturadosSinQue') },
    { etiqueta: tr('descargaSat.vista.esperanQueTuDecidas'), placa: 'alert', info: 'descarga_sat.ambiguos', valor: c?.ambiguos ?? null, nota: tr('descargaSat.vista.variosGastosEmpatanLikida') },
    { etiqueta: tr('descargaSat.vista.sinGastoQueLes'), placa: 'search', info: 'descarga_sat.disponibles', valor: c?.disponibles ?? null, nota: tr('descargaSat.vista.puedeSerUnGasto') },
  ];
  const cifras: PropsCifra[] = cifrasBase.map((x) => (x.valor === null ? { ...x, mensaje: tr('descargaSat.vista.noSePudoLeer') } : x));

  // Precondición de «Pedir al SAT»: sin proveedor, sin buzón declarado o con la descarga pausada no hay nada que pedir (y se dice por qué).
  const motivoBloqueo: string | null = !proveedor.configurado ? tr('descargaSat.panel.proveedorPendiente')
    : cfg === null ? tr('descargaSat.vista.buzonSinDeclarar')
      : cfg.activa === false ? tr('descargaSat.vista.pausadaNoSePide') : null;

  // Los avisos de arriba (a lo sumo dos, Rovaq): el proveedor sin configurar y la lectura incompleta. El texto largo de «qué es esto» va en la tarjeta de conexión.
  const avisos = (
    <>
      {/* El motivo técnico (variables de entorno, quién lo destraba) es del equipo de Likida: el contador solo ve el estado. */}
      {!proveedor.configurado && <AvisoCompacto tono="warn" resumen={tr('descargaSat.panel.proveedorPendiente')} />}
      {datos.incompleta && (
        <AvisoCompacto tono="warn" resumen={tr('descargaSat.vista.faltanDatosPorCargar')}
          mas={tr('descargaSat.vista.unaOMasLecturas')} />
      )}
      {/* Rovaq FL: cabecera, aviso, conexión y la acción de pedir (la «zona de soltar»), y DESPUÉS la tira de cifras y las tablas. */}
      <FilaTarjetas variante="6-6" className="ag-arriba">
      {/* ── 2. EL ESTADO ─────────────────────────────────────────── */}
      <Tarjeta titulo={tr('descargaSat.vista.tuConexion')}
        acciones={cfg === null ? undefined : (
        <CajonConfigFiscal id="buzon" titulo={tr('descargaSat.vista.declaraTuBuzon')} descripcion={tr('descargaSat.vista.elRfcDelQue')} disparador={tr('descargaSat.vista.configurarBuzon')}>
          <FormaConAviso accion={guardar} boton={ta('dsat.guardar')} columnas="md:grid-cols-1">
            <CampoTexto id="rfc" name="rfc" etiqueta={tr('descargaSat.vista.rfcDelBuzon')} defaultValue={cfg?.rfc ?? ''} placeholder="EKU9003173C9" obligatorio />
            <CampoSelect id="modo" name="modo" etiqueta={tr('descargaSat.vista.servicioDelSat')} defaultValue={cfg?.modo ?? 'webservice'}>
              <option value="webservice">{tr('descargaSat.vista.webService200000')}</option>
              <option value="portal">{tr('descargaSat.vista.portal2000Al')}</option>
            </CampoSelect>
            <CampoTexto id="peajeDiasAviso" name="peajeDiasAviso" tipo="number" etiqueta={tr('descargaSat.vista.avisoDeCierreDe')}
              defaultValue={String(cfg?.peajeDiasAviso ?? DIAS_AVISO_DEFECTO)}
              ayuda={tr('descargaSat.vista.de1A25')} />
            <CampoSelect id="activa" name="activa" etiqueta={tr('descargaSat.vista.estado')} defaultValue={cfg?.activa === false ? 'pausada' : 'activa'}>
              <option value="activa">{tr('descargaSat.vista.activaSeDescargaSola')}</option>
              <option value="pausada">{tr('descargaSat.vista.pausadaNoSePide')}</option>
            </CampoSelect>
          </FormaConAviso>
        </CajonConfigFiscal>
        )}>
        {cfg === null ? (
          <EstadoVacio titulo={tr('descargaSat.vista.buzonSinDeclarar')} icono={FileQuestion} contenido
            accion={(
        <CajonConfigFiscal id="buzon" titulo={tr('descargaSat.vista.declaraTuBuzon')} descripcion={tr('descargaSat.vista.elRfcDelQue')} disparador={tr('descargaSat.vista.configurarBuzon')}>
          <FormaConAviso accion={guardar} boton={ta('dsat.guardar')} columnas="md:grid-cols-1">
            <CampoTexto id="rfc" name="rfc" etiqueta={tr('descargaSat.vista.rfcDelBuzon')} defaultValue="" placeholder="EKU9003173C9" obligatorio />
            <CampoSelect id="modo" name="modo" etiqueta={tr('descargaSat.vista.servicioDelSat')} defaultValue="webservice">
              <option value="webservice">{tr('descargaSat.vista.webService200000')}</option>
              <option value="portal">{tr('descargaSat.vista.portal2000Al')}</option>
            </CampoSelect>
            <CampoTexto id="peajeDiasAviso" name="peajeDiasAviso" tipo="number" etiqueta={tr('descargaSat.vista.avisoDeCierreDe')}
              defaultValue={String(DIAS_AVISO_DEFECTO)}
              ayuda={tr('descargaSat.vista.de1A25')} />
            <CampoSelect id="activa" name="activa" etiqueta={tr('descargaSat.vista.estado')} defaultValue="activa">
              <option value="activa">{tr('descargaSat.vista.activaSeDescargaSola')}</option>
              <option value="pausada">{tr('descargaSat.vista.pausadaNoSePide')}</option>
            </CampoSelect>
          </FormaConAviso>
        </CajonConfigFiscal>
            )}>
            {tr('descargaSat.vista.todaviaNoHasDeclarado')}
          </EstadoVacio>
        ) : (
          <div className="ag-bloque">
            <p className="ag-cita">
              RFC {cfg.rfc} {tr('descargaSat.vista.modo')} {cfg.modo === 'webservice'
                ? tr('descargaSat.vista.webService2000002')
                : tr('descargaSat.vista.portal2000Documentos')}
              {' · '}{cfg.activa ? tr('descargaSat.vista.activa') : tr('descargaSat.vista.pausada')}.
              {' '}{tr('descargaSat.vista.efirmaDosPuntos')} {cfg.certificadoNumero
                ? tr('descargaSat.vista.cargadaEnLaBoveda', { certificadoNumero: cfg.certificadoNumero, v: cfg.certificadoVenceEn ? tr('descargaSat.vista.venceEl', { v: fechaMx(cfg.certificadoVenceEn) }) : '' })
                : cfg.verificadaEn
                  ? tr('descargaSat.vista.noSeEncontroEn')
                  : tr('descargaSat.vista.sinVerificarTodavia')}.
              {' '}{tr('descargaSat.vista.ultimaDescarga')} {cfg.ultimaDescargaHasta
                ? tr('descargaSat.vista.hastaEl', { v: fechaMx(cfg.ultimaDescargaHasta) })
                : tr('descargaSat.vista.ningunaTodaviaLaPrimera')}.
            </p>
            <FormaConAviso accion={verificar} boton={tr('descargaSat.vista.verificarMiEFirma')} columnas="md:grid-cols-1">
              <p className="muted">
                {tr('descargaSat.vista.preguntaAlPacSi')}
              </p>
            </FormaConAviso>
          </div>
        )}
      </Tarjeta>

      {/* ── 3. PEDIR UN RANGO A MANO — la única acción primaria visible; declarar el buzón vive en el cajón de «Tu conexión». ──
          Si la precondición falla (proveedor sin configurar, buzón sin declarar o descarga pausada) la acción NO se pinta como primario activo:
          se dice «No disponible ahora» (Rovaq: blanco, 1 px discontinuo) y por qué. La acción de servidor sigue cerrada por su cuenta. */}
      <Tarjeta titulo={tr('descargaSat.vista.pedirUnPeriodoA')}>
        <div className="ag-pila">
        <p className="ag-cita">
          {tr('descargaSat.vista.paraUnPeriodoViejo', { VENTANA_MAX_DIAS })}
        </p>
        {motivoBloqueo === null ? (
          <FormaConAviso accion={pedir} boton={ta('dsat.pedir')} columnas="md:grid-cols-1">
            <CampoFecha id="desde" name="desde" etiqueta={tr('descargaSat.vista.desde')} defaultValue={`${hoy.slice(0, 8)}01`} obligatorio />
            <CampoFecha id="hasta" name="hasta" etiqueta={tr('descargaSat.vista.hasta')} defaultValue={hoy} obligatorio />
            <CampoSelect id="tipo" name="tipo" etiqueta={tr('descargaSat.vista.queBuzon')} defaultValue="recibidos">
              <option value="recibidos">{tr('descargaSat.vista.recibidosLoQueTe')}</option>
              <option value="emitidos">{tr('descargaSat.vista.emitidosLoQueTu')}</option>
            </CampoSelect>
          </FormaConAviso>
        ) : (
          <>
            {/* Con el proveedor sin configurar el motivo YA va en el aviso de arriba: no se repite palabra por palabra en la tarjeta (Rovaq: a lo más dos avisos, sin repetir el texto). */}
            {proveedor.configurado && <p className="ag-cita" role="status">{motivoBloqueo}</p>}
            <div><Boton disabled>{tr('descargaSat.vista.noDisponibleAhora')}</Boton></div>
          </>
        )}
        </div>
      </Tarjeta>
      </FilaTarjetas>
    </>
  );

  // Fase 4c: con el buzón vacío (nada bajado ni archivado) la tira serían cuatro ceros y los atajos a la bandeja, cuatro «· 0»: no se pintan.
  // La frase del día dice lo bajado y lo que espera a una persona; `null` = no se pudo leer, nunca 0.
  const buzonVacio = c !== null && c !== undefined && c.descargados === 0 && c.ignorados === 0;
  const frase = !c ? tr('sat.dia.error')
    : buzonVacio ? tr('sat.dia.cero')
      : tr('sat.dia', { n: numero(c.descargados), a: numero(c.ambiguos), d: numero(c.disponibles) });
  return (
    <PantallaAgente
      titulo={(await getT('agentes')).t('ag.titulo.comprobantes')}
      pestanas={<PestanasSat activa="descarga" sp={searchParams} rol={rol} tenantId={tenantId} />}
      apoyo={frase}
      avisos={avisos}
      cifras={buzonVacio ? undefined : cifras}
      etiquetaCifras={tr('descargaSat.vista.buzonDelSat')}
    >
      {/* Con alguna lectura caída no se dibuja: un paso «por hacer» que en realidad no se pudo leer mandaría a repetir lo ya hecho.
          Con facturas bajadas y el buzón sin declarar (llegaron por otra vía) tampoco: el camino no sería cierto. */}
      {!datos.incompleta && c && (buzonVacio || caminoSat(cfg, c, hoy, v)[1]?.estado === 'hecho') ? (
        <Tarjeta titulo={v('sat.camino.titulo')}>
          <Recorrido aria={v('sat.camino.titulo')} hitos={caminoSat(cfg, c, hoy, v)} />
        </Tarjeta>
      ) : null}
      {/* ── LA PUERTA A LAS FILAS (0243): los cuatro cubos que SÍ son colas de trabajo llevan a su lista, filtrada — el conteo deja de ser una cifra huérfana. */}
      {!buzonVacio && <div className="row">
        <span className="muted">{tr('descargaSat.vista.verLasFilas')}</span>
        {([
          ['ambiguo', tr('descargaSat.vista.losQueEsperanTu'), c?.ambiguos ?? null],
          ['disponible', tr('descargaSat.vista.losQueNingunGasto'), c?.disponibles ?? null],
          ['casado', tr('descargaSat.vista.losQueYaCuadraron'), c?.casados ?? null],
          ['ignorado', tr('descargaSat.vista.losArchivados'), c?.ignorados ?? null],
        ] as const).map(([e, texto, n]) => (
          <Link key={e} href={`/dashboard/descarga-sat/bandeja?estatus=${e}${sufijoBandeja}`} className="btn btn-s btn-sm">
            <Icono icono={Scale3d} tam={14} />{texto}{n === null ? '' : ` · ${n}`}
          </Link>
        ))}
      </div>}

      {/* ── 1. QUÉ ES Y QUÉ HACE FALTA: explicación, plegada (Fase 4c: los textos largos no van abiertos sobre el trabajo). */}
      <Disclosure titulo={tr('sat.como_funciona')}>
      <Tarjeta titulo={tr('descargaSat.vista.losComprobantesQueEl')} info="descarga_sat.intro">
        <div className="ag-bloque">
          <p className="ag-cita">
            {tr('descargaSat.vista.todoCfdiQueUn')}
          </p>
          {/* La pregunta que un contador hace antes de subir nada. */}
          <p className="ag-cita">
            {rico(tr('descargaSat.vista.strongTuEFirma'), { strong: (c) => <strong>{c}</strong> })}
          </p>
          {proveedor.configurado && (
            <p className="ag-cita">
              {tr('descargaSat.vista.proveedorConectadoNoHay', { v: proveedor.proveedor?.toUpperCase() ?? '' })}
            </p>
          )}
        </div>
      </Tarjeta>

      {/* ── 6. EL CHECKLIST QUE NADIE MÁS TE VA A DECIR (dentro del pliegue) ── */}
      <Tarjeta titulo={tr('descargaSat.vista.paraQueEstosComprobantes')}>
        <p className="ag-cita">
          {tr('descargaSat.vista.laDescargaRecogeLo')}
        </p>
        <ol className="ag-pila ag-sinlista">
          {checklist(tr).map((p, i) => (
            <li key={i} className="ag-bloque">
              <p className="ag-que">
                <StatusChip tono={p.cae ? 'ok' : 'warn'}>{p.cae ? tr('descargaSat.vista.caeSolo') : tr('descargaSat.vista.noCaeSolo')}</StatusChip>{' '}
                {p.que}
              </p>
              <p className="ag-cita">{p.porque}</p>
            </li>
          ))}
        </ol>
      </Tarjeta>
      </Disclosure>

      {/* ── 5. LAS SOLICITUDES ────────────────────────────────────── */}
      {datos.solicitudes.length > 0 && (
        // FE-34: "Tus solicitudes" es siempre "las 12 más recientes" (`TOPE_SOLICITUDES`), nunca el historial completo.
        <Tarjeta titulo={datos.solicitudes.length >= TOPE_SOLICITUDES ? tr('descargaSat.vista.tusSolicitudesLasMas', { TOPE_SOLICITUDES }) : tr('descargaSat.vista.tusSolicitudes')}>
          <TablaBase<Solicitud> etiqueta={tr('descargaSat.vista.descargasDelSatPor')} columnas={columnas} filas={datos.solicitudes}
            idFila={(s) => s.id} altoMaximo={false} tarjetaMovil />
        </Tarjeta>
      )}

    </PantallaAgente>
  );
}

/** El camino del buzón con lo ya leído: RFC declarado, e.firma guardada, facturas bajadas y lo que espera a una persona. El primer paso sin hacer es el de ahora. */
function caminoSat(cfg: ConfigFlotaVista | null, c: ConteosVista, hoy: string, v: TrDe<'vis_dinero'>): Hito[] {
  const vence = cfg?.certificadoNumero ? cfg.certificadoVenceEn : null;
  const vencida = vence !== null && vence.slice(0, 10) < hoy;
  const porDecidir = c.ambiguos + c.disponibles;
  const pasos: Array<Omit<Hito, 'estado'> & { hecho: boolean; alerta?: boolean }> = [
    { etiqueta: v('sat.camino.buzon'), detalle: cfg?.rfc, hecho: cfg !== null },
    {
      etiqueta: v('sat.camino.firma'), hecho: Boolean(cfg?.certificadoNumero), alerta: vencida,
      detalle: vence ? v(vencida ? 'sat.camino.firma_vencida' : 'sat.camino.firma_vence', { fecha: fechaMx(vence) }) : undefined,
    },
    {
      etiqueta: v('sat.camino.bajada'), hecho: Boolean(cfg?.ultimaDescargaHasta) || c.descargados > 0,
      detalle: cfg?.ultimaDescargaHasta ? v('sat.camino.bajada_hasta', { fecha: fechaMx(cfg.ultimaDescargaHasta) }) : undefined,
    },
    {
      etiqueta: v('sat.camino.decidir'), hecho: c.descargados > 0 && porDecidir === 0,
      detalle: c.descargados === 0 ? undefined : porDecidir > 0 ? v('sat.camino.decidir_n', { n: numero(porDecidir) }) : v('sat.camino.decidir_cero'),
    },
  ];
  const actual = pasos.findIndex((p) => !p.hecho);
  return pasos.map(({ hecho, alerta, ...p }, i) => ({ ...p, estado: alerta ? 'alerta' : hecho ? 'hecho' : i === actual ? 'ahora' : 'falta' }));
}
