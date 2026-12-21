import Link from 'next/link';
import { leerMovimientosComision, leerPagosVendedor, resumenPorVendedor, type FilaVendedor } from '@/lib/backoffice/comisiones';
import { etiquetaMes } from '@/lib/backoffice/periodo';
import { periodoMesActualMx } from '@/lib/backoffice/utiles-c';
import { hoyMx, mxn, numero, porcentaje } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import { listarVendedores } from '@/lib/likida/vendedores';
import { leerONull } from '@/lib/observability/leer_o_null';
import { EncabezadoPagina, FilaKpi, Insignia, Kpi, SinDato, Tabla, Tarjeta, Vacio } from '../../ui-proto/piezas';
import { inicialesDe } from '../../ui-proto/marco/tipos';
import { BotonCapa } from '../bo/capas-bo';
import { CifraBo } from '../bo/cifra-bo';
import { Legado } from '../bo/piezas-bo';
import { accionInvitar, accionRepartir } from './acciones';
import { BotonRepartir, FormaInvitarVendedor } from './formas';
import './vendedores.css';

/**
 * VENDEDORES — el contenido de /admin/vendedores, SIN la puerta (vive en `page.tsx`, y cada server action vuelve a pedir superadmin y MFA).
 * Responde «cómo va cada vendedor»: su cartera, demos, cierres y conversión. Los prospectos de cada quien se trabajan en el Mapa de
 * prospectos (la fila lleva ahí, ya filtrado) y el dinero, en Comisiones. Sin cuota, zona ni bono: esos datos no existen.
 */
export async function ConsolaVendedores() {
  const { t, idioma } = await getT('admin_sistema');
  const periodo = periodoMesActualMx(hoyMx());
  const [vendedores, movs, pagos] = await Promise.all([
    leerONull('vendedores.consola.vendedores', listarVendedores()),
    leerONull('vendedores.consola.movimientos', leerMovimientosComision()),
    leerONull('vendedores.consola.pagos', leerPagosVendedor()),
  ]);
  const sd = t('mapa_prospectos_cerebro.sin_dato');
  const suma = (f: (v: NonNullable<typeof vendedores>[number]) => number) => (vendedores === null ? null : vendedores.reduce((s, v) => s + f(v), 0));

  // Lo cobrado del mes sale del MISMO cálculo que Comisiones. Sin lectura o sin tablas, «sin dato»: nunca un cero que parezca medición.
  const libro: FilaVendedor[] | null = vendedores !== null && movs?.estado === 'ok' && pagos?.estado === 'ok'
    ? resumenPorVendedor(vendedores.map((v) => ({ id: v.id, nombre: v.nombre ?? v.email })), movs.dato, pagos.dato, periodo) : null;
  const baseCent = libro === null ? null : libro.reduce((s, f) => s + f.cobradoBaseCent, 0);
  const mes = etiquetaMes(periodo, idioma);
  const deBaja = (vendedores ?? []).filter((v) => !v.activo).length;

  return (
    <>
      <EncabezadoPagina
        titulo={t('vendedores.vendedores')} sub={t('ven21.v_sub')}
        acciones={(
          <>
            <BotonRepartir accion={accionRepartir} />
            <BotonCapa texto={t('ven21.v_agregar')} titulo={t('ven21.v_agregar')} variante="p" icono="userplus">
              <Legado><FormaInvitarVendedor accion={accionInvitar} /></Legado>
            </BotonCapa>
          </>
        )}
      />
      <FilaKpi>
        <Kpi tono="dark" etiqueta={t('ven21.v_activos')} valor={<CifraBo valor={vendedores === null ? null : vendedores.length - deBaja} sinDato={sd} />} sub={deBaja > 0 ? t('ven21.v_de_baja_n', { n: deBaja }) : t('ven21.v_activos_sub')} />
        <Kpi etiqueta={t('ven21.v_demos')} valor={<CifraBo valor={suma((v) => v.conteos.demo)} sinDato={sd} />} sub={t('ven21.v_demos_sub')} />
        <Kpi etiqueta={t('ven21.v_cerradas')} valor={<CifraBo valor={suma((v) => v.cerrados)} sinDato={sd} />} sub={t('ven21.v_cerradas_sub')} />
        <Kpi etiqueta={t('ven21.v_base')} valor={baseCent === null ? <SinDato texto={sd} /> : mxn(baseCent / 100)} sub={baseCent === null ? t('ven21.v_base_sin') : t('ven21.v_base_sub', { mes })} />
      </FilaKpi>
      <Tarjeta variante="flush" clase="mt" etiqueta={t('vendedores.vendedores')}>
        {vendedores === null ? <div role="alert"><Vacio titulo={t('cer17.vendedores_sin_lectura')} icono="alert" /></div> : (
          <Tabla
            etiqueta={t('vendedores.vendedores')} vacio={{ titulo: t('ven21.v_vacio'), sub: t('ven21.v_vacio_sub'), icono: 'users' }}
            columnas={[
              { titulo: t('cer17.filtro_vendedor') }, { titulo: t('ven21.v_asignados'), num: true }, { titulo: t('ven21.v_demos'), num: true },
              { titulo: t('ven21.v_cierres'), num: true }, { titulo: t('ven21.v_conversion'), num: true },
            ]}
            filas={vendedores.map((v) => ({
              clave: v.id,
              celdas: [
                <Link key="v" href={`/admin/mapa-prospectos?vista=mapa&vendedor=${encodeURIComponent(v.id)}`} className="row ven-quien">
                  <span className="av" aria-hidden="true">{inicialesDe(v.nombre ?? v.email)}</span>
                  <span className="ven-quien__txt"><b>{v.nombre ?? v.email}</b>{v.nombre ? <span className="muted sm">{v.email}</span> : null}</span>
                  {v.activo ? null : <Insignia>{t('ven21.v_de_baja')}</Insignia>}
                </Link>,
                numero(v.asignados, idioma), numero(v.conteos.demo, idioma), numero(v.cerrados, idioma),
                v.tasaConversion === null ? <SinDato key="c" texto={sd} /> : porcentaje(v.tasaConversion * 100, 0),
              ],
            }))}
          />
        )}
      </Tarjeta>
    </>
  );
}
