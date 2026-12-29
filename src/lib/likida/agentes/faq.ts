// ═══════════════════════════════════════════════════════════════════════════
// ATENCIÓN Y FAQ (0218) — el borrador de respuesta a UN ticket, citado.
//
// El único de los seis agentes de éxito del cliente que gasta modelo, y por
// eso el único con presupuesto real declarado ($1/día) y gasto MEDIDO que el
// runner compara contra ese techo antes de cada pasada.
//
// ── EL CORPUS: QUÉ PUEDE CITAR, Y POR QUÉ ES ESE Y NO OTRO ────────────────
//
// El diseño dice «solo los documentos del paquete comercial como fuente
// citada». Esos documentos viven fuera del repositorio (13-Agentes-de-AI, en
// el disco de Javier) y NO están ingeridos aquí. Sembrar su contenido de
// memoria sería exactamente lo que la casa prohíbe: inventar un hecho y
// presentarlo como fuente.
//
// Así que el corpus de este agente es el único cuerpo de fuentes CITABLE y
// VERIFICADO que el producto ya tiene: las fichas de `normas/` (índice de
// `normas/indice.ts`, temas de `normas/consulta.ts`), con su jerarquía y su
// estado de verificación. Es el corpus que responde de verdad la mayoría de
// los tickets de `facturacion` — CFDI, IVA acreditable, diésel, peajes,
// carta porte — y trae de fábrica lo que ningún documento comercial trae:
// `afirmable`, que dice si el producto PUEDE afirmar la ficha o tiene que
// callarse. Cuando los documentos comerciales se ingieran, se suman aquí.
//
// ── LAS TRES REGLAS DEL BORRADOR ──────────────────────────────────────────
//
//  1. SI EL TICKET NO MATCHEA EL CORPUS, NO HAY BORRADOR. La pieza sale
//     diciendo «esto lo contesta un humano» con el motivo. Un agente de FAQ
//     que improvisa cuando no sabe es peor que no tenerlo.
//  2. EL MODELO REDACTA, NO APORTA. Se le entrega el ticket y las fichas
//     recuperadas, y su salida pasa por DOS guardias deterministas:
//     `cifrasRespaldadas` (ninguna cifra que no venga de las fichas o del
//     propio ticket) y `guardiaFundamento` (ninguna cita legal que no sea de
//     las fichas recuperadas). Si cualquiera truena, el texto del modelo se
//     TIRA y la pieza sale con el borrador determinista de citas literales —
//     nunca con la versión que no pasó la guardia.
//  3. LA PIEZA NO ES UNA RESPUESTA: ES UN BORRADOR. Nadie le contesta al
//     cliente desde aquí. Entra a /admin/aprobaciones con el tenant del
//     ticket y un humano decide.
//
// IDEMPOTENCIA: un borrador por ticket, para siempre — título determinista
// `FAQ — ticket <id corto>` contra el índice único parcial de la 0218.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '../presupuesto';
import { hoyMx, numero } from '@/lib/formato';
import { generateResponse } from '@/lib/llm/openrouter';
import { normasPorTema, TEMAS_NORMATIVOS, type NormaConsultada, type TemaNormativo } from '../normas/consulta';
import { guardiaFundamento } from '../normas/fundamento';
import { cifrasRespaldadas, extraerNumeros } from '@/lib/agents/analista';
import { registrarCorrida, type DisparoCorrida } from './corridas';
import {
  encolarPiezaExito, piezaExistente, cuentaComoRespuesta, TOPE_MENSAJES_POR_TICKET,
  relojAgotado,
  type ResultadoExito,
} from './exito';
import { logger } from '@/lib/logger';

/** Borradores que una corrida fabrica como máximo. El techo de dinero lo pone
 *  el runner (gasto medido contra `presupuesto_dia_usd`); este es el techo de
 *  TRABAJO: cinco borradores por pasada son los que un humano alcanza a
 *  revisar antes de la siguiente. */
export const TOPE_BORRADORES_FAQ = 5;

/** Palabras que llevan un ticket a un tema del corpus. Mapa EXPLÍCITO y
 *  cerrado a propósito: una búsqueda difusa por embeddings devolvería «lo más
 *  parecido» y no sabría distinguir una ley de un criterio no vinculativo —
 *  el mismo argumento que `normas/tipos.ts` ya dejó escrito para el chat.
 *
 *  Van SIN acentos y en minúsculas: `normalizar` quita los acentos del texto
 *  del ticket antes de comparar, así «diésel» y «diesel» matchean igual. */
export const PALABRAS_POR_TEMA: Record<TemaNormativo, readonly string[]> = {
  diesel_y_combustible: ['diesel', 'combustible', 'gasolina', 'ieps', 'estimulo del diesel', 'carga de combustible'],
  peajes_y_casetas: ['peaje', 'caseta', 'casetas', 'autopista', 'iave', 'televia'],
  carta_porte: ['carta porte', 'cartaporte', 'ccp', 'complemento de carta'],
  viaticos_y_efectivo: ['viatico', 'viaticos', 'efectivo', 'alimentacion', 'hospedaje', 'comprobacion de gastos'],
  cfdi_y_facturacion: ['cfdi', 'factura', 'facturacion', 'timbrado', 'timbre', 'uuid', 'folio fiscal', 'cancelacion de factura', 'efos', '69-b'],
  iva_acreditable: ['iva', 'acreditable', 'acreditamiento', 'iva acreditable'],
  nomina_imss_y_descuentos: ['nomina', 'imss', 'sbc', 'descuento al operador', 'salario'],
  privacidad_de_datos: ['privacidad', 'datos personales', 'arco', 'aviso de privacidad', 'lfpdppp'],
  contabilidad_y_multas: ['contabilidad', 'multa', 'multas', 'conservacion de la contabilidad', 'plazo de conservacion'],
  regimen_de_autotransporte: ['regimen', 'autotransporte', 'facilidades', 'rfa', 'coordinado'],
  // OJO CON «bitacora»: lleva a este tema a propósito, aunque la bitácora de
  // horas de servicio (Reglamento de Tránsito art. 83) NO sea el registro de
  // jornada de la LFT. Quien pregunta por una casi siempre está confundiendo
  // las dos, y el tema trae las tres fichas justamente para deshacer el nudo.
  jornada_y_horas_de_trabajo: [
    'jornada', 'horas de trabajo', 'horas extra', 'horas extras', 'tiempo extraordinario',
    'registro de jornada', 'checador', 'reloj checador', 'bitacora', 'bitacora de horas',
    'horas de servicio', 'tiempos de conduccion', 'descanso', 'nom-087', 'nom 087',
  ],
};

/** Minúsculas y sin acentos — para que «diésel» y «diesel» sean la misma
 *  palabra. Sin dependencias: el mismo criterio de `formato.ts`. */
export function normalizar(texto: string): string {
  return texto.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** ¿La palabra aparece como PALABRA (con límite), admitiendo plural simple? A37-S27-07: con `includes`,
 *  «no se activa mi cuenta» contenía «iva» y «marco» contenía «arco». */
export function contienePalabra(texto: string, palabra: string): boolean {
  const esc = palabra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${esc}(s|es)?(?![a-z0-9])`).test(texto);
}

export interface Coincidencia { tema: TemaNormativo; palabras: string[] }

/**
 * El tema del corpus que mejor responde este ticket, o `null` si ninguno.
 * Gana el que más palabras distintas matchea; los empates los rompe el orden
 * declarado de `TEMAS_NORMATIVOS` — determinista, para que el mismo ticket
 * produzca siempre el mismo borrador. PURA.
 */
export function temaDelTicket(asunto: string, descripcion: string | null): Coincidencia | null {
  const texto = normalizar(`${asunto} ${descripcion ?? ''}`);
  let mejor: Coincidencia | null = null;
  for (const tema of TEMAS_NORMATIVOS) {
    const palabras = PALABRAS_POR_TEMA[tema].filter((p) => contienePalabra(texto, p));
    if (palabras.length === 0) continue;
    if (mejor === null || palabras.length > mejor.palabras.length) mejor = { tema, palabras: [...palabras] };
  }
  return mejor;
}

export interface TicketParaFaq {
  id: string;
  tenantId: string;
  asunto: string;
  descripcion: string | null;
  categoria: string;
}

/**
 * Tickets vivos SIN una sola respuesta en el hilo — los que de verdad esperan
 * a alguien. LANZA ante error de lectura.
 *
 * «Sin respuesta» = ningún mensaje PÚBLICO (interna=false) de un autor
 * distinto del solicitante (c6-5). Contar el hilo entero dejaba fuera de la
 * cola justo los tickets que más la necesitan: aquel donde el cliente escribió
 * dos veces sin que nadie contestara, y aquel donde el equipo se dejó una nota
 * interna. Se comparte el criterio con el vigilante de soporte —una sola
 * definición de «sin respuesta» en toda la compañía agente.
 */
export async function leerTicketsSinRespuesta(limite: number, venceEnVuelta?: number): Promise<TicketParaFaq[]> {
  // ── A37-S27-04: LA COLA NO SE ATASCA CON LOS MÁS VIEJOS ───────────────────
  // Antes: `.limit(limite * 4)` por antigüedad. Los tickets que YA tienen
  // pieza (borrador o escalado) siguen «sin respuesta» hasta que un humano
  // contesta, así que con 20 o más así, los nuevos jamás entraban al lote. Ahora
  // se lee por PÁGINAS (con desempate por id) y a cada página se le quitan, en
  // UNA consulta, los que ya tienen pieza; se sigue hasta juntar `limite`
  // candidatos o agotar la cola (con tope de páginas, para no leer sin fin).
  const TAM_PAGINA = limite * 4;
  const MAX_PAGINAS = 25;
  const salida: TicketParaFaq[] = [];
  for (let pagina = 0; pagina < MAX_PAGINAS && salida.length < limite; pagina++) {
    if (relojAgotado(venceEnVuelta)) {
      logger.warn('faq.busqueda.corte_por_reloj', { encontrados: salida.length });
      break;
    }
    const { data, error } = await acotada(supabaseAdmin()
      .from('ticket_soporte')
      .select('id, tenant_id, asunto, descripcion, categoria, abierto_por')
      .in('estado', ['abierto', 'en_proceso'])
      .order('abierto_en', { ascending: true })
      .order('id', { ascending: true })
      .range(pagina * TAM_PAGINA, pagina * TAM_PAGINA + TAM_PAGINA - 1), 'faq.tickets');
    if (error) throw new Error(`leerTicketsSinRespuesta: ${error.message}`);
    const filas = (data ?? []) as Array<Record<string, unknown>>;
    if (filas.length === 0) break;

    const conPieza = await titulosConPieza(
      filas.map((f) => tituloFaq(String(f.id))),
      [...new Set(filas.map((f) => String(f.tenant_id)))],
    );
    const cortada = await candidatosDePagina(filas.filter((f) => !conPieza.has(tituloFaq(String(f.id)))), limite, salida, venceEnVuelta);
    if (cortada) break;
    if (filas.length < TAM_PAGINA) break; // última página
  }
  return salida;
}

/** El título determinista de la pieza de un ticket (una pieza por ticket). */
export function tituloFaq(ticketId: string): string {
  return `FAQ — ticket ${ticketId.slice(0, 8)}`;
}

/** De estos títulos, cuáles YA tienen pieza en la bandeja (cualquier estado).
 *  LANZA ante error: sin poder saberlo no se adivina. */
async function titulosConPieza(titulos: string[], tenantIds: string[]): Promise<Set<string>> {
  if (titulos.length === 0) return new Set();
  const { data, error } = await acotada(supabaseAdmin()
    .from('cola_aprobacion')
    .select('titulo')
    .eq('agente', 'atencion_faq')
    .in('tenant_id', tenantIds)
    .in('titulo', titulos), 'faq.titulos_con_pieza');
  if (error) throw new Error(`leerTicketsSinRespuesta(piezas): ${error.message}`);
  if (!Array.isArray(data)) throw new Error('leerTicketsSinRespuesta(piezas): PostgREST no devolvió las piezas.');
  return new Set((data as Array<Record<string, unknown>>).map((r) => String(r.titulo)));
}

/** Revisa el hilo de cada ticket de la página y agrega a `salida` los que nadie
 *  ha contestado. Devuelve true si el reloj cortó la revisión. */
async function candidatosDePagina(
  filas: Array<Record<string, unknown>>, limite: number, salida: TicketParaFaq[], venceEnVuelta?: number,
): Promise<boolean> {
  for (const f of filas) {
    if (salida.length >= limite) return false;
    // EL RELOJ, EN LA BÚSQUEDA DE CANDIDATOS (c7-1). La sobre-lectura ×4 de
    // arriba significa que para cinco borradores se pueden mirar veinte hilos,
    // uno por consulta; con la cola llena, BUSCAR cuesta más que el trabajo.
    //
    // Cortar aquí es seguro y no necesita `sinTurno` propio: esta función SOLO
    // LEE, no sella ni escribe nada, y devolver menos candidatos es
    // exactamente lo que el llamador ya sabe manejar (la lista corta o vacía es
    // el caso normal cuando todos tienen borrador). Quien cuenta el corte para
    // el latido es `correrAtencionFaq`, que sí sabe cuánto trabajo quedó.
    if (relojAgotado(venceEnVuelta)) {
      logger.warn('faq.busqueda.corte_por_reloj', { encontrados: salida.length });
      return true;
    }
    const id = String(f.id);
    const { data: msj, error: errMsj } = await acotada(supabaseAdmin()
      .from('ticket_mensaje').select('autor_id, interna')
      .eq('ticket_id', id).limit(TOPE_MENSAJES_POR_TICKET), 'faq.mensajes');
    if (errMsj) throw new Error(`leerTicketsSinRespuesta(mensajes): ${errMsj.message}`);
    if (!Array.isArray(msj)) throw new Error('leerTicketsSinRespuesta(mensajes): PostgREST no devolvió el hilo.');
    const solicitante = (f.abierto_por as string | null) ?? null;
    const contestado = (msj as Array<Record<string, unknown>>).some((m) => cuentaComoRespuesta(
      { autorId: (m.autor_id as string | null) ?? null, interna: m.interna === true },
      solicitante,
    ));
    if (contestado) continue;
    salida.push({
      id,
      tenantId: String(f.tenant_id),
      asunto: String(f.asunto),
      descripcion: (f.descripcion as string | null) ?? null,
      categoria: String(f.categoria),
    });
  }
  return false;
}

/** La ficha, escrita como cita para una persona. PURA. */
export function lineaDeFicha(n: NormaConsultada): string {
  const peso = n.vinculante ? 'obliga' : 'orienta, NO obliga';
  const desde = n.exigible_desde ? ` · exigible desde ${n.exigible_desde}` : '';
  return `${n.cita}${n.titulo ? ` — ${n.titulo}` : ''} (nivel ${n.jerarquia}, ${peso}${desde})`;
}

/** El borrador SIN modelo: las citas literales del corpus. Es el piso del
 *  agente — lo que sale cuando el modelo falla o no pasa la guardia, y lo que
 *  garantiza que la pieza nunca contenga una frase que nadie verificó. PURA. */
export function borradorCitado(t: TicketParaFaq, c: Coincidencia, fichas: NormaConsultada[]): string {
  return [
    `El ticket toca el tema «${c.tema}» del corpus verificado (palabras que lo llevaron ahí: ${c.palabras.join(', ')}).`,
    '',
    'Las fuentes que lo contestan, tal como están verificadas:',
    ...fichas.map((n) => `  · ${lineaDeFicha(n)}`),
    '',
    'No hay redacción del modelo en esta pieza: solo las citas. Escribir la respuesta con ellas enfrente es trabajo de una persona.',
  ].join('\n');
}

/** La pieza de «esto no lo contesta el corpus». No es una derrota: es el
 *  producto del agente cuando la respuesta honesta es «no sé». PURA. */
export function borradorHumano(t: TicketParaFaq, motivo: string): string {
  return [
    `FAQ — ticket ${t.id.slice(0, 8)}`,
    '',
    `Asunto: ${t.asunto.slice(0, 200)}`,
    `Categoría: ${t.categoria}`,
    '',
    'ESTO LO CONTESTA UN HUMANO.',
    `Motivo: ${motivo}`,
    '',
    'El agente NO redactó nada. El corpus citable de este agente son las fichas verificadas de normas/ (fiscal y de privacidad); lo que cae fuera —precios, plazos comerciales, alcance del producto— no tiene fuente citable dentro de Likida todavía, y contestarlo de memoria sería inventarlo.',
  ].join('\n');
}

const SYSTEM_FAQ = `Eres quien prepara el BORRADOR de respuesta a un ticket de soporte de Likida (liquidación de viajes de flotas de carga en México).

TU SALIDA NO SE ENVÍA. Va a una cola donde un humano la aprueba, la edita o la rechaza.

LA REGLA ÚNICA: solo puedes usar lo que viene en el bloque FUENTES. Si algo no está ahí, NO EXISTE para esta respuesta.
- PROHIBIDO citar cualquier ley, regla, artículo o fracción que no aparezca literalmente en FUENTES.
- PROHIBIDA cualquier cifra (montos, porcentajes, plazos, tasas) que no aparezca en FUENTES o en el TICKET.
- PROHIBIDO prometer plazos, precios, descuentos o cambios en el producto.
- Si las FUENTES no alcanzan para contestar, escribe exactamente: "No alcanza el corpus para contestar esto."

FORMA: español mexicano, directo, máximo 8 líneas. Sin emojis. Sin "solución integral" ni "revolucionario". Termina ofreciendo el siguiente paso concreto (una llamada, un dato que hace falta).

Cierra SIEMPRE citando las fuentes que usaste, tal como vienen escritas en FUENTES.`;

/** Lo que las guardias dejaron pasar, o por qué no. */
export interface Guardado {
  texto: string | null;
  motivo: string | null;
}

/**
 * Las DOS guardias sobre el texto del modelo, PURAS para que la prueba diga
 * la verdad sin LLM (el molde de `cifrasRespaldadas`). Cualquiera que truene
 * TIRA el texto entero: media respuesta con una cita borrada a la mitad es
 * peor que el borrador de citas literales, que al menos está completo.
 */
export function guardarBorrador(
  texto: string, fichas: NormaConsultada[], contexto: string,
): Guardado {
  const limpio = texto.trim();
  if (!limpio) return { texto: null, motivo: 'el modelo devolvió una respuesta vacía' };
  if (limpio.includes('No alcanza el corpus para contestar esto')) {
    return { texto: null, motivo: 'el propio modelo declaró que el corpus no alcanza — se respeta' };
  }

  // Respaldo de CIFRAS: lo que dicen las fichas y lo que dice el ticket. Nada
  // más. Una tasa o un plazo que el modelo traiga de su memoria no está aquí.
  const respaldo = new Set<number>();
  extraerNumeros(contexto, respaldo);
  for (const n of fichas) extraerNumeros([n.cita, n.titulo, n.exigible_desde, n.jerarquia], respaldo);
  if (!cifrasRespaldadas([{ tipo: 'texto', texto: limpio }], respaldo)) {
    return { texto: null, motivo: 'el borrador traía una cifra que ninguna fuente respalda' };
  }

  // Respaldo de CITAS: solo las fichas recuperadas en ESTA corrida.
  const f = guardiaFundamento(limpio, fichas.map((n) => n.norma_id));
  if (f.forzado) {
    return { texto: null, motivo: `el borrador citó normas fuera del corpus recuperado (${f.quitadas.join(', ').slice(0, 120)})` };
  }
  return { texto: f.reply, motivo: null };
}

/** El cuerpo final de la pieza. PURA. */
export function armarPiezaFaq(
  t: TicketParaFaq, c: Coincidencia, fichas: NormaConsultada[],
  redactado: string | null, motivoSinModelo: string | null,
): string {
  const lineas = [
    `FAQ — ticket ${t.id.slice(0, 8)}`,
    '',
    `Asunto: ${t.asunto.slice(0, 200)}`,
    `Categoría: ${t.categoria} · tema del corpus: ${c.tema}`,
    '',
  ];
  if (redactado !== null) {
    lineas.push('BORRADOR DE RESPUESTA (pasó las dos guardias: ninguna cifra sin fuente, ninguna cita fuera del corpus recuperado):');
    lineas.push('');
    lineas.push(redactado);
    lineas.push('');
    lineas.push('Las fuentes con las que se redactó:');
    lineas.push(...fichas.map((n) => `  · ${lineaDeFicha(n)}`));
  } else {
    lineas.push(`SIN REDACCIÓN DEL MODELO — ${motivoSinModelo ?? 'no se pudo redactar'}.`);
    lineas.push('');
    lineas.push(borradorCitado(t, c, fichas));
  }
  lineas.push('');
  lineas.push('Nadie contestó este ticket desde aquí: esto es un borrador y aprobarlo es humano.');
  return lineas.join('\n');
}

/**
 * UNA corrida de atencion_faq: hasta `TOPE_BORRADORES_FAQ` tickets sin
 * respuesta y sin borrador previo. Cada ticket falla POR SU LADO — uno roto
 * no tumba el lote — y el costo MEDIDO de todos se anota en la corrida, que
 * es lo que el runner compara contra el techo declarado.
 */
export async function correrAtencionFaq(
  disparo: DisparoCorrida = 'cron',
  hoy: string = hoyMx(),
  /** EL RELOJ DE LA VUELTA del runner (epoch ms). Ver `relojAgotado` en
   *  `exito.ts`: en esa familia de archivos `venceEn` a secas ya significa el
   *  SLA de un ticket, así que el de la vuelta lleva apellido. */
  venceEnVuelta?: number,
): Promise<ResultadoExito> {
  const inicio = new Date();
  const agente = 'atencion_faq';
  // AUDITORÍA 22, ARQ-2 (ALTO): `number | null`, como en contenido.ts.
  // `null` = no medido, que NO es lo mismo que cero.
  let costoUsd: number | null = 0;
  let piezas = 0;
  let escalados = 0;
  let saltados = 0;
  let sinTurno = 0;
  let modeloCaido = false;
  let fallidos = 0;

  try {
    const tickets = await leerTicketsSinRespuesta(TOPE_BORRADORES_FAQ, venceEnVuelta);

    // EL CORTE DE LA BÚSQUEDA NO PUEDE SER MUDO. Si el reloj se agotó DENTRO de
    // `leerTicketsSinRespuesta`, la lista vuelve corta o VACÍA — y una lista
    // vacía caía por el `if` de aquí abajo con el motivo «ningún ticket vivo sin
    // respuesta», que es el estado sano y normal. O sea: la vuelta se quedó sin
    // tiempo, el runner leía `sinTurno` ausente, no metía al agente en
    // `saltadosPorReloj`, y el latido decía `'ok'`. Exactamente el modo de falla
    // del 28-ago-2026 —32 corridas todas en `ok` y ni un latido— trasplantado a
    // este agente. Se pregunta la hora AQUÍ, entre la búsqueda y el lote, para
    // que el corte tenga siempre a quién nombrar.
    const busquedaCortada = relojAgotado(venceEnVuelta);
    if (busquedaCortada) sinTurno = Math.max(1, tickets.length);

    if (tickets.length === 0) {
      await registrarCorrida(null, agente, {
        inicio, fin: new Date(), estado: 'ok', disparo, costoUsd: 0,
        resumen: { tickets: 0, ...(busquedaCortada ? { sin_turno: sinTurno } : {}) },
      });
      return busquedaCortada
        ? {
            resultado: 'corrio', piezas: 0, costoUsd: 0, sinTurno: true,
            motivo: 'el reloj de la vuelta se agotó BUSCANDO tickets sin respuesta — no se alcanzó a mirar la cola entera; le toca en la próxima pasada',
          }
        : { resultado: 'corrio', piezas: 0, motivo: 'ningún ticket vivo sin respuesta — no hay nada que redactar', costoUsd: 0 };
    }

    for (let i = 0; i < tickets.length; i++) {
      const t = tickets[i];
      if (piezas + escalados >= TOPE_BORRADORES_FAQ) break;
      // ── EL RELOJ, ANTES DE CADA TICKET (auditoría ciclo 7, c7-1) ──────────
      // ESTE ES EL MOTOR MÁS PARECIDO AL QUE CAUSÓ LOS DOS SILENCIOS. Igual que
      // `loteRedactor`, itera una lista de trabajo llamando al MODELO por
      // elemento; e igual que él, `ordenarPorCosto` lo despacha AL FINAL de la
      // vuelta —`llamaAlModelo('atencion_faq')` es `true`—, o sea que hereda
      // todo el presupuesto de tiempo que quede. Sus únicas salidas eran el
      // tope de cinco borradores y el final de la lista: ninguna mira el reloj.
      //
      // Y una llamada al modelo no es barata en tiempo: `generateResponse`
      // puede tardar decenas de segundos, y en la pasada del 28-ago-2026 los
      // fallos del Redactor se midieron en 20.96 s, 24.21 s y 26.95 s. Cinco de
      // ésas en serie se comen 130 s del presupuesto de 270 sin que nadie
      // pregunte la hora — y cuando Vercel corta, la ruta no escribe latido:
      // exactamente el 25-ago-2026 («Sin latido: runner hace 286 min») y el
      // 28-ago-2026 00:03 UTC (32 corridas, todas en `ok`, ni un latido).
      //
      // EL PUNTO SEGURO ES ÉSTE: antes de `piezaExistente`, que es la sonda del
      // sello, y por tanto antes de gastar la llamada al modelo. Cortar más
      // adelante —entre la sonda y `encolarPiezaExito`— dejaría pagado el
      // borrador y sin encolar la pieza: dinero gastado y trabajo tirado, que es
      // la versión de este agente del «sello puesto sobre una acción que no
      // ocurrió» del aviso de peaje. Cada borrador es su propia pieza con
      // título propio, así que cortar entre tickets no deja nada a medias.
      if (relojAgotado(venceEnVuelta)) {
        sinTurno = tickets.length - i;
        logger.warn('faq.corte_por_reloj', { sinTurno, piezas, escalados, saltados });
        break;
      }
      const titulo = tituloFaq(t.id);
      try {
        if (await piezaExistente(agente, titulo)) { saltados += 1; continue; }

        const c = temaDelTicket(t.asunto, t.descripcion);
        const fichas = c === null ? [] : normasPorTema(c.tema).filter((n) => n.afirmable);
        if (c === null || fichas.length === 0) {
          const motivo = c === null
            ? 'el ticket no matchea ningún tema del corpus citable'
            : `el tema «${c.tema}» solo tiene fichas SIN verificar — el producto no afirma sobre ellas`;
          const res = await encolarPiezaExito(agente, 'faq_escalado', titulo, borradorHumano(t, motivo), {
            ticket: t.id, tema: c?.tema ?? null, motivo,
            consultas: ['ticket_soporte', 'normas/consulta (corpus verificado)'],
          }, t.tenantId);
          if (res === 'encolada') escalados += 1; else saltados += 1;
          continue;
        }

        const contexto = [
          `TICKET\nAsunto: ${t.asunto}\nCategoría: ${t.categoria}\nDescripción: ${t.descripcion ?? '(el cliente no escribió descripción)'}`,
          '',
          `FUENTES (lo ÚNICO que puedes usar)\n${fichas.map((n) => `- ${lineaDeFicha(n)}`).join('\n')}`,
        ].join('\n');

        let redactado: string | null = null;
        let motivoSinModelo: string | null = null;
        let modeloFallo = false;
        try {
          // Modo PLATAFORMA (el gasto es de LIKIDA, tenant null): sin ledger
          // por-tenant. El techo lo vigila el runner contra el gasto MEDIDO
          // del día — el mismo contrato que investigador/SDR/enviador (0217).
          const r = await generateResponse({
            role: 'back_office', system: SYSTEM_FAQ,
            messages: [{ role: 'user', content: contexto }],
            maxTokens: 600, temperature: 0.3,
          });
          // ── AUDITORÍA 22, ARQ-2 (ALTO) ─────────────────────────────────
          // «Un costo no medido no es cero» estaba implementado en UNO de los
          // tres agentes que gastan modelo. Aquí se logueaba `noMedido` y
          // acto seguido se sumaba `r.cost`, que en modo plataforma llega en
          // 0: `gastoDelDiaUsd` sumaba ceros, nunca llegaba a $1.00 y el
          // techo diario del runner NUNCA cortaba mientras el agente seguía
          // gastando de verdad. El log sin la consecuencia es decoración.
          //
          // Es PEGAJOSO a propósito, igual que en contenido.ts: una sola
          // llamada sin medir vuelve incierta la corrida entera, porque
          // sumarle las medidas produciría una cifra que parece completa.
          if (r.noMedido) {
            costoUsd = null;
            logger.warn('faq.costo_no_medido', { ticket: t.id });
          } else if (costoUsd !== null) {
            costoUsd = costoUsd + r.cost;
          }
          const g = guardarBorrador(r.text, fichas, contexto);
          redactado = g.texto;
          motivoSinModelo = g.motivo;
        } catch (e) {
          motivoSinModelo = 'el modelo no respondió';
          modeloFallo = true;
          logger.info('faq.modelo_fallo', { ticket: t.id, err: e instanceof Error ? e.message.slice(0, 160) : String(e) });
        }

        // ── A37-S27-05: UNA CAÍDA DEL MODELO NO SE SELLA ─────────────────────
        // El título de la pieza es determinista y el índice único de la 0218
        // la sella: encolar aquí un borrador «SIN REDACCIÓN» dejaba al ticket
        // sin redactar PARA SIEMPRE, aun cuando el modelo volviera. Una falla
        // de la llamada (no una guardia que tira el texto: eso sí es
        // determinista) NO encola; el ticket queda para la próxima pasada. Y
        // se corta el lote: si el proveedor está caído, los demás tickets
        // fallarían igual y cada intento cuesta decenas de segundos.
        if (modeloFallo) {
          modeloCaido = true;
          saltados += 1;
          break;
        }

        const res = await encolarPiezaExito(agente, 'faq_borrador', titulo,
          armarPiezaFaq(t, c, fichas, redactado, motivoSinModelo), {
            ticket: t.id, tema: c.tema, fichas: fichas.map((n) => n.norma_id),
            con_modelo: redactado !== null,
            ...(motivoSinModelo ? { sin_modelo: motivoSinModelo } : {}),
            consultas: ['ticket_soporte', 'normas/consulta (corpus verificado)'],
          }, t.tenantId);
        if (res === 'encolada') piezas += 1; else saltados += 1;
      } catch (e) {
        // Un ticket atorado no puede parar el lote entero.
        saltados += 1;
        fallidos += 1;
        logger.info('faq.ticket_saltado', { ticket: t.id, motivo: e instanceof Error ? e.message.slice(0, 160) : String(e) });
      }
    }

    await registrarCorrida(null, agente, {
      inicio, fin: new Date(), estado: modeloCaido || fallidos > 0 || sinTurno > 0 ? 'parcial' : 'ok', disparo, costoUsd,
      tareasHechas: piezas + escalados, tareasTotal: tickets.length,
      resumen: { borradores: piezas, escalados, saltados, dia: hoy, ...(sinTurno > 0 ? { sin_turno: sinTurno } : {}), ...(modeloCaido ? { modelo_caido: true } : {}), ...(fallidos > 0 ? { fallidos } : {}) },
    });
    return {
      resultado: 'corrio',
      piezas: piezas + escalados,
      costoUsd,
      ...(sinTurno > 0 ? { sinTurno: true } : {}),
      // El motivo del corte gana al de «ya tenían borrador» y se dice AUNQUE se
      // hayan fabricado piezas: un `resultado: 'corrio', piezas: 3` mudo es
      // justo el parte limpio sobre una pasada agonizante que el hallazgo c7-1
      // describe.
      motivo: modeloCaido
        ? 'el modelo no respondió: no se encoló ningún borrador sin redacción; los tickets pendientes se reintentan en la próxima pasada'
        : sinTurno > 0
        ? `el reloj de la vuelta cortó el lote con ${numero(sinTurno)} ticket(s) sin turno — los borradores hechos quedan; el resto le toca en la próxima pasada`
        : (piezas + escalados === 0 ? `${numero(saltados)} tickets ya tenían borrador` : undefined),
    };
  } catch (e) {
    // El modelo pudo haber gastado antes del fallo: el costo se anota aunque
    // no entrara ninguna pieza — tirarlo dejaría al techo diario ciego al
    // modo de falla que más gasta.
    await registrarCorrida(null, agente, {
      inicio, fin: new Date(), estado: 'fallo', disparo, costoUsd,
      error: `No se pudo correr Atención y FAQ: ${e instanceof Error ? e.message : String(e)}`.slice(0, 500),
    });
    throw e;
  }
}
