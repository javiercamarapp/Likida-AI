import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { fechaMx, hoyMx, mxn } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { BotonCapa } from '../../bo/capas-bo';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { CifraBo } from '../../bo/cifra-bo';
import { CampoFecha, CampoSelect, CampoTextarea, CampoTexto, FormaConAviso } from '../../bo/formas-compat';
import { PestanasBo } from '../../bo/piezas-bo';
import { leerGastos, proveedoresSinGastoReciente } from '@/lib/backoffice/gastos';
import { listarProveedores, sugeridosFaltantes, type Proveedor } from '@/lib/backoffice/proveedores';
import { periodoMesActualMx, sumarMeses } from '@/lib/backoffice/utiles-c';
import { accionCrearProveedor } from '../gastos/acciones';
import { FormaProveedor, FormaProveedorSugerido } from '../gastos/forma-gasto';
import { listarContratos } from '@/lib/backoffice/contratos';
import { ESQUEMAS_CONTRATISTA, estadoCfdiHonorarios, hallazgosContratista, listarContratistas, type Contratista, type EstadoCfdiHonorarios } from '@/lib/backoffice/contratistas';
import { MESES_CAJA_REQUERIDOS, puedeAbrirPuestoFijo, UMBRAL_NETO_MENSUAL_MXN } from '@/lib/backoffice/caja-minima';
import { accionCrearContratista, accionDesactivarContratista } from './acciones';
import '../../bo/bo.css';
import { ConLogo } from '@/app/ui-proto/logo-marca';

export const dynamic = 'force-dynamic';

type T = TrDe<'admin_backoffice'>;
const TONO_CFDI: Record<EstadoCfdiHonorarios, TonoInsignia> = { vigente: 'ok', vencido: 'critico', ausente: 'alerta', no_aplica: 'gris' };
const rotuloCfdi = (e: EstadoCfdiHonorarios, t: T): string => ({
  vigente: t('contratistas.cfdi_vigente'), vencido: t('contratistas.cfdi_vencido'), ausente: t('contratistas.cfdi_ausente'), no_aplica: t('contratistas.cfdi_no_aplica'),
})[e];

const rotuloCategoria = (c: Proveedor['categoria'], t: T): string => ({
  infraestructura: t('gastos.cat_infraestructura'), ia_modelos: t('gastos.cat_ia_modelos'), correo_observabilidad: t('gastos.cat_correo_observabilidad'),
  legal_firma: t('gastos.cat_legal_firma'), whatsapp: t('gastos.cat_whatsapp'), otro: t('gastos.cat_otro'),
})[c];
const rotuloCadencia = (c: Proveedor['cadencia'], t: T): string => ({
  mensual: t('proveedores.cad_mensual'), anual: t('proveedores.cad_anual'), por_uso: t('proveedores.cad_por_uso'),
})[c];

export default async function ContratistasPage() {
  const { t, idioma } = await getT('admin_backoffice');
  const { t: tb } = await getT('admin_bo');
  await requireSuperadmin();
  const actual = periodoMesActualMx(hoyMx());
  const [lista, contratos, proveedores, gastos] = await Promise.all([
    listarContratistas(), listarContratos(), listarProveedores(), leerGastos({ desdePeriodo: sumarMeses(actual, -2), hastaPeriodo: actual }),
  ]);
  const sinGasto = gastos.estado === 'ok' && proveedores.estado === 'ok' ? proveedoresSinGastoReciente(proveedores.dato, gastos.dato, actual, 2) : [];
  const sugeridos = proveedores.estado === 'ok' ? sugeridosFaltantes(proveedores.dato) : [];

  const todos: Contratista[] = lista.estado === 'ok' ? lista.dato : [];
  const activos = todos.filter((c) => c.activo);
  const conHallazgo = activos.filter((c) => hallazgosContratista(c).length > 0);
  const aComision = activos.filter((c) => c.esquema === 'comision');
  const comisionSinCfdi = aComision.filter((c) => estadoCfdiHonorarios(c) !== 'vigente');

  // Candado de caja: hoy el neto mensual, la caja y el costo del puesto NO se miden en el sistema (insumos null): permitido=false con «falta».
  const caja = puedeAbrirPuestoFijo({ netoMensualMxn: null, cajaMxn: null, costoPuestoMxn: null });

  const leida = lista.estado === 'ok';
  const noLeida = lista.estado === 'error' ? t('contratistas.no_se_pudo_leer') : t('bo.no_disponible');
  const kpi = (icono: NombreIcono, etiqueta: string, n: number, sub: string) => <Kpi icono={icono} etiqueta={etiqueta} valor={<CifraBo valor={leida ? n : null} sinDato={tb('comun.sin_dato')} />} sub={leida ? sub : noLeida} />;

  // La frase de hoy: activos y comisionistas sin CFDI vigente. Sin ninguno: una línea con la acción. Sin lectura: la general.
  const apoyo = lista.estado !== 'ok' ? t('contratistas.apoyo')
    : activos.length === 0 ? t('din4f.cn_vacio')
      : t('din4f.cn_frase', { n: activos.length, sin: comisionSinCfdi.length });

  return (
    <>
      <EncabezadoPagina
        titulo={t('pul9.h_gastos')} sub={apoyo}
        acciones={(
          <>
            {proveedores.estado === 'ok' ? <BotonCapa texto={t('proveedores.alta_titulo')} titulo={t('proveedores.alta_titulo')}><FormaProveedor accion={accionCrearProveedor} /></BotonCapa> : null}
            {leida ? (
              <BotonCapa texto={t('contratistas.alta_titulo')} titulo={t('contratistas.alta_titulo')} variante="p" icono="plus" ancho={640}>
              <FormaConAviso accion={accionCrearContratista} boton={t('contratistas.guardar')} dos>
                <CampoTexto etiqueta={t('contratistas.f_nombre')} name="nombre" obligatorio maxLength={160} />
                <CampoTexto etiqueta={t('contratistas.f_rol')} name="rol" maxLength={120} />
                <CampoSelect etiqueta={t('contratistas.f_esquema')} name="esquema" obligatorio defaultValue="">
                  <option value="">{t('contratistas.elige')}</option>
                  {ESQUEMAS_CONTRATISTA.map((k) => <option key={k} value={k}>{t(`contratistas.esquema_${k}` as const)}</option>)}
                </CampoSelect>
                <CampoTexto etiqueta={t('contratistas.f_rfc')} name="rfc" maxLength={13} ayuda={t('contratistas.f_rfc_ayuda')} />
                <CampoSelect etiqueta={t('contratistas.f_cfdi')} name="cfdiVigente" defaultValue="">
                  <option value="">{t('contratistas.cfdi_sin_dato')}</option>
                  <option value="si">{t('contratistas.cfdi_vigente')}</option>
                  <option value="no">{t('contratistas.cfdi_vencido')}</option>
                </CampoSelect>
                <CampoFecha etiqueta={t('contratistas.f_constancia')} name="constanciaEn" />
                {contratos.estado === 'ok' ? (
                  <CampoSelect etiqueta={t('contratistas.f_contrato')} name="contratoId" defaultValue="">
                    <option value="">{t('contratistas.sin_contrato')}</option>
                    {contratos.dato.filter((c) => c.estado !== 'terminado').map((c) => <option key={c.id} value={c.id}>{c.contraparte}</option>)}
                  </CampoSelect>
                ) : null}
                <CampoTextarea etiqueta={t('contratistas.f_nota')} name="nota" maxLength={500} />
              </FormaConAviso>
              </BotonCapa>
            ) : null}
          </>
        )}
      />
      <PestanasBo grupo="gastos" activa="/admin/back-office/contratistas" t={tb} />
      <FilaKpi>
        {kpi('users', t('contratistas.c_activos'), activos.length, t('contratistas.c_activos_nota'))}
        {kpi('percent', t('contratistas.c_comision'), aComision.length, t('contratistas.c_comision_nota'))}
        {kpi('invoice', t('contratistas.c_cfdi'), comisionSinCfdi.length, t('contratistas.c_cfdi_nota'))}
        {kpi('alert', t('contratistas.c_hallazgos'), conHallazgo.length, t('contratistas.c_hallazgos_nota'))}
      </FilaKpi>

      <Tarjeta titulo={t('proveedores.titulo')} variante="flush" clase="mt">
        {proveedores.estado === 'ok' ? (
          <Tabla
            etiqueta={t('proveedores.titulo')}
            columnas={[{ titulo: t('proveedores.col_nombre') }, { titulo: t('proveedores.col_categoria') }, { titulo: t('proveedores.col_cadencia') }, { titulo: t('proveedores.col_rfc') }]}
            vacio={{ titulo: t('proveedores.vacio_titulo'), sub: t('proveedores.vacio_texto'), icono: 'users' }}
            filas={proveedores.dato.map((p) => ({ clave: p.id, celdas: [<b key="n"><ConLogo nombre={p.nombre} /></b>, rotuloCategoria(p.categoria, t), rotuloCadencia(p.cadencia, t), p.rfc ?? t('proveedores.sin_rfc')] }))}
          />
        ) : <Vacio titulo={proveedores.estado === 'error' ? tb('comun.no_se_pudo_leer') : t('bo.no_disponible')} icono={proveedores.estado === 'error' ? 'alert' : 'users'} />}
        {sinGasto.length > 0 ? (
          <p className="bo-pie" role="status"><Insignia tono="alerta">{t('proveedores.alerta_titulo')}</Insignia>{' '}
            <span className="muted">{sinGasto.map((x) => t('proveedores.alerta_item', { nombre: x.proveedor.nombre, meses: x.mesesSinGasto })).join(' · ')}</span></p>
        ) : null}
        {sugeridos.length > 0 ? (
          <details className="bo-pie">
            <summary>{t('proveedores.sugeridos_titulo')} · {t('proveedores.sugeridos_resumen', { n: sugeridos.length })}</summary>
            <p className="muted sm mt mb">{t('proveedores.sugeridos_nota')}</p>
            <div className="row">{sugeridos.map((s) => <FormaProveedorSugerido key={s.nombre} accion={accionCrearProveedor} nombre={s.nombre} categoria={s.categoria} cadencia={s.cadencia} />)}</div>
          </details>
        ) : null}
      </Tarjeta>

      <Tarjeta titulo={t('contratistas.lista')} variante="flush" clase="mt">
        {leida ? (
          <Tabla
            etiqueta={t('contratistas.lista')}
            columnas={[
              { titulo: t('contratistas.f_nombre') }, { titulo: t('contratistas.f_esquema') }, { titulo: t('contratistas.f_cfdi') }, { titulo: t('contratistas.f_rfc') },
              { titulo: t('contratistas.f_constancia') }, { titulo: t('contratistas.f_estado') }, { titulo: <span className="sr">{t('contratistas.acciones')}</span>, num: true },
            ]}
            vacio={{ titulo: t('contratistas.sin_contratistas'), sub: t('contratistas.sin_contratistas_detalle'), icono: 'list' }}
            filas={todos.map((c) => {
              const e = estadoCfdiHonorarios(c);
              return {
                clave: c.id,
                celdas: [
                  <span key="n" className="bo-dos"><b>{c.nombre}</b>{c.rol ? <span className="muted sm">{c.rol}</span> : null}</span>,
                  t(`contratistas.esquema_${c.esquema}` as const),
                  c.activo ? <Insignia key="c" tono={TONO_CFDI[e]}>{rotuloCfdi(e, t)}</Insignia> : '—',
                  c.rfc ?? '—', c.constanciaSituacionFiscalEn ? fechaMx(c.constanciaSituacionFiscalEn, idioma) : '—',
                  <Insignia key="s" tono={c.activo ? 'ok' : 'gris'}>{c.activo ? t('contratistas.activo') : t('contratistas.inactivo')}</Insignia>,
                  c.activo ? <FormaConAviso key="d" accion={accionDesactivarContratista} boton={t('contratistas.desactivar')} variante="g"><input type="hidden" name="id" value={c.id} /></FormaConAviso> : null,
                ],
              };
            })}
          />
        ) : <Vacio titulo={noLeida} icono={lista.estado === 'error' ? 'alert' : 'users'} />}
      </Tarjeta>

      <Rejilla cols="g2" clase="mt">
        <Tarjeta titulo={t('contratistas.caja_titulo')} accion={<Insignia tono="critico">{t('contratistas.caja_no_permitido')}</Insignia>}>
          <p>{t('contratistas.caja_regla', { neto: mxn(UMBRAL_NETO_MENSUAL_MXN, idioma), meses: MESES_CAJA_REQUERIDOS })}</p>
          <ul className="bo-lista">{caja.falta.map((f) => <li key={f}>{t(`contratistas.falta_${f}` as const)}</li>)}</ul>
          <p className="muted sm mt">{t('contratistas.caja_vendedores')}</p>
        </Tarjeta>
        <Tarjeta titulo={t('contratistas.nomina_titulo')}><p className="muted">{t('contratistas.nomina_aviso')}</p></Tarjeta>
      </Rejilla>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_backoffice');
  return { title: t('contratistas.titulo') };
}
