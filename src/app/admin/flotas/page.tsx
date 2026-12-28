import Link from 'next/link';
import type { Metadata } from 'next';
import { getMrr, getResumenNegocio } from '@/lib/admin/negocio';
import { altasPorMes, leerVentana, recortarSerie, recurrentePorMes } from '@/lib/admin/series_mes';
import { mesDeMx, ultimosMeses } from '@/lib/backoffice/periodo';
import { leerONull } from '@/lib/observability/leer_o_null';
import { getOnboardingFlotas, type OnboardingFlota } from '@/lib/admin/onboarding';
import { casillasDeArranque, resumenArranque, type CasillaArranque } from '@/lib/admin/arranque';
import { getTechosIa, type FilaTechoIa } from '@/lib/admin/techo_ia';
import { destinoSeguro, leerSeleccionFlota } from '@/lib/auth/admin-context';
import { requireSuperadmin } from '@/lib/auth/guard';
import { tenantDemo } from '@/lib/auth/tenant-demo';
import { telefonosJefe } from '@/lib/likida/contactos';
import { esCuentaDemo } from '@/lib/saas/cuenta_demo';
import { getFacturasSaas, getPlanes, listarSuscripcionesVivas, type Suscripcion } from '@/lib/saas/suscripcion';
import { listarFacturasSaas, TECHO_FACTURAS_SAAS } from '@/lib/saas/transferencia';
import { fechaCorta, hoyMx, mxn, mxnEntero, numero, usd } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import {
  Boton, BotonEnlace, Chips, EncabezadoPagina, Etiqueta, FilaKpi, Insignia, Kpi, Rejilla, SinDato, Tabla, Tarjeta, Vacio, type TonoInsignia,
} from '@/app/ui-proto/piezas';
import { Anillo } from '@/app/ui-proto/visual/graficas-visual';
import { BuscadorBo } from '../bo/buscador-bo';
import { BotonCapa } from '../bo/capas-bo';
import { CifraBo } from '../bo/cifra-bo';
import { conParams, csvBo, Descarga, uno, type ParamsPagina, type TBo } from '../bo/piezas-bo';
import { GraficaMes, SelectorMeses, VacioCorto } from '../bo/por-mes';
import { estadoDeFactura, insigniaDeFactura } from '../bo/factura-estado';
import { accionCrearFlota, entrarComoFlota, salirDeFlota } from './acciones';
import { AltaFlota } from './alta';
import '../bo/bo.css';
import './flotas.css';

export const dynamic = 'force-dynamic';

const BASE = '/admin/flotas';
const FILTROS = ['activa', 'prueba', 'suspendida', 'sin'] as const;
type Filtro = (typeof FILTROS)[number];

interface Fila {
  id: string; nombre: string; plan: string; viajes: number; demo: boolean; creadaEn: string | null;
  /** `undefined` = no se sabe; `null` = no se le cobra (sin suscripción, en prueba o pausada). */
  mensualidad: number | null | undefined;
  /** `undefined` = no se pudieron leer las suscripciones; `null` = no tiene ninguna viva. */
  suscripcion: Suscripcion | null | undefined;
  arranque: { hechas: number; total: number } | null;
  casillas: CasillaArranque[];
  techo: FilaTechoIa | null;
}

const TONO: Record<Suscripcion['estado'], TonoInsignia> = { activa: 'ok', prueba: 'alerta', morosa: 'critico', pausada: 'gris', cancelada: 'gris' };

function grupoDe(f: Pick<Fila, 'suscripcion'>): Filtro | null {
  if (f.suscripcion === undefined) return null;
  if (f.suscripcion === null) return 'sin';
  if (f.suscripcion.estado === 'prueba') return 'prueba';
  return f.suscripcion.estado === 'pausada' ? 'suspendida' : 'activa';
}

function EstadoFlota({ f, t }: { f: Fila; t: TBo }) {
  if (f.suscripcion === undefined) return <SinDato texto={t('comun.sin_dato')} />;
  if (f.suscripcion === null) return <Insignia>{t('sus.ninguna')}</Insignia>;
  return <Insignia tono={TONO[f.suscripcion.estado]}>{t(`sus.${f.suscripcion.estado}`)}</Insignia>;
}

function Entrar({ f, next, corto, t }: { f: Fila; next: string; corto?: boolean; t: TBo }) {
  return (
    <form action={entrarComoFlota}>
      <input type="hidden" name="flota" value={f.id === tenantDemo() ? 'demo' : f.id} />
      <input type="hidden" name="next" value={next} />
      <Boton type="submit" tam="sm" variante={corto ? 's' : 'p'} icono="eye" aria-label={corto ? `${t('flotas.entrar')}: ${f.nombre}` : undefined}>
        {t(corto ? 'flotas.entrar_corto' : 'flotas.entrar')}
      </Boton>
    </form>
  );
}

/**
 * Flotas — los clientes de Likida (prototipo `bo-flotas`) y la puerta para entrar a cualquiera de ellas. Cada lectura cae por su lado: lo que no
 * se pudo leer dice «sin dato» y la tabla sigue. Las cuentas de demostración salen en la tabla con su etiqueta y no cuentan en las cifras.
 */
export default async function FlotasPage({ searchParams }: { searchParams?: Promise<ParamsPagina> }) {
  // A39-S05-01/S06-01: puerta PROPIA en el render (el layout no se re-ejecuta en una petición RSC parcial).
  await requireSuperadmin();
  const { t, idioma } = await getT('admin_bo');
  const { t: tf } = await getT('admin_flotas');
  const { t: tv } = await getT('vis_admin');
  const sp = (await searchParams) ?? {};
  const eligiendo = uno(sp.next) !== '' || uno(sp.elegir) !== '';
  const next = destinoSeguro(uno(sp.next) || '/dashboard');
  const ventana = leerVentana(sp.meses);
  const meses = ultimosMeses(mesDeMx(), 12);

  const [r, planes, suscripciones, mrr, techos, onboarding, dentro, mensualidades] = await Promise.all([
    leerONull('admin.flotas.sin_resumen', getResumenNegocio()),
    leerONull('admin.flotas.sin_planes', getPlanes()),
    leerONull('admin.flotas.sin_suscripciones', listarSuscripcionesVivas()),
    leerONull('admin.flotas.sin_mrr', getMrr()),
    leerONull('admin.flotas.sin_techos_ia', getTechosIa()),
    leerONull<Map<string, OnboardingFlota>>('admin.flotas.sin_onboarding', getOnboardingFlotas()),
    leerONull('admin.flotas.sin_seleccion', leerSeleccionFlota()),
    leerONull('admin.flotas.sin_mensualidades', listarFacturasSaas({ desde: meses[0], limite: TECHO_FACTURAS_SAAS })),
  ]);
  const susDe = new Map((suscripciones ?? []).map((s) => [s.tenantId, s] as const));
  /** Una flota sin filas en las tablas de onboarding = ceros CONTADOS (la lectura sí se completó); `null` solo si la lectura entera falló. */
  const onboardingDe = (id: string): OnboardingFlota | null => onboarding === null ? null
    : onboarding.get(id) ?? { credenciales: { total: 0, probadas: 0 }, avisosConfigurados: 0, avisoPrivacidad: { razonSocial: false, domicilio: false } };
  const demoId = tenantDemo();
  const mensualidadDe = (id: string): number | null | undefined => {
    if (suscripciones === null) return undefined;
    const s = susDe.get(id);
    if (!s || (s.estado !== 'activa' && s.estado !== 'morosa')) return null;
    return planes?.find((p) => p.clave === s.planClave)?.precioMensual ?? undefined;
  };
  const base = (r?.flotas ?? []).map((f) => ({
    id: f.id, nombre: f.nombre, viajes: f.viajes, politicaPropia: f.politicaPropia, demo: f.id === demoId || esCuentaDemo(f.nombre), creadaEn: f.creadaEn ?? null, mensualidad: mensualidadDe(f.id),
    plan: susDe.get(f.id)?.planNombre ?? planes?.find((p) => p.clave === f.plan)?.nombre ?? f.plan,
    suscripcion: suscripciones === null ? undefined : susDe.get(f.id) ?? null,
    techo: techos?.filas.find((x) => x.tenantId === f.id) ?? null,
  }));

  // ── Filtros y la flota elegida: la de `?ver=`; sin ella, en la que ya estás dentro o la primera de la lista ──
  const q = uno(sp.q).trim().slice(0, 80);
  const est = (FILTROS as readonly string[]).includes(uno(sp.est)) ? (uno(sp.est) as Filtro) : null;
  const coinciden = base.filter((f) => (est === null || grupoDe(f) === est) && (!q || `${f.nombre} ${f.plan} ${f.id}`.toLowerCase().includes(q.toLowerCase())));
  const pedida = base.find((f) => f.id === uno(sp.ver));
  const selId = (pedida ?? coinciden.find((f) => f.id === dentro) ?? coinciden[0])?.id ?? null;
  const [telefonos, facturas] = await Promise.all([
    base.length === 0 ? ({} as Awaited<ReturnType<typeof telefonosJefe>>) : leerONull('admin.flotas.sin_telefonos', telefonosJefe(base.map((f) => f.id))),
    selId === null ? null : leerONull('admin.flotas.sin_facturas', getFacturasSaas(selId, 4)),
  ]);
  const filas: Fila[] = base.map((f) => {
    const casillas = casillasDeArranque({
      id: f.id, viajes: f.viajes, politicaPropia: f.politicaPropia, telefono: telefonos === null ? undefined : telefonos[f.id] ?? null,
      telefonosLegibles: telefonos !== null, onboarding: onboardingDe(f.id),
    });
    return { ...f, casillas, arranque: resumenArranque(casillas) };
  });

  // ── Cifras: solo clientes (sin demos) ────────────────────────────────────
  const clientes = filas.filter((f) => !f.demo);
  const legible = r !== null && suscripciones !== null;
  const conArranque = clientes.filter((f) => f.arranque !== null);
  const incompletas = r === null || (clientes.length > 0 && conArranque.length === 0) ? null : conArranque.filter((f) => f.arranque!.hechas < f.arranque!.total).length;
  const pasos = conArranque[0]?.arranque?.total;
  // Las dos gráficas: altas por su fecha y mensualidades emitidas. Una lista recortada o una flota sin fecha no se dibuja a medias.
  const altas = r === null ? null : altasPorMes(clientes, meses);
  const recurrente = mensualidades === null || mensualidades.truncado ? null
    : recurrentePorMes(mensualidades.filas.filter((f) => f.tenantId !== demoId && !esCuentaDemo(f.tenantNombre)), meses);
  const sd = t('comun.sin_dato');
  const noLeido = t('comun.no_se_pudo_leer');

  const visibles = filas.filter((f) => coinciden.some((c) => c.id === f.id));
  const n = (g: Filtro) => (suscripciones === null ? null : filas.filter((f) => grupoDe(f) === g).length);
  const chip = (g: Filtro | null, nombre: string, cuantas: number | null) => ({ href: conParams(BASE, sp, { est: g, ver: null, error: null }), nombre, n: cuantas, activo: est === g });

  const sel = filas.find((f) => f.id === selId) ?? null;
  const fijos: Record<string, string> = Object.fromEntries((['est', 'next', 'meses'] as const).filter((k) => uno(sp[k])).map((k) => [k, uno(sp[k])]));
  const error = uno(sp.error);
  // Las series ya recortadas. Con menos de dos meses no hay gráfica: se dice en una línea al final, no en dos cajas vacías arriba.
  const serieIngreso = recurrente && recortarSerie(recurrente, ventana, (x) => x.monto !== 0).map((x) => ({ periodo: x.periodo, barra: x.monto }));
  const serieAltas = altas && recortarSerie(altas.serie, ventana, (x) => x.n > 0, altas.inicio).map((x) => ({ periodo: x.periodo, barra: x.n }));
  const hayGrafica = (serieIngreso?.length ?? 0) > 1 || (serieAltas?.length ?? 0) > 1;
  const sinGrafica = (serie: readonly unknown[] | null) => (serie === null ? noLeido : t('mes.vacio'));
  const ia = (f: Fila) => f.techo === null || f.techo.usadoHoyUsd === null ? null : t('flotas.ia_de', { gasto: usd(f.techo.usadoHoyUsd), techo: usd(f.techo.topeUsd) });
  const arranque = (f: Fila) => f.arranque === null ? null : t('flotas.arranque_de', { hechas: f.arranque.hechas, total: f.arranque.total });
  const cuota = (f: Fila) => f.mensualidad === undefined ? <SinDato texto={sd} /> : f.mensualidad === null ? t('flotas.sin_cobro') : mxnEntero(f.mensualidad);
  const altaDe = (f: Fila) => (f.creadaEn ? fechaCorta(hoyMx(new Date(f.creadaEn))) : <SinDato texto={sd} />);
  const actual = dentro ? filas.find((f) => f.id === dentro) ?? null : null;

  return (
    <>
      <EncabezadoPagina
        titulo={t('flotas.titulo')} sub={t('flotas.sub')}
        acciones={(
          <>
            {visibles.length > 0 ? (
              <Descarga archivo="flotas.csv" contenido={csvBo(
                [t('flotas.col_flota'), t('flotas.col_plan'), t('flotas.col_estado'), t('flotas.col_arranque'), t('flotas.col_ia')],
                visibles.map((f) => [f.nombre, f.plan, f.suscripcion === undefined ? sd : t(`sus.${f.suscripcion?.estado ?? 'ninguna'}`), arranque(f) ?? sd, f.techo?.usadoHoyUsd ?? sd]),
              )}>{t('comun.exportar_csv')}</Descarga>
            ) : null}
            <BotonCapa texto={t('flotas.planes')} titulo={t('flotas.planes')} tipo="cajon" icono="tag">
              {planes === null ? <Vacio titulo={t('flotas.planes_error')} icono="alert" /> : (
                <dl className="kv">
                  {planes.map((p) => (
                    <div key={p.clave} style={{ display: 'contents' }}>
                      <dt>{p.nombre}</dt>
                      <dd>
                        {p.precioMensual === null ? <SinDato texto={t('flotas.sin_precio')} />
                          : `${mxnEntero(p.precioMensual)}${p.precioIvaIncluido === null ? '' : ` ${t(p.precioIvaIncluido ? 'flotas.iva_incluido' : 'flotas.iva_mas')}`}`}
                        {' · '}{p.limiteViajesMes === null ? t('flotas.sin_limite') : `${numero(p.limiteViajesMes)} ${t('flotas.plan_viajes').toLowerCase()}`}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="row mt"><BotonEnlace href="/admin/costos-facturacion" icono="settings">{t('flotas.editar_planes')}</BotonEnlace></div>
            </BotonCapa>
            <BotonCapa texto={t('flotas.alta')} titulo={t('flotas.alta')} variante="p" icono="plus" ancho={620} abiertoAlInicio={uno(sp.alta) !== ''}>
              <AltaFlota accion={accionCrearFlota} planes={planes?.map((p) => ({ clave: p.clave, nombre: p.nombre })) ?? null} t={tf} />
            </BotonCapa>
          </>
        )}
      />

      {error ? <div className="card soft mb" role="alert"><div className="card-b"><Insignia tono="critico">{t(error === 'firma' ? 'flotas.error_firma' : 'flotas.error_flota')}</Insignia></div></div> : null}
      {eligiendo || actual ? (
        <div className="card soft mb">
          <div className="card-b row">
            {actual ? <><Insignia tono="dark">{t('flotas.viendo')}</Insignia><b>{actual.nombre}</b></> : <b>{t('flotas.elige')}</b>}
            <span className="muted sp">{t('flotas.elige_sub')}</span>
            {actual ? <form action={salirDeFlota}><Boton type="submit" tam="sm">{t('flotas.salir_de')}</Boton></form> : null}
          </div>
        </div>
      ) : null}

      <FilaKpi>
        <Kpi icono="building" tono="dark" etiqueta={t('flotas.activas')} valor={<CifraBo sinDato={sd} ayuda={t('flotas.activas_ayuda')} valor={legible ? clientes.filter((f) => f.suscripcion?.estado === 'activa').length : null} />}
          sub={!legible ? noLeido : clientes.length ? t('flotas.de_registradas', { n: numero(clientes.length) }) : t('flotas.sin_flotas_sub')} />
        <Kpi icono="coins" etiqueta={t('flotas.mrr')} valor={<CifraBo sinDato={sd} formato="money" valor={mrr?.totalMxn} />}
          sub={mrr === null ? noLeido : mrr.totalMxn === null ? t('flotas.mrr_sin_precio') : t('flotas.mrr_sub')} />
        <Kpi icono="list" etiqueta={t('flotas.incompleto')} valor={<CifraBo sinDato={sd} valor={incompletas} />}
          sub={incompletas === null ? noLeido : pasos ? t('flotas.incompleto_sub', { total: pasos }) : t('flotas.sin_flotas_sub')} />
        <Kpi icono="clock" etiqueta={t('flotas.en_prueba')} valor={<CifraBo sinDato={sd} valor={legible ? clientes.filter((f) => f.suscripcion?.estado === 'prueba').length : null} />}
          sub={legible ? t('flotas.en_prueba_sub') : noLeido} />
      </FilaKpi>

      <div className="toolbar mt">
        <Chips etiqueta={t('comun.filtros')} items={[
          chip(null, t('comun.todas'), r === null ? null : filas.length), chip('activa', t('flotas.chip_activas'), n('activa')), chip('prueba', t('flotas.chip_prueba'), n('prueba')),
          chip('suspendida', t('flotas.chip_suspendidas'), n('suspendida')), chip('sin', t('flotas.chip_sin'), n('sin')),
        ]} />
        <span className="sp" />
        <BuscadorBo key={est ?? 'todas'} base={BASE} params={fijos} valor={q} placeholder={t('flotas.buscar')} />
      </div>

      {r === null ? <Tarjeta variante="flush"><Vacio titulo={t('flotas.error')} sub={t('flotas.error_sub')} icono="alert"><BotonEnlace href={BASE} tam="sm" icono="refresh">{t('comun.reintentar')}</BotonEnlace></Vacio></Tarjeta> : (
        <div className="fl" data-elegida={pedida ? '' : undefined}>
          <Tarjeta variante="flush" etiqueta={t('flotas.titulo')} clase="fl-lista">
            {visibles.length === 0 ? (
              filas.length === 0 ? <Vacio titulo={t('flotas.vacio')} sub={t('flotas.vacio_sub')} icono="building" /> : <Vacio titulo={t('flotas.sin_resultados')} sub={t('flotas.sin_resultados_sub')} icono="search" />
            ) : (
              <ul>
                {visibles.map((f) => (
                  <li key={f.id} className={f.id === selId ? 'fl-fila on' : 'fl-fila'}>
                    <Link href={conParams(BASE, sp, { ver: f.id, error: null })} scroll={false} aria-current={f.id === selId ? 'true' : undefined}>
                      <span className="fl-n"><b>{f.nombre}</b>{f.demo ? <Etiqueta>{t('flotas.demo')}</Etiqueta> : null}</span>
                      <span className="fl-s"><EstadoFlota f={f} t={t} /><span>{f.plan}</span><span>{t('flotas.col_arranque')}: {arranque(f) ?? <SinDato texto={sd} />}</span></span>
                    </Link>
                    <Entrar f={f} next={next} corto t={t} />
                  </li>
                ))}
              </ul>
            )}
          </Tarjeta>

          {sel ? (
            <Tarjeta etiqueta={t('flotas.detalle_de', { nombre: sel.nombre })} clase="fl-det">
              {/* La llave reinicia la entrada al cambiar de flota. */}
              <div key={sel.id} className="fl-cuerpo">
                <div className="fl-cab">
                  <div className="sp">
                    <h2>{sel.nombre}</h2>
                    <div className="row"><EstadoFlota f={sel} t={t} />{sel.demo ? <Etiqueta>{t('flotas.demo')}</Etiqueta> : null}</div>
                  </div>
                  <BotonEnlace href={`${BASE}/${sel.id}`} icono="building" tam="sm">{t('flotas.ver_ficha')}</BotonEnlace>
                  <Entrar f={sel} next={next} t={t} />
                </div>

                <div className="fl-dos">
                  <section>
                    <h3>{t('flotas.col_arranque')}</h3>
                    {sel.arranque === null ? <SinDato texto={sd} /> : (
                      <Anillo hecho={sel.arranque.hechas} total={sel.arranque.total} lado={148} aria={t('flotas.col_arranque')}
                        sub={<b>{tv('ficha.listas', { n: numero(sel.arranque.hechas), total: numero(sel.arranque.total) })}</b>} />
                    )}
                    {sel.casillas.some((c) => c.estado !== 'ok') ? (
                      <ul className="fl-falta" aria-label={tv('flotas.falta')}>
                        {sel.casillas.filter((c) => c.estado !== 'ok').map((c) => (
                          <li key={c.clave}><span>{c.texto}</span>{c.estado === 'pendiente' ? <Link href={c.href} aria-label={`${tf('flotas_ficha.resolver')}: ${c.texto}`}>{tf('flotas_ficha.resolver')}</Link> : null}</li>
                        ))}
                      </ul>
                    ) : <p className="muted sm mt">{tv('ficha.nada_pendiente')}</p>}
                  </section>
                  <section>
                    <h3>{tv('flotas.datos')}</h3>
                    <dl className="kv">
                      <dt>{t('flotas.col_plan')}</dt><dd>{sel.plan}</dd>
                      <dt>{t('flotas.col_mensualidad')}</dt><dd>{cuota(sel)}</dd>
                      <dt>{t('flotas.col_alta')}</dt><dd>{altaDe(sel)}</dd>
                      <dt>{t('flotas.alta_fecha')}</dt><dd>{sel.suscripcion ? fechaCorta(sel.suscripcion.inicio) : <SinDato texto={sel.suscripcion === null ? t('sus.ninguna') : sd} />}</dd>
                      <dt>{t('flotas.viajes')}</dt><dd>{numero(sel.viajes)}</dd>
                      <dt>{t('flotas.col_ia')}</dt><dd>{ia(sel) ?? <SinDato texto={sd} />}</dd>
                      <dt>{t('flotas.contacto')}</dt><dd>{telefonos?.[sel.id] ?? <SinDato texto={sd} />}</dd>
                    </dl>
                    <h3 className="mt">{t('flotas.ultimas_facturas')}</h3>
                    {facturas === null ? <VacioCorto titulo={noLeido} icono="alert" /> : facturas.length === 0 ? <VacioCorto titulo={t('flotas.sin_facturas')} icono="invoice" /> : (
                      <Tabla etiqueta={t('flotas.ultimas_facturas')}
                        columnas={[{ titulo: t('flotas.col_periodo') }, { titulo: t('flotas.col_total'), num: true }, { titulo: t('comun.estado') }]}
                        filas={facturas.map((x) => ({ clave: x.id, celdas: [`${fechaCorta(x.periodoInicio)} – ${fechaCorta(x.periodoFin)}`, mxn(x.monto), insigniaDeFactura(estadoDeFactura(x, hoyMx()), t)] }))} />
                    )}
                  </section>
                </div>
                <div className="row fl-pie">
                  <BotonEnlace href={`/dashboard?tenant=${sel.id}&rol=flota_admin`} variante="g" tam="sm">{t('flotas.dueno')}</BotonEnlace>
                  <BotonEnlace href={`/dashboard?tenant=${sel.id}&rol=encargado`} variante="g" tam="sm">{t('flotas.jefe')}</BotonEnlace>
                </div>
              </div>
            </Tarjeta>
          ) : null}
        </div>
      )}

      {/* Un recorte de meses que deja sin gráfica conserva su selector: es la única forma de deshacerlo. */}
      {hayGrafica || ventana !== 12 ? <SelectorMeses base={BASE} sp={sp} activo={ventana} t={t} /> : null}
      {hayGrafica ? (
        <Rejilla cols="g21">
          <GraficaMes titulo={t('flotas.mrr')} formato={mxnEntero} idioma={idioma} t={t} nota={t('flotas.mrr_nota')} puntos={serieIngreso} />
          <GraficaMes titulo={t('flotas.nuevas')} formato={(v) => numero(v)} idioma={idioma} ancho={420} t={t} puntos={serieAltas} />
        </Rejilla>
      ) : (
        <div className="fl-meses">
          <VacioCorto titulo={t('flotas.mrr')} sub={sinGrafica(serieIngreso)} />
          <VacioCorto titulo={t('flotas.nuevas')} sub={sinGrafica(serieAltas)} />
        </div>
      )}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('flotas.titulo') };
}
