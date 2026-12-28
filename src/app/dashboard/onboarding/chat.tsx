'use client';

import MenuAdjuntar from '../menu-adjuntar';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowUp, Search, Paperclip, X, FileText, Check } from 'lucide-react';
import { Boton, BotonEnlace, Icono } from '@/app/dashboard/agentes/piezas';
import { cx } from '@/app/ui-proto/logica/clases';
import './entrevista.css';
import { mxn, litros } from '@/lib/formato';
import { Logo, LogoIcono } from '../../logo';
import { CampoPixeles } from '../pixeles';
import type { OpcionChip } from '@/lib/likida/perfil/entrevista';
import { avisoSegundoFactor } from '@/lib/auth/segundo_factor_codigo';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';
import { ConLogo } from '@/app/ui-proto/logo-marca';

/**
 * Clon del hero de ChatFlota (`../chat.tsx`, variante `hero`): la misma caja
 * (Consulta + clip + ArrowUp), el mismo recuadro, el mismo pensando. El POST
 * va a /api/dashboard/onboarding-chat — recepción de datos de la flota, no
 * consulta de KPIs. Historial persistente no se finge: esa API no existe aquí.
 */

const fasesPensando = (t: TResto = T_RESTO_ES): Array<[number, string]> => ([
  [0, 'Pensando…'],
  [3000, t('op.leyendo_tu_declaracion')],
  [9000, t('op.cruzando_con_la_norma')],
  [17000, 'Armando la respuesta…'],
  [30000, t('op.esto_esta_tardando_mas_de_lo')],
]);

const etiquetaPaso = (t: TResto = T_RESTO_ES): Record<string, string> => ({
  leer_perfil: t('op.leyendo_el_perfil_de_la_flota'),
  interpretar_respuesta: t('op.leyendo_tu_respuesta'),
  guardar_perfil: t('op.guardando_la_declaracion'),
  nutrir_operacion: t('op.escribiendo_en_operadores_unidades_y_politicas'),
  explicar_norma: t('op.consultando_el_sustento'),
  armar_respuesta: t('op.armando_la_respuesta'),
});
const rotuloPaso = (nombre: string, tx: TResto = T_RESTO_ES) => etiquetaPaso(tx)[nombre] ?? nombre.replaceAll('_', ' ');

/** Mismo catálogo de Consulta que ChatFlota: tres columnas, clic = mensaje.
 *  Aquí son preguntas al configurador (el LLM solo explica fichas del catálogo). */
const catalogoConsulta = (t: TResto = T_RESTO_ES): Array<{ categoria: string; preguntas: string[] }> => ([
  {
    categoria: t('op.fiscal'),
    preguntas: [
      t('op.por_que_importa_el_umbral_de'),
      t('op.que_es_una_parte_relacionada'),
      t('op.que_regimen_abre_la_facilidad_del'),
    ],
  },
  {
    categoria: t('op.comprobantes'),
    preguntas: [
      t('op.por_que_el_rfc_tiene_que'),
      t('op.que_pasa_si_el_chofer_paga'),
      t('op.como_funciona_el_monedero_de_diesel'),
    ],
  },
  {
    categoria: t('op.operacion'),
    preguntas: [
      t('op.que_necesitas_para_el_whatsapp_de'),
      t('op.los_topes_de_gasto_son_ley'),
      t('op.que_infieres_de_los_tickets_y'),
    ],
  },
]);

/** Los datos leídos de un archivo o de una foto, renglón por renglón. */
type Filas = Array<[string, string]>;

interface Turno {
  q: string;
  r: { texto: string; chips?: OpcionChip[]; pendiente?: boolean; filas?: Filas; verificar?: string };
}

function DatosRespuesta({ filas }: { filas: Filas }) {
  const { t } = useT('resto', restoEs);
  return (
    <dl className="kv rv-ob__datos" aria-label={t('op.datos_de_la_respuesta_del_asistente')}>
      {filas.map(([k, v]) => <div key={k} className="ag-kv"><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

export function ChatEntrevista({
  preguntaInicial, preguntaIdInicial, chipsIniciales, perfilListoInicial, sufijo, formulario,
}: {
  preguntaInicial: string | null;
  /** Id de la pregunta vigente: el servidor rechaza una respuesta a otra (A36-R01-03). */
  preguntaIdInicial?: string | null;
  chipsIniciales: OpcionChip[];
  /** Lo sigue pasando la página; el clon de ChatFlota usa Consulta, no un botón Sustento. */
  sustentoInicial?: { cita: string; texto: string } | null;
  perfilListoInicial: boolean;
  sufijo: string;
  formulario?: ReactNode;
}) {
  const { t, idioma } = useT('resto', restoEs);
  const sp = useSearchParams();
  const [historial, setHistorial] = useState<Turno[]>([]);
  const [texto, setTexto] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [preguntaId, setPreguntaId] = useState<string | null | undefined>(preguntaIdInicial);
  const [listo, setListo] = useState(perfilListoInicial);
  const [recomendar, setRecomendar] = useState(false);
  const [menuAdjuntar, setMenuAdjuntar] = useState(false);
  const [documento, setDocumento] = useState<{ nombre: string; extracto: string } | null>(null);
  const [fasePensando, setFasePensando] = useState('Pensando…');
  const [pasosVivos, setPasosVivos] = useState<Array<{ tool: string; listo: boolean }>>([]);
  const inputArchivo = useRef<HTMLInputElement>(null);
  const inputImagen = useRef<HTMLInputElement>(null);
  const inputCamara = useRef<HTMLInputElement>(null);
  const botonClip = useRef<HTMLButtonElement>(null);
  const finConversacion = useRef<HTMLDivElement>(null);

  const vacio = historial.length === 0;
  const ultimo = historial[historial.length - 1];
  const chips = ocupado ? [] : (ultimo?.r.chips ?? (vacio ? chipsIniciales : []));

  useEffect(() => {
    finConversacion.current?.scrollIntoView({ block: 'end' });
  }, [historial.length]);

  async function leerArchivo(archivo: File) {
    if (ocupado) return;
    if (!archivo.type.startsWith('image/')) {
      setOcupado(true);
      const etiqueta = `Adjuntar: ${archivo.name}`;
      try {
        const b64 = await new Promise<string>((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result));
          fr.onerror = () => rej(fr.error);
          fr.readAsDataURL(archivo);
        });
        const resp = await fetch('/api/dashboard/archivo', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nombre: archivo.name, contenido: b64 }),
          signal: AbortSignal.timeout(75_000),
        });
        const d = await resp.json().catch(() => null);
        const paso = resp.ok ? null : avisoSegundoFactor(d);
        if (paso) { setHistorial((h) => [...h, { q: etiqueta, r: { texto: paso.mensaje, verificar: paso.verificar } }]); return; }
        if (!resp.ok || !d?.extracto) {
          setHistorial((h) => [...h, { q: etiqueta, r: { texto: d?.error ?? t('op.no_se_pudo_leer_el_archivo') } }]);
          return;
        }
        setDocumento({ nombre: archivo.name, extracto: d.extracto });
        setHistorial((h) => [...h, {
          q: etiqueta,
          r: {
            texto: t('op.listo_lei_y_lo_tengo_a', { name: archivo.name }),
            filas: Array.isArray(d.meta) && d.meta.length > 0 ? d.meta as Filas : undefined,
            chips,
          },
        }]);
      } catch {
        setHistorial((h) => [...h, { q: etiqueta, r: { texto: t('op.no_se_pudo_leer_el_archivo') } }]);
      } finally {
        setOcupado(false);
        if (inputArchivo.current) inputArchivo.current.value = '';
      }
      return;
    }
    setOcupado(true);
    const etiquetaQ = `Leer comprobante: ${archivo.name}`;
    try {
      const dataUrl = await new Promise<string>((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.onerror = () => rej(fr.error);
        fr.readAsDataURL(archivo);
      });
      const resp = await fetch('/api/dashboard/ingesta', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imagen: dataUrl }),
      });
      const d = await resp.json().catch(() => null);
      const paso = resp.ok ? null : avisoSegundoFactor(d);
      if (paso) { setHistorial((h) => [...h, { q: etiquetaQ, r: { texto: paso.mensaje, verificar: paso.verificar } }]); return; }
      if (!resp.ok || !d) {
        setHistorial((h) => [...h, { q: etiquetaQ, r: { texto: d?.error ?? t('op.no_se_pudo_leer_la_imagen') } }]);
        return;
      }
      if (!d.legible) {
        setHistorial((h) => [...h, { q: etiquetaQ, r: { texto: t('op.el_motor_no_pudo_leer_este', { v: d.motivo ? ` (${d.motivo})` : '' }) } }]);
        return;
      }
      const filas: Array<[string, string]> = [];
      if (d.campos.concepto) filas.push(['Concepto', String(d.campos.concepto)]);
      if (typeof d.campos.monto === 'number') filas.push(['Monto', mxn(d.campos.monto, idioma)]);
      if (d.campos.fecha) filas.push(['Fecha', String(d.campos.fecha)]);
      if (d.campos.folio) filas.push(['Folio', String(d.campos.folio)]);
      if (d.campos.rfcEmisor) filas.push(['RFC emisor', String(d.campos.rfcEmisor)]);
      if (typeof d.campos.litros === 'number') filas.push(['Litros', litros(d.campos.litros, idioma)]);
      if (typeof d.campos.confianza === 'number') filas.push(['Confianza del OCR', `${Math.round(d.campos.confianza * 100)}%`]);
      setHistorial((h) => [...h, {
        q: etiquetaQ,
        r: {
          texto: t('op.esto_fue_lo_que_el_motor'),
          filas: filas.length > 0 ? filas : undefined,
          chips,
        },
      }]);
    } catch {
      setHistorial((h) => [...h, { q: etiquetaQ, r: { texto: t('op.no_se_pudo_leer_la_imagen') } }]);
    } finally {
      setOcupado(false);
      if (inputArchivo.current) inputArchivo.current.value = '';
      if (inputImagen.current) inputImagen.current.value = '';
      if (inputCamara.current) inputCamara.current.value = '';
    }
  }

  function preguntar(q: string, visible?: string) {
    if ((!q.trim() && !documento) || ocupado) return;
    setTexto('');
    setRecomendar(false);
    void enviar(q.trim() || `Adjunto «${documento?.nombre}».`, visible);
  }

  async function enviar(contenido: string, visible?: string) {
    const dicho = contenido.trim();
    if ((!dicho && !documento) || ocupado) return;
    const mostrado = (visible ?? contenido).trim() || (documento ? `Adjunto «${documento.nombre}».` : dicho);
    setTexto('');
    setRecomendar(false);
    setOcupado(true);
    setFasePensando('Pensando…');
    setPasosVivos([]);
    setHistorial((h) => [...h, { q: mostrado, r: { texto: t('op.pensando'), pendiente: true } }]);
    let ticks = 0;
    const relojFases = setInterval(() => {
      ticks += 1;
      const ms = ticks * 700;
      const fase = [...fasesPensando(t)].reverse().find(([desde]) => ms >= desde);
      if (fase) setFasePensando(fase[1]);
    }, 700);
    try {
      const tenant = sp.get('tenant');
      const previos = historial.flatMap((h) => [
        { rol: 'usuario' as const, texto: h.q },
        { rol: 'asistente' as const, texto: h.r.texto },
      ]);
      const resp = await fetch(`/api/dashboard/onboarding-chat${tenant ? `?tenant=${encodeURIComponent(tenant)}` : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensajes: [...previos, { rol: 'usuario', texto: dicho || mostrado }],
          documento,
          ...(preguntaId !== undefined ? { preguntaId } : {}),
        }),
        // >= maxDuration de la ruta (120 s): abortar antes dejaba al servidor
        // guardando mientras la pantalla decía que no (A36-R15-04).
        signal: AbortSignal.timeout(125_000),
      });
      let d: Record<string, unknown> | null = null;
      if (resp.ok && resp.body && (resp.headers.get('content-type') ?? '').includes('ndjson')) {
        const lector = resp.body.getReader();
        const dec = new TextDecoder();
        let resto = '';
        for (;;) {
          const { done, value } = await lector.read();
          if (done) break;
          resto += dec.decode(value, { stream: true });
          let salto;
          while ((salto = resto.indexOf('\n')) >= 0) {
            const linea = resto.slice(0, salto).trim();
            resto = resto.slice(salto + 1);
            if (!linea) continue;
            let ev: Record<string, unknown> | null = null;
            try { ev = JSON.parse(linea) as Record<string, unknown>; } catch { continue; }
            if (ev.t === 'paso' && typeof ev.tool === 'string') {
              const tool = ev.tool;
              if (ev.fase === 'inicio') {
                setPasosVivos((p) => [...p, { tool, listo: false }]);
              } else {
                setPasosVivos((p) => {
                  let idx = -1;
                  for (let i = p.length - 1; i >= 0; i--) {
                    if (p[i].tool === tool && !p[i].listo) { idx = i; break; }
                  }
                  if (idx >= 0) return p.map((x, i) => (i === idx ? { ...x, listo: true } : x));
                  return [...p, { tool, listo: true }];
                });
              }
            } else if (ev.t === 'fin' || ev.t === 'error') {
              d = ev;
            }
          }
        }
      } else {
        d = await resp.json().catch(() => null);
      }
      // FRONTEND-19C2-6: `d.error` son strings INTERNOS de la ruta ('sin
      // sesion', 'sin acceso', 'mensajes inválidos', 'cuerpo inválido') — se
      // imprimían tal cual en la burbuja de chat sin distinguir 401/403
      // (sesión muerta, necesita recargar) de un 400 (algo del cliente,
      // recuperable con reintentar). Nunca se muestra `d.error` crudo.
      const paso = resp.ok ? null : avisoSegundoFactor(d);
      const respuesta = paso ? paso.mensaje : resp.ok && d && typeof d.texto === 'string'
        ? d.texto
        : d?.codigo === 'solo_lectura' && typeof d.error === 'string'
          ? d.error
        : resp.status === 401 || resp.status === 403
          ? t('op.tu_sesion_expiro_recarga_la_pagina')
          : t('op.no_pude_guardar_eso_y_prefiero');
      setHistorial((h) => [...h.slice(0, -1), {
        q: mostrado,
        r: { texto: respuesta, ...(paso ? { verificar: paso.verificar } : {}), chips: Array.isArray(d?.chips) ? d.chips as OpcionChip[] : undefined },
      }]);
      if (d && (typeof d.siguienteId === 'string' || d.siguienteId === null)) setPreguntaId(d.siguienteId as string | null);
      if (d?.perfilListo === true) setListo(true);
    } catch {
      setHistorial((h) => [...h.slice(0, -1), {
        q: mostrado,
        r: { texto: t('op.se_corto_la_conexion_no_pude') },
      }]);
    } finally {
      clearInterval(relojFases);
      setPasosVivos([]);
      setOcupado(false);
    }
  }

  const puedeEnviar = Boolean(texto.trim() || documento) && !ocupado;

  const caja = (
    <form onSubmit={(e) => { e.preventDefault(); preguntar(texto); }} className="rv-ob__caja">
      <MenuAdjuntar abierto={menuAdjuntar} onCerrar={() => setMenuAdjuntar(false)} ancla={botonClip}
      onCamara={() => inputCamara.current?.click()} onImagen={() => inputImagen.current?.click()} onArchivo={() => inputArchivo.current?.click()} />
      {documento && (
        <div className="rv-ob__adjunto">
          <Icono icono={FileText} tam={14} />
          <span>{documento.nombre}</span>
          <button type="button" className="icon-btn rv-ob__icono" title={t('op.quitar_archivo')} aria-label={t('op.quitar_archivo')} onClick={() => setDocumento(null)}><Icono icono={X} tam={14} /></button>
        </div>
      )}
      <input
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        placeholder={documento ? t('op.pregunta_sobre_o_tu_operacion', { nombre: documento.nombre }) : t('op.escribe_tu_respuesta')}
        aria-label={t('op.pregunta_sobre_tu_operacion_2')}
        className="rv-ob__campo" data-anillo="envolvente"
      />
      <div className="rv-ob__barra">
        <Boton variante="ghost" tamano="sm" aria-expanded={recomendar} icono={<Icono icono={Search} tam={14} />} onClick={() => setRecomendar((v) => !v)}>{t('op.consulta')}</Boton>

        <div className="rv-ob__herramientas">
          <input ref={inputCamara} type="file" accept="image/*" capture="environment" className="rv-ob__archivo"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void leerArchivo(f); }} />
          <input ref={inputImagen} type="file" accept="image/*" className="rv-ob__archivo"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void leerArchivo(f); }} />
          <input ref={inputArchivo} type="file" accept="image/*,.pdf,.xlsx,.xls,.csv,.tsv,.ods,.xml,.txt,.json,.md" className="rv-ob__archivo"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void leerArchivo(f); }} />
          <button ref={botonClip} type="button" className="icon-btn rv-ob__icono" title={t('op.adjuntar_comprobante')} aria-label={t('op.adjuntar_comprobante')}
            onClick={() => setMenuAdjuntar((v) => !v)} disabled={ocupado}><Icono icono={Paperclip} /></button>
          <Boton type="submit" variante="primary" className="rv-ob__enviar" disabled={!puedeEnviar} icono={<Icono icono={ArrowUp} />}>{t('op.enviar')}</Boton>
        </div>
      </div>
    </form>
  );

  const panelConsulta = recomendar && (
    <div className="rv-ob__temas">
      {catalogoConsulta(t).map((c) => (
        <div key={c.categoria} className="rv-ob__tema">
          <div className="rv-ob__tema-titulo">{c.categoria}</div>
          {c.preguntas.map((rq) => (
            <Boton key={rq} variante="ghost" tamano="sm" className="rv-ob__pregunta"
              onClick={() => { setRecomendar(false); preguntar(rq); }}>
              {rq}
            </Boton>
          ))}
        </div>
      ))}
    </div>
  );

  const chipsRow = chips.length > 0 && (
    <div className="rv-ob__chips" data-portada={vacio || undefined}>
      {chips.map((c) => (
        <Boton key={c.valor} variante="secondary" tamano="sm" className="rv-ob__chip" onClick={() => preguntar(c.valor, c.etiqueta)}>
          <ConLogo nombre={c.etiqueta} />
        </Boton>
      ))}
    </div>
  );

  const pillListo = listo && (
    <div className="rv-ob__listo">
      <BotonEnlace href={`/dashboard${sufijo}`} variante="secondary" tamano="sm">{t('op.ir_al_panel')}</BotonEnlace>
    </div>
  );

  if (!vacio) {
    return (
      <div className="rv-ob__lienzo">
        <div className="rv-ob__conversacion">
          <div className="rv-ob__hilo-col">
            {pillListo}
            <div className="rv-ob__hilo">
              {historial.map((h, i) => (
                <div key={i}>
                  <div className="rv-ob__q-fila"><div className="rv-ob__q">{h.q}</div></div>
                  <div className="rv-ob__r">
                    {h.r.pendiente ? (
                      <div className="rv-ob__pensando">
                        <span className="likida-respira rv-ob__pensando-icono"><LogoIcono alto="h-[16px]" /></span>
                        <div>
                          <div className="rv-ob__fase">{fasePensando}</div>
                          {pasosVivos.length > 0 && (
                            <div className="rv-ob__pasos">
                              {pasosVivos.map((p, j) => (
                                <div key={j} className="rv-ob__paso" data-listo={p.listo || undefined}>
                                  {p.listo
                                    ? <span className="rv-ob__paso-ok"><Icono icono={Check} tam={14} /></span>
                                    : <span className="skeleton rv-ob__paso-pend" />}
                                  {rotuloPaso(p.tool, t)}{p.listo ? '' : '…'}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="rv-ob__r-texto">{h.r.texto}</div>
                    )}
                    {h.r.verificar && <BotonEnlace href={h.r.verificar} variante="secondary" tamano="sm">{t('ch.verificar_segundo_factor')}</BotonEnlace>}
                    {h.r.filas && <DatosRespuesta filas={h.r.filas} />}
                  </div>
                </div>
              ))}
              <div ref={finConversacion} />
            </div>
            <div className="rv-ob__pie">
              {panelConsulta}
              {!recomendar && chipsRow}
              {caja}
              {formulario}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rv-ob__lienzo">
      <CampoPixeles />
      <div className="rv-ob__portada">
        <div className="rv-ob__columna">
          <Logo alto="h-7" className="rv-ob__marca" />
          <p className="rv-ob__lead">
            {preguntaInicial
              ?? (listo
                ? t('op.puedes_corregir_lo_declarado_el_motor')
                : t('op.fiscal_sistemas_y_operacion_adjunta_la'))}
          </p>
          {pillListo}

          {caja}

          {recomendar ? (
            <div className={cx('rv-ob__formulario', menuAdjuntar && 'rv-ob__oculto')}>{panelConsulta}</div>
          ) : (
            <div className={menuAdjuntar ? 'rv-ob__oculto' : undefined}>{chipsRow}</div>
          )}

          <p className={cx('rv-ob__nota', menuAdjuntar && 'rv-ob__oculto')}>{t('op.cada_cifra_que_el_motor_aplique')}</p>
          {formulario && (
            <div className={cx('rv-ob__formulario', menuAdjuntar && 'rv-ob__oculto')}>{formulario}</div>
          )}
        </div>
      </div>
    </div>
  );
}
