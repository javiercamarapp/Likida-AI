import { cifrasUniformes } from '../formato';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ShieldCheck, PhoneCall, HeartHandshake } from 'lucide-react';
import { fechaMx, hoyMx, numero } from '@/lib/formato';
import type { PropsCifra } from '@/app/ui-v2/graficas';
import { EsqueletoTablaMaestra } from '@/app/ui-v2/esqueletos';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { traerTodo, conteo } from '@/lib/likida/pg';
import {
  listarProveedoresEmergencia, crearProveedorEmergencia, borrarProveedorEmergencia,
  marcarProveedorVerificado, polizaVigenteDe, guardarPoliza,
  listarContactosEmergencia, crearContactoEmergencia, borrarContactoEmergencia,
  TIPOS_PROVEEDOR, type ProveedorEmergencia, type FlotaPoliza, type ContactoEmergencia,
} from '@/lib/likida/emergencias';
import { mensajeParaPantalla } from '@/lib/likida/administracion';
import { logger } from '@/lib/logger';
import type { Metadata } from 'next';
import {
  CampoFecha, CampoSelect, CampoTexto, EstadoVacio, FilaTarjetas, FormaConAviso, StatusChip, TablaBase, Tarjeta, type ResultadoAccion,
} from '@/app/ui-v2/componentes';
import { CajonAlta } from '../cajon-alta';
import { AccionFila } from './accion-fila';
import '../estados.css';
import './emergencias.css';
import { getT, idiomaActual } from '@/lib/i18n/servidor';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('operacion');
  return { title: t('meta.emergencias') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/emergencias';

type ParamsPagina = { tenant?: string; rol?: string; vista?: string };

// CT-SEG-22: `gate` es un AYUDANTE interno, no una accion (sin `'use server'`: Next la expondria como invocable desde el
// navegador). Vive a NIVEL DE MODULO y recibe `sp` por parametro: si fuera una funcion local del componente, las acciones
// inline la capturarian por closure y Next no puede serializarla (incidente de /despacho, 24-ago-2026).
async function gate(sp: ParamsPagina, tenantId: string): Promise<{ tenantId: string; userId: string } | { error: string }> {
  const { t } = await getT('operacion');
  const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
  if (!puedeVerRuta(s.rol, RUTA)) return { error: t('emg.a.rol') };
  return { tenantId: s.tenantId, userId: s.userId };
}

/**
 * EMERGENCIAS (Fase 5) — el directorio que el escalamiento consulta cuando un
 * chofer reporta un siniestro y nadie contesta.
 *
 * Es `operacion` a propósito: el jefe de tráfico es quien conoce a los
 * grueros de su ruta y quien captura; el dueño también entra. No enseña un
 * peso.
 *
 * Tres cosas viven aquí, y las tres tienen un porqué de vida o muerte:
 *  · PROVEEDORES — el teléfono de la grúa NO vive en ningún prompt: vive en
 *    esta tabla, con quién lo verificó y cuándo. "Verificado" significa que
 *    ALGUIEN marcó y le contestaron — capturar no es verificar.
 *  · PÓLIZA — el 800 de siniestros es EL dato de un siniestro. Likida nunca
 *    marca por su cuenta (una llamada abre un siniestro: dinero y acto
 *    jurídico); el escalamiento se lo pone en la mano a quien sí puede.
 *  · CONTACTOS del operador — un familiar que nunca aceptó ningún aviso:
 *    `avisar_si_lesionados` nace apagado y la flota lo activa contacto por
 *    contacto. Con lesionados, el dato viaja al dueño — que decide.
 */
export default async function PaginaEmergencias({
  searchParams,
}: {
  searchParams: Promise<ParamsPagina>;
}) {
  const { t, idioma } = await getT('operacion');
  const { t: tb } = await getT('dashboard_b');
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  // El patrón `leyoOk`: un fallo de lectura NO es una lista vacía. Con la
  // lectura caída no se ofrecen los formularios — capturar a ciegas sobre un
  // directorio que no se pudo leer invita a duplicar.
  let proveedores: ProveedorEmergencia[] = [];
  let poliza: FlotaPoliza | null = null;
  let contactos: Array<ContactoEmergencia & { operadorNombre: string }> = [];
  let operadores: Array<{ id: string; nombre: string }> = [];
  let leyoOk = true;
  try {
    // FE-31: sin `.limit()` esta lectura se recortaba en silencio a 1,000
    // (`max_rows`) — con cientos de operadores hoy no reproduce, pero con la
    // flota completa del piloto sí. `traerTodo` pagina hasta demostrar que
    // trajo todos, o lanza (lo atrapa el `catch` de abajo, que ya sabe
    // convertir eso en «no se pudo leer» en vez de una lista vacía).
    const opsRaw = await traerTodo<{ id: string; nombre: string }>(
      (desde, hasta) => acotada(supabaseAdmin()
        .from('operador').select('id, nombre', conteo(desde)).eq('tenant_id', tenantId)
        .order('nombre').order('id')
        .range(desde, hasta), 'emergencias.operadores'),
      'emergencias.operadores',
    );
    operadores = opsRaw.map((o) => ({ id: o.id, nombre: o.nombre }));
    [proveedores, poliza, contactos] = await Promise.all([
      listarProveedoresEmergencia(tenantId),
      polizaVigenteDe(tenantId),
      listarContactosEmergencia(tenantId),
    ]);
  } catch (e) {
    leyoOk = false;
    logger.warn('emergencias.no_leido', { tenantId, err: e instanceof Error ? e.message : String(e) });
  }

  // ── Server actions — re-gateo ADENTRO en todas (el rol del render no es el
  //    de la llamada, y una action es alcanzable sin pasar por la página) ───

  async function altaProveedor(_p: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
  const { t } = await getT('operacion');
    const g = await gate(sp, tenantId);
    if ('error' in g) return { error: g.error };
    try {
      await crearProveedorEmergencia(g.tenantId, {
        tipo: String(fd.get('tipo') ?? ''),
        nombre: String(fd.get('nombre') ?? ''),
        telefono: String(fd.get('telefono') ?? ''),
        lat: fd.get('lat') ? Number(fd.get('lat')) : null,
        lng: fd.get('lng') ? Number(fd.get('lng')) : null,
        radioKm: fd.get('radioKm') ? Number(fd.get('radioKm')) : null,
        notas: String(fd.get('notas') ?? '') || null,
      });
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'dar de alta el proveedor', await idiomaActual()) };
    }
    revalidatePath(RUTA);
    return { ok: t('emg.a.prov.ok') };
  }

  // Las acciones de FILA devuelven su resultado (antes eran `void`: un fallo se quedaba en el registro y la pantalla seguía como si
  // nada). Quitar algo del directorio de emergencia pasa por un diálogo que dice qué se pierde (`AccionFila`).
  async function verificarProveedor(_p: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
  const { t } = await getT('operacion');
    const g = await gate(sp, tenantId);
    if ('error' in g) return { error: g.error };
    try {
      await marcarProveedorVerificado(g.tenantId, String(fd.get('id') ?? ''), g.userId);
    } catch (e) {
      logger.warn('emergencias.verificar_fallo', { err: e instanceof Error ? e.message : String(e) });
      return { error: mensajeParaPantalla(e, 'marcar el proveedor como verificado', await idiomaActual()) };
    }
    revalidatePath(RUTA);
    return { ok: t('emg.a.verificado') };
  }

  async function borrarProveedor(_p: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
  const { t } = await getT('operacion');
    const g = await gate(sp, tenantId);
    if ('error' in g) return { error: g.error };
    try {
      await borrarProveedorEmergencia(g.tenantId, String(fd.get('id') ?? ''));
    } catch (e) {
      logger.warn('emergencias.borrar_proveedor_fallo', { err: e instanceof Error ? e.message : String(e) });
      return { error: mensajeParaPantalla(e, 'quitar el proveedor', await idiomaActual()) };
    }
    revalidatePath(RUTA);
    return { ok: t('emg.a.quitado') };
  }

  async function guardarPolizaAction(_p: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
  const { t } = await getT('operacion');
    const g = await gate(sp, tenantId);
    if ('error' in g) return { error: g.error };
    try {
      await guardarPoliza(g.tenantId, {
        aseguradora: String(fd.get('aseguradora') ?? ''),
        numeroPoliza: String(fd.get('numeroPoliza') ?? ''),
        telefonoSiniestros: String(fd.get('telefonoSiniestros') ?? ''),
        vigenciaHasta: String(fd.get('vigenciaHasta') ?? '') || null,
      });
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'guardar la póliza', await idiomaActual()) };
    }
    revalidatePath(RUTA);
    return { ok: t('emg.a.poliza.ok') };
  }

  async function altaContacto(_p: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
  const { t } = await getT('operacion');
    const g = await gate(sp, tenantId);
    if ('error' in g) return { error: g.error };
    try {
      await crearContactoEmergencia(g.tenantId, {
        operadorId: String(fd.get('operadorId') ?? ''),
        nombre: String(fd.get('nombre') ?? ''),
        telefono: String(fd.get('telefono') ?? ''),
        parentesco: String(fd.get('parentesco') ?? '') || null,
        avisarSiLesionados: String(fd.get('avisarSiLesionados') ?? '') === 'si',
      });
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'guardar el contacto', await idiomaActual()) };
    }
    revalidatePath(RUTA);
    return { ok: t('emg.a.contacto.ok') };
  }

  async function borrarContacto(_p: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
  const { t } = await getT('operacion');
    const g = await gate(sp, tenantId);
    if ('error' in g) return { error: g.error };
    try {
      await borrarContactoEmergencia(g.tenantId, String(fd.get('id') ?? ''));
    } catch (e) {
      logger.warn('emergencias.borrar_contacto_fallo', { err: e instanceof Error ? e.message : String(e) });
      return { error: mensajeParaPantalla(e, 'quitar el contacto', await idiomaActual()) };
    }
    revalidatePath(RUTA);
    return { ok: t('emg.a.contacto.quitado') };
  }

  const polizaVencida = poliza?.vigenciaHasta ? poliza.vigenciaHasta < hoyMx() : false;
  const sinConfirmar = proveedores.filter((p) => !p.verificadoEn).length;

  const cifras: PropsCifra[] | undefined = leyoOk ? [
    // Sin póliza la cifra es «—» del mismo tamaño que las demás (26/700) y el motivo va en su sello de procedencia; no se lee como una medición.
    { etiqueta: t('emg.cifra.poliza'), valor: poliza ? (polizaVencida ? t('emg.poliza.vencida') : t('emg.poliza.vigente')) : '—',
      sello: poliza ? undefined : t('emg.poliza.sin'), tono: !poliza || polizaVencida ? 'warn' : undefined, info: 'emergencias.poliza' },
    { etiqueta: t('emg.cifra.proveedores'), valor: numero(proveedores.length, idioma), info: 'emergencias.proveedores' },
    { etiqueta: t('emg.cifra.sinconfirmar'), valor: numero(sinConfirmar, idioma), tono: sinConfirmar > 0 ? 'warn' : undefined, info: 'emergencias.sin_confirmar' },
    { etiqueta: t('emg.cifra.contactos'), valor: numero(contactos.length, idioma), info: 'emergencias.contactos' },
  ] : undefined;

  // Fase 4d: la frase dice lo que hay hoy en el directorio; sin nada capturado no se pinta la tira (nada de ceros que parezcan medición).
  const directorioVacio = !poliza && proveedores.length === 0 && contactos.length === 0;
  const frase = !leyoOk ? t('emg.apoyo') : directorioVacio ? t('f4d.emg.vacio') : t('f4d.emg.hoy', {
    proveedores: numero(proveedores.length, idioma), sinConfirmar: numero(sinConfirmar, idioma), contactos: numero(contactos.length, idioma),
    poliza: poliza ? (polizaVencida ? t('f4d.emg.poliza_vencida') : t('f4d.emg.poliza_vigente')) : t('f4d.emg.poliza_sin'),
  });

  return (
    <EsqueletoTablaMaestra titulo={t('emg.titulo')} apoyo={frase} cifras={directorioVacio ? undefined : cifrasUniformes(cifras)}>
      {!leyoOk && (
        <EstadoVacio pantalla contenido icono={ShieldCheck} titulo={t('emg.error.titulo')}>
          {t('emg.error')}
        </EstadoVacio>
      )}

      {leyoOk && (
        <div className="rv-em__pila">
          {/* ── Proveedores ─────────────────────────────────────────────── */}
          <Tarjeta titulo={t('emg.prov.titulo')} info="emergencias.proveedores" className={proveedores.length > 0 ? 'rv-tarjeta--tabla' : undefined}
            contenida
            acciones={(
              <CajonAlta id="proveedor" titulo={t('emg.prov.agregar.titulo')} disparador={t('emg.prov.agregar.titulo')} variante="secondary" tamano="xl">
                <FormaConAviso accion={altaProveedor} boton={t('emg.prov.agregar')} columnas="md:grid-cols-3">
                <CampoSelect name="tipo" etiqueta={t('emg.prov.tipo')} obligatorio defaultValue="">
                  <option value="">{t('emg.elige')}</option>
                  {TIPOS_PROVEEDOR.map((t) => <option key={t} value={t}>{t}</option>)}
                </CampoSelect>
                <CampoTexto name="nombre" etiqueta={t('emg.prov.nombre')} obligatorio placeholder={t('emg.prov.nombre.ph')} />
                <CampoTexto name="telefono" etiqueta={t('emg.prov.telefono')} obligatorio placeholder={t('emg.prov.telefono.ph')} />
                <CampoTexto name="radioKm" tipo="number" etiqueta={t('emg.prov.radio')} min={0} />
                {/* Posición del proveedor (Capa C): con ella la cascada mide la cercanía real al incidente. Opcional en pareja — sin las
                    dos, el proveedor se lista sin ordenar y el aviso lo dice. Campos de texto a propósito: las longitudes de México son
                    negativas y un number con min=0 las rechazaría. */}
                <CampoTexto name="lat" etiqueta={t('emg.prov.lat')} placeholder="19.4326" />
                <CampoTexto name="lng" etiqueta={t('emg.prov.lon')} placeholder="-99.1332" />
                <CampoTexto name="notas" etiqueta={t('emg.prov.notas')} placeholder={t('emg.prov.notas.ph')} />
              </FormaConAviso>
              </CajonAlta>
            )}>
            {proveedores.length === 0 && (
              <EstadoVacio contenido icono={PhoneCall} titulo={t('emg.prov.vacio')}>{t('emg.prov.vacio.nota')}</EstadoVacio>
            )}
            {proveedores.length > 0 && (
              <TablaBase<ProveedorEmergencia>
                etiqueta={t('emg.prov.titulo')} altoMaximo={false} tarjetaMovil filas={proveedores} idFila={(p) => p.id}
                columnas={[
                  { id: 'nombre', titulo: t('emg.prov.nombre'), principal: true, celda: (p) => p.nombre },
                  { id: 'tipo', titulo: t('emg.prov.tipo'), celda: (p) => p.tipo },
                  { id: 'telefono', titulo: t('emg.prov.telefono'), celda: (p) => <span className="rv-em__dato">{p.telefono}{p.radioKm ? ` · ~${p.radioKm} km` : ''}</span> },
                  { id: 'estado', titulo: t('emg.cifra.sinconfirmar'), celda: (p) => (
                    <StatusChip tono={p.verificadoEn ? 'ok' : 'warn'}>
                      {p.verificadoEn ? tb('em.verificado_el', { fecha: fechaMx(p.verificadoEn, idioma) }) : t('emg.prov.sinconfirmar')}
                    </StatusChip>
                  ) },
                  { id: 'acciones', titulo: '', alinear: 'der', celda: (p) => (
                    <span className="rv-em__acciones">
                      {!p.verificadoEn && (
                        <AccionFila accion={verificarProveedor} id={p.id} etiqueta={t('emg.prov.verificado')}
                          titulo={t('emg.prov.verificado.ayuda')} />
                      )}
                      <AccionFila accion={borrarProveedor} id={p.id} etiqueta={t('emg.quitar')} tono="peligro"
                        confirmar={{
                          titulo: tb('em.quitar_a', { nombre: p.nombre }),
                          descripcion: t('emg.prov.quitar.cuerpo'),
                          etiquetaConfirmar: t('emg.quitar.si'),
                        }} />
                    </span>
                  ) },
                ]}
              />
            )}
          </Tarjeta>

          <FilaTarjetas variante="6-6">
          {/* ── Póliza ──────────────────────────────────────────────────── */}
          <Tarjeta titulo={t('emg.poliza.titulo')} info="emergencias.poliza"
            contenida
            acciones={(
              <CajonAlta id="poliza" titulo={t('emg.poliza.titulo')} disparador={poliza ? t('emg.poliza.reemplazar') : t('emg.poliza.capturar')} variante="secondary" tamano="xl">
                <FormaConAviso accion={guardarPolizaAction} boton={poliza ? t('emg.poliza.reemplazar') : t('emg.poliza.guardar')} columnas="md:grid-cols-2">
                <CampoTexto name="aseguradora" etiqueta={t('emg.poliza.aseguradora')} obligatorio defaultValue={poliza?.aseguradora ?? ''} />
                <CampoTexto name="numeroPoliza" etiqueta={t('emg.poliza.numero')} obligatorio defaultValue={poliza?.numeroPoliza ?? ''} />
                <CampoTexto name="telefonoSiniestros" etiqueta={t('emg.poliza.telefono')} obligatorio defaultValue={poliza?.telefonoSiniestros ?? ''}
                  ayuda={t('emg.poliza.telefono.ayuda')} />
                <CampoFecha name="vigenciaHasta" etiqueta={t('emg.poliza.hasta')} defaultValue={poliza?.vigenciaHasta ?? ''} />
              </FormaConAviso>
              </CajonAlta>
            )}>
            {!poliza && (
              <EstadoVacio contenido icono={ShieldCheck} titulo={t('emg.poliza.vacio')}>{t('emg.poliza.vacio.nota')}</EstadoVacio>
            )}
            {poliza && (
              <p className="rv-em__nota">
                {t('emg.poliza.resumen', {
                  aseguradora: poliza.aseguradora, numero: poliza.numeroPoliza, tel: poliza.telefonoSiniestros,
                  vigencia: poliza.vigenciaHasta ? (polizaVencida ? t('emg.poliza.vencida', { fecha: fechaMx(poliza.vigenciaHasta, idioma) }) : t('emg.poliza.hasta.fecha', { fecha: fechaMx(poliza.vigenciaHasta, idioma) })) : '',
                })}
              </p>
            )}
          </Tarjeta>

          {/* ── Contactos de emergencia ─────────────────────────────────── */}
          <Tarjeta titulo={t('emg.cont.titulo')} info="emergencias.contactos"
            contenida
            acciones={operadores.length > 0 ? (
              <CajonAlta id="contacto" titulo={t('emg.cont.agregar.titulo')} disparador={t('emg.cont.agregar.titulo')} variante="secondary" tamano="xl">
                <FormaConAviso accion={altaContacto} boton={t('emg.cont.agregar')} columnas="md:grid-cols-3">
                  <CampoSelect name="operadorId" etiqueta={t('emg.cont.operador')} obligatorio defaultValue="">
                    <option value="">{t('emg.elige')}</option>
                    {operadores.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
                  </CampoSelect>
                  <CampoTexto name="nombre" etiqueta={t('emg.cont.nombre')} obligatorio />
                  <CampoTexto name="telefono" etiqueta={t('emg.cont.telefono')} obligatorio placeholder={t('emg.cont.telefono.ph')} />
                  <CampoTexto name="parentesco" etiqueta={t('emg.cont.parentesco')} placeholder={t('emg.cont.parentesco.ph')} />
                  <CampoSelect name="avisarSiLesionados" etiqueta={t('emg.cont.lesionados')} defaultValue="no"
                    ayuda={t('emg.cont.lesionados.ayuda')}>
                    <option value="no">{t('emg.cont.no')}</option>
                    <option value="si">{t('emg.cont.si')}</option>
                  </CampoSelect>
                </FormaConAviso>
              </CajonAlta>
            ) : undefined}>
            {operadores.length === 0 && <p className="rv-em__nota">{t('emg.cont.sinoperadores')}</p>}
            {contactos.length === 0 && (
              <EstadoVacio contenido icono={HeartHandshake} titulo={t('emg.cont.vacio')}>{t('emg.cont.vacio.nota')}</EstadoVacio>
            )}
            {contactos.length > 0 && (
              <TablaBase<ContactoEmergencia & { operadorNombre: string }>
                etiqueta={t('emg.cont.titulo')} altoMaximo={false} tarjetaMovil filas={contactos} idFila={(c) => c.id}
                columnas={[
                  { id: 'nombre', titulo: t('emg.cont.nombre'), principal: true, celda: (c) => (<><span>{c.nombre}</span><span className="rv-tl__sub">{c.operadorNombre}{c.parentesco ? ` · ${c.parentesco}` : ''} · {c.telefono}</span></>) },
                  { id: 'aviso', titulo: t('emg.cont.lesionados'), celda: (c) => (
                    <StatusChip tono={c.avisarSiLesionados ? 'ok' : 'muted'}>
                      {c.avisarSiLesionados ? t('emg.cont.avisar') : t('emg.cont.solo')}
                    </StatusChip>
                  ) },
                  { id: 'acciones', titulo: '', alinear: 'der', celda: (c) => (
                    <span className="rv-em__acciones">
                      <AccionFila accion={borrarContacto} id={c.id} etiqueta={t('emg.quitar')} tono="peligro"
                        confirmar={{
                          titulo: tb('em.quitar_a', { nombre: c.nombre }),
                          descripcion: t('emg.cont.quitar.cuerpo', { operador: c.operadorNombre }),
                          etiquetaConfirmar: t('emg.quitar.si'),
                        }} />
                    </span>
                  ) },
                ]}
              />
            )}
          </Tarjeta>
          </FilaTarjetas>
        </div>
      )}
    </EsqueletoTablaMaestra>
  );
}
