import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { logger } from '@/lib/logger';
import {
  FILAS_BITACORA, leerPaginaAccesos, leerPaginaBitacora, normalizarFiltroBitacora, opcionesBitacora,
  type FiltroBitacora, type PaginaAccesos, type PaginaBitacora,
} from '@/lib/admin/bitacora';
import { fechaHoraMx, hoyMx, numero } from '@/lib/formato';
import { Chips, EncabezadoPagina, Insignia, Tabla, Tarjeta, Vacio, BotonEnlace } from '@/app/ui-proto/piezas';
import { leerONull } from '@/lib/observability/leer_o_null';
import { ahoraMs } from '@/lib/saludo';
import { FiltrosBo } from '../bo/filtros-bo';
import { PieBo } from '../bo/pie-bo';
import { conParams, PestanasBo } from '../bo/piezas-bo';
import { quienDe } from './quien';
import { etiquetaAccion, etiquetaEntidad, rotuloTipoAcceso } from './etiquetas';
import '../bo/bo.css';

import { getT } from '@/lib/i18n/servidor';
export const dynamic = 'force-dynamic';

type SP = { accion?: string; persona?: string; flota?: string; desde?: string; hasta?: string; p?: string; vista?: string };

/**
 * BITÁCORA — qué se hizo en la consola, por quién y en qué flota. SOLO LECTURA: filtros por acción, persona, flota y fechas, con
 * páginas y total real. Une `bitacora_auditoria` con los accesos del superadmin (`superadmin_acceso`) cuando esa tabla ya tiene filas.
 *
 * Sin datos personales en pantalla: no se muestra el detalle de cada acción (puede traer referencias a terceros), ni correos, ni
 * identificadores. Una lectura caída se dice («no es que nadie haya tocado nada»): una bitácora vacía sobre una base caída
 * afirmaría justo lo contrario de lo que existe para demostrar.
 */
export default async function BitacoraPage({ searchParams }: { searchParams: Promise<SP> }) {
  const { t } = await getT('admin_inicio');
  const { t: ts, idioma } = await getT('admin_sistema');
  const { t: tb } = await getT('admin_bo');
  await requireSuperadmin();
  const sp = await searchParams;
  const filtro: FiltroBitacora = normalizarFiltroBitacora({ accion: sp.accion, actorId: sp.persona, tenantId: sp.flota, desde: sp.desde, hasta: sp.hasta });
  const pagina = Math.max(1, Number.parseInt(sp.p ?? '1', 10) || 1);
  const alReves = filtro.desde !== undefined && filtro.hasta !== undefined && filtro.desde > filtro.hasta;
  const nFiltros = Object.keys(filtro).length;

  // Los accesos del superadmin: la pestaña solo existe si la tabla ya tiene filas (una tabla vacía no es una vista).
  const sondeoAccesos: PaginaAccesos | null = await leerPaginaAccesos({}, 1, 1).catch((e: unknown) => {
    logger.error('admin.bitacora.accesos_sondeo', { err: e instanceof Error ? e.message : String(e) });
    return null;
  });
  const hayAccesos = (sondeoAccesos?.total ?? 0) > 0;
  const vista: 'acciones' | 'accesos' = sp.vista === 'accesos' && hayAccesos ? 'accesos' : 'acciones';

  const opciones = await opcionesBitacora();

  let lectura: PaginaBitacora | null = null;
  let accesos: PaginaAccesos | null = null;
  if (!alReves) {
    try {
      if (vista === 'acciones') lectura = await leerPaginaBitacora(filtro, pagina);
      else accesos = await leerPaginaAccesos(filtro, pagina);
    } catch (e) {
      logger.error('admin.bitacora', { err: e instanceof Error ? e.message : String(e) });
    }
  }

  const params = { accion: filtro.accion, persona: filtro.actorId, flota: filtro.tenantId, desde: filtro.desde, hasta: filtro.hasta, vista: vista === 'accesos' ? 'accesos' : undefined };
  const opcionesFlota = opciones.flotas === null ? null : [
    { valor: '', rotulo: t('bitacora.todas_las_flotas') }, { valor: 'plataforma', rotulo: t('bitacora.plataforma_sin_flota') },
    ...opciones.flotas.map((f) => ({ valor: f.id, rotulo: f.nombre })),
  ];
  const opcionesPersona = opciones.personas === null ? null : [
    { valor: '', rotulo: t('bitacora.cualquier_persona') }, ...opciones.personas.map((u) => ({ valor: u.id, rotulo: u.nombre })),
  ];
  const lecturaActual = vista === 'acciones' ? lectura : accesos;
  // Lo de HOY (día de México) sale de su propia cuenta, sin filtros: la frase no depende de lo que se esté filtrando.
  const hoy = alReves ? null : await leerONull('admin.bitacora.hoy', () => leerPaginaBitacora({ desde: hoyMx(new Date(ahoraMs())) }, 1, 1));

  const falta = opciones.flotas === null && opciones.personas === null ? t('bitacora.la_lista_de_flotas') : opciones.flotas === null ? t('bitacora.la_lista_de_flotas_2') : opciones.personas === null ? t('bitacora.la_lista_de_personas') : null;

  return (
    <>
      <EncabezadoPagina
        titulo={t('bitacora.bitacora')}
        sub={hoy === null ? t('bitacora.lo_que_se_hizo') : ts('f4f.bitacora_frase_hoy', { n: numero(hoy.total, idioma) })}
      />
      <PestanasBo grupo="salud" activa="/admin/bitacora" t={tb} />
      {hayAccesos ? (
        <div className="mb">
          <Chips
            etiqueta={t('bitacora.que_registro_ver')}
            items={[
              { href: conParams('/admin/bitacora', params, { vista: null, p: null }), nombre: ts('bitacora.panel_acciones'), activo: vista === 'acciones' },
              { href: conParams('/admin/bitacora', params, { vista: 'accesos', p: null }), nombre: t('bitacora.accesos_del_equipo'), activo: vista === 'accesos' },
            ]}
          />
        </div>
      ) : null}
      <FiltrosBo
        base="/admin/bitacora" etiqueta={t('bitacora.filtrar_la_bitacora')} ocultos={vista === 'accesos' ? { vista: 'accesos' } : {}}
        campos={[
          ...(vista === 'acciones' ? [{ nombre: 'accion', etiqueta: t('bitacora.accion'), valor: filtro.accion ?? '', placeholder: t('bitacora.accion_flota_usuario') }] : []),
          { nombre: 'desde', etiqueta: t('bitacora.desde'), valor: filtro.desde ?? '', tipo: 'date' },
          { nombre: 'hasta', etiqueta: t('bitacora.hasta'), valor: filtro.hasta ?? '', tipo: 'date' },
        ]}
        selectores={[
          ...(opcionesFlota ? [{ nombre: 'flota', etiqueta: t('bitacora.flota'), valor: filtro.tenantId ?? '', opciones: opcionesFlota }] : []),
          ...(opcionesPersona ? [{ nombre: 'persona', etiqueta: t('bitacora.persona'), valor: filtro.actorId ?? '', opciones: opcionesPersona }] : []),
        ]}
      >
        {nFiltros > 0 ? <BotonEnlace href={vista === 'accesos' ? '/admin/bitacora?vista=accesos' : '/admin/bitacora'} variante="g" tam="sm">{tb('comun.quitar_filtros')}</BotonEnlace> : null}
      </FiltrosBo>
      {falta ? <p className="muted sm mb" role="status">{t('bitacora.no_se_pudo_leer')} {falta}{t('bitacora.ese_filtro_no_esta')}</p> : null}

      <Tarjeta variante="flush" etiqueta={vista === 'acciones' ? ts('bitacora.panel_acciones') : ts('bitacora.panel_accesos')}>
        {alReves ? (
          <Vacio titulo={t('bitacora.el_rango_esta_al')} sub={t('bitacora.la_fecha_desde_es')} icono="cal" />
        ) : lecturaActual === null ? (
          <Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('bitacora.no_se_pudo_leer_2')} icono="alert" />
        ) : vista === 'acciones' && lectura ? (
          <>
            <Tabla
              etiqueta={t('bitacora.acciones_registradas')}
              columnas={[
                { titulo: t('bitacora.cuando'), movil: 'c' }, { titulo: t('bitacora.que_se_hizo'), movil: 'a' }, { titulo: t('bitacora.quien') },
                { titulo: t('bitacora.flota'), movil: 'd' }, { titulo: t('bitacora.sobre_que') }, { titulo: ts('bitacora.col_registro'), num: true, movil: 'b' },
              ]}
              vacio={nFiltros > 0
                ? { titulo: t('bitacora.ninguna_entrada_con_ese'), sub: t('bitacora.quita_un_filtro_o'), icono: 'filter' }
                : { titulo: t('bitacora.la_bitacora_esta_vacia'), sub: t('bitacora.aun_no_se_ha'), icono: 'book' }}
              filas={lectura.filas.map((e) => ({
                clave: String(e.id),
                celdas: [
                  fechaHoraMx(e.ocurrioEn, idioma), <b key="q">{etiquetaAccion(e.accion, ts)}</b>, quienDe(e.actor),
                  e.tenantNombre ?? (e.tenantId === null ? ts('bitacora_etiquetas.plataforma') : '—'), etiquetaEntidad(e.entidad, ts), `#${e.id}`,
                ],
              }))}
            />
            <PieBo base="/admin/bitacora" params={params} pagina={lectura.pagina} paginas={lectura.paginas} total={lectura.total} tamano={FILAS_BITACORA} t={tb} />
          </>
        ) : accesos && !accesos.existe ? (
          <Vacio titulo={t('bitacora.este_registro_todavia_no')} sub={t('bitacora.los_accesos_del_equipo')} icono="book" />
        ) : accesos ? (
          <>
            <Tabla
              etiqueta={t('bitacora.accesos_del_equipo')}
              columnas={[{ titulo: t('bitacora.cuando') }, { titulo: t('bitacora.quien') }, { titulo: t('bitacora.que_hizo') }, { titulo: t('bitacora.flota') }, { titulo: t('bitacora.pantalla') }]}
              vacio={{ titulo: t('bitacora.ningun_acceso_con_ese'), sub: t('bitacora.quita_un_filtro_o'), icono: 'filter' }}
              filas={accesos.filas.map((a) => ({
                clave: String(a.id),
                celdas: [
                  fechaHoraMx(a.creadoEn, idioma), <b key="q">{quienDe(a.actor)}</b>,
                  <Insignia key="t" tono={a.tipo === 'descarga' ? 'alerta' : 'gris'}>{rotuloTipoAcceso(ts)[a.tipo]}</Insignia>, a.tenantNombre ?? '—', a.ruta,
                ],
              }))}
            />
            <PieBo base="/admin/bitacora" params={params} pagina={accesos.pagina} paginas={accesos.paginas} total={accesos.total} tamano={FILAS_BITACORA} t={tb} />
          </>
        ) : null}
      </Tarjeta>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_inicio');
  return { title: t('bitacora.bitacora') };
}
