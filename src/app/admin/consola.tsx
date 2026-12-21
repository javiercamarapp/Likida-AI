import { Suspense } from 'react';
import { EsqCifrasV2, EsqTarjetaV2, StatusChip, Tarjeta, TablaBase, Aviso, BotonEnlace, EsqTablaV2, type ColumnaBase } from '@/app/ui-v2/componentes';
import { Columnas, TiraCifras, type PropsCifra } from '@/app/ui-v2/graficas';
import { uniformes } from './cifras-uniformes';
import { NotaVacia } from './nota-vacia';
import { EsqueletoPortada } from '@/app/ui-v2/esqueletos';
import { tenantDemo } from '@/lib/auth/tenant-demo';
import { saludoTr } from '@/lib/i18n/operacion_tr';
import { fechaCorta, numero, usd } from '@/lib/formato';
import { BloqueCaja, BloqueCalidad, BloqueSemaforo, BloqueTuTurno } from './resumen-mando';
import { conteosPlataforma, costoIaMes, mrr as leerMrr, panorama, resumenNegocio, VENTANA_FACTURAS_DIAS } from './resumen-lecturas';
import type { ResumenNegocio } from '@/lib/admin/negocio';
import type { TrDe } from '@/lib/i18n/tr_tipos';

import { getT, idiomaActual } from '@/lib/i18n/servidor';
import { totalEscalacionesLegible } from '@/lib/admin/escalaciones';
import { fraseConsola } from './consola-frase';
import { celdaCsvSegura } from '@/lib/csv_seguro';
import { cifrasLiquidaciones } from './liquidaciones-norte';
/**
 * Inicio de /admin (rediseño estilo Skipper, fase 2). Orden de lectura: la frase del día (flotas y bandeja) · cuatro cifras · lo que
 * espera decisión y las facturas por día, con el dinero al lado · el estado de los agentes (con el semáforo) · las flotas con sus
 * paneles. Cada bloque lee lo suyo dentro de su propio <Suspense>: no «se cae entera» si una lectura falla.
 *
 * VIVE EN SU PROPIO ARCHIVO, EXPORTADO, y no dentro de `page.tsx`, por la misma razón que los inicios de /dashboard: un preview
 * headless sin sesión monta el componente REAL. El gateo (`requireSuperadmin`) queda en `page.tsx`.
 *
 * Las cifras cruzan TODAS las flotas (`lib/admin/negocio.ts`, la única función con ese permiso). La ventana de «Facturas por día» es
 * fija (30 días, y el rótulo lo dice).
 */
export async function ConsolaAdmin({ nombre }: { nombre: string | null }) {
  const [{ t }, tr, idioma, r, pan] = await Promise.all([getT('admin_inicio'), getT('operacion'), idiomaActual(), resumenNegocio(), panorama()]);
  // Rediseño estilo Skipper (fase 2): la primera línea es la frase del día con cifras reales (flotas con cuenta y lo que espera en la
  // bandeja, sumado solo por las fuentes que sí se leyeron). Las dos lecturas están en caché: los bloques de abajo no vuelven a pedirlas.
  const titular = fraseConsola({ flotas: r ? r.tenants : null, pendientes: pan.bandeja ? totalEscalacionesLegible(pan.bandeja) : null }, idioma, t);
  return (
    <EsqueletoPortada
      clase="rv-inicio"
      area={t('consola.eyebrow')}
      titulo={t('consola.resumen')}
      apoyo={`${saludoTr(tr)}, ${nombre ?? 'Javier'}.`}
      titular={titular}
      acciones={(
        <>
          <Suspense fallback={null}><AccionExportarFlotas /></Suspense>
          <BotonEnlace variante="primary" href="/admin/copiloto">{t('consola.copiloto')}</BotonEnlace>
        </>
      )}
    >
      {/* Cuatro cifras reales: el número norte (MRR y liquidaciones sin humano), las flotas y el gasto de IA del mes. */}
      <Suspense fallback={<EsqCifrasV2 n={4} />}><BloqueNorte /></Suspense>

      {/* Lo que espera decisión y lo reciente (facturas por día) a la izquierda; el dinero a la derecha. */}
      <div className="adm-res-cols">
        <div className="adm-res-col">
          <Suspense fallback={<EsqTarjetaV2 alto={240} />}><BloqueTuTurno /></Suspense>
          <Suspense fallback={<EsqTarjetaV2 alto={240} />}><BloqueFacturas /></Suspense>
        </div>
        <div className="adm-res-col">
          <Suspense fallback={<EsqTarjetaV2 alto={240} />}><BloqueCaja /></Suspense>
        </div>
      </div>

      {/* El estado de los agentes, con el semáforo de salud dentro. */}
      <Suspense fallback={<EsqTablaV2 />}><BloqueCalidad semaforo={<Suspense fallback={null}><BloqueSemaforo /></Suspense>} /></Suspense>

      <Suspense fallback={<EsqTablaV2 />}><BloqueFlotas /></Suspense>
    </EsqueletoPortada>
  );
}

const ERROR_CIFRA = { estado: 'error' as const, reintentar: true };

/** El número norte: MRR contra la meta, % sin humano, flotas y gasto de IA del mes. Los viajes y las facturas viven en sus pantallas. */
async function BloqueNorte() {
  const { t } = await getT('admin_inicio');
  const [r, conteos, mrr, pan, mes] = await Promise.all([resumenNegocio(), conteosPlataforma(), leerMrr(), panorama(), costoIaMes()]);

  // "Solo el demo" es una afirmación verificable: se comprueba contra el id real del tenant demo, no se asume que el único tenant
  // que hay siempre es el demo. (`tenants_reales.test.ts` evalúa la expresión de la etiqueta con 0.)
  const esSoloDemo = r !== null && r.tenants === 1 && r.flotas[0]?.id === tenantDemo();

  // Métrica norte: numerador y denominador de lecturas que ya se pagaron. NO afirma «nunca la tocó un humano»: un re-cuadre
  // reescribe el estatus sin dejar rastro; por eso el rótulo dice «hoy» y la nota dice de dónde sale.
  // C08: incluye las liquidaciones externas (desgloses del TMS); sus retenidas cuentan como «en revisión».
  const { total: liqTotal, enRevision: liqEnRevision, sinHumano: liqSinHumano } = cifrasLiquidaciones(conteos, pan.bandeja ? pan.bandeja.conteos.liquidacionesRevisar : null);

  const cifras: PropsCifra[] = [
    mrr === null
      ? { etiqueta: 'MRR', valor: null, ...ERROR_CIFRA }
      : mrr.totalMxn === null
        ? { etiqueta: t('consola.mrr_meta_1_000'), valor: null, estado: 'vacio', mensaje: t('consola.algun_plan_activo_no') }
        : { etiqueta: t('consola.mrr_meta_1_000'), valor: mrr.totalMxn, formato: 'mxn', nota: t('consola.de_la_meta', { totalMxn: numero((mrr.totalMxn / 1_000_000) * 100) }), href: '/admin/costos-facturacion' },
    liqTotal === null || liqEnRevision === null
      ? { etiqueta: t('consola.liquidaciones_sin_humano_hoy'), valor: null, estado: 'error', mensaje: t('consola.no_se_pudo_medir'), reintentar: true }
      : liqTotal === 0
        ? { etiqueta: t('consola.liquidaciones_sin_humano_hoy'), valor: null, estado: 'vacio', mensaje: t('consola.aun_no_hay_liquidaciones') }
        : {
          etiqueta: t('consola.liquidaciones_sin_humano_hoy'), valor: (liqSinHumano! / liqTotal) * 100, formato: 'porcentaje',
          nota: t('consola.de_fuera_de_la', { liqSinHumano: numero(liqSinHumano!), liqTotal: numero(liqTotal) }),
          segmentos: [{ etiqueta: t('consola.seg_sin_humano'), valor: liqSinHumano }, { etiqueta: t('consola.seg_en_revision'), valor: liqEnRevision }],
        },
    r === null
      ? { etiqueta: t('consola.flotas'), valor: null, ...ERROR_CIFRA }
      : { etiqueta: r.tenants === 0 ? t('consola.flotas_ninguna_dada_de') : esSoloDemo ? t('consola.flota_solo_el_demo') : t('consola.flotas'), valor: r.tenants, formato: 'entero', nota: t('consola.flotas_nota'), href: '/admin/flotas' },
    mes === null
      ? { etiqueta: t('consola.gasto_ia_mes'), valor: null, ...ERROR_CIFRA }
      : { etiqueta: t('consola.gasto_ia_mes_de', { etiquetaMes: mes.etiquetaMes }), valor: mes.mesUsd, formato: 'usd', href: '/admin/consumo', serie: r ? r.porDia.map((d) => d.costoUsd) : undefined },
  ];
  return (
    <>
      {/* ADM-5 (auditoría 24): `esSoloDemo`, no `r.tenants <= 1`: con el PRIMER cliente real seguía afirmando «solo el demo». */}
      {esSoloDemo && (
        <Aviso tono="info">{t('consola.cifras_reales_no_de')}</Aviso>
      )}
      <TiraCifras items={uniformes(cifras)} etiqueta={t('consola.numero_norte')} entra="seccion" />
    </>
  );
}

/** Lo reciente: facturas procesadas por día (ventana fija de 30 días, y el rótulo lo dice), con el total histórico al pie. */
async function BloqueFacturas() {
  const { t } = await getT('admin_inicio');
  const r = await resumenNegocio();
  const titulo = t('consola.facturas_procesadas_por_dia', { VENTANA_FACTURAS_DIAS });
  if (r === null) return <Tarjeta titulo={titulo} estado="error" reintentar />;
  const facturas = r.facturasPorDia.map((d) => ({ etiqueta: fechaCorta(d.dia), valor: d.n }));
  return (
    <Tarjeta titulo={titulo} elevar entra="tarjeta">
      {r.facturasPorDia.some((d) => d.n > 0)
        ? <Columnas datos={facturas} etiqueta={t('consola.facturas_procesadas_por_dia_2')} formato="numero" matiz={1} />
        : <NotaVacia titulo={t('consola.sin_facturas_en_el')}>{t('consola.cada_comprobante_que_pasa')}</NotaVacia>}
      <p className="adm-res-pie">{t('consola.facturas_total_pie', { n: numero(r.facturasTotal) })}</p>
    </Tarjeta>
  );
}

type FilaFlota = ResumenNegocio['flotas'][number];

const columnasFlotas = (t: TrDe<'admin_inicio'>): ColumnaBase<FilaFlota>[] => [
  { id: 'flota', titulo: t('consola.flota'), principal: true, celda: (f) => f.nombre },
  { id: 'plan', titulo: t('consola.plan'), celda: (f) => <>{f.plan}</> },
  { id: 'viajes', titulo: t('consola.viajes'), alinear: 'der', celda: (f) => numero(f.viajes) },
  { id: 'costo', titulo: t('consola.costo_de_ia_historico'), alinear: 'der', celda: (f) => usd(f.costoIaUsd) },
  {
    id: 'paneles', titulo: t('consola.paneles'),
    // Los TRES paneles del cliente, con la sesión del superadmin (`?tenant=`). El dueño LLEVA `?rol=flota_admin`: sin él el superadmin
    // no entra al chat de perfil (dashboard/page.tsx solo redirige a onboarding si el rol efectivo es flota_admin).
    celda: (f) => (
      <span className="adm-res-paneles">
        <BotonEnlace tamano="sm" variante="ghost" href={`/dashboard?tenant=${f.id}&rol=flota_admin`} target="_blank">{t('consola.dueno')}</BotonEnlace>
        <BotonEnlace tamano="sm" variante="ghost" href={`/dashboard?tenant=${f.id}&rol=encargado`} target="_blank">{t('consola.jefe_de_flota')}</BotonEnlace>
        <BotonEnlace tamano="sm" variante="ghost" href={`/dashboard/contador?tenant=${f.id}&rol=contador`} target="_blank">{t('consola.contador')}</BotonEnlace>
      </span>
    ),
  },
];

/** CSV de la tabla de flotas tal como se ve (nada que la pantalla no muestre). Una celda que empieza con = + - @ se neutraliza para que una hoja de cálculo no la lea como fórmula. */
function csvFlotas(filas: ReadonlyArray<FilaFlota>, t: TrDe<'admin_inicio'>): string {
  const celda = (v: string | number) => celdaCsvSegura(v);
  return [
    [t('consola.flota'), t('consola.plan'), t('consola.viajes'), t('consola.costo_de_ia_historico')].map(celda).join(','),
    ...filas.map((f) => [f.nombre, f.plan, f.viajes, f.costoIaUsd].map(celda).join(',')),
  ].join('\n');
}

/** «Exportar CSV» vive en la cabecera (Rovaq: Copiloto + Exportar CSV), junto a la acción primaria; lee la misma lectura cacheada de la tabla. */
async function AccionExportarFlotas() {
  const { t } = await getT('admin_inicio');
  const r = await resumenNegocio();
  if (!r || r.flotas.length === 0) return null;
  return <BotonEnlace variante="secondary" download="flotas.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(`\uFEFF${csvFlotas(r.flotas, t)}`)}`}>{t('a1r4.exportar_csv')}</BotonEnlace>;
}

async function BloqueFlotas() {
  const { t } = await getT('admin_inicio');
  const r = await resumenNegocio();
  return (
    <section id="flotas" aria-label={t('consola.flotas')}>
      <Tarjeta titulo={t('consola.flotas')} elevar entra="tarjeta" acciones={(
        <>
          <BotonEnlace tamano="sm" variante="ghost" href="/admin/flotas">{t('consola.ir_a_clientes')}</BotonEnlace>
        </>
      )}>
        <TablaBase
          etiqueta={t('consola.flotas_con_plan_viajes')}
          columnas={columnasFlotas(t)}
          filas={r ? r.flotas : []}
          idFila={(f) => f.id}
          estado={r === null ? 'error' : 'ok'}
          mensajeError={t('resumen_mando.no_disponible_ahora_no')}
          vacio={{ titulo: t('consola.sin_flotas_dadas_de'), texto: t('consola.aparecen_aqui_cuando_se'), accion: <BotonEnlace tamano="sm" variante="secondary" href="/admin/flotas">{t('consola.ir_a_clientes')}</BotonEnlace> }}
          tarjetaMovil
        />
        <StatusChip tono="muted">{t('consola.plan_uso_contra_limite')}</StatusChip>
      </Tarjeta>
    </section>
  );
}
