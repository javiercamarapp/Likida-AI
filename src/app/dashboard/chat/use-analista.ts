'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { DashboardKpis } from '@/lib/likida/analytics';
import type { AcreditablesOFuera } from './respuestas';
import { mxn, litros, horaMx } from '@/lib/formato';
import { leerRespuestaAgente, cerrarPaso } from './transporte';
import {
  FASES_PENSANDO, respuestaDeBloques, respuestaLocal,
  type PasoTraza, type Respuesta,
} from './respuestas';
import { avisoSegundoFactor } from '@/lib/auth/segundo_factor_codigo';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import { dashboard_a as dashboard_aEs } from '@/lib/i18n/es/dashboard_a';

// ═══════════════════════════════════════════════════════════════════════════
// El estado y el transporte del chat (L5: salieron de `chat.tsx` SIN cambiar la lógica de datos). Mismas rutas, mismos cuerpos,
// mismos permisos: /api/dashboard/{chat,archivo,ingesta,conversaciones}. Lo nuevo es solo de experiencia:
//   · cada turno lleva un `id` y `nuevo` (solo los turnos de esta sesión se animan; un historial reabierto entra quieto);
//   · la generación se puede DETENER (AbortController) y un turno fallido se puede REINTENTAR;
//   · el tiempo de cada paso del agente se mide aquí (inicio → fin): es lo único que la traza muestra además del rótulo.
// ═══════════════════════════════════════════════════════════════════════════

export interface Turno { id: string; q: string; r: Respuesta; nuevo: boolean }
export type Conversacion = { id: string; titulo: string; actualizadoEn: string };

const TIEMPO_MAXIMO_MS = 75_000;
let contador = 0;
const nuevoId = () => `t-${Date.now().toString(36)}-${++contador}`;
const hora = () => horaMx(new Date().toISOString());

/** Lee un archivo del navegador como data URL (misma lectura que antes). */
function leerDataUrl(archivo: File): Promise<string> {
  return new Promise<string>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(archivo);
  });
}

export function useAnalista({ kpis, acred, endpoint = '/api/dashboard/chat' }: { kpis: DashboardKpis | null; acred: AcreditablesOFuera; endpoint?: string }) {
  const { t: tx } = useT('resto', restoEs);
  const { t: ta } = useT('dashboard_a', dashboard_aEs);
  const sp = useSearchParams();
  const tenant = sp.get('tenant');
  const [historial, setHistorial] = useState<Turno[]>([]);
  const [ocupado, setOcupado] = useState(false);
  /** Solo mientras el AGENTE genera una respuesta (no al leer un archivo): es lo que se puede detener. */
  const [generando, setGenerando] = useState(false);
  const [documento, setDocumento] = useState<{ nombre: string; extracto: string } | null>(null);
  const [conversacionId, setConversacionId] = useState<string | null>(null);
  const [convs, setConvs] = useState<Conversacion[] | 'error' | null>(null);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [fasePensando, setFasePensando] = useState(tx('op.pensando'));
  // La secuencia REAL de tools del turno en curso (streaming NDJSON del servidor): 'inicio' agrega un renglón, 'fin' palomea el suyo.
  const [pasosVivos, setPasosVivos] = useState<PasoTraza[]>([]);
  const control = useRef<AbortController | null>(null);
  const detenido = useRef(false);

  // La lista del panel Historial — se carga al montar para que el botón traiga su conteo real, y se vuelve a leer al terminar cada
  // pregunta (ronda 7: el conteo se quedaba en 0 después de preguntar). Una lectura que falla NO borra una lista ya cargada.
  const vivo = useRef(true);
  const cargarLista = useCallback(() => {
    fetch(`/api/dashboard/conversaciones${tenant ? `?tenant=${encodeURIComponent(tenant)}` : ''}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => { if (vivo.current) setConvs(Array.isArray(d?.conversaciones) ? d.conversaciones : 'error'); })
      .catch(() => { if (vivo.current) setConvs((previa) => (Array.isArray(previa) ? previa : 'error')); });
  }, [tenant]);
  useEffect(() => {
    vivo.current = true;
    cargarLista();
    return () => { vivo.current = false; };
  }, [cargarLista]);

  const agregar = (q: string, r: Respuesta) => setHistorial((h) => [...h, { id: nuevoId(), q, r, nuevo: true }]);

  async function leerArchivo(archivo: File, limpiar: () => void) {
    if (ocupado) return;
    if (!archivo.type.startsWith('image/')) {
      // Lector universal (12-ago): PDF, Excel, CSV, XML de CFDI, texto… El extracto regresa acotado y se ADJUNTA a la conversación.
      setOcupado(true);
      const etiqueta = ta('ana.adjuntar', { nombre: archivo.name });
      try {
        const b64 = await leerDataUrl(archivo);
        const resp = await fetch('/api/dashboard/archivo', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nombre: archivo.name, contenido: b64 }),
          signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
        });
        const d = await resp.json().catch(() => null);
        const paso = resp.ok ? null : avisoSegundoFactor(d);
        if (paso) { agregar(etiqueta, { texto: paso.mensaje, verificar: paso.verificar }); return; }
        if (!resp.ok || !d?.extracto) {
          agregar(etiqueta, { texto: d?.error ?? tx('op.no_se_pudo_leer_el_archivo') });
          return;
        }
        setDocumento({ nombre: archivo.name, extracto: d.extracto });
        agregar(etiqueta, {
          texto: tx('ch.listo_lei_y_lo_tengo_a', { name: archivo.name }),
          visual: Array.isArray(d.meta) && d.meta.length > 0 ? { tipo: 'tabla', filas: d.meta as Array<[string, string]> } : undefined,
        });
      } catch {
        agregar(etiqueta, { texto: tx('op.no_se_pudo_leer_el_archivo') });
      } finally {
        setOcupado(false);
        limpiar();
      }
      return;
    }
    setOcupado(true);
    const etiquetaQ = ta('ana.leerComprobante', { nombre: archivo.name });
    try {
      const dataUrl = await leerDataUrl(archivo);
      // H14 (auditoría 24): esta llamada manda `?tenant=` como sus hermanas — un superadmin previsualizando una flota
      // (`?tenant=X&vista=…`) corre el OCR contra ESA flota, no contra su propia sesión.
      const resp = await fetch(`/api/dashboard/ingesta${tenant ? `?tenant=${encodeURIComponent(tenant)}` : ''}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imagen: dataUrl }),
      });
      const d = await resp.json().catch(() => null);
      const paso = resp.ok ? null : avisoSegundoFactor(d);
      if (paso) { agregar(etiquetaQ, { texto: paso.mensaje, verificar: paso.verificar }); return; }
      if (!resp.ok || !d) {
        agregar(etiquetaQ, { texto: d?.error ?? tx('op.no_se_pudo_leer_la_imagen') });
        return;
      }
      if (!d.legible) {
        agregar(etiquetaQ, { texto: tx('op.el_motor_no_pudo_leer_este', { v: d.motivo ? ` (${d.motivo})` : '' }) });
        return;
      }
      const filas: Array<[string, string]> = [];
      if (d.campos.concepto) filas.push([ta('ana.concepto'), String(d.campos.concepto)]);
      if (typeof d.campos.monto === 'number') filas.push([ta('ana.monto'), mxn(d.campos.monto)]);
      if (d.campos.fecha) filas.push([ta('ana.fecha'), String(d.campos.fecha)]);
      if (d.campos.folio) filas.push([ta('ana.folio'), String(d.campos.folio)]);
      if (d.campos.rfcEmisor) filas.push([ta('ana.rfcEmisor'), String(d.campos.rfcEmisor)]);
      if (typeof d.campos.litros === 'number') filas.push([ta('ana.litros'), litros(d.campos.litros)]);
      if (typeof d.campos.confianza === 'number') filas.push([ta('ana.confianza'), `${Math.round(d.campos.confianza * 100)}%`]);
      agregar(etiquetaQ, {
        texto: tx('ch.esto_fue_lo_que_el_motor'),
        visual: filas.length > 0 ? { tipo: 'tabla', filas } : undefined,
      });
    } catch {
      agregar(etiquetaQ, { texto: tx('op.no_se_pudo_leer_la_imagen') });
    } finally {
      setOcupado(false);
      limpiar();
    }
  }

  /** Reabre una conversación guardada: sus mensajes bajan al hilo y las visuales se re-pintan desde los bloques crudos.
   *  Devuelve `true` si abrió (la interfaz cierra el historial). Un historial reabierto NO se anima. */
  async function cargarConversacion(id: string): Promise<boolean> {
    if (ocupado) return false;
    setErrorCarga(null);
    try {
      const resp = await fetch(`/api/dashboard/conversaciones/${id}${tenant ? `?tenant=${encodeURIComponent(tenant)}` : ''}`);
      const d = await resp.json().catch(() => null);
      const paso = resp.ok ? null : avisoSegundoFactor(d);
      if (paso) { setErrorCarga(paso.mensaje); return false; }
      if (!resp.ok || !d || !Array.isArray(d.mensajes)) throw new Error('respuesta inválida');
      const pares: Turno[] = [];
      for (const m of d.mensajes as Array<{ rol: string; texto: string; bloques: unknown }>) {
        if (m.rol === 'usuario') {
          pares.push({ id: nuevoId(), q: m.texto, r: { texto: '' }, nuevo: false });
        } else if (pares.length > 0) {
          pares[pares.length - 1].r = Array.isArray(m.bloques) && m.bloques.length > 0
            ? respuestaDeBloques(m.bloques as Array<Record<string, unknown>>)
            : { texto: m.texto };
        }
      }
      setHistorial(pares);
      setConversacionId(id);
      setDocumento(null);
      return true;
    } catch {
      setErrorCarga(tx('ch.no_se_pudo_abrir_esa_conversacion'));
      return false;
    }
  }

  function nuevoChat() {
    control.current?.abort();
    setHistorial([]);
    setConversacionId(null);
    setDocumento(null);
  }

  /** Detiene la generación en curso: el turno queda como «Generación detenida» y la caja vuelve a estar libre.
   *  LÍMITE CONOCIDO (seguimiento, NO se cambia la ruta en L5): esto solo ABORTA el fetch del cliente. `api/dashboard/chat` no escucha
   *  `req.signal`: el servidor termina de generar y guardar, así que puede quedar una conversación huérfana con la pregunta que ya no
   *  se ve, y Reintentar / Regenerar vuelven a preguntar lo mismo y pueden guardar el intercambio DOS veces. */
  function detener() {
    detenido.current = true;
    control.current?.abort();
  }

  function preguntar(q: string) {
    if (!q.trim() || ocupado) return;
    // TODO mensaje va al agente (12-ago: "no quiero respuestas prehechas"). El orquestador del servidor decide el modelo; el
    // respondedor local de palabras clave queda SOLO como paracaídas si el API falla.
    void preguntarAnalista(q, null);
  }

  /** Vuelve a preguntar lo mismo al analista: sustituye ese turno (Reintentar tras un fallo, Regenerar en el último). */
  function repetir(idTurno: string) {
    if (ocupado) return;
    const t = historial.find((x) => x.id === idTurno);
    if (t) void preguntarAnalista(t.q, idTurno);
  }

  async function preguntarAnalista(q: string, reemplazar: string | null) {
    setOcupado(true);
    setGenerando(true);
    setFasePensando(tx('op.pensando'));
    setPasosVivos([]);
    detenido.current = false;
    const ctl = new AbortController();
    control.current = ctl;
    const idTurno = reemplazar ?? nuevoId();
    const pendiente: Turno = { id: idTurno, q, r: { texto: tx('op.pensando'), pendiente: true }, nuevo: true };
    // Lo previo es lo ANTERIOR al turno que se pregunta (al reintentar, solo lo que iba antes de él).
    const base = reemplazar ? historial.slice(0, historial.findIndex((x) => x.id === reemplazar)) : historial;
    setHistorial(reemplazar ? [...base, pendiente] : [...historial, pendiente]);
    // El intervalo cuenta su propio tiempo (700ms × ticks) en vez de leer Date.now(): mismo comportamiento a la precisión que estas
    // fases necesitan, y sin llamadas impuras que `react-hooks/purity` no puede probar seguras.
    let ticks = 0;
    const relojFases = setInterval(() => {
      ticks += 1;
      const t = ticks * 700;
      const fase = [...FASES_PENSANDO].reverse().find(([desde]) => t >= desde);
      if (fase) setFasePensando(fase[1]);
    }, 700);
    // Sin tope, un servidor colgado dejaba "pensando…" para siempre (reportado en vivo el 12-ago).
    const tope = setTimeout(() => ctl.abort(), TIEMPO_MAXIMO_MS);
    const t0 = performance.now();
    const inicios = new Map<string, number>();
    const pasosFinales: PasoTraza[] = [];
    const reemplazarTurno = (r: Respuesta) =>
      setHistorial((h) => h.map((x) => (x.id === idTurno ? { ...x, r } : x)));
    try {
      const previos = base.flatMap((h) => [
        { rol: 'usuario' as const, texto: h.q },
        { rol: 'asistente' as const, texto: h.r.texto },
      ]);
      const resp = await fetch(`${endpoint}${tenant ? `?tenant=${encodeURIComponent(tenant)}` : ''}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mensajes: [...previos, { rol: 'usuario', texto: q }], documento, conversacionId }),
        signal: ctl.signal,
      });
      // El endpoint transmite NDJSON (la secuencia de pensamiento en vivo) o JSON plano en los caminos de tope: `leerRespuestaAgente`
      // entiende ambos (transporte común con el copiloto de superadmin).
      const d = await leerRespuestaAgente(resp, (tool, fase) => {
        if (fase === 'inicio') {
          inicios.set(tool, performance.now());
          setPasosVivos((p) => [...p, { tool, listo: false }]);
        } else {
          const ini = inicios.get(tool);
          const ms = ini === undefined ? undefined : Math.round(performance.now() - ini);
          pasosFinales.push({ tool, listo: true, ms });
          setPasosVivos((p) => cerrarPaso(p, tool, { ms }));
        }
      });
      // H4 (auditoría 24): cuando el analista falla de verdad, el servidor manda `{t:'error', error:'...'}` con `resp.ok` en 200 (el
      // fallo va DENTRO del NDJSON). `respuestaLocal` declara el fallo antes de dar la respuesta de reserva — «fallar cerrado y decirlo».
      // Un código de error (401, 403, 429, 5xx) también es un fallo: antes caía en «todavía no sé responder eso», como si la pregunta
      // no tuviera respuesta. Se dice el motivo del servidor solo en 429 (es para la persona); los demás son internos.
      // Falta el segundo factor: no es una caída del analista ni algo que se arregle reintentando. Se dice y se manda a teclearlo.
      const paso = resp.ok ? null : avisoSegundoFactor(d);
      if (paso) { reemplazarTurno({ texto: paso.mensaje, verificar: paso.verificar, hora: hora() }); return; }
      const motivo = d && d.t === 'error' && typeof d.error === 'string'
        ? d.error
        : !resp.ok
          ? (resp.status === 429 && d && typeof d.error === 'string' ? d.error : tx('ch.no_se_pudo_conectar_con_el'))
          // A44-AG-01: un 200 que se cortó antes de traer la respuesta tampoco es una respuesta.
          : d === null ? tx('ch.no_se_pudo_conectar_con_el') : null;
      const bloques = resp.ok && d && Array.isArray(d.bloques) ? (d.bloques as Array<Record<string, unknown>>) : null;
      const delAnalista = bloques !== null;
      const r: Respuesta = bloques
        ? respuestaDeBloques(bloques as Array<Record<string, unknown>>)
        : respuestaLocal(q, kpis, acred, motivo, tx);
      r.origen = delAnalista ? 'analista' : 'reserva';
      r.hora = hora();
      r.ms = Math.round(performance.now() - t0);
      if (pasosFinales.length > 0) r.pasos = pasosFinales;
      if (!delAnalista && motivo) r.fallo = true;
      // El servidor guardó el intercambio (0088) y dice en qué conversación: se ancla para los turnos siguientes y la lista del panel
      // se actualiza localmente (la verdad completa se relee al reabrir la página).
      if (resp.ok && d && typeof d.conversacionId === 'string') {
        const idConv = d.conversacionId;
        setConversacionId(idConv);
        setConvs((prev) => {
          if (!Array.isArray(prev)) return prev;
          const ya = prev.find((c) => c.id === idConv);
          const fila = ya ?? { id: idConv, titulo: q.replace(/\s+/g, ' ').trim().slice(0, 60), actualizadoEn: new Date().toISOString() };
          return [{ ...fila, actualizadoEn: new Date().toISOString() }, ...prev.filter((c) => c.id !== idConv)];
        });
      }
      reemplazarTurno(r);
    } catch {
      if (detenido.current) {
        reemplazarTurno({ texto: tx('ch.generacion_detenida_puedes_volver_a_preguntar'), cancelada: true, hora: hora() });
      } else {
        // Mismo caso que arriba: el `fetch` reventó (red, timeout de 75 s) — el analista tampoco corrió, y hay que decirlo.
        const r = respuestaLocal(q, kpis, acred, tx('ch.no_se_pudo_conectar_con_el'), tx);
        reemplazarTurno({ ...r, origen: 'reserva', fallo: true, hora: hora(), ms: Math.round(performance.now() - t0) });
      }
    } finally {
      clearInterval(relojFases);
      clearTimeout(tope);
      control.current = null;
      setPasosVivos([]);
      setGenerando(false);
      setOcupado(false);
      cargarLista();
    }
  }

  return {
    historial, ocupado, generando, documento, setDocumento, conversacionId, convs, errorCarga, fasePensando, pasosVivos,
    preguntar, repetir, detener, nuevoChat, cargarConversacion, leerArchivo,
  };
}
