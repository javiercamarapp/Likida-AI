import { redirect } from 'next/navigation';
import { logger } from '@/lib/logger';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { getEstadoCartaPorte, type EstadoCartaPorte } from '@/lib/likida/carta_porte_datos';
import { ultimasCorridas } from '@/lib/likida/agentes/corridas';
import * as repoDocs from '@/lib/likida/carta_porte_docs/repo';
import { CATALOGOS_SAT_VALIDACION } from '@/lib/likida/carta_porte_docs/catalogos_sat';
import { soloMisCasos } from '@/lib/likida/carta_porte_docs/revisor';
import { AVISO_VALOR_MERCANCIA } from '@/lib/likida/relojes_legales';
import { numero } from '@/lib/formato';
import { rico } from '@/lib/i18n/rico';
import { IdiomaProvider } from '@/lib/i18n/proveedor';
import { datosParaProveedor, getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
import { BotonEnlace, Pila } from '@/app/ui-proto/piezas';
import { querystringCompleto, sufijoTenant } from '../../sufijo';
import { Bloque, EsqTabla, vigilar } from '../../bloque';
import { MisCasos } from '../../carta-porte/documentos/mis_casos';
import { BotonCajon, CajonVistaRapida, EstadoError, StatusChip } from '../piezas';
import { SeccionNotificaciones } from '../seccion-notificaciones';
import { FichaCorridas } from '../ficha-corridas';
import { accionesDeDocumentos } from './acciones-documentos';
import { accionesDeViajes } from './acciones-viajes';
import { Canales, Exportacion, Perfiles, SubirDocumento } from './ajustes';
import type { TrAgentes } from '../i18n-agentes';
import { AvisoCatalogosSat } from './aviso-catalogos';
import { escenaDeViaje } from './escena';
import { DetalleViaje, pillDe } from './detalle-viaje';
import { FILTROS_ENVIO, PESTANAS_CP, filaDeDocumento, filaDeViaje, filtrarFilas, pasaFiltroEnvio, pestanaDeViaje, type FiltroEnvio, type PestanaCp } from './filas';
import { leerAjustesCp, leerDocumentosCp, leerMisCasos, leerSinCcp } from './lecturas';
import { ViajesSinCcp } from './sin-ccp';
import { AvisosDeViajes, POR_PAGINA, VistaCartaPorte } from './vista';
import type { Metadata } from 'next';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('agentes')).t('cpp.titulo') };
}

export const dynamic = 'force-dynamic';
// Subir un documento lo lee en la misma petición (visión + posible escalamiento): puede tardar.
export const maxDuration = 120;

const RUTA = '/dashboard/agentes/carta-porte';
const RUTA_VIAJES = '/dashboard/carta-porte';
const RUTA_DOCS = '/dashboard/carta-porte/documentos';

interface ParamsCp {
  vista?: string; tenant?: string; rol?: string; tab?: string; cliente?: string; q?: string; envio?: string; mios?: string; pag?: string;
  /** El viaje cuyo cajón está abierto. Un id que no es de los evaluados se ignora. */
  viaje?: string;
}

/**
 * CARTA PORTE: lo que mandan los clientes (documentos) y lo que se arma de cada viaje en curso (borradores), en tres pestañas: por revisar, listas
 * y fallidas. Área `operacion` a propósito: no enseña un peso y su usuario diario es el jefe de tráfico, que conoce al cliente y la ruta.
 * Likida prepara y sube al sistema del cliente; aquí no se timbra. Cada acción vuelve a resolver la sesión y a exigir su área.
 */
export default async function PaginaCartaPorte({ searchParams }: { searchParams: Promise<ParamsCp> }) {
  const spc = await searchParams;
  // Lo que capturan las acciones: solo de quién es la flota que se pintó (nunca los filtros de la pantalla).
  const sp = { vista: spc.vista, tenant: spc.tenant, rol: spc.rol };
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const { t: trD } = await getT('dinero');
  const { tenantId, rol, userId } = await resolverTenantEfectivo(RUTA, sp, querystringCompleto({ ...spc }));
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  // Cada mitad conserva la puerta de la pantalla que era antes: sin ella ni se lee ni se pinta.
  const veDocs = puedeVerRuta(rol, RUTA_DOCS);
  const veViajes = puedeVerRuta(rol, RUTA_VIAJES);
  const tab: PestanaCp = PESTANAS_CP.find((p) => p === spc.tab) ?? 'por-revisar';
  const sufijo = sufijoTenant(sp);
  const base = Object.fromEntries(new URLSearchParams(sufijo));

  // Lo que no hace falta para pintar la lista llega después, cada uno en su `Bloque`: los ajustes (viven en un cajón) y los viajes sin Carta Porte.
  const ajustes = vigilar(veDocs ? leerAjustesCp(tenantId) : Promise.resolve(null));
  const sinCcp = vigilar(leerSinCcp(tenantId));
  const [docs, viajes, catalogos, idioma] = await Promise.all([
    veDocs ? leerDocumentosCp(tenantId, tab) : Promise.resolve(null),
    // null = no se pudo leer, y la vista lo dice: jamás una pestaña vacía que se lea como «todo en regla».
    veViajes ? leerViajes(tenantId) : Promise.resolve(null),
    repoDocs.contarCatalogosSat(CATALOGOS_SAT_VALIDACION.map((c) => c.catalogo)),
    datosParaProveedor(['shell', 'agentes', 'dinero', 'vis_cuenta']),
  ]);

  const viajesDe = (p: PestanaCp) => (viajes?.viajes ?? []).filter((v) => pestanaDeViaje(v) === p);
  // Un conteo existe si se leyó todo lo que la persona puede ver; con una mitad caída es «sin dato», no la suma de la otra.
  const completo = (!veDocs || docs !== null) && (!veViajes || viajes !== null);
  const conteo = (p: PestanaCp) => (completo ? (docs?.conteos[p] ?? 0) + viajesDe(p).length : null);
  const conteos = { 'por-revisar': conteo('por-revisar'), listas: conteo('listas'), fallidas: conteo('fallidas') };

  const envio: FiltroEnvio = tab === 'listas' ? FILTROS_ENVIO.find((f) => f === spc.envio) ?? 'todos' : 'todos';
  const cliente = docs?.clientes.find((c) => c.id === spc.cliente) ?? null;
  const q = (spc.q ?? '').trim().slice(0, 60);
  const asignacion = docs?.asignacion ?? null;
  const mios = asignacion && userId && tab === 'por-revisar' ? spc.mios === '1' : null;
  const delUsuario = docs === null ? [] : mios && asignacion && userId ? soloMisCasos(docs.filas, asignacion.asignados, userId) : docs.filas;
  const ctx = docs && {
    t: tx, clientes: new Map(docs.clientes.map((c) => [c.id, c.nombre])), folios: docs.folios, envios: docs.envios, sinConexion: docs.sinConexion, linaje: docs.linaje,
    ...(asignacion ? { asignados: asignacion.asignados, revisores: new Map(asignacion.revisores.map((r) => [r.id, r.nombre])) } : {}),
  };
  const todas = filtrarFilas([
    ...(ctx ? delUsuario.filter((d) => pasaFiltroEnvio(docs.envios[d.id], envio)).map((d) => filaDeDocumento(d, ctx)) : []),
    // «Mis casos» y el filtro de envío hablan de documentos: con ellos puestos, los viajes no entran.
    ...(mios || envio !== 'todos' ? [] : viajesDe(tab).map((v) => filaDeViaje(v, tx))),
  ], { cliente, q });
  const pagina = Math.min(Math.max(1, Math.floor(Number(spc.pag)) || 1), Math.max(1, Math.ceil(todas.length / POR_PAGINA)));

  // La configuración es de quien administra la cuenta (la acción lo vuelve a exigir): a los demás no se les ofrece un botón que rechaza.
  const todasAcc = accionesDeDocumentos(sp, tenantId);
  const accDocs = puedeAdministrar(rol) ? todasAcc
    : { ...todasAcc, activarBuzon: null, guardarRemitentes: null, guardarExport: null, borrarExport: null, volverVersion: null };
  const sel = viajes?.viajes.find((v) => v.viajeId === spc.viaje) ?? null;
  const filtrosUrl = { ...base, tab, ...(cliente ? { cliente: cliente.id } : {}), ...(q ? { q } : {}), ...(pagina > 1 ? { pag: String(pagina) } : {}) };
  const casos = mios && docs && asignacion && userId ? await leerMisCasos(tenantId, docs.filas, asignacion.asignados, userId) : null;
  const enPagina = todas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  // El viaje de cada renglón visible: el suyo, o el que ya tiene ligado el documento. Sale de lo que esta página ya leyó.
  const viajeDeDoc = new Map((docs?.filas ?? []).map((d) => [d.id, d.viajeId]));
  const escenas = Object.fromEntries(enPagina.flatMap((f) => {
    const id = f.tipo === 'viaje' ? f.id : viajeDeDoc.get(f.id);
    const v = id ? viajes?.viajes.find((x) => x.viajeId === id) : undefined;
    return v ? [[f.clave, escenaDeViaje(v, { hrefViaje: `${RUTA}?${new URLSearchParams({ ...filtrosUrl, viaje: v.viajeId }).toString()}`, hrefBorrador: `${RUTA_VIAJES}/borrador/${v.viajeId}${sufijo}` })]] : [];
  }));

  return (
    <IdiomaProvider idioma={idioma.idioma} diccionarios={idioma.diccionarios}>
      <VistaCartaPorte
        tr={tr} tab={tab} base={base} conteos={conteos}
        cifras={{ llegaronHoy: docs?.llegaronHoy ?? null, porRevisar: conteos['por-revisar'], enviados: docs?.enviados ?? null, fallidas: conteos.fallidas }}
        filtros={{ cliente: cliente?.id ?? '', q, envio, clientes: docs?.clientes ?? [], mios, opcionesEnvio: FILTROS_ENVIO.map((f) => ({ valor: f, rotulo: f === 'en_curso' && docs?.sinConexion ? tx('cpp.envio.por_conectar') : tx(`cpp.envio.${f}`) })) }}
        filas={enPagina} escenas={escenas} totalFiltrado={todas.length} pagina={pagina}
        sinTraer={(docs ? Math.max(0, docs.total - docs.filas.length) : 0) + (tab !== 'fallidas' && viajes ? Math.max(0, viajes.total - viajes.viajes.length) : 0)}
        fuentesCaidas={[...(veDocs && docs === null ? ['documentos' as const] : []), ...(veViajes && viajes === null && tab !== 'fallidas' ? ['viajes' as const] : [])]}
        vacioInicial={completo && PESTANAS_CP.every((p) => conteos[p] === 0)}
        procesar={veDocs ? accDocs.procesar : null}
        avisos={(
          <Pila>
            <AvisoCatalogosSat tr={tr} catalogosSat={catalogos ?? 'no_leido'} />
            <AvisosDeViajes
              hazmat={viajes?.hazmatDeclarado === true ? rico(trD('cartaPorte.vista.tuFlotaDeclaroQue'), { strong: (c) => <strong>{c}</strong> }) : null}
              dedicado={viajes?.dedicadoDeclarado === true ? rico(trD('cartaPorte.vista.tuFlotaDeclaroStrong'), { strong: (c) => <strong>{c}</strong> }) : null} />
          </Pila>
        )}
        acciones={(
          <>
            {puedeVerRuta(rol, `${RUTA}/catalogo`) && <BotonEnlace href={`${RUTA}/catalogo${sufijo}`}>{tx('cpp.catalogo')}</BotonEnlace>}
            {veDocs && (
              <BotonCajon id="ajustes" tamano="md" titulo={tx('cpp.ajustes')} disparador={tx('cpp.ajustes')}>
                <Pila>
                  {puedeVerRuta(rol, `${RUTA}/configuracion`) && <div><BotonEnlace href={`${RUTA}/configuracion${sufijo}`}>{tx('cpp.salida')}</BotonEnlace></div>}
                  <Bloque mensaje={tx('cpp.no_leido.ajustes')} esqueleto={<EsqTabla filas={4} />}>
                    <Ajustes lectura={ajustes} tr={trD} acciones={accDocs} apiSufijo={sufijo ? `&${sufijo.slice(1)}` : ''} aprobados={docs?.aprobados ?? null} mensaje={tx('cpp.no_leido.ajustes')} />
                  </Bloque>
                  <Bloque mensaje={tx('rest.no_se_pudo_leer_la_configuracion_2')} esqueleto={<EsqTabla filas={4} />}>
                    <SeccionNotificaciones tenantId={tenantId} sp={sp} agenteId="carta_porte" />
                  </Bloque>
                  <Bloque mensaje={tx('rest.no_se_pudo_leer_la_bitacora')} esqueleto={<EsqTabla filas={3} />}><Corridas tenantId={tenantId} /></Bloque>
                </Pila>
              </BotonCajon>
            )}
            {veDocs && (
              <BotonCajon id="subir" variante="primary" tamano="md" titulo={tx('cpp.subir')} disparador={tx('cpp.subir')}>
                <SubirDocumento tr={trD} accion={accDocs.subir} clientes={docs?.clientes ?? []} />
                <p className="muted sm mt">{tx('cpp.subir_nota')}</p>
              </BotonCajon>
            )}
          </>
        )}
        misCasos={casos && <div className="mb"><MisCasos tr={trD} sufijo={sufijo} clientes={docs?.clientes ?? []} casos={casos.casos} medicion={casos.medicion} parcial={casos.parcial} /></div>}
        lateral={<Bloque mensaje={tx('cartaporte.vista.no_se_pudo_leer_la')} esqueleto={<EsqTabla filas={4} />}><SinCcp lectura={sinCcp} tr={tr} /></Bloque>}
        cajonViaje={sel && (
          <CajonVistaRapida
            titulo={sel.folio ?? sel.viajeId.slice(0, 8)}
            subtitulo={sel.origen && sel.destino ? `${sel.origen} → ${sel.destino}` : sel.origen ?? sel.destino ?? trD('cartaPorte.vista.sinRutaCapturada')}
            hrefCerrar={`${RUTA}?${new URLSearchParams(filtrosUrl).toString()}`}
            cifras={[
              { etiqueta: trD('cartaPorte.vista.col.decision'), valor: <StatusChip tono={pillDe(trD)[sel.decision.necesita].tono}>{pillDe(trD)[sel.decision.necesita].rotulo}</StatusChip> },
              { etiqueta: trD('cartaPorte.vista.col.transportista'), valor: `${numero(18 - sel.checklist.faltanTransportista)} / 18` },
              { etiqueta: trD('cartaPorte.vista.col.cliente'), valor: `${numero(19 - sel.checklist.faltanCliente)} / 19` },
              { etiqueta: trD('cartaPorte.vista.cifra.mercancia'), valor: numero(sel.mercancias.length) },
            ]}
            pie={<BotonEnlace href={`${RUTA_VIAJES}/borrador/${sel.viajeId}${sufijo}`} variante="p" icono="doc">{trD('cartaPorte.vista.verBorradorImprimible')}</BotonEnlace>}
          >
            <DetalleViaje tr={trD} v={sel} acciones={accionesDeViajes(sp, tenantId)} />
            {/* El aviso que nadie da ANTES del siniestro y el alcance legal: una línea cada uno, plegados. */}
            <details className="cpp-legal"><summary>{AVISO_VALOR_MERCANCIA.titulo}</summary><p>{AVISO_VALOR_MERCANCIA.cuerpo} {AVISO_VALOR_MERCANCIA.fundamento}</p></details>
            <details className="cpp-legal"><summary>{trD('cp_frase.alcance')}</summary><p>{trD('cartaPorte.vista.laLeyLimitaLa')}</p><p>{rico(trD('cartaPorte.vista.seEvaluaComoStrong'), { strong: (c) => <strong>{c}</strong> })}</p></details>
          </CajonVistaRapida>
        )}
      />
    </IdiomaProvider>
  );
}

async function leerViajes(tenantId: string): Promise<EstadoCartaPorte | null> {
  try {
    return await getEstadoCartaPorte(tenantId);
  } catch (e) {
    logger.warn('carta_porte.estado_no_leido', { tenantId, error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** null = no se pudo leer, y la ficha lo dice. */
async function Corridas({ tenantId }: { tenantId: string }) {
  return <FichaCorridas corridas={await leerONull('dashboard.carta_porte.sin_corridas', () => ultimasCorridas(tenantId, 'carta_porte'))} />;
}

/** Los viajes que salieron sin Carta Porte, cuando llega su lectura. */
async function SinCcp({ lectura, tr }: { lectura: ReturnType<typeof leerSinCcp>; tr: TrAgentes }) {
  return <ViajesSinCcp tr={tr} listado={await lectura} />;
}

type AccionesDocs = Parameters<typeof Canales>[0]['acciones'] & Parameters<typeof Perfiles>[0]['acciones'] & Parameters<typeof Exportacion>[0]['acciones'];
/** Los canales, perfiles y formatos de salida del cajón de ajustes. null = no se pudo leer, y se dice. */
async function Ajustes({ lectura, tr, acciones, apiSufijo, aprobados, mensaje }: {
  lectura: ReturnType<typeof leerAjustesCp>; tr: Parameters<typeof Canales>[0]['tr']; acciones: AccionesDocs; apiSufijo: string; aprobados: Parameters<typeof Exportacion>[0]['aprobados']; mensaje: string;
}) {
  const a = await lectura;
  if (a === null) return <EstadoError reintentar>{mensaje}</EstadoError>;
  return (
    <Pila>
      <Canales tr={tr} buzon={a.buzon} acciones={acciones} />
      <Perfiles tr={tr} perfiles={a.perfiles} acciones={acciones} />
      <Exportacion tr={tr} configs={a.configs} acciones={acciones} apiSufijo={apiSufijo} aprobados={aprobados} />
    </Pila>
  );
}
