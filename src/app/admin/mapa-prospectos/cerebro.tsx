'use client';

// ═══════════════════════════════════════════════════════════════════════════
// EL CEREBRO DE VENTAS (Fase 4e, rediseño al estilo Skipper): la cartera completa de prospectos en un mapa MapLibre con puntos
// agrupados, tres filtros rápidos (estado, segmento, vendedor) más el cajón de siempre, la ficha al tocar un punto y, debajo, el
// embudo, la cartera por vendedor, la cobertura por estado y los más cerrables. Solo tinta y grises; verde, ámbar y rojo solo como
// señal de urgencia y siempre con texto.
//
// Se conservan TODAS las capacidades y todos los datos: latido por delta, textos a pedido, toque al abrir WhatsApp o correo, mensaje
// del agente experto, exportación CSV con rastro previo en la bitácora (falla cerrado) y la ficha completa por prospecto.
// La lógica de la cartera (filtrar, ordenar, radio, CSV) vive en ./filtros.ts y está fijada con pruebas.
// Los % son estimaciones deterministas; el pie enseña el criterio con las mismas palabras del módulo que las calcula (CRITERIO_SCORES).
// ═══════════════════════════════════════════════════════════════════════════

import { leerRespuestaMensaje } from './respuesta_mensaje';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Check, Clock, Download, Flame, Mail, Navigation, Phone, RefreshCw, SlidersHorizontal, Snowflake, Sparkles, User, X,
} from 'lucide-react';
import {
  COLOR_EMBUDO, TAMANOS, desempacar, esProspectoTerminal,
  type DatosMapa, type Giro, type ProspectoMapa, type ResumenProspectos, type Tamano, type TextosProspecto,
} from '@/lib/admin/prospectos-mapa-client';
import { fechaHoraMx, numero, hoyMx } from '@/lib/formato';
import { ahoraMs } from '@/lib/saludo';
import { useT } from '@/lib/i18n/proveedor';
import { shell as shellEs } from '@/lib/i18n/es/shell';
import { inicialesDe, nivelUrgencia, rotuloNivel, tonoDe, NIVELES_URGENCIA, type NivelUrgencia } from './color';
import {
  Boton, Campo, CampoSelect, EsqTarjetaV2, Fieldset, Disclosure, Drawer, FilaTarjetas, FiltroChip, Icono, SegmentedControl, Tarjeta, TablaBase, Tooltip, clasesBoton, cx,
} from '../../ui-v2/componentes';
import { BarList, TiraCifras } from '../../ui-v2/graficas';
import { uniformes } from '../cifras-uniformes';
import { observadas } from '../sello-observado';
import { leerONull } from '@/lib/observability/leer_o_null';
import { idsSinTextos } from './csv_prospectos';
import { hrefWa, hrefCorreo, esperandoTextos } from './mensajes';
import { correoConFormaDeCorreo, hrefMailtoSeguro } from '@/lib/seguridad/forma_correo_publico';
import { arrancarLatido, visibilidadDelNavegador } from './latido';
import { accionRegistrarExportacion } from './acciones-exportar';
import {
  SIN_FILTROS, alternarEnSet, contarFiltrosActivos, csvDe, filtrarProspectos, ordenarProspectos, plazasDe, type Filtros,
} from './filtros';
import { MapaCartera, type PuntoCartera } from './mapa-cartera';
import './cerebro.css';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import { criterioScoreTr, nombreEtapaTr, nombreGiroTr } from '@/lib/i18n/rotulos_tr';

/** Un vendedor con cuenta, para el filtro y la cartera por vendedor (la página lo lee del servidor). */
export interface VendedorCartera { id: string; nombre: string }
/** Valor del filtro de vendedor: «» todos, «sin» los vivos sin asignar, o el id del vendedor. */
const SIN_VENDEDOR = 'sin';

const ORDEN_EMBUDO = [
  'negociacion', 'proposal', 'pilot', 'demo', 'appointment', 'rescheduled',
  'no-show', 'cancelled', 'contactado', 'nuevo', 'won', 'cerrado', 'perdido',
] as const;
const ICONO_NIVEL = { urgente: Flame, atencion: Clock, aldia: Check, frio: Snowflake } as const;

/** El monograma de la empresa: iniciales sobre un tono categórico determinista (el color sale de `data-tono` en cerebro.css). */
export function Monograma({ nombre }: { nombre: string }) {
  return <span className="cer-mono" data-tono={tonoDe(nombre)} aria-hidden="true">{inicialesDe(nombre)}</span>;
}

/** El nivel de urgencia con icono y texto: el color nunca va solo. */
export function ChipUrgencia({ nivel, tx }: { nivel: NivelUrgencia; tx: TSistema }) {
  return <span className="cer-urg" data-urgencia={nivel}><Icono icono={ICONO_NIVEL[nivel]} tam={14} />{rotuloNivel(nivel, tx)}</span>;
}

/** `lost` y `perdido` son el MISMO estado en dos vocabularios (migración del embudo): se rotulan igual, así que en la leyenda, el embudo y los
 *  filtros salen como UNA etapa («Perdido») que suma las dos. */
const etapaVisible = (estado: string): string => (estado === 'lost' ? 'perdido' : estado);
const GIROS: Giro[] = ['transportista', 'embotelladora', 'abarrotes_mayoreo', 'flota_propia', 'logistica', 'otro'];
const fuentesTr = (tx: TSistema = T_SISTEMA_ES) => ([
  { clave: 'censo', nombre: tx('mapa_prospectos_cerebro.censo_vacantes') },
  { clave: 'denue', nombre: tx('mapa_prospectos_cerebro.universo_denue') },
  { clave: 'canacar', nombre: tx('mapa_prospectos_cerebro.directorio_canacar') },
  { clave: 'bolsa', nombre: tx('mapa_prospectos_cerebro.bolsas_historico') },
  { clave: 'aaag', nombre: tx('mapa_prospectos_cerebro.padron_aaag') },
  { clave: 'scribd-tampico', nombre: tx('mapa_prospectos_cerebro.directorio_tampico') },
  { clave: 'manual', nombre: tx('mapa_prospectos_cerebro.cuentas_a_mano') },
  { clave: 'landing', nombre: tx('mapa_prospectos_cerebro.landing_organica') },
  { clave: 'campana', nombre: tx('mapa_prospectos_cerebro.campana_directa') },
  { clave: 'ads-meta', nombre: 'Ads Meta' },
  { clave: 'ads-google', nombre: 'Ads Google' },
] as const);


/** Cada cuánto pregunta el mapa por lo que cambió. Con el delta de FE-16 ya no cuesta el universo, pero la cadencia se respeta: el
 *  Cerebro es un tablero de venta, no un monitor de tiempo real. */
const LATIDO_MS = 300_000;
/** Cuántos ids por petición de textos: el mismo tope que acepta la ruta. */
const IDS_POR_TANDA = 2_000;

const SIN_TEXTOS = (id: string): TextosProspecto =>
  ({ id, notas: null, mensajeWaIa: null, correoAsuntoIa: null, correoCuerpoIa: null });

const TAMANOS_UI: Array<Tamano | 'n/d'> = [...TAMANOS, 'n/d'];

/** Opción de un conjunto aditivo (giro, etapa, tamaño, fuente): botón de dos estados, el activo con el azul del sistema. */
function Opcion({ activo, etapa, onClick, children }: { activo: boolean; etapa?: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <FiltroChip activo={activo} onClick={onClick}>
      {etapa ? <i className="cer-punto" data-etapa={etapa} aria-hidden="true" /> : null}
      {children}
    </FiltroChip>
  );
}

/** Elección única entre pocos valores numéricos («Todas», ≥40 %, ≥65 %…). Elegir «Todas» apaga el criterio. */
function Elige<T extends number>({ etiqueta, valor, valores, rotulo, onChange }: {
  etiqueta: string; valor: T; valores: readonly T[]; rotulo: (v: T) => string; onChange: (v: T) => void;
}) {
  return (
    <SegmentedControl
      etiqueta={etiqueta} tamano="sm" valor={String(valor)}
      opciones={valores.map((v) => ({ valor: String(v), etiqueta: rotulo(v) }))}
      onChange={(v) => onChange(Number(v) as T)}
    />
  );
}

/** Barra de % (urgencia, cierre, ICP, necesidad): SVG con el riel y el relleno, el color por serie sale de cerebro.css. */
export function BarraPct({ etiqueta, pct, serie }: { etiqueta: string; pct: number; serie: 'urgencia' | 'cierre' | 'icp' | 'necesidad' | 'datos' }) {
  const ancho = Math.min(100, Math.max(0, pct));
  return (
    <div className="cer-pct">
      <span className="cer-pct__etq">{etiqueta}</span>
      <svg className="cer-pct__pista" data-serie={serie} height="6" width="100%" aria-hidden="true">
        <rect className="cer-pct__riel" x="0" y="0" width="100%" height="6" rx="3" />
        <rect x="0" y="0" width={`${ancho}%`} height="6" rx="3" />
      </svg>
      <span className="cer-pct__val">{pct}%</span>
    </div>
  );
}

/**
 * F29: el correo de un prospecto puede venir del formulario público (lo escribe un anónimo). Solo es enlace si tiene forma de
 * correo y entonces va codificado (`hrefMailtoSeguro`): `a@b.com?bcc=otro%40x.com&body=…` ya no abre cabeceras en el cliente de
 * correo de quien hace clic. Si no la tiene, se ve como texto, sin enlace.
 */
function EnlaceCorreo({ correo }: { correo: string }) {
  const href = hrefMailtoSeguro(correo);
  return href ? <a href={href}>{correo}</a> : <span>{correo}</span>;
}

export function TarjetaProspecto({ p, t, nuevo, afinando, onAfinar, onToque, plana, avisoIa }: {
  p: ProspectoMapa;
  /** Los textos largos de ESTE prospecto (FE-16): llegan por su cuenta, poco después de que la tarjeta se pinta. `undefined` = todavía en camino. */
  t?: TextosProspecto;
  nuevo: boolean; afinando?: boolean; onAfinar?: (id: string) => void;
  onToque?: (id: string, canal: 'whatsapp' | 'correo') => void;
  /** true = tarjeta de sección (plana: abajo del mapa no hay país sobre el que flotar). */
  plana?: boolean;
  /** Lo que el servidor dijo al pedir «Mensaje IA» (error o aviso de que no se guardó): se muestra, no se traga. */
  avisoIa?: { texto: string; error: boolean } | null;
}) {
  const { t: tx, idioma } = useT('admin_sistema', admin_sistemaEs);
  // El mensaje del agente experto MANDA sobre la plantilla: mientras no llegue, el botón no se abre. Abrirlo con la plantilla mandaría
  // el texto equivocado, firmado por Javier, y eso no se deshace.
  const esperando = esperandoTextos(p, t);
  // F29: el correo de un prospecto de la landing lo escribió un anónimo. Sin forma de correo no hay botón de Correo (el valor se ve como
  // texto en la línea de contacto, sin enlace): ni la dirección ni un mensaje redactado van a un `mailto:` armado con ese valor.
  // R3-6: lo que trae la base puede venir con espacios en los extremos (captura a mano, importaciones) y `correoConFormaDeCorreo` no los
  // acepta: sin recortar, una dirección buena perdía el enlace y el botón de Correo. Se recorta UNA vez y todo lo de abajo usa el valor
  // recortado; si aun así no tiene forma de correo, sigue viéndose como texto, sin enlace (`EnlaceCorreo`).
  const correo = p.correo?.trim() || null;
  const correoSeguro = correoConFormaDeCorreo(correo);
  const BTN = clasesBoton('secondary', 'sm');
  const etapa = p.estado in COLOR_EMBUDO ? p.estado : 'nuevo';
  const nivel = nivelUrgencia(p);
  return (
    <article className={cx('cer-prospecto', plana && 'cer-prospecto--plana')} data-nuevo={nuevo || undefined} data-urgencia={nivel} data-etapa={etapa}
      aria-label={tx('cer16.tarjeta_aria', { empresa: p.empresa, etapa: nombreEtapaTr(etapa, tx), urgencia: rotuloNivel(nivel, tx) })}>
      <div className="cer-prospecto__cab">
        <Monograma nombre={p.empresa} />
        <div className="cer-prospecto__titulo">
          <Link href={`/admin/mapa-prospectos/${p.id}`} className="cer-prospecto__nombre">{p.empresa}</Link>
          <p className="cer-prospecto__estado">
            <span className="cer-etapa"><i className="cer-punto" data-etapa={etapa} aria-hidden="true" />{nombreEtapaTr(etapa, tx)}</span>
            <ChipUrgencia nivel={nivel} tx={tx} />
          </p>
          <p className="cer-prospecto__meta">
            {nombreGiroTr(p.giro, tx)}
            {p.numUnidades !== null ? ` · ${tx('mapa_prospectos_cerebro.n_unidades', { n: numero(p.numUnidades, idioma) })}` : p.tamano ? ` · ${tx('mapa_prospectos_cerebro.n_pers', { n: p.tamano })}` : ''}
            {p.ciudad ? ` · ${p.ciudad}` : ''}{' '}{tx('mapa_prospectos_cerebro.datos', { completitud: p.completitud })}</p>
        </div>
      </div>
      {(p.contacto || p.telefono || correo) && (
        <div className="cer-prospecto__contacto">
          {p.contacto && <p><Icono icono={User} tam={14} /><span>{p.contacto}</span></p>}
          {p.telefono && <p><Icono icono={Phone} tam={14} /><a href={`tel:${p.telefono}`}>{p.telefono}</a></p>}
          {correo && <p><Icono icono={Mail} tam={14} /><EnlaceCorreo correo={correo} /></p>}
        </div>
      )}
      {p.vacante && <p className="cer-prospecto__tenue">{tx('mapa_prospectos_cerebro.vacante')}{' '}{p.vacante}</p>}
      {t?.notas && <p className="cer-prospecto__tenue cer-prospecto__notas" title={t.notas}>{t.notas}</p>}
      <BarraPct etiqueta={tx('mapa_prospectos_detalle.urgencia')} pct={p.urgencia} serie="urgencia" />
      <BarraPct etiqueta={tx('mapa_prospectos_detalle.cierre')} pct={p.cierre} serie="cierre" />
      <BarraPct etiqueta="ICP" pct={p.similitudIcpPct} serie="icp" />
      <BarraPct etiqueta={tx('mapa_prospectos_detalle.necesid')} pct={p.necesidadPct} serie="necesidad" />
      {p.mensajesGeneradosEn && (
        <p className="cer-prospecto__tenue">{tx('mapa_prospectos_cerebro.con_mensaje_del_agente_experto_listo')}</p>
      )}
      {p.ultimoToque && (
        <p className="cer-prospecto__tenue">{tx('mapa_prospectos_cerebro.ultimo_toque')}{' '}{fechaHoraMx(p.ultimoToque, idioma)}</p>
      )}
      {(p.telefono || correo || p.lat !== null) && (
        <div className="cer-prospecto__acciones">
          {p.telefono && (esperando ? (
            <span aria-disabled className={BTN} title={tx('mapa_prospectos_cerebro.el_mensaje_que_redacto_el_agente')}>{tx('mapa_prospectos_cerebro.whatsapp')}</span>
          ) : (
            <a href={hrefWa(p, t)!} target="_blank" rel="noreferrer" onClick={() => onToque?.(p.id, 'whatsapp')} className={BTN}>{tx('mapa_prospectos_cerebro.whatsapp_2')}</a>
          ))}
          {correo && correoSeguro && (esperando ? (
            <span aria-disabled className={BTN} title={tx('mapa_prospectos_cerebro.el_correo_que_redacto_el_agente')}>{tx('mapa_prospectos_cerebro.correo')}</span>
          ) : (
            <a href={hrefCorreo({ ...p, correo }, t)!} onClick={() => onToque?.(p.id, 'correo')} className={BTN}>{tx('mapa_prospectos_cerebro.correo_2')}</a>
          ))}
          {p.lat !== null && (
            <a href={`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`} target="_blank" rel="noreferrer" className={BTN}>
              <Icono icono={Navigation} tam={14} />{tx('mapa_prospectos_calles.como_llegar')}</a>
          )}
          {onAfinar && !esProspectoTerminal(p.estado) && (p.telefono || correo) && (
            <Tooltip texto={tx('mapa_prospectos_cerebro.el_agente_experto_redacta_el_primer')}>
              <Boton tamano="sm" onClick={() => onAfinar(p.id)} disabled={afinando} icono={<Icono icono={p.mensajesGeneradosEn ? RefreshCw : Sparkles} tam={14} />}>
                {afinando ? tx('mapa_prospectos_detalle.redactando') : p.mensajesGeneradosEn ? 'IA' : tx('mapa_prospectos_cerebro.mensaje_ia')}
              </Boton>
            </Tooltip>
          )}
        </div>
      )}
      {avisoIa && (
        <p role="alert" className={avisoIa.error ? 'cer-prospecto__error' : 'cer-prospecto__aviso'}>{avisoIa.texto}</p>
      )}
    </article>
  );
}

export function Cerebro({ resumen = null, inicial, estadoInicial, vendedores = null }: {
  /** Lo único que viaja en el HTML (w15/perf): conteos agregados por estado y por etapa. Con él las cifras y la cobertura pintan al
   *  instante, sin esperar los 33 mil prospectos. `null` = la lectura falló (la página lo avisa; aquí no se inventan cifras). */
  resumen?: ResumenProspectos | null;
  /** La cartera ya entregada (carga completa): sin ella el detalle se pide al montar, en segundo plano, por el latido de siempre. */
  inicial?: DatosMapa;
  estadoInicial?: string;
  /** Los vendedores con cuenta; `null` = no se pudieron leer (el filtro de vendedor no aparece, no se inventa una lista vacía). */
  vendedores?: readonly VendedorCartera[] | null;
}) {
  const { t: tx, idioma } = useT('admin_sistema', admin_sistemaEs);
  const tr = useT('shell', shellEs);
  // ── LA CARTERA, LIGERA (FE-16) ───────────────────────────────────────────
  // Llega empacada en tuplas y sin los textos largos; se desempaca UNA vez.
  // `listaRef` es la misma lista, accesible desde los manejadores sin
  // arrastrar el valor viejo de un closure (el latido corre cada 5 min).
  //
  // w15/perf (punto 4): el HTML ya NO trae las 33 mil filas (2.3 MB y 25 s de pantalla blanca). Trae el resumen; el detalle (filtros,
  // luces, fichas, CSV) se pide al montar por la misma ruta del latido y, mientras llega, lo que depende de él se DICE «cargando».
  const [prospectos, setProspectos] = useState<ProspectoMapa[]>(() => (inicial ? inicial.filas.map(desempacar) : []));
  const [listo, setListo] = useState<boolean>(Boolean(inicial));
  const [cargando, setCargando] = useState(false);
  const [errorCarga, setErrorCarga] = useState(false);
  const listaRef = useRef<ProspectoMapa[]>(prospectos);
  const ponerLista = useCallback((nueva: ProspectoMapa[]) => {
    listaRef.current = nueva;
    setProspectos(nueva);
  }, []);
  const [generadoEn, setGeneradoEn] = useState(inicial?.generadoEn ?? resumen?.generadoEn ?? '');
  /** La marca de agua del delta: hasta aquí ya sabemos. */
  const marca = useRef<string | null>(inicial?.marca ?? null);
  const conocidos = useRef<Set<string>>(new Set(prospectos.map((p) => p.id)));
  const [recientes, setRecientes] = useState<Set<string>>(new Set());

  // ── LOS TEXTOS LARGOS, A PEDIDO (FE-16) ──────────────────────────────────
  // `notas` y los mensajes del agente experto son 15.3 MB del universo y solo
  // se pintan en las tarjetas abiertas, el popup de calles y el CSV. Se piden
  // por id y se guardan aquí. El ref es la verdad (el exportador de CSV lo lee
  // en cuanto llega, sin esperar un render); el estado es la copia que hace
  // repintar las tarjetas.
  const textosRef = useRef<Map<string, TextosProspecto>>(new Map());
  const [textos, setTextos] = useState<ReadonlyMap<string, TextosProspecto>>(() => new Map());
  const pedidos = useRef<Set<string>>(new Set());
  const pedirTextos = useCallback(async (ids: string[]): Promise<void> => {
    const faltan = [...new Set(ids)].filter((id) => !pedidos.current.has(id));
    if (faltan.length === 0) return;
    faltan.forEach((id) => pedidos.current.add(id));
    for (let i = 0; i < faltan.length; i += IDS_POR_TANDA) {
      const tanda = faltan.slice(i, i + IDS_POR_TANDA);
      try {
        const r = await fetch('/api/admin/mapa-prospectos/textos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: tanda }),
        });
        if (!r.ok) throw new Error(String(r.status));
        const { textos: llegaron } = (await r.json()) as { textos: TextosProspecto[] };
        for (const t of llegaron) textosRef.current.set(t.id, t);
        // Al que NO contestó (borrado entre el listado y esta pregunta) se le
        // anota "sin textos": si no, la tarjeta lo esperaría para siempre y
        // sus botones se quedarían apagados.
        for (const id of tanda) if (!textosRef.current.has(id)) textosRef.current.set(id, SIN_TEXTOS(id));
      } catch {
        // Se sueltan para que un reintento (otro render, otro clic) los
        // vuelva a pedir — un fallo de red no puede apagar la tarjeta para
        // toda la sesión.
        tanda.forEach((id) => pedidos.current.delete(id));
      }
    }
    setTextos(new Map(textosRef.current));
  }, []);

  // ── Filtros y orden (orden del 17-ago: "filtro y orden, muy chingón") ────
  const [filtros, setFiltros] = useState<Filtros>(SIN_FILTROS);
  const [filtrosAbiertos, setFiltrosAbiertos] = useState(false);
  const filtrosActivos = contarFiltrosActivos(filtros);
  const filtrados = useMemo(() => filtrarProspectos(prospectos, filtros, ahoraMs()), [prospectos, filtros]);
  // Las plazas con coordenadas (centro del radio): promedio por ciudad.
  const plazas = useMemo(() => plazasDe(prospectos), [prospectos]);
  const ordenar = useCallback((lista: ProspectoMapa[]) => ordenarProspectos(lista, filtros.orden), [filtros.orden]);
  // Ordenar 33 mil filas es caro y el render lo pedía DOS veces (el ala y la rejilla de abajo). Una sola vez por cambio de filtro/orden.
  // Los tres filtros rápidos de la barra: el segmento ES el filtro de giros del cajón (un solo estado); estado y vendedor se aplican
  // encima de los del cajón y mueven TODO lo de abajo (cifras, mapa, embudo, tablas, más cerrables y el CSV).
  const [entidad, setEntidad] = useState<string | null>(estadoInicial ?? null);
  const [vendedor, setVendedor] = useState<string>('');
  const vista = useMemo(() => filtrados.filter((p) => (entidad === null || p.entidad === entidad)
    && (vendedor === '' || (vendedor === SIN_VENDEDOR ? !p.vendedorId : p.vendedorId === vendedor))), [filtrados, entidad, vendedor]);
  const ordenados = useMemo(() => ordenar(vista), [ordenar, vista]);

  const [exportando, setExportando] = useState(false);
  const [errorExport, setErrorExport] = useState<string | null>(null);
  const exportarCsv = async () => {
    const lista = ordenados;
    setExportando(true);
    setErrorExport(null);
    try {
      // ADM-8 (auditoría 24): la exportación no dejaba NINGÚN rastro — un
      // clic descargaba hasta 33k filas con teléfono/correo de decisores
      // sin una sola entrada en bitácora. Se registra ANTES de armar el
      // archivo (si el navegador se cierra a medio streaming, el intento ya
      // quedó firmado) con el conteo y los filtros elegidos — nunca los
      // datos de los prospectos. A37-S06-05: FAIL-CLOSED — si el registro
      // falla (sesión/MFA vencida, red) NO hay descarga: datos personales
      // (LFPDPPP) sin rastro no salen.
      await accionRegistrarExportacion(lista.length, {
        giros: filtros.giros ? [...filtros.giros] : null,
        etapas: filtros.etapas ? [...filtros.etapas] : null,
        fuentes: filtros.fuentes ? [...filtros.fuentes] : null,
        tamanos: filtros.tamanos ? [...filtros.tamanos] : null,
        minUrgencia: filtros.minUrgencia, soloTel: filtros.soloTel, soloDecisor: filtros.soloDecisor,
        orden: filtros.orden, minCompletitud: filtros.minCompletitud,
        minSimilitud: filtros.minSimilitud, minNecesidad: filtros.minNecesidad,
        sinToqueDias: filtros.sinToqueDias, soloMensajeIA: filtros.soloMensajeIA, soloVacante: filtros.soloVacante,
        radioKm: filtros.radioKm, entidad, vendedor: vendedor || null,
      });
      // La columna `notas` ya no viene en el listado: se pide para las filas
      // que se van a exportar (en tandas) ANTES de armar el archivo. El CSV
      // sale igual de completo que antes; lo que cambió es cuándo se paga.
      const ids = lista.map((p) => p.id);
      await pedirTextos(ids);
      // A37-S06-06: si algún lote de textos falló, el CSV saldría "completo"
      // con la columna notas vacía: se aborta con aviso en vez de éxito falso.
      const faltan = idsSinTextos(ids, textosRef.current);
      if (faltan.length > 0) {
        setErrorExport(tx('mapa_prospectos_cerebro.no_se_pudieron_cargar_las_notas', { length: faltan.length }));
        return;
      }
      const blob = new Blob([csvDe(lista, textosRef.current)], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      // El día de México: descargado a las 19:00 el archivo se llamaba con la
      // fecha de mañana, y el orden por nombre de dos exports seguidos mentía.
      a.download = `cerebro-prospectos-${hoyMx()}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setErrorExport(tx('mapa_prospectos_cerebro.no_se_pudo_registrar_la_exportacion'));
    } finally {
      setExportando(false);
    }
  };

  // ── El toque se registra solo (0130): al abrir WhatsApp/correo, fila al
  // historial — fuego y olvido, el link abre igual aunque la red falle. ────
  const tocar = (id: string, canal: 'whatsapp' | 'correo') => {
    // leerONull atrapa el rechazo (sin «Uncaught (in promise)») y deja el evento
    // registrado: el toque que no llegó al historial no se pierde en silencio,
    // pero el link abre igual y al usuario no se le avisa (fuego y olvido).
    void leerONull('cerebro.toque_no_registrado', fetch('/api/admin/mapa-prospectos/toque', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, canal, estado: 'iniciado' }),
    }));
  };

  // ── El agente experto en vivo: afinar el mensaje de UNA tarjeta ──────────
  const [afinando, setAfinando] = useState<string | null>(null);
  const [avisosIa, setAvisosIa] = useState<Map<string, { texto: string; error: boolean }>>(new Map());
  const ponerAviso = (id: string, a: { texto: string; error: boolean } | null) =>
    setAvisosIa((antes) => { const n = new Map(antes); if (a) n.set(id, a); else n.delete(id); return n; });
  const afinar = async (id: string) => {
    setAfinando(id);
    ponerAviso(id, null);
    try {
      const r = await fetch('/api/admin/mapa-prospectos/mensaje', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      }).then((resp) => leerRespuestaMensaje(resp, tx), () => ({ ok: false as const, error: tx('mapa_prospectos_detalle.no_se_pudo_contactar_al_servidor') }));
      if (!r.ok) { ponerAviso(id, { texto: r.error, error: true }); return; } // el boton sigue con la plantilla
      if (r.aviso) ponerAviso(id, { texto: r.aviso, error: false });
      const m = r.datos;
      // El texto recién redactado entra al cache de textos (es lo que abre el
      // botón) y la fila del listado solo se entera de la MARCA.
      textosRef.current.set(id, {
        id,
        notas: textosRef.current.get(id)?.notas ?? null,
        mensajeWaIa: m.mensajeWaIa, correoAsuntoIa: m.correoAsuntoIa, correoCuerpoIa: m.correoCuerpoIa,
      });
      pedidos.current.add(id);
      setTextos(new Map(textosRef.current));
      ponerLista(listaRef.current.map((p) => (p.id === id ? { ...p, mensajesGeneradosEn: m.mensajesGeneradosEn } : p)));
    } finally {
      setAfinando(null);
    }
  };

  // ── EL LATIDO, POR DELTA Y CON LA PESTAÑA A LA VISTA (FE-16) ────────────
  // Antes: cada 5 min, la cartera ENTERA (~33 MB), mirara alguien o no. Ahora
  // se pide `?desde=` la última marca — en reposo, cero filas — y solo
  // mientras la pestaña está visible (ver latido.ts).
  const aplicar = useCallback((d: DatosMapa): number => {
    if (d.marca) marca.current = d.marca;
    setGeneradoEn(d.generadoEn);
    const llegaron = d.filas.map(desempacar);
    const antes = listaRef.current;
    let siguiente: ProspectoMapa[];
    if (!d.delta) {
      siguiente = llegaron;
    } else if (llegaron.length === 0) {
      siguiente = antes;
    } else {
      // Los que ya estaban se reemplazan EN SU LUGAR (el orden del listado es
      // created_at desc y el orden "recientes" vive de él); los que no
      // estaban son altas y van hasta arriba, el más nuevo primero.
      const cambios = new Map(llegaron.map((p) => [p.id, p]));
      const conocidosYa = new Set(antes.map((p) => p.id));
      const altas = llegaron.filter((p) => !conocidosYa.has(p.id)).reverse();
      siguiente = [...altas, ...antes.map((p) => cambios.get(p.id) ?? p)];
    }
    // La PRIMERA entrega del detalle (venía vacío) no es «llegaron 33 mil nuevos»: se anotan como conocidos sin encender el destello.
    const primera = antes.length === 0 && conocidos.current.size === 0;
    const nuevos = new Set(llegaron.filter((p) => !conocidos.current.has(p.id)).map((p) => p.id));
    llegaron.forEach((p) => conocidos.current.add(p.id));
    ponerLista(siguiente);
    if (nuevos.size && !primera) setRecientes(nuevos);
    return siguiente.length;
  }, [ponerLista]);

  const pedirMapa = useCallback(async (desde: string | null): Promise<DatosMapa | null> => {
    const url = desde
      ? `/api/admin/mapa-prospectos?desde=${encodeURIComponent(desde)}`
      : '/api/admin/mapa-prospectos';
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) return null; // el mapa vigente sigue; no se pinta un fallo como vacío
    const d = (await r.json()) as DatosMapa;
    return d.fallo ? null : d;
  }, []);

  // El detalle de la cartera, a pedido: al montar (sin bloquear la primera pintura) y con «Reintentar» si falló.
  const cargarDetalle = useCallback(async () => {
    setCargando(true);
    setErrorCarga(false);
    try {
      const d = await pedirMapa(null);
      if (!d) throw new Error('sin detalle');
      aplicar(d);
      setListo(true);
    } catch {
      setErrorCarga(true);
    } finally {
      setCargando(false);
    }
  }, [aplicar, pedirMapa]);
  const detalleSolicitado = useRef(false);
  useEffect(() => {
    if (listo || detalleSolicitado.current) return;
    detalleSolicitado.current = true;
    void cargarDetalle();
  }, [listo, cargarDetalle]);

  useEffect(() => (!listo ? undefined : arrancarLatido({
    intervaloMs: LATIDO_MS,
    ...visibilidadDelNavegador(),
    latir: async () => {
      try {
        const d = await pedirMapa(marca.current);
        if (!d) return;
        const cuantos = aplicar(d);
        // UN DELTA NO PUEDE VER UNA BAJA: una fila borrada no se actualiza,
        // desaparece. El servidor manda su conteo y, cuando no cuadra con el
        // nuestro, se pide la carga completa — que es exactamente lo que se
        // dejó de hacer cada cinco minutos, y aquí solo pasa cuando de verdad
        // se fue alguien.
        if (d.delta && d.total !== null && d.total !== cuantos) {
          const completo = await pedirMapa(null);
          if (completo) aplicar(completo);
        }
      } catch { /* sin red: el mapa vigente sigue */ }
    },
  })), [listo, aplicar, pedirMapa]);

  // ── LO QUE SE CUENTA: del resumen del servidor hasta que llega el detalle; después, de la vista filtrada ───────────────────────
  // Mismo universo y misma definición de «vivo» (ver prospectos-mapa.ts › indiceProspectos): al llegar el detalle sin filtros, las cifras
  // no cambian. Lo que SOLO el detalle sabe (urgentes: sale de las notas) se dice «cargando» y no se rellena con un cero.
  const resumenEntidad = entidad !== null ? resumen?.porEntidad[entidad] ?? null : null;
  const totalCifra = listo ? vista.length : entidad !== null ? resumenEntidad?.n ?? (resumen ? 0 : null) : resumen?.total ?? null;
  const conTelefono = listo ? vista.filter((p) => p.telefono).length
    : entidad !== null ? resumenEntidad?.conTelefono ?? (resumen ? 0 : null) : resumen?.conTelefono ?? null;
  const conDecisor = listo ? vista.filter((p) => p.contacto).length
    : entidad !== null ? resumenEntidad?.conDecisor ?? (resumen ? 0 : null) : resumen?.conDecisor ?? null;
  const urgentes = useMemo(() => vista.filter((p) => p.urgencia >= 70).length, [vista]);
  const sinPlaza = listo ? vista.filter((p) => !p.entidad).length : entidad !== null ? 0 : resumen?.sinPlaza ?? 0;

  /** Prospectos por estado con los filtros del cajón y el vendedor, SIN el filtro de estado: es la lista de opciones y la cobertura. */
  const porEstado = useMemo(() => {
    const m = new Map<string, { n: number; tel: number | null; dec: number | null }>();
    if (listo) {
      for (const p of filtrados) {
        if (!p.entidad) continue;
        if (vendedor !== '' && (vendedor === SIN_VENDEDOR ? Boolean(p.vendedorId) : p.vendedorId !== vendedor)) continue;
        const f = m.get(p.entidad) ?? { n: 0, tel: 0, dec: 0 };
        f.n += 1;
        if (p.telefono) f.tel! += 1;
        if (p.contacto) f.dec! += 1;
        m.set(p.entidad, f);
      }
    } else if (resumen) {
      for (const [k, e] of Object.entries(resumen.porEntidad)) m.set(k, { n: e.n, tel: e.conTelefono, dec: e.conDecisor });
    }
    return m;
  }, [listo, filtrados, vendedor, resumen]);
  /** Orden por prospectos, desempate por nombre (nunca un orden no único). */
  const filasEstado = useMemo(() => [...porEstado.entries()]
    .filter(([, f]) => f.n > 0)
    .sort((a, b) => (b[1].n - a[1].n) || a[0].localeCompare(b[0], 'es'))
    .map(([nombre, f]) => ({ nombre, ...f })), [porEstado]);
  const maxEstado = Math.max(1, ...filasEstado.map((f) => f.n));

  const porEtapa = useMemo(() => {
    const m = new Map<string, number>();
    if (listo) for (const p of vista) { const k = etapaVisible(p.estado); m.set(k, (m.get(k) ?? 0) + 1); }
    else if (resumen) {
      const fuente = entidad !== null ? resumenEntidad?.porEtapa ?? {} : resumen.porEtapa;
      for (const [k0, n] of Object.entries(fuente)) { const k = etapaVisible(k0); m.set(k, (m.get(k) ?? 0) + n); }
    }
    return m;
  }, [listo, vista, resumen, entidad, resumenEntidad]);
  const itemsEmbudo = useMemo(() => ORDEN_EMBUDO.filter((e) => (porEtapa.get(e) ?? 0) > 0).map((e) => ({
    clave: e, etiqueta: nombreEtapaTr(e, tx), valor: porEtapa.get(e) ?? 0, texto: numero(porEtapa.get(e) ?? 0, idioma),
  })), [porEtapa, tx, idioma]);

  /** La cartera por vendedor: solo con el detalle (el resumen no trae el vendedor) y solo si la lista de vendedores se leyó. */
  const itemsVendedor = useMemo(() => {
    if (!listo || vendedores === null) return [];
    const nombre = new Map(vendedores.map((v) => [v.id, v.nombre]));
    const m = new Map<string, number>();
    for (const p of vista) { const k = p.vendedorId ?? SIN_VENDEDOR; m.set(k, (m.get(k) ?? 0) + 1); }
    return [...m.entries()]
      .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .map(([k, n]) => ({
        clave: k,
        etiqueta: k === SIN_VENDEDOR ? tx('cer17.sin_vendedor') : nombre.get(k) ?? tx('cer17.vendedor_sin_cuenta'),
        valor: n, texto: numero(n, idioma),
      }));
  }, [listo, vendedores, vista, tx, idioma]);

  // ── EL MAPA: puntos con coordenadas reales (nunca estimadas), la ficha del que se toca ────────────────────────────────────────
  const puntos = useMemo<PuntoCartera[]>(() => vista
    .filter((p) => p.lat !== null && p.lng !== null)
    .map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, nivel: nivelUrgencia(p) })), [vista]);
  const [elegido, setElegido] = useState<string | null>(null);
  const ficha = useMemo(() => (elegido ? listaRef.current.find((p) => p.id === elegido) ?? null : null),
    // `prospectos` invalida la ficha cuando el latido trae cambios del prospecto abierto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [elegido, prospectos]);
  const encuadre = `${entidad ?? ''}|${vendedor}|${filtrosActivos}|${[...(filtros.giros ?? [])].join('+')}`;
  const textosMapa = useMemo(() => ({
    estilos: { claro: tx('cer17.estilo_claro'), mapa: tx('cer17.estilo_mapa'), oscuro: tx('cer17.estilo_oscuro'), satelite: tx('cer17.estilo_satelite') },
    grupoEstilos: tx('cer17.grupo_estilos'), grupoControles: tx('cer17.grupo_controles'),
    acercar: tx('a1r4.acercar'), alejar: tx('a1r4.alejar'), norte: tx('cer17.norte'), sinFondo: tx('cer17.sin_fondo'),
    tituloLeyenda: tx('cer16.leyenda_urgencia'),
    niveles: Object.fromEntries(NIVELES_URGENCIA.map((n) => [n, rotuloNivel(n, tx)])) as Record<NivelUrgencia, string>,
  }), [tx]);

  // Los textos largos de LO QUE SE PINTA (la ficha abierta y los 12 más cerrables), no de la cartera entera. El cache descarta lo ya pedido.
  const idsVisibles = useMemo(
    () => [...new Set([...ordenados.slice(0, 12).map((p) => p.id), ...(elegido ? [elegido] : [])])],
    [ordenados, elegido],
  );
  useEffect(() => { void pedirTextos(idsVisibles); }, [idsVisibles, pedirTextos]);

  /** Una cifra de la tira: sin lectura NO es un cero, es «no se pudo leer» (la página ya avisó de la avería). */
  const cifra = (etiqueta: string, valor: number | null) => (valor === null
    ? { etiqueta, valor: null, estado: 'error' as const, mensaje: tr.t('mapa.sinLectura') }
    : { etiqueta, valor, conteo: true as const });

  const segmento = filtros.giros === null || filtros.giros.size === 0 ? '' : filtros.giros.size === 1 ? [...filtros.giros][0] : '__varios';
  const hayFiltros = filtrosActivos > 0 || entidad !== null || vendedor !== '';
  const quitarFiltros = () => { setFiltros(SIN_FILTROS); setEntidad(null); setVendedor(''); };

  /** Con el detalle ya leído y la vista no vacía: nadie tiene coordenadas NI plaza conocida (la demo local, una cartera recién importada). */
  const sinUbicacion = listo && vista.length > 0 && puntos.length === 0 && filasEstado.length === 0 && ficha === null;
  const mapa = (() => {
    if (puntos.length > 0) {
      return (
        <MapaCartera puntos={puntos} elegido={elegido} onElegir={setElegido} encuadre={encuadre}
          nota={tx('cer17.nota_mapa', { n: numero(puntos.length, idioma) })} etiqueta={tx('mapa_prospectos_cerebro.mapa_de_la_cartera')} textos={textosMapa} />
      );
    }
    if (!listo && !errorCarga) return <EsqTarjetaV2 alto={320} />;
    if (!listo) {
      return (
        <p className="adm-vacio-linea" role="status">
          {tr.t('mapa.errorCarga')}{' '}
          <Boton tamano="sm" onClick={() => void cargarDetalle()} disabled={cargando}>{tr.t('mapa.reintentar')}</Boton>
        </p>
      );
    }
    return (
      <p className="adm-vacio-linea">
        {vista.length === 0 ? tx('mapa_prospectos_cerebro.ningun_prospecto_pasa_el_filtro') : tx('cer17.sin_coordenadas')}
        {hayFiltros ? <>{' '}<Boton tamano="sm" variante="ghost" onClick={quitarFiltros}>{tx('cer17.quitar_filtros')}</Boton></> : null}
      </p>
    );
  })();

  return (
    <div className="cer-raiz">
      {/* ── Filtros rápidos: estado, segmento y vendedor; el resto vive en el cajón. Mueven todo lo de abajo. ── */}
      <div className="cer-barra" role="group" aria-label={tx('mapa_prospectos_cerebro.filtros')}>
        <CampoSelect etiqueta={tx('cer17.filtro_estado')} value={entidad ?? ''} onChange={(e) => { setEntidad(e.target.value || null); setElegido(null); }}>
          <option value="">{tx('cer17.todos_los_estados')}</option>
          {entidad !== null && !porEstado.has(entidad) ? <option value={entidad}>{entidad}</option> : null}
          {filasEstado.map((f) => <option key={f.nombre} value={f.nombre}>{`${f.nombre} · ${numero(f.n, idioma)}`}</option>)}
        </CampoSelect>
        <CampoSelect etiqueta={tx('cer17.filtro_segmento')} value={segmento} disabled={!listo}
          onChange={(e) => { const v = e.target.value; if (v === '__varios') return; setFiltros((f) => ({ ...f, giros: v ? new Set([v as Giro]) : null })); }}>
          <option value="">{tx('cer17.todos_los_segmentos')}</option>
          {segmento === '__varios' ? <option value="__varios">{tx('cer17.varios_segmentos')}</option> : null}
          {GIROS.map((g) => <option key={g} value={g}>{nombreGiroTr(g, tx)}</option>)}
        </CampoSelect>
        {vendedores !== null ? (
          <CampoSelect etiqueta={tx('cer17.filtro_vendedor')} value={vendedor} disabled={!listo} onChange={(e) => setVendedor(e.target.value)}>
            <option value="">{tx('cer17.todos_los_vendedores')}</option>
            <option value={SIN_VENDEDOR}>{tx('cer17.sin_vendedor')}</option>
            {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
          </CampoSelect>
        ) : null}
        <div className="cer-barra__acciones">
          <Boton tamano="sm" icono={<Icono icono={SlidersHorizontal} />} onClick={() => setFiltrosAbiertos(true)} disabled={!listo}>
            {tx('cer17.mas_filtros')}{filtrosActivos ? ` · ${filtrosActivos}` : ''}
          </Boton>
          {hayFiltros ? <Boton tamano="sm" variante="ghost" onClick={quitarFiltros}>{tx('cer17.quitar_filtros')}</Boton> : null}
        </div>
      </div>

      <TiraCifras etiqueta={tx('mapa_prospectos_cerebro.cartera_filtrada')} items={observadas(uniformes([
        cifra(tx('mapa_prospectos_cerebro.prospectos'), totalCifra),
        cifra(tx('mapa_prospectos_cerebro.con_telefono'), conTelefono),
        cifra(tx('mapa_prospectos_cerebro.con_decisor'), conDecisor),
        {
          etiqueta: tx('mapa_prospectos_cerebro.urgentes'), nota: tx('mapa_prospectos_cerebro.urgencia_de_70_o_mas'),
          ...(listo
            ? { valor: urgentes, conteo: true as const }
            : { valor: null, estado: 'vacio' as const, mensaje: errorCarga ? tr.t('mapa.errorCarga') : tr.t('mapa.cargando') }),
        },
      ]), tx('a1r4.observado'))} />

      {sinUbicacion ? (
        // Sin coordenadas ni plaza conocida no hay mapa ni ranking que enseñar: una sola línea lo dice (nunca un mapa vacío).
        <Tarjeta titulo={tx('mapa_prospectos_cerebro.donde_vive_la_cartera')}>
          <p className="adm-vacio-linea">
            {tx('cer17.sin_ubicacion')}
            {hayFiltros ? <>{' '}<Boton tamano="sm" variante="ghost" onClick={quitarFiltros}>{tx('cer17.quitar_filtros')}</Boton></> : null}
          </p>
        </Tarjeta>
      ) : (
        <FilaTarjetas variante="8-4" className="cer-fila-mapa">
          <Tarjeta titulo={tx('mapa_prospectos_cerebro.donde_vive_la_cartera')} className="cer-mapa-tarjeta">
            {mapa}
            {listo && vista.length > puntos.length && puntos.length > 0 ? (
              <p className="cer-nota">{tr.tp('mapa.sinPunto', vista.length - puntos.length)}</p>
            ) : null}
          </Tarjeta>
          {ficha ? (
            <Tarjeta titulo={tx('cer17.ficha_titulo')} className="cer-ficha-lateral"
              acciones={(
                <Tooltip texto={tx('cer17.cerrar_ficha')}>
                  <Boton tamano="sm" variante="ghost" onClick={() => setElegido(null)} icono={<Icono icono={X} />}><span className="rv-sr">{tx('cer17.cerrar_ficha')}</span></Boton>
                </Tooltip>
              )}>
              <TarjetaProspecto p={ficha} t={textos.get(ficha.id)} plana nuevo={recientes.has(ficha.id)} afinando={afinando === ficha.id} onAfinar={afinar} onToque={tocar} avisoIa={avisosIa.get(ficha.id) ?? null} />
            </Tarjeta>
          ) : (
            <Tarjeta titulo={tr.t('mapa.rankingTitulo')} className="cer-estados">
              {filasEstado.length === 0 ? (
                <p className="adm-vacio-linea">{tr.t('mapa.rankingVacio')}</p>
              ) : (
                <ol className="cer-estados__lista">
                  {filasEstado.slice(0, 10).map((f) => (
                    <li key={f.nombre}>
                      <button type="button" className="rv-btn rv-btn--ghost cer-estados__fila" aria-pressed={entidad === f.nombre}
                        onClick={() => { setEntidad(entidad === f.nombre ? null : f.nombre); setElegido(null); }}>
                        <span className="cer-estados__nombre">{f.nombre}</span>
                        <b>{numero(f.n, idioma)}</b>
                        <svg className="cer-estados__pista" width="100%" height="4" aria-hidden="true">
                          <rect x="0" y="0" height="4" rx="2" width={`${Math.max(2, (f.n / maxEstado) * 100).toFixed(2)}%`} />
                        </svg>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              <p className="cer-nota">{puntos.length > 0 ? tx('cer17.pista_punto') : null} {tr.t('mapa.sinPlaza', { n: numero(sinPlaza, idioma) })}</p>
            </Tarjeta>
          )}
        </FilaTarjetas>
      )}

      <FilaTarjetas variante="6-6" className="cer-fila-baja">
        <Tarjeta titulo={tx('cer17.embudo_titulo')} estado={!listo && !resumen ? 'error' : 'ok'} mensaje={tr.t('mapa.sinLectura')}>
          {itemsEmbudo.length === 0
            ? <p className="adm-vacio-linea">{tx('mapa_prospectos_cerebro.ningun_prospecto_pasa_el_filtro')}</p>
            : <BarList etiqueta={tx('mapa_prospectos_cerebro.prospectos_por_etapa_del_embudo')} items={itemsEmbudo} />}
        </Tarjeta>
        <Tarjeta titulo={tx('cer17.por_vendedor_titulo')}>
          {vendedores === null ? (
            <p className="adm-vacio-linea">{tx('cer17.vendedores_sin_lectura')}</p>
          ) : !listo ? (
            <p className="adm-vacio-linea">{errorCarga ? tr.t('mapa.errorCarga') : tr.t('mapa.cargando')}</p>
          ) : itemsVendedor.length === 0 ? (
            <p className="adm-vacio-linea">{tx('mapa_prospectos_cerebro.ningun_prospecto_pasa_el_filtro')}</p>
          ) : (
            <BarList etiqueta={tx('cer17.por_vendedor_titulo')} items={itemsVendedor} />
          )}
        </Tarjeta>
      </FilaTarjetas>

      {/* La tabla equivalente del mapa: el mismo conteo por estado, con teléfono y decisor, para leerlo exacto y con teclado. */}
      {filasEstado.length > 0 ? (
      <Tarjeta titulo={tx('mapa_prospectos_cerebro.cobertura_por_estado')} className="cer-tabla-estados">
        <TablaBase tarjetaMovil
          etiqueta={tx('mapa_prospectos_cerebro.prospectos_por_estado')} idFila={(f) => f.nombre} filas={filasEstado}
          vacio={{ titulo: tr.t('mapa.rankingVacio') }}
          columnas={[
            { id: 'estado', titulo: tx('a1r4.col_estado'), principal: true, celda: (f) => f.nombre },
            { id: 'n', titulo: tx('mapa_prospectos_cerebro.prospectos'), alinear: 'der', celda: (f) => numero(f.n, idioma) },
            { id: 'tel', titulo: tx('mapa_prospectos_cerebro.con_telefono'), alinear: 'der', celda: (f) => (f.tel === null ? '—' : numero(f.tel, idioma)) },
            { id: 'dec', titulo: tx('mapa_prospectos_cerebro.con_decisor'), alinear: 'der', celda: (f) => (f.dec === null ? '—' : numero(f.dec, idioma)) },
          ]}
        />
      </Tarjeta>
      ) : null}

      <Tarjeta titulo={ordenados.length >= 12 ? tx('mapa_prospectos_cerebro.los_12_mas_cerrables_del_pais') : tx('cer17.mas_cerrables')} estado={!listo ? 'cargando' : ordenados.length === 0 ? 'vacio' : 'ok'} esqueleto={<EsqTarjetaV2 alto={240} />}
        mensaje={tx('mapa_prospectos_cerebro.ningun_prospecto_pasa_el_filtro')} detalle={tx('mapa_prospectos_cerebro.quita_criterios_del_cajon_de_filtros')}>
        <div className="cer-grid">
          {ordenados.slice(0, 12).map((p) => (
            <TarjetaProspecto key={p.id} p={p} t={textos.get(p.id)} plana nuevo={recientes.has(p.id)} afinando={afinando === p.id} onAfinar={afinar} onToque={tocar} avisoIa={avisosIa.get(p.id) ?? null} />
          ))}
        </div>
      </Tarjeta>

      <Disclosure titulo={tx('mapa_prospectos_cerebro.como_se_calculan_los_porcentajes')} resumen={tx('mapa_prospectos_cerebro.estimaciones_deterministas_no_mediciones')}>
        <div className="cer-criterios">
          <p>{criterioScoreTr('urgencia', tx)}</p>
          <p>{criterioScoreTr('cierre', tx)}</p>
          <p>{criterioScoreTr('datos', tx)}</p>
          <p>{criterioScoreTr('similitud', tx)}</p>
          <p>{criterioScoreTr('necesidad', tx)}</p>
          <p suppressHydrationWarning>{tx('mapa_prospectos_cerebro.puntos_en_el_mapa_solo_prospectos', { fechaHoraMx: fechaHoraMx(generadoEn, idioma) })}</p>
        </div>
      </Disclosure>

      {/* ── Filtros y orden (cajón) ─────────────────────────────────────── */}
      <Drawer abierto={filtrosAbiertos} onCerrar={() => setFiltrosAbiertos(false)} titulo={tx('mapa_prospectos_cerebro.filtros_del_cerebro')}
        descripcion={tx('mapa_prospectos_cerebro.de_prospectos_pasan_el_filtro', { numero: numero(vista.length, idioma), numero2: numero(prospectos.length, idioma) })}
        pie={(
          <>
            <Boton variante="ghost" onClick={() => setFiltros(SIN_FILTROS)}>{tx('mapa_prospectos_cerebro.limpiar_todo')}</Boton>
            <Boton variante="primary" icono={<Icono icono={Download} />} disabled={exportando} onClick={() => void exportarCsv()}>
              {exportando ? tx('mapa_prospectos_cerebro.preparando') : tx('mapa_prospectos_cerebro.exportar_csv', { n: numero(vista.length, idioma) })}
            </Boton>
          </>
        )}>
        <div className="cer-filtros">
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.categoria')}>
            <div className="cer-chips">
              {GIROS.map((g) => (
                <Opcion key={g} activo={filtros.giros?.has(g) ?? false} onClick={() => setFiltros((f) => ({ ...f, giros: alternarEnSet(f.giros, g) }))}>
                  {nombreGiroTr(g, tx)} · {numero(prospectos.filter((p) => p.giro === g).length, idioma)}
                </Opcion>
              ))}
            </div>
          </Fieldset>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.etapa_del_embudo')}>
            <div className="cer-chips">
              {ORDEN_EMBUDO.map((e) => (
                <Opcion key={e} etapa={e} activo={filtros.etapas?.has(e) ?? false} onClick={() => setFiltros((f) => ({ ...f, etapas: alternarEnSet(f.etapas, e) }))}>
                  {nombreEtapaTr(e, tx)}
                </Opcion>
              ))}
            </div>
          </Fieldset>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.tamano_personal_denue')}>
            <div className="cer-chips">
              {TAMANOS_UI.map((t) => (
                <Opcion key={t} activo={filtros.tamanos?.has(t) ?? false} onClick={() => setFiltros((f) => ({ ...f, tamanos: alternarEnSet(f.tamanos, t) }))}>
                  {t === 'n/d' ? tx('mapa_prospectos_cerebro.sin_dato') : t}
                </Opcion>
              ))}
            </div>
          </Fieldset>
          <Fieldset leyenda={tx('trust_safety.fuente')}>
            <div className="cer-chips">
              {fuentesTr(tx).map((f) => (
                <Opcion key={f.clave} activo={filtros.fuentes?.has(f.clave) ?? false} onClick={() => setFiltros((v) => ({ ...v, fuentes: alternarEnSet(v.fuentes, f.clave) }))}>
                  {f.nombre}
                </Opcion>
              ))}
            </div>
          </Fieldset>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.alcanzables')}>
            <div className="cer-chips">
              <Opcion activo={filtros.soloTel} onClick={() => setFiltros((f) => ({ ...f, soloTel: !f.soloTel }))}>{tx('mapa_prospectos_cerebro.con_telefono')}</Opcion>
              <Opcion activo={filtros.soloDecisor} onClick={() => setFiltros((f) => ({ ...f, soloDecisor: !f.soloDecisor }))}>{tx('mapa_prospectos_cerebro.con_decisor')}</Opcion>
              <Opcion activo={filtros.soloMensajeIA} onClick={() => setFiltros((f) => ({ ...f, soloMensajeIA: !f.soloMensajeIA }))}>{tx('mapa_prospectos_cerebro.mensaje_listo')}</Opcion>
              <Opcion activo={filtros.soloVacante} onClick={() => setFiltros((f) => ({ ...f, soloVacante: !f.soloVacante }))}>{tx('mapa_prospectos_cerebro.con_vacante')}</Opcion>
            </div>
          </Fieldset>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.urgencia_minima')}>
            <Elige etiqueta={tx('mapa_prospectos_cerebro.urgencia_minima')} valor={filtros.minUrgencia} valores={[0, 50, 70] as const}
              rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.todas') : `≥${v}%`)} onChange={(v) => setFiltros((f) => ({ ...f, minUrgencia: v }))} />
          </Fieldset>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.similitud_icp_minima')} ayuda={criterioScoreTr('similitud', tx)}>
            <Elige etiqueta={tx('mapa_prospectos_cerebro.similitud_icp_minima')} valor={filtros.minSimilitud} valores={[0, 40, 65, 85] as const}
              rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.todas') : `≥${v}%`)} onChange={(v) => setFiltros((f) => ({ ...f, minSimilitud: v }))} />
          </Fieldset>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.necesidad_minima')} ayuda={criterioScoreTr('necesidad', tx)}>
            <Elige etiqueta={tx('mapa_prospectos_cerebro.necesidad_minima')} valor={filtros.minNecesidad} valores={[0, 40, 65, 85] as const}
              rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.todas') : `≥${v}%`)} onChange={(v) => setFiltros((f) => ({ ...f, minNecesidad: v }))} />
          </Fieldset>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.datos_completos')}>
            <Elige etiqueta={tx('mapa_prospectos_cerebro.datos_completos')} valor={filtros.minCompletitud} valores={[0, 50, 75] as const}
              rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.todos') : `≥${v}%`)} onChange={(v) => setFiltros((f) => ({ ...f, minCompletitud: v }))} />
          </Fieldset>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.sin_toque_en')}>
            <Elige etiqueta={tx('mapa_prospectos_cerebro.sin_toque_en')} valor={filtros.sinToqueDias} valores={[0, 7, 14, 30] as const}
              rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.todos') : tx('mapa_prospectos_cerebro.dias', { v }))} onChange={(v) => setFiltros((f) => ({ ...f, sinToqueDias: v }))} />
          </Fieldset>
          <CampoSelect etiqueta={tx('mapa_prospectos_cerebro.ordenar_por')} value={filtros.orden}
            onChange={(e) => setFiltros((f) => ({ ...f, orden: e.target.value as Filtros['orden'] }))}>
            <option value="cierre">{tx('mapa_prospectos_cerebro.cierre')}</option>
            <option value="urgencia">{tx('mapa_prospectos_cerebro.urgencia')}</option>
            <option value="similitud">{tx('mapa_prospectos_cerebro.similitud_icp')}</option>
            <option value="necesidad">{tx('mapa_prospectos_cerebro.necesidad')}</option>
            <option value="completos">{tx('mapa_prospectos_cerebro.datos_completos')}</option>
            <option value="recientes">{tx('mapa_prospectos_cerebro.recientes')}</option>
          </CampoSelect>
          <Campo etiqueta={tx('mapa_prospectos_cerebro.cerca_de_plaza')} ayuda={tx('mapa_prospectos_cerebro.elige_una_ciudad_de_la_lista')}>
            <input className="rv-ctl" list="cerebro-plazas" placeholder={tx('mapa_prospectos_cerebro.escribe_una_ciudad')} defaultValue={filtros.centro?.nombre ?? ''}
              onChange={(e) => {
                const plaza = plazas.find((x) => x.nombre === e.target.value);
                setFiltros((f) => ({
                  ...f,
                  centro: plaza ? { lat: plaza.lat, lng: plaza.lng, nombre: plaza.nombre } : null,
                  radioKm: plaza ? (f.radioKm || 50) : 0,
                }));
              }} />
          </Campo>
          <datalist id="cerebro-plazas">
            {plazas.map((x) => <option key={x.nombre} value={x.nombre} />)}
          </datalist>
          <Fieldset leyenda={tx('mapa_prospectos_cerebro.radio')}>
            <Elige etiqueta={tx('mapa_prospectos_cerebro.radio_desde_la_plaza')} valor={filtros.centro ? filtros.radioKm : 0} valores={[0, 25, 50, 100, 200] as const}
              rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.sin_radio') : `${v} km`)} onChange={(v) => setFiltros((f) => ({ ...f, radioKm: v }))} />
          </Fieldset>
          {errorExport && <p role="alert" className="cer-prospecto__error">{errorExport}</p>}
          <p className="cer-filtros__pie">{numero(vista.length, idioma)}{' '}{tx('mapa_prospectos_cerebro.de_prospectos_pasan_el_filtro_2', { numero: numero(prospectos.length, idioma) })}</p>
        </div>
      </Drawer>
    </div>
  );
}
