import {
  Aviso, BarList, BotonCajon, type ColumnaBase, PantallaAgente, StatusChip, TablaBase, Tarjeta, VacioAgente,
} from '@/app/dashboard/agentes/piezas';
import Link from 'next/link';

import { esperaCorta, numero, fechaHoraMx } from '@/lib/formato';
import type { GrupoVigia } from '@/lib/likida/vigia/historial/repo';
import type { ReporteHistorial } from '@/lib/likida/vigia/historial/analisis';
import type { ResultadoPendientes } from '@/lib/likida/vigia/historial/pendientes';
import type { RespuestaRapidaFila } from '@/lib/likida/vigia/historial/repo';
import { FilaBorrar, FilaCritico, FilaRetirarRapida, FormaAltaCliente, FormaAltaGrupo, FormaAprobarRapida, FormaImportar, type AccionGrupos, type AccionLote } from './formas';
import type { InfoClave } from '@/app/ui-proto/info';
import { type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import { rico as ricoT } from '@/lib/i18n/rico';

export interface AccionesGrupos { altaCliente: AccionGrupos; alta: AccionGrupos; critico: AccionGrupos; borrar: AccionGrupos; importar: AccionLote; aprobarRapida: AccionGrupos; retirarRapida: AccionGrupos }

function Seccion({ titulo, info, children }: { id?: string; titulo: string; info: InfoClave; children: React.ReactNode }) {
  return (
    <Tarjeta titulo={titulo} info={info}>
      <div className="ag-pila">{children}</div>
    </Tarjeta>
  );
}

function duracion(min: number | null): string {
  return min === null ? '—' : esperaCorta(min);
}

/** La frase del día del Histórico (Fase 4d): grupos marcados, cuántos son críticos y cuánto histórico hay subido. */
export function fraseHistorial(
  grupos: ReadonlyArray<{ critico: boolean }> | null, reporte: { mensajes: number } | null, tr: TrAgentes = TR_ES,
): string {
  const { t: tx } = tr;
  if (grupos === null) return tx('rest.marca_los_grupos_de_whatsapp_de');
  if (grupos.length === 0) return tx('f4d.historial.sin_grupos');
  const criticos = grupos.filter((g) => g.critico).length;
  const base = tx('f4d.historial.grupos', {
    grupos: grupos.length === 1 ? tx('f4d.historial.grupo_uno') : tx('f4d.historial.grupos_n', { n: numero(grupos.length) }),
    criticos: criticos === 0 ? tx('f4d.historial.criticos_0') : criticos === 1 ? tx('f4d.historial.criticos_1') : tx('f4d.historial.criticos_n', { n: numero(criticos) }),
  });
  return reporte && reporte.mensajes > 0
    ? `${base} ${tx('f4d.historial.mensajes', { mensajes: numero(reporte.mensajes) })}`
    : `${base} ${tx('f4d.historial.sin_historico')}`;
}

export function VistaHistorialVigia({ pestanas, sufijo, grupos, clientes, reporte, pendientes, grupoElegido, truncado, umbralMin, puedeEditar, puedeAprobar, rapidas, acciones, standby = false, tr = TR_ES }: {
  /** Las pestañas de la ficha, ya filtradas por rol y perfil en el servidor. */
  pestanas?: React.ReactNode;
  /** T-A4-32: perfil cinco_agentes → las respuestas rápidas (stand-by) no se muestran ni se aprueban. */
  standby?: boolean;
  sufijo: string;
  /** `null` = la base aún no tiene la 0484: se dice, no se enseña «no hay grupos». */
  grupos: GrupoVigia[] | null;
  /** `null` = no se pudieron leer: el selector lo dice en vez de salir vacío. */
  clientes: Array<{ id: string; nombre: string }> | null;
  /** `null` = no hay nada importado todavía (o no se pudo leer). */
  reporte: ReporteHistorial | null;
  /** Mensajes del cliente sin respuesta en la exportación (foto de ese momento); omitido o `null` = no se calculó. */
  pendientes?: ResultadoPendientes | null;
  grupoElegido: string | null;
  truncado: boolean;
  umbralMin: number;
  puedeEditar: boolean;
  /** Dueño o encargado: aprueban y retiran respuestas rápidas. */
  puedeAprobar: boolean;
  /** Respuestas rápidas aprobadas; `null` = la base aún no tiene la 0647. */
  rapidas: RespuestaRapidaFila[] | null;
  acciones: AccionesGrupos; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  // La exportación respeta el mismo recorte del reporte que se ve (grupo elegido o todos).
  const qExport = `${grupoElegido ? `grupo=${grupoElegido}&` : ''}`;
  const aprobadas = new Set((rapidas ?? []).map((r) => r.pregunta.trim().toLowerCase()));
  const columnasGrupos: readonly ColumnaBase<GrupoVigia>[] = [
    { id: 'cliente', titulo: tx('vigia.vista.cliente'), principal: true, celda: (g) => g.clienteNombre ?? '—' },
    { id: 'grupo', titulo: tx('cartaporte.vista.grupo'), celda: (g) => <Link href={`/dashboard/agentes/vigia/historial?grupo=${g.id}${sufijo ? `&${sufijo.slice(1)}` : ''}`} className="ag-enlace">{g.nombre}</Link> },
    { id: 'critico', titulo: tx('rest.critico'), celda: (g) => (g.critico ? <StatusChip tono="warn">{tx('rest.si')}</StatusChip> : tx('rest.no')) },
    { id: 'historico', titulo: tx('rest.historico'), celda: (g) => (g.importaciones === 0 ? tx('rest.sin_subir') : `${tx('rest.n_mensajes', { n: numero(g.mensajes) })} · ${g.ultimaImportacion ? fechaHoraMx(g.ultimaImportacion) : ''}`) },
    {
      id: 'acciones', titulo: tx('rest.acciones'), alinear: 'der',
      celda: (g) => (puedeEditar ? <span className="row"><FilaCritico accion={acciones.critico} grupoId={g.id} critico={g.critico} /><FilaBorrar accion={acciones.borrar} grupoId={g.id} /></span> : null),
    },
  ];
  const columnasTemas: readonly ColumnaBase<ReporteHistorial['tendencias'][number]>[] = [
    { id: 'tema', titulo: tx('rest.tema'), principal: true, celda: (t) => t.etiqueta },
    { id: 'total', titulo: tx('rest.mensajes'), alinear: 'der', celda: (t) => numero(t.total) },
    { id: 'u4', titulo: tx('rest.ultimas_4_semanas'), alinear: 'der', celda: (t) => numero(t.ultimas4Semanas) },
    { id: 'p4', titulo: tx('rest.4_anteriores'), alinear: 'der', celda: (t) => numero(t.previas4Semanas) },
    { id: 'delta', titulo: tx('rest.cambio'), alinear: 'der', celda: (t) => (t.delta === null ? tx('rest.historico_corto') : `${t.delta > 0 ? '+' : ''}${numero(t.delta)}`) },
  ];
  return (
    <PantallaAgente pestanas={pestanas}
      titulo={tx('vigia.vista.servicio_al_cliente')}
      apoyo={fraseHistorial(grupos, reporte, tr)}
      acciones={grupos !== null && puedeEditar ? (
        <>
          <BotonCajon id="alta-cliente" titulo={tx('rest.agregar_un_cliente')} disparador={tx('rest.agregar_un_cliente')}><FormaAltaCliente accion={acciones.altaCliente} /></BotonCajon>
          <BotonCajon id="alta" titulo={tx('rest.agregar_un_grupo')} disparador={tx('rest.agregar_un_grupo')}><FormaAltaGrupo accion={acciones.alta} clientes={clientes} /></BotonCajon>
          {grupos.length > 0 && (
            <BotonCajon id="importar" variante="primary" titulo={tx('rest.subir_el_chat_exportado')} disparador={tx('rest.subir_el_chat_exportado')}>
              <FormaImportar accion={acciones.importar} grupos={grupos.map((g) => ({ id: g.id, nombre: g.nombre, cliente: g.clienteNombre }))} clientes={clientes} sufijo={sufijo} />
              <p className="ag-nota">{ricoT(tx('rest.e0_despues_de_subir_un_chat'), { e0: (c) => <Link href={`/dashboard/agentes/vigia/bandeja${sufijo}${sufijo ? '&' : '?'}origen=exportados`} className="ag-enlace">{c}</Link> })}</p>
            </BotonCajon>
          )}
        </>
      ) : undefined}
      avisos={(
        <>
          {grupos === null ? <Aviso tono="error">{tx('rest.los_grupos_de_clientes_todavia_no')}</Aviso> : null}
        </>
      )}
      // Tira de cifras solo con histórico real subido: sin él no se pinta ninguna (nunca ceros que parezcan medición).
      cifras={grupos !== null && reporte !== null && reporte.mensajes > 0 ? [
        { placa: 'chat', etiqueta: tx('f26d.historial.mensajes'), valor: numero(reporte.mensajes) },
        { placa: 'users', etiqueta: tx('f26d.historial.de_clientes'), valor: numero(reporte.mensajesCliente) },
        { placa: 'user', etiqueta: tx('f26d.historial.del_equipo'), valor: numero(reporte.mensajesEquipo) },
        { placa: 'clock', etiqueta: tx('f26d.historial.mediana'), valor: duracion(reporte.tiempos.medianaMin) },
      ] : undefined}
      etiquetaCifras={tx('rest.grupos_de_clientes_e_historico')}
    >
      {grupos !== null && (
        <>
          <Seccion id="grupos" titulo={tx('rest.grupos')} info="vigia_historial.grupos">
            {grupos.length === 0 ? (
              <VacioAgente render="telefono" titulo={tx('rest.aun_no_hay_grupos_agrega_el')} />
            ) : (
              <TablaBase etiqueta={tx('rest.grupos_del_vigia')} columnas={columnasGrupos} filas={grupos} idFila={(g) => g.id} densa tarjetaMovil />
            )}
          </Seccion>

          {!puedeEditar && <p className="ag-nota" data-tono="faint">{tx('rest.solo_el_dueno_de_la_flota_14')}</p>}

          {!standby && <Seccion id="rapidas" titulo={tx('rest.respuestas_rapidas_aprobadas')} info="vigia_historial.rapidas">
            {rapidas === null ? (
              <Aviso tono="error">{tx('rest.las_respuestas_rapidas_todavia_no_estan')}</Aviso>
            ) : (
              <>
                {rapidas.length === 0 ? (
                  <VacioAgente titulo={tx('rest.aun_no_hay_respuestas_rapidas_aprobadas')} />
                ) : (
                  <ul className="ag-lista">
                    {rapidas.map((r) => (
                      <li key={r.id} className="row ag-nota">
                        <div>
                          <div><strong>{r.pregunta}</strong> <span className="muted">· {numero(r.usos)} {r.usos === 1 ? 'uso' : 'usos'}{r.ultimoUsoEn ? tx('rest.ultimo', { fechaHoraMx: fechaHoraMx(r.ultimoUsoEn) }) : ''}</span></div>
                          <div>«{r.texto}»</div>
                        </div>
                        {puedeAprobar && <span className="ag-fin"><FilaRetirarRapida accion={acciones.retirarRapida} respuestaId={r.id} /></span>}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Seccion>}

          <Seccion id="reporte" titulo={grupoElegido ? tx('rest.reporte_del_grupo_elegido') : tx('rest.reporte_de_todos_los_grupos')} info="vigia_historial.reporte">
            {reporte === null || reporte.mensajes === 0 ? (
              <VacioAgente titulo={tx('rest.todavia_no_hay_historico_subido_sube')} />
            ) : (
              <div className="ag-pila">
                <p className="row ag-nota">{ricoT(tx('rest.e0_descargar_el_reporte_de_preguntas'), { e0: (c) => <span>{c}</span>, e1: (c) => <a href={`/api/export/vigia-faqs?${qExport}formato=xlsx${sufijo ? `&${sufijo.slice(1)}` : ''}`} className="ag-enlace">{c}</a>, e2: (c) => <a href={`/api/export/vigia-faqs?${qExport}formato=pdf${sufijo ? `&${sufijo.slice(1)}` : ''}`} className="ag-enlace">{c}</a> })}</p>
                {truncado && <Aviso tono="error">{tx('rest.el_historico_es_mas_grande_de')}</Aviso>}
                <p className="ag-nota">{tx('rest.mensajes_de_clientes_de_tu_equipo', { numero: numero(reporte.mensajes), numero2: numero(reporte.mensajesCliente), numero3: numero(reporte.mensajesEquipo) })}{reporte.desde && reporte.hasta ? tx('rest.del_al_2', { fechaHoraMx: fechaHoraMx(reporte.desde), fechaHoraMx2: fechaHoraMx(reporte.hasta) }) : ''}{tx('rest.los_temas_se_detectan_por_palabras')}</p>

                {pendientes && (
                  <Tarjeta titulo={tx('rest.pendientes_de_contestar_en_el_chat')} info="vigia_historial.pendientes">
                    <div className="ag-pila">
                      <p className="ag-micro">{tx('rest.foto_del_momento_de_la_exportacion')}{pendientes.fotoEn ? ` (${fechaHoraMx(pendientes.fotoEn)})` : ''}{tx('rest.no_en_vivo_el_vigia_no')}</p>
                      {pendientes.pendientes.length === 0 ? (
                        <VacioAgente titulo={tx('rest.no_quedo_ningun_mensaje_de_cliente')} />
                      ) : (
                        <ul className="ag-lista">
                          {pendientes.pendientes.map((p) => (
                            <li key={`${p.enviadoEn}|${p.texto}`} className="ag-nota">
                              <div>
                                <StatusChip tono={p.nivel === 2 ? 'bad' : 'neutral'}>{p.nivel === 2 ? tx('rest.alta') : tx('rest.normal')}</StatusChip>{' '}
                                <span className="muted">· {p.grupo ? `${p.grupo} · ` : ''}{tx('rest.esperando', { duracion: duracion(p.antiguedadMin) })}{' '}{fechaHoraMx(p.enviadoEn)}</span>
                              </div>
                              <div>«{p.texto}»</div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </Tarjeta>
                )}

                <Tarjeta titulo={tx('rest.tiempo_de_respuesta_del_equipo')} info="vigia_historial.tiempos">
                  <p className="ag-nota">{tx('rest.mediana_9_de_cada_10_respuestas', { duracion: duracion(reporte.tiempos.medianaMin), duracion2: duracion(reporte.tiempos.p90Min) })}{' '}<strong>{numero(reporte.tiempos.sobreUmbral)}</strong>{' '}{tx('rest.esperas_pasaron_de_min_incluye_mensajes', { numero: numero(umbralMin), numero2: numero(reporte.tiempos.sinRespuesta) })}</p>
                </Tarjeta>

                <Tarjeta titulo={tx('rest.preguntas_frecuentes')} info="vigia_historial.faqs" estado={reporte.faqs.length === 0 ? 'vacio' : 'ok'}
                  mensaje={tx('rest.sin_preguntas_frecuentes')} detalle={tx('rest.no_hay_preguntas_que_se_repitan')}>
                  <div className="ag-pila">
                    <BarList etiqueta={tx('rest.veces_que_se_repite_cada_pregunta')} formato={numero}
                      items={reporte.faqs.slice(0, 8).map((f) => ({ clave: f.pregunta, etiqueta: f.pregunta, valor: f.veces, texto: `${numero(f.veces)} veces`, nota: tx('rest.en_dias', { numero: numero(f.dias) }) }))} />
                    <ul className="ag-lista">
                      {reporte.faqs.map((f) => (
                        <li key={f.pregunta} className="ag-nota">
                          <div><strong>{f.pregunta}</strong>{' '}{ricoT(tx('rest.e0_veces_en_dias_e0', { numero: numero(f.veces), numero2: numero(f.dias) }), { e0: (c) => <span className="muted">{c}</span> })}</div>
                          <div>{f.respuestaTipica ? <>{tx('rest.lo_que_suele_contestar_tu_equipo', { respuestaTipica: f.respuestaTipica })}</> : tx('rest.sin_una_respuesta_del_equipo_en')}</div>
                          {!standby && puedeAprobar && rapidas !== null && (aprobadas.has(f.pregunta.trim().toLowerCase())
                            ? <div className="ag-micro" data-tono="ok">{tx('rest.ya_es_una_respuesta_rapida_aprobada')}</div>
                            : <FormaAprobarRapida accion={acciones.aprobarRapida} tema={f.tema} pregunta={f.pregunta} textoInicial={f.respuestaTipica ?? ''} />)}
                        </li>
                      ))}
                    </ul>
                  </div>
                </Tarjeta>

                <Tarjeta titulo={tx('rest.temas_y_tendencia')} info="vigia_historial.temas">
                  <div className="ag-pila">
                    <TablaBase etiqueta={tx('rest.temas_y_tendencia')} columnas={columnasTemas} filas={reporte.tendencias} idFila={(t) => t.tema} densa tarjetaMovil />
                    <p className="ag-micro">{tx('rest.historico_corto_se_necesitan_al_menos')}</p>
                  </div>
                </Tarjeta>
              </div>
            )}
          </Seccion>
        </>
      )}
    </PantallaAgente>
  );
}
