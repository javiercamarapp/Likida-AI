'use client';

// ═══════════════════════════════════════════════════════════════════════════
// LA CARTERA DE PROSPECTOS, EN DOS VISTAS QUE COMPARTEN TODO: el Mapa de prospectos (`?vista=mapa`) y el Cerebro de ventas. Un solo
// componente montado: al cambiar de vista no se vuelven a pedir ~33 mil filas ni se pierden los filtros.
//
// Aquí vive lo que las dos comparten: filtros, búsqueda, orden, cifras y la exportación CSV con rastro previo en la bitácora (falla
// cerrado). La carga y el latido están en ./usar-cartera.ts; la lógica pura, en ./filtros.ts; el dibujo, en ./vista-mapa.tsx y ./vista-cerebro.tsx.
// Los % son estimaciones deterministas; el pie enseña el criterio con las mismas palabras del módulo que las calcula (CRITERIO_SCORES).
// ═══════════════════════════════════════════════════════════════════════════

import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { DatosMapa, ProspectoMapa, ResumenProspectos } from '@/lib/admin/prospectos-mapa-client';
import { hoyMx, numero } from '@/lib/formato';
import { ahoraMs } from '@/lib/saludo';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { Modal } from '../../ui-proto/capas';
import { Boton, BotonEnlace, EncabezadoPagina } from '../../ui-proto/piezas';
import { FormaProspecto, type AccionForma } from '../vendedores/formas';
import { accionRegistrarExportacion } from './acciones-exportar';
import { CajonFiltros } from './cajon-filtros';
import { idsSinTextos } from './csv_prospectos';
import { etapaVisible } from './etapas';
import { SIN_FILTROS, buscarProspectos, contarFiltrosActivos, csvDe, filtrarProspectos, ordenarProspectos, plazasDe, type Filtros } from './filtros';
import type { TextosLienzo } from './mapa-cartera';
import type { AccionesSeguimiento } from './seguimiento';
import { useCartera } from './usar-cartera';
import { VistaCerebro } from './vista-cerebro';
import { VistaMapa } from './vista-mapa';
import './cerebro.css';

export { TarjetaProspecto } from './tarjeta-prospecto';

/** Un vendedor con cuenta, para el filtro y la cartera por vendedor (la página lo lee del servidor). */
export interface VendedorCartera { id: string; nombre: string }
/** Valor del filtro de vendedor: «» todos, «sin» los que no tienen vendedor, o el id del vendedor. */
export const SIN_VENDEDOR = 'sin';
export type VistaCartera = 'mapa' | 'cerebro';

/** Un estado con sus conteos; `tel`/`dec` en `null` = el resumen no los trae. */
export interface FilaEstado { nombre: string; n: number; tel: number | null; dec: number | null }

/** Lo que las dos vistas leen; se arma una vez por render del contenedor. */
export type EstadoCartera = ReturnType<typeof useEstadoCartera>;

interface PropsCerebro {
  vista?: VistaCartera;
  /** La línea de apoyo del encabezado (la página la arma con las cifras reales de la cartera). */
  sub?: string;
  /** Lo único que viaja en el HTML (w15/perf): conteos agregados por estado y por etapa. Con él las cifras y la cobertura pintan al
   *  instante, sin esperar los 33 mil prospectos. `null` = la lectura falló (la página lo avisa; aquí no se inventan cifras). */
  resumen?: ResumenProspectos | null;
  /** La cartera ya entregada (carga completa): sin ella el detalle se pide al montar, en segundo plano, por el latido de siempre. */
  inicial?: DatosMapa;
  estadoInicial?: string;
  /** `?p=` y `?vendedor=`: el prospecto abierto y el filtro de vendedor con los que llega un enlace. */
  prospecto?: string | null;
  vendedorInicial?: string | null;
  /** Los vendedores con cuenta; `null` = no se pudieron leer (el filtro de vendedor no aparece, no se inventa una lista vacía). */
  vendedores?: readonly VendedorCartera[] | null;
  acciones?: AccionesSeguimiento;
  accionCrear?: AccionForma;
}

function useEstadoCartera({ resumen = null, inicial, estadoInicial, prospecto = null, vendedorInicial = null, vendedores = null }: PropsCerebro) {
  const { t: tx, idioma } = useT('admin_sistema', admin_sistemaEs);
  const cartera = useCartera({ inicial, resumen, tx });
  const { prospectos, listo, pedirTextos, textosRef } = cartera;

  const [filtros, setFiltros] = useState<Filtros>(SIN_FILTROS);
  const [busqueda, setBusqueda] = useState('');
  const [entidad, setEntidad] = useState<string | null>(estadoInicial ?? null);
  const [vendedor, setVendedor] = useState<string>(vendedorInicial ?? '');
  const [elegido, setElegido] = useState<string | null>(prospecto);
  // Un enlace a otra vista cambia `?p=` o `?vendedor=` sin desmontar el componente: se toma el valor nuevo una vez.
  const [enlace, setEnlace] = useState({ prospecto, vendedorInicial });
  if (enlace.prospecto !== prospecto || enlace.vendedorInicial !== vendedorInicial) {
    setEnlace({ prospecto, vendedorInicial });
    if (prospecto && prospecto !== enlace.prospecto) setElegido(prospecto);
    if (vendedorInicial && vendedorInicial !== enlace.vendedorInicial) setVendedor(vendedorInicial);
  }

  // Todo lo que se cuenta y se dibuja sale de `vista`. La búsqueda va diferida: teclear no espera a refiltrar 33 mil filas.
  const q = useDeferredValue(busqueda);
  const filtrados = useMemo(() => filtrarProspectos(prospectos, filtros, ahoraMs()), [prospectos, filtros]);
  const buscados = useMemo(() => buscarProspectos(filtrados, q), [filtrados, q]);
  const deVendedor = useMemo(() => (vendedor === '' ? buscados
    : buscados.filter((p) => (vendedor === SIN_VENDEDOR ? !p.vendedorId : p.vendedorId === vendedor))), [buscados, vendedor]);
  const vista = useMemo(() => (entidad === null ? deVendedor : deVendedor.filter((p) => p.entidad === entidad)), [deVendedor, entidad]);
  const ordenados = useMemo(() => ordenarProspectos(vista, filtros.orden), [vista, filtros.orden]);
  const plazas = useMemo(() => plazasDe(prospectos), [prospectos]);

  const criterios = contarFiltrosActivos(filtros) + (entidad !== null ? 1 : 0) + (vendedor !== '' ? 1 : 0);
  const quitarFiltros = () => { setFiltros((f) => ({ ...SIN_FILTROS, orden: f.orden })); setEntidad(null); setVendedor(''); setBusqueda(''); };

  // ── LO QUE SE CUENTA: del resumen del servidor hasta que llega el detalle; después, de la vista filtrada. Mismo universo y misma
  // definición (ver prospectos-mapa.ts › indiceProspectos): al llegar el detalle sin filtros, las cifras no cambian. Lo que SOLO el detalle
  // sabe se dice «cargando» y no se rellena con un cero.
  const deEntidad = entidad !== null ? resumen?.porEntidad[entidad] ?? null : null;
  const delResumen = (campo: 'conTelefono' | 'conDecisor') => (entidad !== null ? deEntidad?.[campo] ?? (resumen ? 0 : null) : resumen?.[campo] ?? null);
  const total = listo ? vista.length : entidad !== null ? deEntidad?.n ?? (resumen ? 0 : null) : resumen?.total ?? null;
  const conTelefono = listo ? vista.filter((p) => p.telefono).length : delResumen('conTelefono');
  const conDecisor = listo ? vista.filter((p) => p.contacto).length : delResumen('conDecisor');
  const sinPlaza = listo ? vista.filter((p) => !p.entidad).length : entidad !== null ? 0 : resumen?.sinPlaza ?? 0;

  /** Prospectos por estado con los demás filtros puestos, SIN el de estado: es la lista de opciones y la cobertura. */
  const filasEstado = useMemo<FilaEstado[]>(() => {
    const m = new Map<string, { n: number; tel: number | null; dec: number | null }>();
    if (listo) {
      for (const p of deVendedor) {
        if (!p.entidad) continue;
        const f = m.get(p.entidad) ?? { n: 0, tel: 0, dec: 0 };
        f.n += 1;
        if (p.telefono) f.tel! += 1;
        if (p.contacto) f.dec! += 1;
        m.set(p.entidad, f);
      }
    } else if (resumen) {
      for (const [k, e] of Object.entries(resumen.porEntidad)) m.set(k, { n: e.n, tel: e.conTelefono, dec: e.conDecisor });
    }
    return [...m.entries()].filter(([, f]) => f.n > 0)
      .sort((a, b) => (b[1].n - a[1].n) || a[0].localeCompare(b[0], 'es'))
      .map(([nombre, f]) => ({ nombre, ...f }));
  }, [listo, deVendedor, resumen]);

  const porEtapa = useMemo(() => {
    const m = new Map<string, number>();
    const sumar = (e: string, n: number) => { const k = etapaVisible(e); m.set(k, (m.get(k) ?? 0) + n); };
    if (listo) for (const p of vista) sumar(p.estado, 1);
    else if (resumen) for (const [e, n] of Object.entries(entidad !== null ? deEntidad?.porEtapa ?? {} : resumen.porEtapa)) sumar(e, n);
    return m;
  }, [listo, vista, resumen, entidad, deEntidad]);

  const [exportando, setExportando] = useState(false);
  const [errorExport, setErrorExport] = useState<string | null>(null);
  const exportarCsv = async () => {
    const lista = ordenados;
    setExportando(true);
    setErrorExport(null);
    try {
      // ADM-8: se registra ANTES de armar el archivo (si el navegador se cierra a medio camino, el intento ya quedó firmado), con el conteo y
      // los filtros elegidos, nunca los datos de los prospectos. A37-S06-05: FALLA CERRADO; si el registro no se pudo hacer (sesión o MFA
      // vencida, red) NO hay descarga: datos personales (LFPDPPP) sin rastro no salen.
      await accionRegistrarExportacion(lista.length, {
        giros: filtros.giros ? [...filtros.giros] : null,
        etapas: filtros.etapas ? [...filtros.etapas] : null,
        fuentes: filtros.fuentes ? [...filtros.fuentes] : null,
        tamanos: filtros.tamanos ? [...filtros.tamanos] : null,
        minUrgencia: filtros.minUrgencia, soloTel: filtros.soloTel, soloDecisor: filtros.soloDecisor,
        orden: filtros.orden, minCompletitud: filtros.minCompletitud,
        minSimilitud: filtros.minSimilitud, minNecesidad: filtros.minNecesidad,
        sinToqueDias: filtros.sinToqueDias, soloMensajeIA: filtros.soloMensajeIA, soloVacante: filtros.soloVacante, soloPendientes: filtros.soloPendientes,
        radioKm: filtros.radioKm, entidad, vendedor: vendedor || null, busqueda: q.trim() || null,
      });
      // La columna `notas` no viene en el listado: se pide para las filas que se van a exportar (en tandas) ANTES de armar el archivo.
      const ids = lista.map((p) => p.id);
      await pedirTextos(ids);
      // A37-S06-06: si algún lote de textos falló, el CSV saldría «completo» con la columna notas vacía: se aborta con aviso.
      const faltan = idsSinTextos(ids, textosRef.current);
      if (faltan.length > 0) {
        setErrorExport(tx('mapa_prospectos_cerebro.no_se_pudieron_cargar_las_notas', { length: faltan.length }));
        return;
      }
      const blob = new Blob([csvDe(lista, textosRef.current)], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      // El día de México: descargado a las 19:00 el archivo se llamaba con la fecha de mañana.
      a.download = `cerebro-prospectos-${hoyMx()}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setErrorExport(tx('mapa_prospectos_cerebro.no_se_pudo_registrar_la_exportacion'));
    } finally {
      setExportando(false);
    }
  };

  const ficha: ProspectoMapa | null = useMemo(() => (elegido ? prospectos.find((p) => p.id === elegido) ?? null : null), [elegido, prospectos]);
  useEffect(() => { if (elegido) void pedirTextos([elegido]); }, [elegido, pedirTextos]);

  return {
    ...cartera, tx, idioma, resumen, vendedores,
    filtros, setFiltros, busqueda, setBusqueda, q, entidad, setEntidad, vendedor, setVendedor, elegido, setElegido, ficha,
    vista, ordenados, plazas, criterios, quitarFiltros,
    total, conTelefono, conDecisor, sinPlaza, filasEstado, porEtapa,
    exportarCsv, exportando, errorExport,
    /** Cambia cuando la cámara debe ir a lo que quedó filtrado. */
    encuadre: `${entidad ?? ''}|${vendedor}|${q.trim()}|${JSON.stringify(filtros, (_, v: unknown) => (v instanceof Set ? [...v] : v))}`,
  };
}

/** Los textos del mapa que las dos vistas comparten. */
export function textosDelMapa(tx: EstadoCartera['tx'], idioma: EstadoCartera['idioma']): Omit<TextosLienzo, 'niveles' | 'leyendaCiudades'> {
  return {
    estilos: { claro: tx('cer17.estilo_claro'), mapa: tx('cer17.estilo_mapa'), oscuro: tx('cer17.estilo_oscuro'), satelite: tx('cer17.estilo_satelite') },
    grupoEstilos: tx('cer17.grupo_estilos'), grupoControles: tx('cer17.grupo_controles'),
    acercar: tx('a1r4.acercar'), alejar: tx('a1r4.alejar'), norte: tx('cer17.norte'), sinFondo: tx('cer17.sin_fondo'), sinMapa: tx('cer17.sin_mapa'),
    ciudad: (c) => tx('ven21.ciudad_n', { ciudad: c.nombre, n: numero(c.n, idioma) }),
  };
}

export function Cerebro(props: PropsCerebro) {
  const c = useEstadoCartera(props);
  const { tx, listo } = c;
  const [filtrando, setFiltrando] = useState(false);
  const [alta, setAlta] = useState(false);
  const abrirFiltros = () => setFiltrando(true);
  const enMapa = props.vista === 'mapa';
  return (
    <>
      <EncabezadoPagina
        titulo={tx(enMapa ? 'ven21.mapa_titulo' : 'mapa_prospectos.cerebro_de_ventas')} sub={props.sub}
        acciones={enMapa ? (
          <>
            {props.accionCrear ? <Boton icono="plus" onClick={() => setAlta(true)} aria-haspopup="dialog">{tx('vendedores_consola_vendedores.agregar_prospecto')}</Boton> : null}
            <BotonEnlace href="/admin/mapa-prospectos?vista=cerebro" icono="brain">{tx('mapa_prospectos.cerebro_de_ventas')}</BotonEnlace>
          </>
        ) : (
          <>
            {c.criterios > 0 || c.busqueda.trim() !== '' ? <Boton variante="g" onClick={c.quitarFiltros}>{tx('cer17.quitar_filtros')}</Boton> : null}
            <Boton icono="sliders" onClick={abrirFiltros} disabled={!listo} aria-haspopup="dialog">{tx('ven21.filtros')}{c.criterios > 0 ? ` · ${c.criterios}` : ''}</Boton>
            <BotonEnlace href="/admin/mapa-prospectos?vista=mapa" icono="target">{tx('ven21.abrir_mapa')}</BotonEnlace>
          </>
        )}
      />
      {enMapa ? <VistaMapa c={c} abrirFiltros={abrirFiltros} acciones={props.acciones} /> : <VistaCerebro c={c} />}
      <CajonFiltros c={c} abierto={filtrando} alCerrar={() => setFiltrando(false)} />
      {props.accionCrear ? (
        <Modal abierto={alta} titulo={tx('vendedores_consola_vendedores.agregar_prospecto')} ancho={640} alCerrar={() => { setAlta(false); if (listo) void c.traerCambios(); }}>
          <FormaProspecto accion={props.accionCrear} vendedores={[...(c.vendedores ?? [])]} />
        </Modal>
      ) : null}
    </>
  );
}
