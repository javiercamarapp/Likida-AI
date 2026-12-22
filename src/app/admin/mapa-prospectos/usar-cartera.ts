'use client';

// ═══════════════════════════════════════════════════════════════════════════
// LA CARTERA DE PROSPECTOS EN EL NAVEGADOR: el estado que comparten el Mapa de prospectos y el Cerebro de ventas (una sola lectura para las
// dos vistas). Sin JSX: carga del detalle a pedido, latido por delta, textos largos por id, toque al abrir WhatsApp o correo y el mensaje
// del agente experto. La lógica pura (filtrar, ordenar, radio, CSV) vive en ./filtros.ts.
// ═══════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { desempacar, type DatosMapa, type ProspectoMapa, type ResumenProspectos, type TextosProspecto } from '@/lib/admin/prospectos-mapa-client';
import type { TSistema } from '@/lib/i18n/sistema_tr';
import { leerONull } from '@/lib/observability/leer_o_null';
import { arrancarLatido, visibilidadDelNavegador } from './latido';
import { leerRespuestaMensaje } from './respuesta_mensaje';

/** Cada cuánto pregunta el mapa por lo que cambió. Con el delta de FE-16 ya no cuesta el universo, pero la cadencia se respeta: el
 *  Cerebro es un tablero de venta, no un monitor de tiempo real. */
const LATIDO_MS = 300_000;
/** Cuántos ids por petición de textos: el mismo tope que acepta la ruta. */
const IDS_POR_TANDA = 2_000;

const SIN_TEXTOS = (id: string): TextosProspecto =>
  ({ id, notas: null, mensajeWaIa: null, correoAsuntoIa: null, correoCuerpoIa: null });

export interface AvisoIa { texto: string; error: boolean }

export function useCartera({ inicial, resumen, tx }: { inicial?: DatosMapa; resumen: ResumenProspectos | null; tx: TSistema }) {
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

  /** Pregunta ya por lo que cambió (tras un alta), sin esperar al siguiente latido. Si falla, el latido lo trae. */
  const traerCambios = useCallback(async () => {
    const d = await leerONull('cerebro.traer_cambios', pedirMapa(marca.current));
    if (d) aplicar(d);
  }, [aplicar, pedirMapa]);

  /** Lo que una acción confirmada por el servidor cambió en UNA fila (etapa, vendedor): se refleja sin esperar al siguiente latido. */
  const parchar = useCallback((id: string, cambio: Partial<ProspectoMapa>) => {
    ponerLista(listaRef.current.map((p) => (p.id === id ? { ...p, ...cambio } : p)));
  }, [ponerLista]);

  return {
    prospectos, listo, cargando, errorCarga, cargarDetalle, generadoEn, recientes,
    textos, textosRef, pedirTextos, tocar, afinando, afinar, avisosIa, parchar, traerCambios,
  };
}
