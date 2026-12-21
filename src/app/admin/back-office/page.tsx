import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { numero } from '@/lib/formato';
import { getT, idiomaActual } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { AREAS, leerTablero, type Tablero } from '@/lib/backoffice/tablero';
import { OBJETIVO_DIAS_CIERRE } from '@/lib/backoffice/reporte';
import { etiquetaMes } from '@/lib/backoffice/periodo';
import type { Lectura } from '@/lib/backoffice/lectura';
import { Aviso, BotonEnlace } from '@/app/ui-v2/componentes';
import type { PropsCifra } from '@/app/ui-v2/graficas';
import { EsqueletoPanelCifras } from '@/app/ui-v2/esqueletos';
import { uniformes } from '../cifras-uniformes';
import { observadas } from '../sello-observado';
import { RejillaAreas, TarjetaAutomatizacion } from './tarjetas-tablero';
import '../dinero.css';
import '../resumen.css';
import './tablero.css';

export const dynamic = 'force-dynamic';

type Tr = TrDe<'admin_backoffice'>;

/** Una fuente que no se pudo leer: «No disponible. No es cero.» si la tabla aún no existe, «no se pudo leer» (con Reintentar) si falló. */
function sinLeer(etiqueta: string, l: Lectura<unknown>, t: Tr): PropsCifra {
  return l.estado === 'no_disponible'
    ? { etiqueta, valor: null, estado: 'vacio', mensaje: t('bo.no_disponible') }
    : { etiqueta, valor: null, estado: 'error', mensaje: t('portada.no_se_pudo_leer'), reintentar: true };
}

const estadoCierre = (e: 'abierto' | 'listo' | 'cerrado' | null, t: Tr): string => (e === null ? t('portada.v_sin_borrador')
  : e === 'abierto' ? t('cierre.estado_abierto') : e === 'listo' ? t('cierre.estado_listo') : t('cierre.estado_cerrado'));

/**
 * Fase 4f: las cuatro cifras PROPIAS del tablero (estado de las áreas, el cierre y el DSO). Lo cobrado, lo por cobrar, el gasto, las
 * comisiones, los contratos y las obligaciones viven en su pantalla y aquí no se repiten. Cada una cae por su lado.
 */
function cifrasDelTablero(tab: Tablero, t: Tr, idioma: 'es' | 'en'): PropsCifra[] {
  const operativas = AREAS.filter((id) => tab.estados[id] === 'operativa').length;
  const bloqueadas = AREAS.filter((id) => tab.estados[id] === 'bloqueada_entidad').length;
  const sinLeerN = AREAS.filter((id) => tab.estados[id] === 'no_disponible' || tab.estados[id] === 'error').length;
  const areas: PropsCifra = {
    etiqueta: t('din4f.tb_c_areas'), valor: t('portada.n_de_m', { n: numero(operativas), m: numero(AREAS.length) }),
    nota: t('din4f.tb_c_areas_nota', { b: numero(bloqueadas), s: numero(sinLeerN) }), tono: sinLeerN > 0 ? 'warn' : undefined,
  };

  const c = tab.cierres;
  const porCerrar: PropsCifra = c.estado !== 'ok'
    ? sinLeer(t('portada.p_por_cerrar'), c, t)
    : { etiqueta: t('portada.p_por_cerrar'), valor: etiquetaMes(c.dato.mesPorCerrar.periodo, idioma), nota: estadoCierre(c.dato.mesPorCerrar.estado, t), tono: c.dato.mesPorCerrar.estado === 'cerrado' ? 'ok' : undefined };

  const ultimo = c.estado === 'ok' ? c.dato.ultimoCerrado : null;
  const dias: PropsCifra = c.estado !== 'ok'
    ? sinLeer(t('portada.m_dias_cierre'), c, t)
    : ultimo === null || ultimo.dias === null
      ? { etiqueta: t('portada.m_dias_cierre'), valor: null, estado: 'vacio', mensaje: ultimo === null ? t('portada.m_sin_cierre') : t('bo.no_disponible'), nota: t('portada.m_dias_nota_sin') }
      : { etiqueta: t('portada.m_dias_cierre'), valor: t('portada.m_dias_habiles', { n: numero(ultimo.dias) }), nota: t('portada.m_dias_nota', { objetivo: numero(OBJETIVO_DIAS_CIERRE) }), tono: ultimo.dias > OBJETIVO_DIAS_CIERRE ? 'warn' : 'ok' };

  const f = tab.facturacion;
  const dso: PropsCifra = f.estado !== 'ok'
    ? sinLeer(t('portada.m_dso'), f, t)
    : f.dato.porCobrarCent === null
      ? { etiqueta: t('portada.m_dso'), valor: null, estado: 'error', mensaje: t('portada.lista_recortada'), reintentar: true }
      : f.dato.dsoDias === null
        ? { etiqueta: t('portada.m_dso'), valor: null, estado: 'vacio', mensaje: t('portada.m_dso_sin_cobros'), nota: t('portada.m_dso_nota_sin') }
        : { etiqueta: t('portada.m_dso'), valor: t('din4f.tb_dso', { dias: numero(f.dato.dsoDias) }), nota: t('portada.m_dso_nota', { n: numero(f.dato.nParaDso) }) };

  return [areas, porCerrar, dias, dso];
}

export default async function BackOfficePage() {
  const { t } = await getT('admin_backoffice');
  // La puerta de la PÁGINA, no solo la del layout: lo que se lee aquí cruza todas las flotas con service role.
  await requireSuperadmin();
  const idioma = (await idiomaActual()) === 'en' ? 'en' : 'es';
  const tab = await leerTablero();

  const cifras = observadas(uniformes(cifrasDelTablero(tab, t, idioma)), t('comun.observado'));

  // La frase de hoy: cuántas áreas corren y en qué va el cierre del mes anterior.
  const operativas = AREAS.filter((id) => tab.estados[id] === 'operativa').length;
  const apoyo = tab.cierres.estado === 'ok'
    ? t('din4f.tb_frase', { n: operativas, m: AREAS.length, mes: etiquetaMes(tab.cierres.dato.mesPorCerrar.periodo, idioma), estado: estadoCierre(tab.cierres.dato.mesPorCerrar.estado, t).toLowerCase() })
    : t('din4f.tb_frase_areas', { n: operativas, m: AREAS.length });

  // Avisos: UNO solo, fijo, el candado de la entidad. Mientras no haya RFC propio, nada fiscal se evalúa ni se rellena.
  const aviso = tab.candado === 'sin_rfc'
    ? (
      <Aviso tono="info" titulo={t('comun.candado_titulo')} acciones={<BotonEnlace tamano="sm" variante="secondary" href="/admin/back-office/entidad">{t('comun.candado_cta')}</BotonEnlace>}>
        {t('comun.candado_texto')}
      </Aviso>
    )
    : tab.candado === 'desconocido'
      ? <Aviso tono="warn" titulo={t('comun.entidad_ilegible_titulo')}>{t('comun.entidad_ilegible_texto')}</Aviso>
      : null;

  // El dinero del mes no se repite aquí: una sola línea lleva a donde vive.
  const acciones = (
    <>
      <BotonEnlace tamano="sm" variante="secondary" href="/admin/cobranza">{t('din4f.tb_ir_facturacion')}</BotonEnlace>
      <BotonEnlace tamano="sm" variante="secondary" href="/admin/back-office/gastos">{t('din4f.tb_ir_gastos')}</BotonEnlace>
      <BotonEnlace tamano="sm" variante="secondary" href="/admin/back-office/comisiones">{t('din4f.tb_ir_comisiones')}</BotonEnlace>
    </>
  );

  return (
    <EsqueletoPanelCifras
      titulo={t('pul9.h_tablero')} apoyo={apoyo} acciones={acciones}
      etiquetaCifras={t('din4f.tb_cifras')} cifras={cifras} avisos={aviso}
    >
      <div className="adm-pila">
        <RejillaAreas tab={tab} t={t} />
        <TarjetaAutomatizacion t={t} idioma={idioma} />
      </div>
    </EsqueletoPanelCifras>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_backoffice');
  return { title: `${t('pul9.h_tablero')} · ${t('bo.nombre')}` };
}
