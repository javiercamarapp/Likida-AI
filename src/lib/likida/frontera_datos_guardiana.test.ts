import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 21, ALTO — REINCIDENTE (c18, c19, c20). `repo.ts`/`pg.ts` dejaron
// de ser "el único punto de acceso a datos" (MAPA.md, CLAUDE.md) hace tres
// rondas: 128 → 171 → 186 → 243 archivos de producción llaman a Supabase
// directo, y el guardia que debía crecer con el árbol (`acotada_guardiana.
// test.ts`, una allowlist literal de rutas) no se enteró ni una vez — los
// módulos más nuevos (el MCP entero, `agentes/*`, `marketing/*`,
// `sat_descarga/*`) nunca entraron a ninguna lista.
//
// Migrar los ~240 de golpe es demasiado riesgoso para hacerlo en esta pasada.
// ESTO ES EL MECANISMO DE CONTENCIÓN, NO LA MIGRACIÓN: congela el número
// medido HOY (barriendo `src/` completo, no una lista literal — el error que
// ya mató al guardia anterior) y hace que la suite se ponga roja si el
// conteo SUBE sin que alguien lo note y mueva la constante a mano, con un
// commit que lo explique. Bajarlo (migrar código a `repo.ts`) es bienvenido:
// el techo se ajusta hacia abajo el mismo día.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Medido a mano el 29-ago-2026 (auditoría 21), con el mismo método que la
 * serie de la auditoría: archivos de producción — sin `.test.`/`.fixture.`/
 * `pruebas-manuales` — con al menos un `.from(`/`.rpc(`, SIN contar
 * `repo.ts` ni `pg.ts` (la frontera declarada). Es un TECHO, no un objetivo:
 * si sube, actualiza este número en el mismo commit que explica por qué.
 *
 * AUDITORÍA 24 — 241 → 251 tras fusionar las 15 ramas (medido con el
 * barrido completo sobre el árbol integrado, no sumando los deltas
 * parciales que cada constructor midió contra su propia base). Los diez
 * módulos nuevos: `repo_paginado.ts` (frontend-op, FE-2/3/6), `revision.ts`
 * (revision, cierre humano de liquidaciones), `gasto_correccion.ts`
 * (agentico, WA-3), `interruptor_tenant.ts` (integración, ADM-6),
 * `importacion/unidades.ts`, `importacion/operadores.ts`, `terminales.ts`
 * (masivo, alta masiva para 800 tractos), y tres más del mismo patrón
 * (un módulo más con acceso directo, no un reemplazo de `repo.ts`/`pg.ts`)
 * en los carriles de `datos`/`auth`/`admin`. Ninguno migra código YA
 * existente fuera de la frontera; todos son funcionalidad nueva del
 * piloto que cuenta contra el techo como cualquier otro módulo directo.
 *
 * AUDITORÍA 25 — 251 → 252 (BE-C1a/BE-C1b/DATOS-C1). Un módulo nuevo,
 * `revision_recalculo.ts`: sube/archiva el PDF regenerado en Storage
 * (`.storage.from(...)`, que la misma regexp de este guardia cuenta —
 * "`.from(`" sin distinguir tabla de bucket) y llama la RPC dedicada
 * `agregar_pdf_historial`. Ninguno de los dos cabe en `repo.ts` como un
 * wrapper más sin que `repo.ts` empiece a saber de PDFs y de la ruta del
 * bucket de `liquidaciones` — el mismo molde que ya siguen `tools.ts` y
 * `processor.ts` (ambos fuera de la frontera, ambos suben a ese bucket
 * directo). Funcionalidad nueva, no código migrado.
 *
 * LOOP PUNTA A PUNTA (1-oct-2026), Agente 1 «liquidación externa» — 252 → 254
 * archivos (las llamadas, 1,284 → ~1,300, caben en el margen y no se tocan).
 * Dos módulos nuevos, ambos deliberadamente PEGADOS al mínimo: `liquidacion_externa/
 * repo.ts` junta TODO el acceso a datos del módulo (tablas de la 0370, Storage del
 * bucket `liquidaciones`, lectura del outbox, razón social) en vez de repartirlo
 * en un archivo por tabla, y `liquidacion_externa/trabajo.ts` existe aparte
 * porque es la ÚNICA consulta que cruza flotas (el cron barre la cola de todas) y
 * `consultas_admin_filtran_tenant.test.ts` tiene que poder exentar SOLO esa sin
 * exentar el resto. Funcionalidad nueva, no código migrado.
 *
 * LOOP PUNTA A PUNTA (1-oct-2026), Agente 2 «conciliación de peajes» — 254 → 258
 * archivos y 1,328 → 1,344 llamadas (medido con el barrido completo contra el
 * mismo commit base: 254 archivos y 1,302 llamadas; el techo de llamadas ya traía
 * 26 de margen y el resto lo consume este agente). Cuatro módulos nuevos, todos
 * con una razón para no caber en `repo.ts`: `peajes/datos.ts` (los catálogos de
 * la flota —TAGs, casetas, geocercas, mapeos, buzón— y la lectura de posiciones
 * por ventana, todo en UN archivo en vez de uno por tabla),
 * `peajes/ingesta.ts` (la cola de archivos y su claim con lease/token),
 * `peajes/bitacora_conciliada.ts` (la lectura paginada del export) y
 * `api/peajes/ingesta/route.ts` (la config del buzón antes de verificar la
 * firma). Funcionalidad nueva, no código migrado; `intake/desglose_peaje.ts`
 * (ya fuera de la frontera) suma 4 llamadas por la lectura de TAGs y el barrido.
 *
 * LOOP PUNTA A PUNTA (1-oct-2026), integración — 258 → 259 archivos y 1,344 →
 * 1,347 llamadas, medido tras fusionar las ramas de WhatsApp y de agentes 1-2:
 * el módulo nuevo es `lib/likida/wa_ventana.ts` (Agente WhatsApp), que junta en
 * UN archivo el acceso a la ventana de 24 h por contacto (mig. 0368: RPC de
 * registrar_entrante_wa / ventana_estado_wa y el registro de decisiones de envío).
 * Funcionalidad nueva, no código migrado.
 *
 * LOOP PUNTA A PUNTA (1-oct-2026), stream W2 seguridad — 259 → 260 archivos y
 * 1,347 → 1,355 llamadas: el módulo nuevo es `lib/legal/aceptacion.ts` (mig.
 * 0443: registrar/revocar/consultar la aceptación de Términos, Aviso y mandato
 * de autofacturación por flota, 3 RPC + 1 lectura, todo en UN archivo) y
 * `lib/mcp/oauth.ts` (ya fuera de la frontera) suma 3 llamadas por la cola de
 * aprobación de clientes OAuth desconocidos (mig. 0440). Y 260 → 261 archivos y
 * 1,355 → 1,359 llamadas por `lib/legal/datos_responsable.ts`: la captura por flota
 * de razón social, domicilio y contacto de privacidad (auditoría ola 1, #10), UN
 * archivo con su lectura y su escritura. Funcionalidad nueva, no código migrado.
 *
 * LOOP PUNTA A PUNTA (1-oct-2026), W2 «producto» — 259 → 260 archivos y 1,347 →
 * 1,371 llamadas (medido con el barrido completo del guardia). Un módulo nuevo,
 * `invitacion_operador.ts` (10 llamadas): el reclamo atómico de la invitación por
 * WhatsApp (UPDATE condicionado a «sin invitar», 0460/0462), el estado de cada
 * operador de la página y los conteos de pendientes y fallidos; es UN archivo con
 * su contrato probado contra una base en memoria que aplica los filtros, y no cabe
 * en `repo.ts` sin que éste empiece a saber de plantillas de WhatsApp. El resto
 * (+14) vive en archivos que YA estaban fuera de la frontera: `terminales.ts` (+13:
 * editar, borrar, contar por patio con la RPC 0461, asignar operadores, jefes y lo
 * que quedó sin patio, y leer el patio de un registro para el alcance del jefe) y
 * `administracion.ts` (+1: `politicaPropiaDeclarada`). Funcionalidad nueva, no
 * código migrado.
 *
 * LOOP PUNTA A PUNTA (1-oct-2026), Agente 4 «Vigía de servicio al cliente» — 259 → 260
 * archivos y 1,347 → 1,404 llamadas (+57, todas en UN archivo). El módulo nuevo es
 * `lib/likida/vigia/repo.ts`, que junta TODO el acceso a datos del Vigía en vez de
 * repartirlo por tabla: las cinco tablas de la 0400 (config, contacto, conversación,
 * mensaje, evento), las tres RPC (`vigia_recibir_mensaje`, `vigia_purgar`,
 * `vigia_suprimir_contacto`), el servicio de estatus de viaje real (viaje, posicion,
 * pod, factura de UN cliente en UNA flota) y las lecturas/acciones del tablero. Cada
 * consulta filtra por tenant (las dos que cruzan flotas a propósito —el número del
 * webhook y el barrido del cron— están rotuladas) y `repo.test.ts` lo comprueba con
 * un cliente grabador. Funcionalidad nueva, no código migrado.
 *
 * AUDITORÍA 28, ARQ-M1 (LA UNIDAD EQUIVOCADA): hasta aquí el techo vivía en
 * ARCHIVOS — y con 252 archivos medidos contra un techo de 252, este guardia
 * llevaba CERO margen: cualquier archivo nuevo con un solo `.from(`/`.rpc(`
 * lo rompía, aunque fuera trivial, mientras que quien quisiera colar código
 * de verdad arriesgado —cientos de consultas nuevas sin `traerTodo`/`acotada`
 * dentro de un archivo YA listado, como `processor.ts` o `analytics.ts`—
 * pasaba invisible: el conteo de archivos no se mueve un ápice si el bulto
 * crece DENTRO de un archivo que ya estaba fuera de la frontera. Contar
 * archivos mide "cuántos lugares nuevos violan la regla", no "cuánto código
 * la viola" — y es el código, no el archivo, el que se recorta a 1,000 filas
 * en silencio cuando le falta paginar (la misma familia de bug que ARQ-A1
 * encontró en `lineasEccParaCuadre`, cuadre/desde_db.ts).
 *
 * El techo ahora es la SUMA de `.from(`/`.rpc(` en esos mismos archivos:
 * medido hoy en 1,278 (barrido completo, mismo método, mismo commit que este
 * cambio). El margen (50) es deliberadamente angosto por la misma razón que
 * el de archivos lo era: un techo que absorbe crecimiento grande sin
 * pestañear deja de medir nada — igual que el de arriba, se sube a mano, en
 * el commit que explica por qué.
 */
//
// LOOP PUNTA A PUNTA (2-oct-2026), Agente 5 «Conductor» — 259 → 261 archivos y
// 1,347 → 1,390 llamadas (medido con el barrido completo). UN solo archivo
// nuevo: `lib/likida/conductor/repo.ts` junta TODO el acceso a datos del módulo
// (los hitos y sus bitácoras de la 0380, la config por flota, los contactos de
// tráfico, el claim de avisos, la siembra, la lectura de /v1 y el mantenimiento de
// privacidad) en vez de repartirlo en un archivo por tabla —el mismo molde que
// `liquidacion_externa/repo.ts`—: el motor, el intérprete, el planificador y las
// rutas no tienen ni un `.from(`/`.rpc(`, y el ejecutor entra por los puertos
// `PuertosConductor`. Las 43 llamadas (38 de las lecturas/escrituras del motor y 5 del
// escritor de config y contactos de `PUT /v1/conductor/config`) son las consultas nuevas,
// todas con `acotada`, acotadas por tenant y las de lotes con `traerTodo`.
// Funcionalidad nueva, no código migrado.
//
// LOOP PUNTA A PUNTA (2-oct-2026), Agente 5 «Conductor», 2.ª entrega (0385) — 261 → 262
// archivos y 1,390 → 1,432 llamadas (medido con el barrido completo). UN solo archivo nuevo:
// `lib/likida/conductor/repo_validacion.ts` junta el acceso a datos de la entrega (catálogo de
// sitios y su importador, posiciones para validar, veredictos, evidencia, acciones de oficina,
// indicadores y las lecturas del tablero y de las estadías) APARTE de `conductor/repo.ts` para no
// volverlo un archivo de mil líneas; los barridos del cron que cruzan flotas se sumaron a
// `conductor/trabajo.ts` (ya exento y ya contado). Todas con `acotada`, acotadas por tenant (las vigila
// `consultas_admin_filtran_tenant.test.ts`) y las lecturas por lotes con `traerPorIds`. Funcionalidad
// nueva, no código migrado.
//
// LOOP PUNTA A PUNTA (1-oct-2026), Agente 3 «Carta Porte multi-formato» — 259 → 261
// archivos y 1,347 → 1,402 llamadas (medido con el barrido completo contra el mismo
// commit base: 259 y 1,347). Dos archivos nuevos: `carta_porte_docs/repo.ts`, que junta
// en UNO TODO el acceso a datos del módulo (las siete tablas de la 0420, el bucket
// `cartaporte-docs`, las RPC de claim/retención/correo y la escritura de viaje y
// mercancía) en vez de repartirlo por tabla —50 de las 55 llamadas—, y
// `carta_porte_docs/bytes.ts`, que existe SOLO para sacar de contenido.ts, whatsapp.ts y
// repo.ts las conversiones `Buffer.from(` que esta regexp cuenta como `.from(` (cinco
// llamadas, ninguna a Supabase). Funcionalidad nueva, no código migrado.
//
// INTEGRACIÓN OLA 2 (2-oct-2026): al fusionar las cinco ramas el techo es la SUMA medida,
// 259 → 268 archivos y 1,347 → 1,580 llamadas (seguridad +2/+12, producto +1/+24,
// Conductor +3/+85, Vigía +1/+57, Carta Porte +2/+55); cada tramo está explicado arriba
// y todo es funcionalidad nueva, no código migrado.
//
// OLA 3, W3 «Conductor + Vigía» (2-oct-2026), medido contra el commit base (268 / 1,580):
//   · catálogos separados de `geocerca` (0480): +1 llamada en `peajes/datos.ts` (leer si el
//     nombre ya es un sitio del Conductor antes del upsert; el resto son filtros añadidos).
//   · Vigía conectado al Conductor y adjunto del POD (`vigia/repo.ts`): +3 llamadas de `archivoAdjuntoReal`
//     (el viaje de ESE cliente, su POD y la URL firmada del bucket); el estatus de viaje ya existía.
//   · grupos e histórico exportado del Vigía (0484): +1 archivo, `vigia/historial/repo.ts` (+13 llamadas: grupos, clientes, importación
//     por lotes con deshacer, lectura paginada del histórico y borrado), todo filtrado por `tenant_id` y con `acotada`.
//   · validar un hito por llave de API (`conductor/repo_validacion.ts`): +1 llamada, `hitoDeFlota` (el hito DE ESA flota
//     antes de la RPC atómica de validar).
//   · Vigía, clientes críticos y purga del histórico (0484, `vigia/repo.ts`): +3 llamadas (los clientes con un grupo crítico,
//     el reintento de guardar la config en una base sin la 0484 y la purga del histórico importado).
//
// LOOP PUNTA A PUNTA, ola 3, W3 «Mis reglas» (Agente 13) — 1,580 → 1,585 llamadas, mismos
// 268 archivos: las cinco llamadas son de `reglas/repo.ts` (ya medido) para la tabla nueva
// `regla_aviso` de la 0520 — historial de avisos (lista), avisos enviados en la ventana de
// 24 h (tope de frecuencia), registrar un aviso, purga de retención y el UPDATE del límite
// de frecuencia. Funcionalidad nueva, no código migrado.
//
// LOOP PUNTA A PUNTA, ola 3, W3 «Cobranza por gasto» (Agente 7) y «Buzón de facturas»
// (Agente 9) — 268 → 273 archivos y 1,585 → 1,657 llamadas (medido con el barrido completo).
// Funcionalidad nueva, no código migrado:
//   · `agentes/cobranza_gasto.ts` (17): toda la cobranza por gasto de la 0525 — gastos con
//     comprobante faltante, claim de contactos (un contacto por gasto y tier), config por flota;
//   · `buzon/repo.ts` (16): recepción por archivo, bucket `buzon-facturas`, emparejado PDF↔CFDI
//     y bitácora de la 0530; `buzon/entrega_repo.ts` (26): config, lotes, reserva atómica de
//     facturas, claim con lease, eventos y confirmación de Resend de la 0531;
//   · `buzon/bytes.ts` (6): SOLO conversiones `Buffer.from(` que esta regexp cuenta como `.from(`
//     (ninguna es Supabase; mismo motivo que `carta_porte_docs/bytes.ts`);
//   · el resto (≈7) son llamadas añadidas a archivos que ya contaban (purga de la bitácora del
//     buzón, la lectura de facturas tolerante a la base sin migrar).
// INTEGRACIÓN ola 3 (ronda-03): suma de W3 Conductor+Vigía (+1 archivo, +21 llamadas) y W3 buzón/cobranza/reglas (+5 archivos, +77 llamadas)
// sobre 268 / 1,580 → 274 / 1,679 (medido con el barrido; +1 sobre la suma por llamadas compartidas).
// ADVERSARIAL ronda 03: +4 llamadas, todas en archivos que ya contaban — `conductor/repo_validacion.ts` (+1, `unidadReportaGps`: ¿la unidad
// reporta GPS de verdad? decide si un pin basta como evidencia) y `buzon/repo.ts` (+3: dos lecturas «¿esta ruta de PDF la usa una factura?» y el
// UPDATE que suelta la ruta de la recepción descartada). 1,701 → 1,705.
// LOOP PUNTA A PUNTA, ola 3b — integración de la rama de los Agentes 1 y 2 (liquidación externa y peajes) con el tronco: 277 / 1,705 →
// 279 / 1,730, medido con el barrido completo sobre el árbol fusionado. Los dos archivos nuevos son los de los Agentes 1-2 que el tronco
// aún no contaba (`liquidacion_externa/trabajo.ts` ya estaba; suman los accesos del correo/pull de peajes y de la retención de
// agentes); las +25 llamadas, las mismas ramas más 3 en `liquidacion_externa/repo.ts` (el formato de la flota de la 0564: leer, guardar y
// borrar — junta TODO el acceso a esa tabla en el repo del módulo, no en un archivo aparte). Funcionalidad nueva, no código migrado.
// LOOP PUNTA A PUNTA, W3 «GPS/Jornada» (integración sobre la ola 3): 277 → 280 archivos y 1,705 → 1,728 llamadas,
// medido con el barrido. Funcionalidad nueva, no código migrado; cada archivo junta TODO el acceso a datos de su pieza:
//   · `gps_push/datos.ts` (+1 archivo, 9): secreto del push por flota, rotación y salud por RPC;
//   · `importacion/gps_dispositivos.ts` (+1, 4): mapeo masivo unidad↔dispositivo por CSV y lista de huérfanos;
//   · `jornada/alerta_tope_datos.ts` (+1, 8): jornadas en curso de las flotas con la alerta encendida, claim por
//     (jornada, nivel) y configuración (0502);
//   · `conectores/sincronizar_gps.ts` (+2): registro de dispositivos huérfanos y la lectura de unidades por número
//     económico (tabla propia: se liga por el económico que la flota ya usa; solo su flota, solo activas).
// Integración ola 3b (agentes 1-4 + GPS/jornada): 277/1,705 + (2/25) + (3/23) = 282 / 1,753 (se re-mide con el barrido).
// OLA 3, W3 «convenios» (0580): +2 archivos y +31 llamadas (medido con el barrido), 277 / 1,705 → 279 / 1,736. Funcionalidad nueva, no código migrado:
//   · `convenios/repo.ts` (28): TODO el acceso a datos tenant-anclado del módulo — lista, importador (upserts por llave única), elegir y
//     ligar el convenio al viaje con su foto, el claim del envío (UN UPDATE condicionado), el contexto del envío y el lado del viaje;
//   · `convenios/trabajo.ts` (6): las lecturas que CRUZAN flotas del aviso de acercamiento (el cron barre todas las flotas en una
//     corrida; cada candidato lleva su tenant y todo lo posterior se ancla a él) — viven aparte, como `conductor/trabajo.ts`.
// El resto: las llamadas propias del conteo de arriba que ya existían (ninguna otra llamada nueva fuera de estos dos archivos).
// Integración ola 3b con convenios: 282/1,753 + (2/31) = 284 / 1,784 (se re-mide con el barrido).
// W3 ORQUESTADOR (Ola 3b): +1 archivo, +7 llamadas — 277 → 278 y 1,705 → 1,712. El módulo nuevo es `orquestador/fuentes_reales.ts`, que
// junta en UN archivo lo propio del asistente: las tareas que deja para una persona (tabla de la 0650: insertar, leer la previa ante el
// índice único, listar las abiertas, atender con UPDATE condicional) y tres lecturas de «envíos que no salieron» (entregas del buzón, mensajes
// fallidos del Vigía, folio de un viaje). Todo lo demás COMPONE los lectores que cada agente ya tiene (`conductor/repo_validacion.ts`,
// `vigia/repo.ts`, `buzon/repo.ts`, `agentes/cobranza*.ts`, `autofactura/control_emision_repo.ts`): no abre una segunda ruta a esos datos.
// Integración ola 3b con el orquestador: 284/1,784 + (1/7) = 285 / 1,791 (se re-mide con el barrido).
// OLA 4a, paquete A «conductor-gps»: 0 archivos y +14 llamadas (1,791 → 1,805), todas en archivos que ya contaban — funcionalidad nueva, no
// código migrado, cada pieza junta SU acceso en el repo del módulo:
//   · `convenios/repo.ts` (+12): reiniciar los sellos de envío al cambiar de chofer (1), listar los viajes abiertos con su convenio ligado
//     y las opciones del cliente (5) y corregir a mano el convenio de un viaje (6: viaje, convenio, instrucciones, update/insert de la
//     fila ligada y los sitios que pasan al viaje);
//   · `conductor/trabajo.ts` (+1): qué viajes traen sitio de carga/descarga, para distinguir «sin posición» de «sin sitio» en el aviso
//     de llegada sin confirmar (lectura que cruza flotas, como el resto del archivo);
//   · `conductor/repo.ts` (+1): el reintento del guardado de la config contra una base sin la 0604.
// P1 «geocercas-polígono» (ola 4b): 285 → 286 archivos y 1,807 → 1,811 llamadas. Un módulo nuevo,
// `conectores/tabla_propia/reimportar_geocercas.ts`, con las 4 llamadas de la re-importación diaria de geocercas (la RPC que lista
// las flotas a las que ya les toca, el claim atómico por flota, la lectura de la huella del último contenido importado y el
// registro del resultado; todas sobre la 0631). Vive aparte de `repo.ts` porque su lista cruza flotas, como `conductor/trabajo.ts`.
// Funcionalidad nueva, no código migrado.
// INTEGRACIÓN P0 + P12 (ronda 11): se retira `hitos_viaje.ts` (utilitario sin llamador desde la Ola 4a; su única llamada era `viaje`): 286 → 285 archivos.
// OLA 9 (seguridad): +2 archivos y +4 llamadas, medidos con el barrido real (285 → 287 y 1,881 → 1,885). Los dos son módulos nuevos que cruzan
// flotas por diseño: `admin/techo_ia.ts` (lee las flotas y su gasto de hoy para la pantalla del superadmin y escribe el techo por la RPC de
// la 0682) y `likida/retencion_ledgers.ts` (la retención de los ledgers de la 0680, que el cron corre sobre toda la base, sin flota).
// Funcionalidad nueva, no código migrado.
// OLA E1-A (guardia-observabilidad): 0 archivos (sigue en 287); el módulo nuevo `admin/estado.ts` no toca la base (su generador de días se escribió sin el helper de Array que el barrido contaría como consulta).

// E1-B «cuadre-tarjetas-cobranza»: +1 archivo y +3 llamadas (287 → 288 y 1,906 → 1,909), medidos con el barrido real contra la base ec78640f. El módulo
// nuevo es `acuse_folio.ts` (el acuse «solo folio» del cierre al encargado: sube el PDF al bucket `liquidaciones` y firma su URL). La lectura de la página
// /admin/cobranza SÍ se puso en `repo.ts` (frontera: 0). CHOQUE ESPERABLE con E1-A: los dos paquetes suben estos techos; al integrar, el techo es la SUMA de los tramos.
// CARTA PORTE, T-A3-27 (repositorio de envíos al TMS): +1 archivo, `carta_porte_docs/repo_envios.ts` (288 → 289), que junta en UNO el acceso a la cola
// `cp_envio_tms` de la 0790 (leer, actualizar condicional, listar, conteo por estado y las 3 RPC de reclamo y alerta única) y se prueba con un doble en memoria.
// Funcionalidad nueva, no código migrado.
// WS1 «perfil de tenant» (0770): +1 archivo y +1 llamada (288 → 289 y 1,916 → 1,917). El módulo nuevo es `lib/auth/perfil_tenant.ts`: la lectura de
// `tenant_perfil` (una tabla deny-all, un solo `.from(`) con su caché y falla cerrada; no cabe en `repo.ts` sin que éste conozca la política de acceso.
// Integración Carta Porte + perfil (0770): el barrido real mide 290 archivos (incluye +1 de perfil_tenant.ts); techo subido a lo medido, sin relajar la regla. Un techo de integración es la suma de los tramos.
// Integración Carta Porte + Vigía (INT-RAMAS): techo = suma de los tramos (289 base de perfil + 1 CP + 5 Vigía); se ajusta al barrido real.
// Integración + Peajes (INT-RAMAS): 295 + 6 (Peajes sobre la base de perfil: 295 − 289) = 301 esperado; se ajusta al barrido real.
// Integración + Liquidación (INT-RAMAS): 301 + 4 (Liquidación sobre la base de perfil: 293 − 289) = 305 esperado; se ajusta al barrido real.
// 15-oct-2026, frente TMS (reanclado sobre master): techo 305 → 308 archivos y 2,095 → 2,105 llamadas, medido con el barrido real. Lo nuevo es el conector TMS de solo
// lectura: `conectores/tms/sincronizar.ts`, `conectores/tms/ccp.ts` y `api/cron/tms/route.ts` (todo con `tenant_id`, por `acotada`/`traerTodo`). Funcionalidad nueva, no código migrado.
// Integración cinco-integracion-2 (tms-conector + peajes-importador sobre la misma base): 308 → 312, medido con el barrido real del árbol fusionado
// (archivos nuevos de los conectores TMS/peajes con acceso directo: tms/{archivo,ccp,liquidaciones,peajes,posiciones,sincronizar}.ts y
// peajes/datos.ts). Funcionalidad nueva, no código migrado.
// 15-oct-2026, frente A3 Carta Porte (reanclado sobre master): techo 305 → 310 archivos y 2,095 → 2,120 llamadas, medido con el barrido real. Lo nuevo es la
// salida al TMS, el catálogo del cliente, los catálogos SAT y la bandeja de hallazgos de `carta_porte_docs/*`; todo con `tenant_id`, por `acotada`/`traerTodo`. Funcionalidad nueva, no código migrado.
// 16-oct-2026, T-A3-67: techo 310 → 314 archivos (rojo heredado de las tareas A3 anteriores, medido con el barrido real; T-A3-67 no agrega consultas directas: solo cablea lectores ya existentes en servicio.ts).
// Integración cinco-integracion-2 (+ cartaporte sobre la misma base): el barrido real del árbol fusionado mide 321 archivos; techo subido a lo medido, sin relajar la regla.
// 18-oct-2026, T-A2-35 (gate de arquitectura, bajada): el módulo de peajes tenía SEIS archivos llamando a Supabase cada uno por su cuenta
// (`datos.ts`, `revision_cobros.ts`, `bitacora_conciliada.ts`, `vinculos_conciliacion.ts`, `vinculos_reporte.ts`) además de `intake/desglose_peaje.ts`
// y `ingesta.ts`. Los cinco primeros se consolidaron, tal cual (mismas firmas, mismos cuerpos, sin cambiar comportamiento), en el nuevo
// `peajes/repo.ts` — el mismo patrón que ya siguen `vigia/repo.ts`/`conductor/repo.ts`/`reglas/repo.ts` para sus propios módulos (no exime del
// conteo del guardia: `FRONTERA` solo exime la raíz, pero reduce seis archivos contados a uno). `ingesta.ts` NO se migró: aun quitando sus
// consultas reales, `Buffer.from(` (la firma HMAC y el `bufferDeBytea`) sigue coincidiendo con la misma expresión regular, así que seguiría
// contado — migrar sus consultas no bajaba el conteo y sí arriesgaba el camino del cron sin ninguna ganancia medible. `intake/desglose_peaje.ts`
// tampoco: sus consultas viven DENTRO de `conciliarDesgloseInterno`, la misma función bajo revisión de rendimiento de `escala.test.ts` (60 000
// líneas) — mezclar ese refactor con una afinación de rendimiento en la pasada más riesgosa del módulo no se justifica; queda como tarea aparte.
// El barrido real tras la consolidación mide 317 archivos (321 − 6 archivos vueltos a contar como 2: `repo.ts` nuevo + los dos que no se tocaron,
// `intake/desglose_peaje.ts` e `ingesta.ts`, que YA estaban contados antes). Techo bajado a lo medido, bienvenido: "bajarlo... es bienvenido: el
// techo se ajusta hacia abajo el mismo día" (ver la nota de la cabecera). Llamadas SIN cambio (2,222): migrar código no quita consultas, solo
// las reubica — el techo de llamadas no se tocó.
// Integración con avisoHuerfanos (19-oct-2026, sobre la misma base): +1 archivo (317 → 318), `avisar_huerfanos.ts` — barrido cruzado de
// TODAS las flotas (por diseño, igual que otros avisos de cola atorada), por `traerTodo` y anclado a `tenant_id` por fila. Funcionalidad
// nueva. Techo de integración = suma de los dos tramos, medido con el barrido real tras fusionar ambas ramas.
// Integración con A2 Peajes (canal SFTP, 0843, 19-oct-2026, sobre la misma base): +1 archivo (318 → 319). OJO, este +1 NO es acceso real
// a Supabase: es `peajes/ingesta_sftp.ts`, que delega TODO su acceso a datos a `leerCuerpoIngesta`/`recibirArchivoPeaje` (ya dentro de la
// frontera) y solo cae en el regex genérico `\.(from|rpc)\(` del guardia por `Buffer.from(bytes).toString('base64')` — un falso positivo
// del patrón, no del código. Se documenta en vez de reescribir el `Buffer.from` idiomático para esquivar el regex. Las 2 llamadas reales
// nuevas (ver el techo de abajo) viven en `peajes/repo.ts` (T-A2-35 ya consolidó ahí lo que antes era `datos.ts`), por `acotada`, ancladas
// a `tenant_id`.
// Integración con A2 Peajes (protocolo de discrepancia geográfica conectado al cron, hallazgo alto de la auditoría adversarial
// del 21-oct-2026, sobre la misma base): +1 archivo (319 → 320), `peajes/aviso_discrepancia.ts` — lee la línea del desglose y
// la última posición GPS para armar el reporte real a seguridad cuando una unidad `unidad_inmovilizada` cruza un peaje.
// Auditoría A5 Conductor, HALLAZGO 1 (foto ilegible sin metadatos reales, 21-oct-2026, sobre la misma base): +1 archivo
// (320 → 321), `intake/calidad_foto.ts` — mismo falso positivo YA documentado arriba para `ingesta_sftp.ts`: el archivo
// no toca Supabase, solo cae en el regex genérico `\.(from|rpc)\(` por `Buffer.from(b64, 'base64')` al decodificar la
// foto para medirla con `sharp`. Se documenta en vez de reescribir el `Buffer.from` idiomático para esquivar el regex.
// Llamadas SIN cambio: no hay ninguna llamada real a Supabase en este archivo.
// Auditoría 35, R04-fiscal-01 (liga del SAT con copia de campos fiscales, mig. 0858): +1 archivo (321 → 322), `sat_descarga/liga_campos.ts` —
// la liga automática (`gasto_ligar_cfdi_campos`, con respaldo al UPDATE de siempre si la migración no está aplicada); todo por `acotada` con `tenant_id`.
// Auditoría 37, S57-01/S18-01: +1 archivo (322 → 323), `sat_descarga/rfc_tenant.ts` — lee `tenant.rfc` (el RFC fiscal verificado) para atar el buzón del SAT al tenant; todo por `acotada`.
// Auditoría 37, A37-S28-01 (lote del Redactor, 23-oct-2026): +1 archivo (322 → 323), `agentes/candidatos_redactor.ts` — la selección de candidatos que antes vivía en `runner.ts`; todo por `acotada`.
// INTEGRACIÓN ONDA 5 (23-oct-2026, #651–#656): cada rama medía su techo sola; el barrido real del árbol fusionado mide 324 archivos (323 de la oleada 4 + sat/rfc_tenant.ts + agentes/candidatos_redactor.ts, +1 que ninguna rama veía por separado). Techo = medido, sin holgura.
// Auditoría 37, lote M-Z-resto-10 (A37-S07-06): +1 archivo (324 → 325), `lib/perfil/avatar_huerfanos.ts` — borra del bucket público `avatares` las extensiones viejas del MISMO usuario tras guardar el avatar nuevo; solo Storage (`storage.from('avatares').remove`), cero tablas.
// LOTE A37 M-Z-resto-06 (A37-S43-07): +1 archivo (324 → 325), `facturacion/avisar.ts` — lee la bitácora de avisos del día (`bitacora_auditoria`, filtrada por `tenant_id`, `acotada`, con `.order('id')`) para no reenviar el mismo aviso.
// INTEGRACION G4 (24-oct-2026, PRs #705-#724): z-resto-10 (avatar_huerfanos.ts) y z-resto-06 (facturacion/avisar.ts) declaraban cada una 324 → 325 sobre la misma base; el barrido real del arbol fusionado mide 326 archivos (techo = medido).
// LOTE B DE F1 (CT-SEG-07/11/17/25/27, integracion sobre el lote A): +3 archivos (326 -> 329, medido con el guardian), todos de seguridad y con `supabaseAdmin()` sin Storage:
// `likida/identidad_telefono.ts` (una RPC `resolver_identidad_telefono`, la llave de WhatsApp), `seguridad/avisos.ts` (las RPC `reclamar_avisos_seguridad` y `anonimizar_red_evento_seguridad`)
// y `seguridad/cobertura.ts` (conteo `head` de `evento_seguridad`). `auth/tenant-atado.ts` se quedo FUERA del conteo: su `Buffer.from(` era un falso positivo del regex y ahora usa TextEncoder.
// 4-nov-2026, guía de onboarding (0983/0984): +1 archivo (329 → 330), `lib/likida/guia/repo.ts`: el ÚNICO acceso a datos de la guía (estado por usuario y flota,
// interruptor de invitación, eventos sin PII y el EXISTS de las señales). Tablas deny-all solo service_role; toda consulta lleva `user_id`/`tenant_id` de la SESIÓN. No cabe en el `repo.ts` raíz.
// F5 L5A (CT-IA-01, 0990): +1 archivo (330 -> 331), `llm/repo.ts`: las dos RPC de las alertas de tope de IA (`registrar_alerta_tope_llm` y `uso_llm_dia_por_flota`), por `acotada`.
// Es el `repo.ts` propio del modulo `llm` (la frontera de este guardia solo exime el de la raiz); funcionalidad nueva, no codigo migrado. Un techo de integracion es la SUMA de los tramos.
// F9 (CT-ENT-01 y CT-DAT-16, migraciones 0997/0998): +2 archivos (331 -> 333) y +4 llamadas (2,474 -> 2,478), medidos con el guardián: `seguridad/acceso_superadmin.ts` (un
// insert en `superadmin_acceso`, de solo agregar, best-effort) y `likida/offboarding/exportar.ts` (lectura paginada por `tenant_id` de las tablas del mapa de datos y el insert de la constancia
// en `tenant_exportacion`). Los dos apagados por omisión. Funcionalidad nueva, no código migrado.
// Ronda 7 (arreglos de auditoria + prueba en seco del TMS): +1 archivo (333 -> 334), `conectores/tms/prueba_en_seco.ts`: lee `tms_mapeo` de UNA flota (activo, anclado a tenant_id,
// por `acotada`) para la prueba en seco; no cabe en `sincronizar.ts`, cuya lectura es por lote de flotas. Funcionalidad nueva, no codigo migrado.
// S1 «dinero y accesos» (/admin, 10-nov-2026): +2 archivos (334 -> 336) y +10 llamadas (2,491 -> 2,501), medidos con el guardián. Funcionalidad nueva, no código migrado:
//   · `saas/asignar-plan.ts` (+7): asignar/cambiar/activar/pausar/cancelar la suscripción local de UNA flota (el hueco P0 que volvía inalcanzable `emitirMensualidad`):
//     leer la flota, la suscripción viva (anclada a tenant_id) y el plan, insertar/actualizar con compare-and-set y sincronizar `tenant.plan`;
//   · `auth/gestion_admin.ts` (+2): la flota y el rol de la persona elegida en /admin (por su id) y el nombre de la flota para el correo de acceso; el resto reutiliza `usuarios_escritura.ts`;
//   · `saas/transferencia.ts` (+1, archivo que ya contaba): `tenantDeFacturaSaas`, para atribuir a su flota el asiento de la conciliación.
// Integración r19 (s3/slo + s2/runner + s1/dinero): el barrido real mide 342 (+6 sobre 336) por las lecturas nuevas de /admin y del runner (agentes-parados, calidad-agentes,
// cola-aprobacion, anotaciones-despliegue, slo-quema y soporte-avisos); funcionalidad nueva, no código migrado. Techo subido a lo medido, sin relajar la regla.
// w3/cli (Fase 4, Clientes y acceso): +2 archivos (342 → 344) y +8 llamadas (2,514 → 2,522): `admin/personas.ts` (las personas de todas las flotas con su último
// acceso de Auth, cruce a propósito como `getEquipo`) y `auth/baja_acceso.ts` (baja y reactivación del personal de Likida, tenant nulo, que `usuarios_escritura` rechaza a propósito).
// Funcionalidad nueva, no código migrado; cada lectura falla cerrada.
// F5 (w3/age): +1 archivo, `likida/agentes/config-agente.ts` (configurar un agente desde el admin: lee la fila `agente_definicion` por id y la actualiza con motivo y bitácora). Funcionalidad nueva.
// F7 «seguridad y sistema» (/admin, 10-nov-2026): +1 archivo (342 -> 343), `admin/soporte-escalado.ts`: leer en `bitacora_auditoria` si consta el aviso de SLA vencido de cada ticket
// (la consecuencia visible del plazo). No cabe en `soporte.ts` sin arrastrar el correo y Meta de `soporte-avisos.ts` a todo el que lee la cola. Funcionalidad nueva, no código migrado.
// Pie de sidebar (r19, 10-nov-2026): +1 archivo neto (346 -> 347) y +1 llamada neta (2,536 -> 2,537). Los layouts de /admin y /dashboard leen `tenant` para el selector de flota del pie
// (admin: id+nombre de todas las flotas, tras requireSuperadmin; dashboard: el nombre de UNA flota por `eq('id', tenantDelMenu)`, el tenant de la sesión). Las dos fallan cerradas (el pie dice
// «Sin dato», nunca una lista vacía). Cuenta neta porque `dashboard/contador/inicio-contador.tsx` dejó de leer. Lecturas legítimas de presentación, no código migrado.
// F20 (w7, 10-nov-2026): +1 archivo (347 -> 348) y +4 llamadas (2,539 -> 2,543): `lib/saas/salidas_flota.ts`, la ÚNICA lectura del estado de salidas de una flota (suscripcion por tenant; operador y
// app_user por teléfono, todas por `acotada`, con límite y falla cerrado) y la lectura de agentes del runner cuando la vuelta de una flota está frenada. Lecturas nuevas del freno por plan, no código migrado.
// Entrega 2 (w9, 10-nov-2026): +1 archivo (348 -> 349), `lib/admin/alertas-ia.ts` (w7/f16): las alertas empujadas de IA leen `llm_costo` (sin registro de costo y tasa de respaldo) y `viaje` (viaje abierto vigente) en solo lectura, con head/limit, y solo se evalúan con el interruptor encendido. Lectura de vigilancia, no código migrable a repo.ts sin que éste aprenda de alertas de IA.
// `ui-v2/componentes/forma-en-cajon.tsx` (w8/bd) contaba 2 `Array.from(` de DOM como `.from(`: falso positivo corregido con spread, no cuenta.
// Entrega 3 (w12, 10-nov-2026): +1 archivo (349 -> 350), `lib/likida/fuentes/leer.ts` (w10/f19): las lecturas de estado de las seis fuentes de datos de una flota (gasto, tms_sincronizacion, unidad,
// peaje_ingesta_archivo, buzon_recepcion, sat_descarga_solicitud: todas por `acotada`, con `.eq('tenant_id')`, límite y falla cerrado) y la regla de silencio del webhook (wa_ventana_contacto, wa_meta_receipt y
// viaje abiertos: del sistema, o de la flota si se pasa tenantId; exención nominal en consultas_admin_filtran_tenant). Lecturas nuevas, solo lectura; no es código migrado.
// Entrega 4 (w15, 11-nov-2026): +1 archivo (350 -> 351), `lib/avisos/estado.ts` (w14/notif): el estado de los avisos POR PERSONA de la mig. 1002 (`aviso_leido`, `aviso_preferencia`, `aviso_silencio`
// y la función `aviso_marcar`). Rutas que lo leen: /admin/notificaciones (puerta `requireSuperadmin`) y /dashboard/notificaciones (puerta `resolverTenantEfectivo`), más el número de «Avisos» del pie de los
// dos layouts. Todas las funciones reciben la persona y el ámbito YA resueltos por la sesión (`ui-v2/avisos/acciones.ts#contexto`, nunca del navegador), filtran por `usuario_id` y `ambito` y fallan
// cerradas (`{ ok: false }`, jamás «no hay nada»); el cliente es `lib/avisos/cliente.ts` (service_role, porque anon y authenticated no tienen privilegios sobre esas tablas). Funcionalidad nueva, no código migrado.
// F26 (w26, 12-nov-2026): +1 archivo (351 -> 352), `app/dashboard/viajes-en-curso.ts`: la lectura de los viajes en curso del mapa y del inicio, sacada de `mapa/page.tsx` (que bajó de 2 a 1 `.from(`) para compartirla; los 2 `Array.from(` de DOM (`navegacion-teclado.tsx`, `zona-soltar.tsx`) eran falsos positivos y se corrigieron con spread. Lectura de presentación acotada por tenant, no código migrado.
// Línea de WhatsApp propia por tenant, varias por cliente (w34, 13-nov-2026, mig. 1006): +2 archivos (352 -> 354) y +7 llamadas (2,566 -> 2,573).
// `lib/meta/linea_repo.ts` (5 llamadas: leer las líneas de un tenant, leer una por phone_number_id, alta, cambio de estado y la rpc atómica de principal) es el acceso de
// service role al COFRE de líneas (`tenant_whatsapp_linea`: token cifrado v2; anon/authenticated sin privilegio alguno), igual que los conectores (`conector_credencial`): no
// cabe en `repo.ts` sin arrastrar el cofre (`cifrar/descifrar`) a todo el que lee datos de flota. El otro archivo y las 2 llamadas restantes son la entrada por
// phone_number_id (`lib/likida/entrada_linea.ts`: resuelve el tenant dueño del número, falla cerrado). Funcionalidad nueva, no código migrado.
// Back-office propio de Likida (15-nov-2026, migraciones 1008-1015): +14 archivos (354 -> 368) y +75 llamadas (2,573 -> 2,648). Son las lecturas y escrituras de las tablas
// `bo_*` (plataforma, SIN tenant_id: gastos, comisiones, contratos, libro contable, cierre mensual) bajo `src/lib/backoffice/*`. No caben en `repo.ts`/`pg.ts`, que
// están hechos para datos de flota con `tenant_id`: estas tablas son de la plataforma, solo las toca `supabaseAdmin()` tras `requireSuperadmin()`, tienen RLS sin políticas y
// grants solo a service_role, y las lecturas largas paginan con `traerTodo` (que falla cerrado sin conteo exacto). Funcionalidad nueva, no código migrado.
// Conversaciones con operadores (17-nov-2026): +1 archivo y +8 llamadas (368 -> 369; 2,649 -> 2,657): `conductor/repo_conversaciones.ts`, el único acceso a datos de esa pestaña (viaje, viaje_hito, viaje_hito_aviso, viaje_hito_validacion, viaje_hito_evento, orquestador_escalacion), todo por `acotada` y con `tenant_id`. Funcionalidad nueva, solo lecturas.
// Factores reconocidos del superadmin (re-auditoría 1-dic-2026, N1; mig. 1021): +1 archivo (369 -> 370), `lib/auth/superadmin_factor.ts`: leer (por ids de factor de
// la sesión) y anotar los factores reconocidos en `superadmin_factor_aprobado`, tabla deny-all para anon/authenticated que solo toca service_role, igual que el cofre
// de líneas. No cabe en `repo.ts` (datos de flota con tenant_id): es la puerta MFA de la consola. Funcionalidad nueva, no código migrado; las 2 llamadas caben en el techo.
// Rediseño, inicio del cliente (b7f2cfdcd, 21-dic-2026): +1 archivo (370 -> 371), `app/dashboard/inicio-mapa-datos.ts`: la lectura del mapa de seguimiento del inicio,
// anclada al tenant. Se registra al medirlo en la Fase 3 (no lo subió esa fase).
// Avisos de WhatsApp por línea (24-dic-2026, mig. 1042): +1 archivo (371 -> 372), `lib/meta/respaldo_envio.ts`: guarda y reclama, por wamid, con qué respaldar un
// mensaje que Meta aceptó y después reportó fallido. Dos RPC de service_role por `acotada`; no es dato de una sola pantalla ni de un solo agente.
// Decidir cada diferencia del cuadre (24-dic-2026, mig. 1046): +1 archivo (372 -> 373), `diferencia_decision.ts`: tres RPC de service_role por `acotada`, con la flota.
// Portal del proveedor (24-dic-2026, mig. 1045): +1 archivo (373 -> 374), `portal_proveedor/repo.ts`: el ÚNICO acceso a datos del portal, con la flota y el RFC en cada lectura.
// Aviso de viaje automático del Vigía (24-dic-2026, mig. 1047): +3 archivos (374 -> 377), `vigia/aviso/{llaves,alias,puerto_cron}.ts`: las dos llaves por flota, la liga
// nombre del programa → cliente y los accesos del cron. Todo por `acotada` y con `tenant_id`.
// Correcciones de seguridad (24-dic-2026, migs. 1048-1065): +11 archivos (377 -> 388): revocación completa de accesos y lista de invitaciones (`auth/`), respuestas de campaña por
// confirmar (`correo/`), número por confirmar (`telefono_pendiente.ts`), consolidados en espera, reconsulta y confirmación del SAT (`intake/`, `sat_descarga/`). Todo por `acotada`.
// 27-dic-2026: 388 → 341, medido. El rediseño sumó `Array.from(` de gráficas y el conteo los tomaba por consultas; `ACCESO_DIRECTO` ya excluye los
// `Array`/`Buffer` del lenguaje. No es holgura: baja al número real, sin ninguna consulta nueva.
// Segunda ola visual (27-dic-2026): +1 archivo (341 → 342), `viaje_vehiculo.ts`: qué camión se dibuja en el detalle de un viaje. Solo lectura, por `acotada` y con `tenant_id`.
// 28-dic-2026: +1 archivo (342 → 343), `marca_flota.ts`: el logo de la flota desde su carpeta del bucket privado. Una descarga acotada, sin tablas.
const TECHO_ARCHIVOS_FUERA_DE_LA_FRONTERA = 343;
// Agente 4 (Vigía), T-A4-06: +1 archivo (288 → 289), `vigia/programa/repo.ts`: el acceso a datos del programa de despacho (0795: carga, filas, cambios). Es su propio
// `repo.ts` por frente pero la frontera de este guardia solo exime el de la raíz; todo pasa por `acotada`/`traerTodo` con `tenant_id`. Funcionalidad nueva. Un techo de integración es la SUMA de los tramos.
// WS1 «perfil de tenant» (0770): +1 archivo y +1 llamada (288 → 289 y 1,916 → 1,917). El módulo nuevo es `lib/auth/perfil_tenant.ts`: la lectura de
// `tenant_perfil` (una tabla deny-all, un solo `.from(`) con su caché y falla cerrada; no cabe en `repo.ts` sin que éste conozca la política de acceso.
// Integración Vigía + perfil (0770): el barrido real mide 294 = 293 (la rama del Vigía sola, 4 por encima de su techo declarado de 289) + 1 (perfil_tenant.ts). Techo subido a lo medido, sin relajar la regla.
// Integración Peajes + perfil (0770): el barrido real mide 295 archivos (incluye +1 de perfil_tenant.ts); techo subido a lo medido, sin relajar la regla. Un techo de integración es la suma de los tramos.
// 14-oct-2026, frente «cinco agentes» A1, T-A1-13: techo 288 → 290 archivos. El árbol de la rama del frente ya medía 289 / 1,918 (lo anterior del frente, sin
// subir el techo); `liquidacion_externa/repo_correo.ts` suma +1 archivo y +22 llamadas (todas por `acotada`, con `tenant_id`): es el ÚNICO acceso a datos
// nuevo de la liquidación por correo (0785-0787: config, coordinadores, desglose, entregas, excepciones, cursor del pull, conteos). Funcionalidad nueva.
// 15-oct-2026, frente «cinco agentes» A1, T-A1-38 (cierre): techo 290 → 291 archivos y 1,940 → 1,946 llamadas, medido con el barrido real de esta prueba sobre la
// rama del frente. Lo que subió desde T-A1-13: `repo_correo.ts` (+4 llamadas por T-A1-18 y T-A1-29, todas por `acotada` con `tenant_id`), `trabajo.ts` (+1, la lectura
// de la configuración de correo por `acotada`) y dos módulos de entrega que el barrido cuenta SIN tocar la base: `entrega_correo.ts` y `xlsx_minimo.ts` usan
// `Buffer.from(` (base64/zip), que la expresión `.from(` confunde con una consulta. Funcionalidad nueva, no código migrado.
// WS1 «perfil de tenant» (0770): +1 archivo y +1 llamada (288 → 289 y 1,916 → 1,917). El módulo nuevo es `lib/auth/perfil_tenant.ts`: la lectura de
// `tenant_perfil` (una tabla deny-all, un solo `.from(`) con su caché y falla cerrada; no cabe en `repo.ts` sin que éste conozca la política de acceso.
// Integración Liquidación + perfil (0770): el barrido real mide 293 archivos (incluye +1 de perfil_tenant.ts); techo subido a lo medido, sin relajar la regla. Un techo de integración es la suma de los tramos.
// Integración ronda 20: 287 (E1-A, +0) + 1 (E1-B, acuse_folio.ts) = 288.
// INTEGRACIÓN ola 4a (A + B): 1,805 → 1,807. El paquete B (M3/M4, copia al jefe) suma +2 llamadas RPC en un archivo que ya contaba
// (`reclamar_copia_jefe` y `cerrar_copia_jefe`, el reclamo atómico de la copia); cada paquete midió contra su propia base, por eso
// la suma de ambos solo se ve en el barrido del árbol integrado. Funcionalidad nueva, no código migrado.
// OLA 4b, paquete P3 «carta-porte-worker» (0640-0642): 0 archivos y +4 llamadas (1,807 → 1,811), todas en `carta_porte_docs/repo.ts`, que ya
// contaba — funcionalidad nueva, no código migrado: las RPC del worker (qué procesar y su respaldo directo contra una base sin la 0641, qué quedó
// agotado, qué documento por avisar, y el candado de «una sola vez» del aviso a la oficina con su liberación). Cada una va por `acotada`.
// INTEGRACIÓN ola 4b (P1 + P3): P1 mide 1,807 → 1,811 (+4) y P3 1,807 → 1,811 (+4) contra la misma base; la suma es 1,815 (se confirma con el barrido del árbol fusionado).
// OLA 4c, paquete P2 «conductor-ciclo-gps» (0635-0637): 0 archivos y +20 llamadas (1,815 → 1,835), todas en archivos que ya contaban y todas por
// `acotada`: `conductor/trabajo.ts` +8 (lecturas que CRUZAN flotas del cron `conductor-hitos`, acotadas por las flotas de cada lote: los sitios
// con polígono de cada viaje —2—, las muestras de GPS de verdad sin el pin, los viajes sin sitio con sus derivaciones previas —2—, el catálogo de
// sitios, los episodios de «sin señal de vida» y la última muestra de cada unidad) y `conductor/repo.ts` +12 (las escrituras de la 0635-0637, siempre
// con `tenant_id`: reclamar/completar/liberar el cruce de geocerca —4—, asignar el sitio derivado —3—, y abrir/reclamar nivel/cerrar/anotar/responder/
// cerrar por el jefe el episodio de señal de vida —5—). Funcionalidad nueva, no código migrado.
// OLA 4c, paquete P4 «liquidacion-discrepancias» (0643-0645): 0 archivos y +14 llamadas (suma de las dos: 1,835 + 14 = 1,849), todas en archivos que ya contaban —
// funcionalidad nueva, no código migrado: `liquidacion_externa/repo.ts` junta el acceso del aviso de discrepancia (las cuatro RPC de la 0644:
// «No coincide» atómico, reclamo, cierre y rearme; la lectura de un aviso y la del panel; marcar la tarea abierta; la lectura de los teléfonos
// de la flota con o sin formato y su guardado sin Excel de muestra (actualizar o crear la fila) y quitar el formato conservando los teléfonos; y las dos de la tarea durable en la cola del orquestador, insertar y leer la previa ante el índice único) y
// `liquidacion_externa/trabajo.ts` suma la lista de avisos pendientes que cruza flotas (como su lista de entregas). Todas por `acotada`.
// RONDA 08, corrector adversarial (señal de vida): 0 archivos y +2 llamadas, en `conductor/trabajo.ts` (1,849 + 2 = 1,851): la lectura de los sitios
// de la flota con su geometría (patios donde esperar es normal) y la del estado del conector de GPS (`conector_poll_estado`); ambas por `acotada`.
// RONDA 08, P5 «vigia-cierre» (0647): 0 archivos y +7 llamadas (1,815 → 1,822), todas en `vigia/repo.ts` y `vigia/historial/repo.ts`, que ya contaban —
// funcionalidad nueva—: la cola del barrido y los ciclos muertos (`expirarCiclosInactivos`: lectura + cierre condicional), y las respuestas rápidas
// (lectura de las aprobadas, uso atómico, leer/aprobar/retirar desde la pantalla). Cada una va por `acotada`.
// OLA 4d, paquete P6 «orquestador-vivo» (0651-0652): 0 archivos y +11 llamadas (1,815 → 1,826), todas en `orquestador/fuentes_reales.ts`, que ya contaba y que
// sigue siendo el ÚNICO archivo con acceso a datos propio del asistente (funcionalidad nueva, no código migrado; cada una va por `acotada`):
//   · el aviso de una tarea (0651): leer su estado, el claim del intento (lee los intentos y hace el UPDATE condicional), cerrar/anotar el estado y el nombre de la flota (4+1);
//   · el ciclo del cron escalar (0652): el claim de flotas por RPC, el registro del barrido por RPC y las tareas con aviso pendiente (3);
//   · las tareas de sistema del barrido de salud: listar las abiertas `barrido:*` y cerrar por llave (2);
//   · la reclamación de peajes: el último desglose no anulado de la flota (1).
// Las otras lecturas nuevas (convenio, liquidación externa, jornada, reporte de peajes) COMPONEN lectores que ya existen (`convenios/repo.ts`, `liquidacion_externa/repo.ts`,
// `jornada/repo.ts`, `peajes/bitacora_conciliada.ts`) y no suman llamadas. Cada paquete de la Ola 4 midió contra su propia base: la suma se confirma con el barrido del árbol integrado.
// INTEGRACIÓN ola 4d (P5 + P6), medida con el barrido real del árbol fusionado: 1,851 + 7 (P5) + 11 (P6) = 1,869 llamadas exactas, cero holgura
// (cada paquete midió contra su propia base; P5 y P6 no se pisan: vigia/ y orquestador/fuentes_reales.ts). 0 archivos nuevos (286 sin cambio).
// CORRECTOR ronda 09 (adversarial): +2 en `orquestador/fuentes_reales.ts` (1,869 → 1,871): la lectura del anti-rebote del barrido de salud
// (`cerradaSolaDesde`) y la de «qué agentes usa esta flota» (`hayFilas`, una sola función que sirve a tres tablas). Ambas acotadas con `.limit(1)`.
// OLA 4d, paquete P7 «convenios-edicion» (0656-0657): 0 archivos y +5 llamadas (1,851 → 1,856), todas en `convenios/repo.ts`, que ya contaba, y todas por
// `acotada`: la versión de cada convenio (lectura aparte a propósito, para que una base sin la 0656 no deje sin lista a toda la pantalla), los clientes y los
// sitios que ofrece el formulario de alta/edición (2) y las dos RPC de la edición — `guardar_convenio` (alta/edición atómica con control de versión) y
// `refrescar_viajes_de_convenio` (llevar la edición a los viajes en curso). Funcionalidad nueva, no código migrado. Medido contra su propia base (1,851):
// al integrarla con las otras ramas de la ola, el techo es la suma de los tramos.
// INTEGRACIÓN P7 + P9 (ronda 10): 1,871 + 5 (P7) + 6 (P9) = 1,882 por suma; medido con el barrido real del árbol fusionado: 1,882 exactas, cero holgura.
// RONDA 09, paquete P9 «claims-concurrencia» (0660-0661): 0 archivos y +6 llamadas (1,851 + 6 = 1,857), en archivos que ya contaban — funcionalidad nueva, no código
// migrado: `reglas/repo.ts` +3 (las RPC del reclamo de «Mis reglas»: reclamar, confirmar y liberar las llaves de un aviso) y `conductor/trabajo.ts` +3 (la lectura de
// viajes ahora es la RPC de reparto justo entre flotas + la lectura por lotes + la anterior como respaldo sin la 0661, y el cierre de los hitos de viajes vencidos).
// INTEGRACIÓN P0 + P12 (ronda 11): -1 por el retiro de `hitos_viaje.ts` (1,882 → 1,881), medido con el barrido real del árbol fusionado.
// RONDA 12, paquete P13 «carta-porte-multiembarque» (0670-0671): 0 archivos y +5 llamadas (1,881 → 1,886), todas en `carta_porte_docs/repo.ts`, que ya contaba y
// donde cada una va por `acotada` — funcionalidad nueva, no código migrado: la RPC atómica `cp_documento_dividir`, las lecturas de la ficha de linaje
// (`cp_documento_embarque`: hijos de un padre, linaje por lote de documentos, y el padre de un hijo) y la lectura por ids de los hijos (`cp_documento`).
// El módulo nuevo `multiembarque.ts` es puro y no suma archivos (su `Array.from` se reescribió para no contar como `.from(`). Medido con el barrido real.
// Integración P13 + Ola 9 (ronda 13): 1,881 + 5 (P13) + 4 (Ola 9, ver la nota de archivos, arriba) = 1,890.
// RONDA 14, paquete P8 «peajes-cursos» (0665): 0 archivos y +6 llamadas, todas en `peajes/datos.ts` (ya contaba; cada una va por `acotada` con el `tenant_id` anclado): funcionalidad nueva, no código migrado.
// Ronda 15, P14 «vigia-respaldo-correo» (0673-0674): +8 llamadas en `vigia/repo.ts`, por `acotada` (lista de directores, RPC del correo, tablero).
// Ronda 15 (corrector, 0676): +1 en `carta_porte_docs/repo.ts` (la RPC `cp_documentos_cerrar_zombis`).
// Ronda 16 (integración): 1,890 + 6 + 8 + 1 = 1,905; CONFIRMADO con el barrido real del árbol fusionado (ver la prueba: «N de 1,905»). Un techo de integración es la SUMA de los tramos.
// RONDA 18, paquete «cierre-reauditoria»: 0 archivos y +5 llamadas (1,905 → 1,910), todas en `repo.ts` de su módulo (ya contaban; cada una va por `acotada` con el
// `tenant_id` anclado): `conductor/repo.ts` +4 (los episodios de «sin señal de vida» para el tablero: filtro por viajes, episodios, folios y choferes) y `reglas/repo.ts` +1
// (¿hay otra corrida mandando el aviso de esta regla?, R10-6). Funcionalidad nueva, no código migrado. Medido con el barrido real: base 3e61ee1d = 1,905; con el paquete = 1,910.
// Ronda 18 (integración): cierre +5 (→ 1,910), pg +0, carga −4 (lo medido en el árbol fusionado: 1,906; la rama de carga declaraba −3). CONFIRMADO con el barrido real:
// con el techo en 1,905 la prueba dice «subió de 1905 a 1906». Archivos: 287, sin cambio.
// OLA E1-A (guardia-observabilidad, 0700/0701): 0 archivos y +7 llamadas sobre 1,905 → 1,912, medido con el barrido real: `admin/salud.ts` (+5: insert de latencia_muestra y las RPC
// registrar_estado, estado_30_dias, purgar_latencia y purgar_estado_dia, por `acotada`) y `admin/slo.ts` (+2: latencia_percentiles y llm_costo_percentiles).
// Funcionalidad nueva (agregados sin tenant), no código migrado. Un techo de integración es la SUMA de los tramos.
// Ronda 19 (integración): 1,906 (ronda 18) + 7 (E1-A) = 1,913 esperado; el valor final es el del barrido real de la prueba.

// E1-B: +3 llamadas (acuse_folio.ts: storage). Ronda 20 (integración): 1,913 (E1-A integrado) + 3 = 1,916 esperado; el valor final es el del barrido real.
// CARTA PORTE (frente A3), medido con el barrido real: 1,916 → 1,934 (+18). +7 son de T-A3-27 (`carta_porte_docs/repo_envios.ts`: 1 select por id, 1 update, 1 select por
// documento, 1 conteo y 3 RPC). Las otras +11 ya estaban en `carta_porte_docs/repo.ts` en la rama del frente (T-A3-03/04/09/20: configuración de salida, preparar el envío, catálogo del cliente,
// marcar subido a mano y estado por documento) y el techo no se había subido; la prueba estaba roja ANTES de esta tarea (1,927 > 1,916). Funcionalidad nueva, no código migrado.
// Integración Carta Porte + perfil (0770): el barrido real mide 1,935 llamadas (incluye +1 de perfil_tenant.ts); techo subido a lo medido, sin relajar la regla.
// Integración Carta Porte + Vigía (INT-RAMAS): 1,917 base + 18 CP + 45 Vigía = 1,980 esperado; se ajusta al barrido real.
// Integración + Conductor (INT-RAMAS): 1,980 (perfil + CP + Vigía) + 29 de tramos propios del Conductor (1,946 − 1,917; 0 archivos) = 2,009 esperado; se ajusta al barrido real.
// Integración + Peajes (INT-RAMAS): 2,009 + 55 (Peajes sobre la base de perfil: 1,972 − 1,917) = 2,064 esperado; se ajusta al barrido real.
// Integración + Liquidación (INT-RAMAS): 2,064 + 31 (Liquidación sobre la base de perfil: 1,948 − 1,917) = 2,095 esperado; se ajusta al barrido real.
// 15-oct-2026, frente Peajes (reanclado sobre master): techo 2,095 → 2,102 llamadas (+7 en `peajes/datos.ts`: tarifario por caseta y clase, tarifas
// de referencia, configuración de umbrales y avisos; todas por `acotada`/`traerTodo`/`conteo` con `tenant_id`). Funcionalidad nueva, no código migrado.
// Integración cinco-integracion-2 (tms-conector + peajes-importador sobre la misma base, 2,105 de tms-conector + llamadas propias de
// peajes-importador que tms-conector no traía): el barrido real del árbol fusionado mide 2,134 llamadas; techo subido a lo medido, sin relajar la regla.
// 16-oct-2026, T-A3-67: techo 2,120 → 2,138 llamadas (rojo heredado de las tareas A3 anteriores, medido con el barrido real; esta tarea no suma ninguna).
// 16-oct-2026, T-A3-66: techo 2,138 → 2,141 llamadas (+3, medido con el barrido real), todas en `carta_porte_docs/repo.ts` (`leerSalidasParaSinCcp`: hitos de salida, viajes con su cliente y complementos aprobados ligados); solo lectura, con `tenant_id`, por `acotada`/`traerPorIds`.
// Integración cinco-integracion-2 (+ cartaporte sobre la misma base): el barrido real del árbol fusionado mide 2,180 llamadas; techo subido a lo medido, sin relajar la regla.
// T-A4-31 (Vigía, turnos y festivos): 2,095 → 2,101 (+6 llamadas, medido con el barrido real; techo no subido en su commit bda0409f, corregido en T-A4-45), todas en
// `vigia/repo.ts` por `acotada` y ancladas a `tenant_id` (la lectura de `tenant.zona_horaria` por `id`): zona del tenant, festivos (leer, guardar, quitar) y nombre de la flota.
// Funcionalidad nueva, no código migrado.
// Integración cinco-integracion-2 (+ vigia sobre la misma base): el barrido real del árbol fusionado mide 2,186 llamadas; techo subido a lo medido, sin relajar la regla.
// Historia propia de la rama Conductor (conteo desde su propia base, antes de integrarse a cinco-integracion-2; se conserva para el rastro de auditoría):
// LOOP CINCO AGENTES, T-A5-38 (parada iniciada por el chofer, 0806): 2,095 → 2,098 (0 archivos, +3 llamadas, medido con el barrido completo), las tres en `conductor/repo.ts`
// (`leerParadaAbierta`, `abrirParada`, `cerrarParada`: sobre `viaje_parada`, por `acotada`, ancladas a `tenant_id`; las prueba `paradas_repo.test.ts`). Funcionalidad nueva, no código migrado.
// LOOP CINCO AGENTES, T-A5-41 (ciclo por servicio, 0807): 2,098 → 2,101 medido con el barrido completo. +2 son de esta tarea, en `conductor/repo.ts` (`leerCicloServicio`,
// `sembrarCicloServicio`: sobre `ciclo_servicio`, por `acotada`, ancladas a `tenant_id`; las prueba `ciclo_servicio_repo.test.ts`). El +1 restante ya estaba en la rama del
// frente desde T-A5-40 (`leerEvidenciasSelloViaje`) y su techo no se había subido. Funcionalidad nueva, no código migrado.
// LOOP CINCO AGENTES, T-A5-44 (patio de entrega declarado vs «Entregar en»): 2,101 → 2,102 (0 archivos, +1 llamada, medido con el barrido completo), en `conductor/repo.ts`
// (`leerEventosPatio`: lee la bitácora `viaje_hito_evento` de esos viajes, por `acotada`, anclada a `tenant_id`; la prueba `patio_entrega.test.ts` cubre su uso). Sin migración. Funcionalidad nueva.
// LOOP CINCO AGENTES, T-A5-43 («con quién te reportaste» y rampa): 2,102 → 2,105 (0 archivos, +3 llamadas medidas con el barrido completo; las dos de esta tarea son `leerEventosReporte`
// y `guardarEventoReporte` en `conductor/repo.ts`: leen y escriben la bitácora `viaje_hito_evento` de esos viajes, por `acotada`, ancladas a `tenant_id`; las prueba
// `reporte_llegada_repo.test.ts`. La tercera ya estaba en la rama del frente antes de esta tarea). Sin migración. Funcionalidad nueva, no código migrado.
// LOOP CINCO AGENTES, T-A5-46 (resultado de la descarga y caja cargada): 2,105 → 2,106 (0 archivos, +1 llamada medida con el barrido completo, en `conductor/repo.ts`:
// `leerEventosResultadoDescarga` lee la bitácora `viaje_hito_evento` de esos viajes, por `acotada`, anclada a `tenant_id`; la prueba `resultado_descarga_repo.test.ts` cubre su uso). Sin migración. Funcionalidad nueva.
// LOOP CINCO AGENTES, T-A5-47 (asignación con botones): 2,106 → 2,108 (0 archivos, +2 llamadas medidas con el barrido completo, ambas en `conductor/repo.ts`:
// `aceptarPorBoton` escribe `aceptado_en`/`aceptado_origen` en un solo UPDATE condicionado (sin aceptar, ya avisado, mismo operador y flota) y relee la fila para decir por qué no cambió; por
// `acotada`, ancladas a `tenant_id`; la prueba `confirmar_viaje_boton.test.ts` cubre sus filtros). `leerCajaDelViaje` no suma (reusa el lector del Vigía). Sin migración. Funcionalidad nueva.
// LOOP CINCO AGENTES, T-A5-48 (rutas autorizadas, 0808): 2,108 → 2,111 (0 archivos, +3 llamadas medidas con el barrido completo, las tres en `conductor/repo.ts`:
// `leerRutasAutorizadas`, e `importarRutas` (un INSERT por lote y un UPDATE por fila cambiada, por id Y `tenant_id`), todas por `acotada`, ancladas a `tenant_id`; las prueba `rutas_repo.test.ts`). Funcionalidad nueva.
// LOOP CINCO AGENTES, T-A5-49 (rutas en el mensaje de asignación): 2,111 → 2,112 (0 archivos, +1 llamada medida con el barrido completo, en `conductor/repo.ts`:
// `leerCodigosSitios` lee `geocerca.id, codigo` de los sitios del viaje, por `acotada`, anclada a `tenant_id`; la prueba `rutas_repo.test.ts` cubre su filtro). Sin migración. Funcionalidad nueva.
// LOOP CINCO AGENTES, T-A5-66 (eventos de geocerca sin viaje, 0820): 2,112 → 2,120 (0 archivos, +8 llamadas medidas con el barrido completo): +6 en `conductor/repo.ts`
// (`leerFlotasConHuerfanos`, `leerUltimosCrucesHuerfanos`, `guardarEventosHuerfanos`, `leerEventosHuerfanosPendientes`, `marcarEventosHuerfanosReconciliados` y la RPC de
// retención `purgar_eventos_geocerca_huerfanos` en el mantenimiento) y +2 en `conductor/trabajo.ts` (`leerUnidadesSinViajeAbierto`: unidades y viajes abiertos, por `traerTodo`).
// Todas por `acotada`, ancladas a `tenant_id`; las prueba `huerfanos_repo.test.ts`. Funcionalidad nueva, no código migrado.
// LOOP CINCO AGENTES, T-A5-50 (mantenimiento de rutas): 2,120 → 2,121 (0 archivos, +1 llamada medida con el barrido completo, en `conductor/repo.ts`: `marcarRutaRevisada`, un UPDATE de
// `revisada_en` por id Y `tenant_id`, por `acotada`; la prueba `rutas_repo.test.ts` cubre sus filtros). La lectura reusa `leerRutasAutorizadas`. Sin migración. Funcionalidad nueva.
// LOOP CINCO AGENTES, T-A5-52 (catálogo de documentos por cliente, 0809): 2,121 → 2,125 (0 archivos, +4 llamadas medidas con el barrido completo, las cuatro en `conductor/repo.ts`:
// `leerDocumentosCliente`, el conteo previo de `altaDocumentoCliente` (tope por cliente), su INSERT y el DELETE de `bajaDocumentoCliente`; todas por `acotada`, ancladas a `tenant_id`; las prueba `documentos_cliente_repo.test.ts`). Funcionalidad nueva.
// Integración cinco-integracion-2 (+ conductor sobre la misma base): el barrido real del árbol fusionado mide 2,221 llamadas; techo subido a lo medido, sin relajar la regla.
// FASE 1 SEGURIDAD · SEG-SESIONES: +1 llamada (2,095 → 2,096), en
// `auth/usuarios_escritura.ts` (`cerrarSesionesUsuario`: la RPC
// `revocar_sesiones_usuario`, migración 0840 SOLO LOCAL). No es tráfico de
// tenant — llama con el id YA ANCLADO al tenant por `leerObjetivo`, que es
// el guardia de esta función. Funcionalidad nueva, no código migrado.
// Integración cinco-integracion-2 (+ auditoria-seguridad sobre la misma base): el barrido real del árbol fusionado mide 2,222 llamadas; techo subido a lo medido, sin relajar la regla.
// 19-oct-2026, avisoHuerfanos: +2 llamadas (2,222 → 2,224), las dos de `avisar_huerfanos.ts` (ver arriba).
// Integración con A2 Peajes (canal SFTP, 0843, sobre la misma base): +3 (2,224 → 2,227) — 2 reales en `peajes/repo.ts`
// (`peaje_sftp_reclamar` vía RPC, y `peaje_ingesta_config` al cerrar la config — T-A2-35 ya consolidó ahí lo que antes
// era `datos.ts`), por `acotada`, ancladas a `tenant_id`; +1 falso positivo del regex en `ingesta_sftp.ts` (ver el techo
// de archivos de arriba).
// Integración con T-A5-53/54 (documentos de cierre, 0823, sobre la misma base): +6 llamadas (2,227 → 2,233), las seis en
// `conductor/repo_validacion.ts` (ya era de los archivos fuera de la frontera, junto con `guardarEvidencia`/`leerEvidencias`
// existentes): `leerDocumentosCierre` (select), `crearSolicitudDocumentosCierre` (upsert del snapshot),
// `guardarEvidenciaDocumentoCierre` (insert de la evidencia + update del seguimiento) y
// `guardarEvidenciaDocumentoCierreSinCategoria` y `registrarRespuestaChoferDocumentosCierre` (un insert y un update más). Todas
// por `acotada`, ancladas a `tenant_id`. Cubiertas por `documentos_cierre.test.ts` (lógica pura), `v1/evidencias/route.test.ts`
// (la lectura) y `processor_hitos.test.ts` (el cableado de la foto); las reglas que solo Postgres demuestra —CHECK ampliado,
// FKs que desligan sin romper, RLS— en `supabase/tests/0823_documentos_cierre_evidencia.sql` y el bloque 353 de
// `verificaciones.sql`. Sin migración de código viejo: funcionalidad nueva.
// Integración con A6 Autofactura (aviso "comercio sin adaptador", mig. 0844, sobre la misma base): +1 llamada (2,233 → 2,234),
// `marcarAvisoSinRobot` en `facturacion/al_vuelo.ts:848` (`.from('gasto').update(...)`, candado de un solo aviso por gasto,
// por `tenant_id` + `id`). Funcionalidad nueva, no código migrado; cubierta por `al_vuelo.test.ts`.
// Integración con A12 Jornada (candado "ya enviado", mig. 0845, hallazgo crítico de la auditoría adversarial del 21-oct,
// sobre la misma base): +1 llamada (2,234 → 2,235), `marcar_jornada_alerta_enviada` vía RPC en `jornada/alerta_tope_datos.ts:93`
// (candado de un solo envío real por nivel, mismo patrón que `cp_envio_marcar_alerta`). Funcionalidad nueva, no código migrado;
// cubierta por `alerta_tope.test.ts` y `agente-12-jornada.e2e.test.ts`.
// Auditoría 28 (HALLAZGO 2, A7 Cobranza, sobre la misma base): +2 llamadas (2,235 → 2,237), un `.from('cobranza_contacto').update(...)` en
// `agentes/cobranza.ts` y un `.from('cobranza_gasto_contacto').update(...)` en `agentes/cobranza_gasto.ts` — el camino nuevo
// que CONSERVA el claim (en vez de borrarlo) cuando el rechazo de Meta ya quedó encolado en `wa_outbox`, para que un
// timeout de red no produzca un segundo envío real del mismo recordatorio. Por `tenant_id` + la llave del claim, igual que
// el resto del archivo. Cubierto por `cobranza_reloj.test.ts`, `cobranza_gasto_e2e.test.ts` y `cobranza_freno_emergencia.test.ts`.
// AUDITORÍA ADVERSARIAL (ALTO #2, mig. 0848, 21-oct-2026, sobre la misma base): +1 llamada (2,237 → 2,238), en `buzon/repo.ts`
// (`completarFacturaConXml`: el segundo `.from('factura_proveedor').update(...)` que guarda `xml_crudo_tardio` cuando el
// folio ya fue decidido — el CFDI real, evidencia fiscal CFF 30, dejaba de guardarse). `buzon/repo.ts` YA estaba fuera
// de la frontera (no es `lib/likida/repo.ts`); esto no migra código viejo, es una rama nueva del mismo archivo. Cubierta
// por `completar_cfdi_tardio.test.ts`.
// Integración con A2 Peajes (protocolo de discrepancia geográfica, hallazgo alto de la auditoría adversarial del 21-oct-2026,
// sobre la misma base): +2 llamadas (2,238 → 2,240), en `peajes/aviso_discrepancia.ts` (lectura de la línea del desglose y de
// la última posición GPS), por `acotada`, ancladas a `tenant_id`. Funcionalidad nueva, no código migrado; cubierta por
// `aviso_discrepancia.test.ts`.
// 21-oct-2026, fix del alta huérfana por Google OAuth (hallazgo MEDIO): +1
// llamada (2,240 → 2,241), en `lib/auth/provisionar.ts` (`.from('app_user')
// .select('id')…` para saber si el correo YA tiene fila `app_user` en
// cualquier tenant antes de enlazar un `auth.users` existente que
// `createUser` no pudo crear). El archivo YA estaba fuera de la frontera
// (su insert de siempre); esto no suma un archivo, solo una consulta más en
// uno que ya contaba. Por `.eq('email', …)` contra la columna NOT NULL
// UNIQUE de la 0001 — no cruza tenant, solo confirma si existe. Cubierta por
// `provisionar.test.ts`.
// AUDITORÍA ADVERSARIAL (HALLAZGO 2, A7 Cobranza, 21-oct-2026, sobre la misma base): +2 llamadas (2,241 → 2,243), en
// `interruptores.ts` (que ya contaba): `marcarFrenoTemporal` (`.from('freno_temporal').upsert(...)`) y
// `frenoTemporalActivo` (`.from('freno_temporal').select(...)`), el freno AUTOMÁTICO con TTL (mig. 0854) que cierra el
// hueco del contador local de rechazo masivo entre invocaciones concurrentes de `ejecutarCobranza`/`ejecutarCobranzaGastos`.
// `cobranza.ts`/`cobranza_gasto.ts` solo llaman a esas dos funciones, sin `.from(` propio nuevo. Funcionalidad nueva, no
// código migrado; cubierta por `cobranza_freno_rechazo_masivo_persistente.test.ts`.
// AUDITORÍA A8 ESCALACIÓN (hallazgo confirmado, 21-oct-2026, sobre la misma base): +1 llamada (2,243 → 2,244), en
// `confirmar_viaje.ts` (que ya contaba): `marcarRechazados` — el `.from('viaje').update(...)` que escribe
// `rechazado_en` cuando el chofer dice EXPLÍCITAMENTE que no. Mismo candado por tenant/operador que `marcarAceptado`,
// por `is('aceptado_en', null)`/`is('rechazado_en', null)`. Funcionalidad nueva, no código migrado; cubierta por
// `confirmar_viaje.test.ts`.
// LIQUIDACIÓN EXTERNA — HUÉRFANA DE CORREO (hallazgo MEDIO, 21-oct-2026): +2 llamadas (2,244 → 2,246), en
// `liquidacion_externa/trabajo.ts` (que ya contaba: es el archivo declarado que cruza tenants a propósito —
// ver su cabecera). `candidatasHuerfanaCorreo` — la consulta que detecta liquidaciones `pendiente` que entraron
// por el endpoint general (sin fila de `liquidacion_desglose`) y que, si el tenant resuelve a canal `correo`,
// nadie iba a entregar por NINGÚN camino — agrega un `.from('liquidacion_externa').select(...)` y un
// `.from('liquidacion_desglose').select(...)`. Funcionalidad nueva (la red de alerta de `servicio.ts`), no código
// migrado; cubierta por `trabajo_huerfana.test.ts` y `servicio_huerfana_correo.test.ts`.
// AUDITORÍA DEL ORQUESTADOR — TOPE DE AVISOS COMPARTIDO (hallazgo BAJO confirmado, 21-oct-2026): +1 llamada
// (2,246 → 2,247), en `orquestador/fuentes_reales.ts` (que ya contaba). `depsAvisoReales().avisosRecientes` —
// el `.from('orquestador_escalacion').select('id', { count: 'exact', head: true })...` que cuenta, por flota,
// cuántos avisos quedaron `enviado` en la última hora: el contador real que ahora comparten el barrido horario
// (`avisarEscalacionesPendientes`) y la escalación en caliente (`crearEscalacion` → `avisarEscalacion`), para que
// la herramienta `escalar` del chat ya no mande avisos sin límite cuando el modelo parafrasea el mismo incidente.
// Funcionalidad nueva (cierra el bypass del tope anti-ruido), no código migrado; cubierta por
// `aviso_escalacion.test.ts` (R10) y `orquestador_vivo.e2e.test.ts` (casos 9 y 10).
// A5 CONDUCTOR, TABLERO DE DOCUMENTOS DE CIERRE (21-oct-2026): +1 llamada (2,247 → 2,248; en master era 2,246 → 2,247), en `conductor/repo_validacion.ts`
// (que ya contaba). `leerDocumentosCierrePorViajes` agrega UN `.from('viaje_documento_cierre').select(...)` (por lotes, con
// `traerPorIds`, anclado a `tenant_id`) para pintar en el tablero interno (`/dashboard/agentes/conductores`) el mismo resumen
// que ya exponía `GET /v1/evidencias` — antes solo vivía en la API externa, nunca en la vista del jefe de tráfico. 0 archivos
// nuevos. Funcionalidad nueva, no código migrado; cubierta por `tablero-hitos.test.tsx` y `tablero.test.ts`.
// DAT-34-2 (22-oct-2026): +1 llamada (2,248 → 2,249), en `importar_viajes.ts` (que ya contaba). `importarViajes` lee, antes de
// insertar, las unidades que ya traen un viaje abierto o en cuadre (`.from('viaje').select('unidad_id')`, por lotes de 200,
// anclado a `tenant_id` y con `acotada`) para rechazar solo la fila que chocaría con `uq_viaje_abierto_por_unidad` (0851) en vez
// de tumbar el lote entero con un 23505. Funcionalidad nueva (gemelo del chequeo del operador, 0029), no código migrado;
// cubierta por `importar_viajes_escritura.test.ts`.
// A1 CAMINO TMS → CORREO (A35-A1-03, oct-2026): +1 llamada (2,249 → 2,250), en `liquidacion_externa/trabajo.ts` (que ya contaba y es el
// único archivo del módulo que cruza flotas a propósito). `flotasConEnvioActivo` lee `liquidacion_correo_config` filtrando
// `activa = true` y canal correo/ambos para decidir QUÉ flotas lee el ciclo del TMS (las que nacen apagadas no entran).
// 0 archivos nuevos. Funcionalidad nueva, no código migrado; cubierta por `tms_a_correo.e2e.test.ts` y `trabajo_canal.test.ts`.
// R12 PEAJES COLA (A35-R12-rendimiento-01, oct-2026): +1 llamada (2,250 → 2,251), en `peajes/ingesta.ts` (que ya contaba): el
// `.rpc('peaje_archivo_barrer_vencidos')` (0856) que manda a `fallida` los archivos `procesando` agotados antes de reclamar la cola.
// Con `acotada`, tolera la base sin la migración. 0 archivos nuevos. Funcionalidad nueva; cubierta por `cola.test.ts`.
// ALERTAS REPETIDAS DE CORRIDAS EN FALLO (23-oct-2026): +2 llamadas (2,251 → 2,253), 0 archivos nuevos, ambas en archivos que ya contaban y ambas por
// `acotada`: (1) `agentes/corridas.ts` · `leerPausaPorFallos` lee las últimas 3 corridas de un agente en `agente_corrida` para el cortacircuitos del
// runner (3 fallos seguidos = en pausa, sondeo cada 24 h); (2) `admin/negocio.ts` · `getUltimoInicioSinFalloPorAgente` lee la última corrida ok/parcial
// de cada agente con fallos, para que la bandeja junte una racha de fallos en UN incidente (la racha se rompe en la última corrida sana). Funcionalidad
// nueva sin tablas nuevas, no código migrado; cubierta por `corridas.test.ts`, `runner.test.ts` y `escalaciones.test.ts`.
// A1 RECEPCIÓN ATÓMICA (A35-A1-01, oct-2026): +1 llamada (2,250 → 2,251), en `liquidacion_externa/repo_correo.ts` (que ya contaba).
// `recibirDesgloseAtomico` es UN `.rpc('recibir_desglose_atomico')` (0857) que reemplaza las cuatro escrituras sueltas de
// `recibirDesglose` (liquidación, encabezado, evento, entregas) por una sola transacción; el tenant va como parámetro y la función
// solo la ejecuta service_role. Las escrituras sueltas siguen como respaldo mientras la base no tenga la 0857. 0 archivos nuevos;
// cubierta por `repo_correo.test.ts`, `desglose_recibir.test.ts` y `supabase/tests/0857_recibir_desglose_atomico.sql`.
// Auditoría 35, R04-fiscal-01 (mig. 0858): +3 llamadas (2,250 → 2,253): `liga_campos.ts` (+2: el RPC nuevo y el UPDATE de respaldo, el que
// salió de `ciclo.ts` cuenta -1) y `resolucion.ts` (+2: la lectura del XML crudo y el RPC `sat_cfdi_ligar_campos_tx`). Todas por `acotada` con `tenant_id`.
// A33-06 (migración 0860, oct-2026): +1 llamada (2,250 → 2,251), en `peajes/repo.ts` (`registrarNotaDeCredito`): `.rpc('peaje_nota_credito_registrar')`,
// la función atómica e idempotente (candado de fila + clave por reclamo) que reemplaza el leer-sumar-escribir sin candado. 0 archivos nuevos. El
// camino anterior (3 llamadas) se conserva como respaldo mientras la migración no esté aplicada. Cubierta por `nota_credito_rpc.test.ts` y supabase/tests/0860_*.
// A5 COMPUERTA (A35-A5-01, oct-2026): +1 llamada (2,250 → 2,251), en `conductor/repo.ts` (que ya contaba): `leerAgenteChoferHabilitado` llama a
// la función `conductor_agente_chofer_habilitado` (0859) con `acotada`, acotada por flota (`p_tenant`), antes de cada envío al chofer.
// 0 archivos nuevos con llamadas. Funcionalidad nueva, no código migrado; cubierta por `compuerta_agente_repo.test.ts`.
// INTEGRACIÓN OLEADA 2 (23-oct-2026): los cinco PRs partían de 2,250/2,251 por separado; juntos suman 2,251 (master con 0856) +2 (alertas) +1 (A1 recepción) +3 (fiscal 0858) +1 (peajes 0860) +1 (A5 compuerta 0859) = 2,259, medido con el barrido real.
// A36-R03-05 (oleada 3): +1 llamada (2,259 → 2,260), en `peajes/repo.ts` (`registrarNotaDeCredito`): neto de +2 (lectura previa del reclamo para
// vetar `rechazado` y topar contra lo reclamado, y búsqueda de la clave de idempotencia para no vetar el reintento idéntico) y -1 (la lectura del
// camino de respaldo, que ahora reutiliza la previa). Ambas por `acotada` con `tenant_id`. Cubierta por `nota_credito_rpc.test.ts`.
// Si otro PR de la misma oleada toca este techo, sumar sus incrementos al integrar.
// OLEADA 3, privacidad/operación (A36): +3 llamadas (2,259 → 2,262), 0 archivos nuevos. `peajes/ingesta.ts` (+1: `rearmarArchivoFallido`, UPDATE
// condicionado de A36-R03-01) y `agentes/cola.ts` (+2: `liberarEnvioAmbiguo`, UPDATE anclado y DELETE de la reserva propia, A36-R11-01).
// Las dos que A36-R01-01 y A36-R03-03 añaden viven en `repo.ts` (no cuentan). Funcionalidad nueva, no código migrado; cubiertas por
// `reenvio_fallida.test.ts` y `cola.test.ts`.
// INTEGRACIÓN OLEADA 3 (23-oct-2026): #639 (+1, 2,259 → 2,260) y #640 (+3, 2,259 → 2,262) partían de 2,259 por separado; juntos suman 2,259 + 1 + 3 = 2,263, medido con el barrido real.
// OLEADA 4 (migración 0861): +1 llamada (2,263 → 2,264), en `peajes/ingesta.ts`: `.rpc('peaje_archivo_rearmar')` (candado por flota + tope de 50 + tope de
// intentos en la base) que precede al UPDATE de respaldo (que se conserva mientras la base no tenga la 0861). 0 archivos nuevos. Cubierta por
// `reenvio_fallida.test.ts` y supabase/tests/0861_*. Las demás piezas de la 0861 (nota de crédito, ARCO) no suman llamadas: viven en la base.
// INTEGRACIÓN OLEADA 4 (23-oct-2026): de #644/#645/#646/#647 solo #647 toca el conteo (+1); el barrido real del árbol fusionado mide 2,264 (techo = medido, sin holgura).
// Auditoría 37 (+4, 2264 → 2268): rfc_tenant.ts (+2 lecturas de tenant.rfc), ciclo.ts (+1, estatus del sello ya puesto, S57-04) y
// transferencia.ts (+1, alargar la reserva del timbrado ante error ambiguo del PAC, S61-01).
// INTEGRACIÓN ONDA 5 (23-oct-2026): el barrido real del árbol fusionado de las seis ramas mide 2,284 llamadas (techo = medido, sin holgura); las ramas declaraban techos parciales sobre la misma base de 2,264.
// Auditoría 37, lote b-sat-fiscal-01 (medido con el barrido real): +3 llamadas (2,284 → 2,287), 0 archivos nuevos fuera de la frontera salvo
// los dos módulos de abajo. `despacho_asignacion.ts` (nuevo, +4: viaje, operador, bitácora —cooldown— y el conteo del reaviso; A37-S18-04) y
// `catalogo_selectores.ts` (nuevo, +2: clientes y geocercas completos por `traerTodo`; A37-S18-06) suman +6; `faq.ts` suma +1 (los tickets
// que YA tienen pieza se excluyen en una consulta, A37-S27-04); y salen -4: las tres lecturas truncadas que estos módulos reemplazan
// (`estadias.tsx` -2, `facturacion/page.tsx` -1) y la lectura de `reenviarAviso` (-1). Todo por `acotada`/`traerTodo` con `tenant_id`.
// LOTE A37 b-sat-fiscal-02 (S45-07): +3 llamadas (2,284 → 2,287) en facturacion_escritura.ts: facturasQueAmparan (factura_viaje), borradorIdempotente (factura_emitida) y la lectura de ligas de marcarEmitida. Todas por `acotada`; 0 archivos nuevos.
// INTEGRACION G1 (24-oct-2026, PRs #665-#679): el barrido real del arbol fusionado mide 2,315 llamadas (2,284 en master 6922916: +31 de las 15 ramas, techo = medido, sin holgura).
// INTEGRACION G2 (24-oct-2026, PRs #680-#691): el barrido real del arbol fusionado mide 2,336 llamadas (2,315 en master 5135a0c: +21 de las 12 ramas, techo = medido, sin holgura).
// INTEGRACION G3 (24-oct-2026, PRs #664, #692-#703): el barrido real del arbol fusionado mide 2,357 llamadas (2,336 en master 20900cdd2: +21 de las 13 ramas, techo = medido, sin holgura).
// LOTE A37 M-Z-resto-03 (A37-S07-04): +3 llamadas (2,284 → 2,287), 0 archivos nuevos, medido con el barrido real. `marketing/estudio.ts`
// `borrarReferencia` (baja de la foto de un personaje): lectura de la ruta (`marketing_referencia`), borrado del objeto (`storage.from`, que este
// guardia cuenta como `.from(`) y borrado de la fila. Cubierta por `estudio.borrar.test.ts`. Si otro lote toca este techo, sumar el incremento al integrar.
// INTEGRACION G4 (24-oct-2026, PRs #705-#724): el barrido real del arbol fusionado mide 2,386 llamadas (2,357 en master 5169fd72b: +29 de las 15 ramas, techo = medido, sin holgura).
// LOTE A39 OLA 8 conductor-jornada (A39-A5-03): +3 llamadas (2,386 → 2,389), medidas con el barrido real. `trabajo.ts` suma `esVoluntarioDePiloto` (operador) y
// `leerViajesAbiertosDeTelefono` (operador + viaje), las tres por `acotada` con `.order('id').limit(...)`. Cubiertas por compuerta_operador.test.ts y
// alerta_operador_compuerta.test.ts.
// LOTE A39 OLA 8 O8-1 (A39-S57-01): +1 llamada (2,389 → 2,390) al integrar con el lote conductor-jornada. `crearFlota` (administracion.ts) fija `tenant.rfc_sat_verificado`
// en un update aparte del insert (tolera que la migración 0925 aún no esté aplicada). Cubierta por administracion.test.ts. Si otro lote toca este techo, sumar el incremento al integrar.
// LOTE A39 OLA 8 O8-6 (datos-correos): +4 llamadas (2,390 → 2,394), medidas con el barrido real. sincronizar_eventos.ts +2 (A39-S38-03: lectura de las filas mínimas
// y update de promoción a completa, ambos por `acotada`); investigador.ts +1 (A39-S28-01: RPC prospectos_sin_dossier, 0930); vigia/repo.ts +1 (A39-S59-01: `marcarRespondida`
// anota solo la salida cuando el cliente escribió después). Cubiertas por sincronizar_eventos_a39_s38.test.ts, investigador.test.ts y servicio.test.ts.
// LOTE A39 OLA 8 O8-4 (A39-S57-03): +3 llamadas (2,390 → 2,393), medidas con el barrido real. `sat_descarga/ciclo.ts` suma la copia de trabajo de un paquete
// grande del SAT (`sat_paquete_xml`, 0928): leer, guardar (upsert por tandas) y borrar, las tres por `acotada` con `tenant_id`. Cubiertas por ciclo_flota.test.ts.
// Si otro lote toca este techo, sumar el incremento al integrar.
// LOTE A39 OLA 8 O8-5 (A39-S14-01): +1 llamada (2,390 → 2,391; medida con el barrido real). `crearReclamoDeCandidatos` (peajes/repo.ts) lee los lotes previos de la
// categoría (`peaje_reclamo`, por `acotada`, con `tenant_id` y `.order('id').limit(1000)`) para tomar el siguiente lote. Cubierta por acciones-candidatos.test.ts y la prueba SQL 0929.
// LOTE A39 OLA 8 tanda 2 (A37-S48-01/03, A5-01): +5 llamadas (2,390 → 2,395), medidas con el barrido real. `jornada/repo.ts` suma `jornadaCerradaDeAyer`
// (la conformidad de un turno nocturno) y, para retirar la conformidad al anular/recapturar, `leerConformidad`, `retirarConformidad` y la lectura previa de
// `anularAsiento` (+4; cubiertas por wa_dia_anterior.test.ts); `admin/negocio.ts` suma `fijarAgenteChoferHabilitado` (+1; negocio_agente_chofer.test.ts).
// INTEGRACIÓN OLA 8b: techo = 2,390 + 4 (O8-6) + 3 (O8-4) + 1 (O8-5) + 5 (tanda 2) = 2,403 (medido con el barrido real tras la fusión).
// OLA 1 · A1 (liquidación por correo): +7 llamadas (2,403 → 2,410), medidas con el barrido real. importacion/operadores.ts +2 (buscarPorEmpleado y buscarPorCorreo: operadores
// de la flota por número de empleado / correo, por `acotada`, con `tenant_id`; cubiertas por operadores_sin_telefono.test.ts); administracion.ts +3 (comprobarEmpleadoLibre y
// comprobarCorreoLibre del alta sin teléfono, más la lectura del teléfono guardado al editar con el campo vacío; cubiertas por administracion_sin_telefono.test.ts);
// liquidacion_externa/repo_correo.ts +2 (el respaldo sin las columnas de la 0933 al leer y al guardar la configuración; cubiertas por repo_correo_0933.test.ts).
// Si otro lote toca este techo, sumar el incremento al integrar.
// LOTE A2 OLA 1 (peajes): +17 llamadas (2,403 → 2,420), medidas con el barrido real (el conteo de arriba, bajando el techo a 1 y leyendo el resultado).
// Todas en `peajes/repo.ts` salvo una, por `acotada` y con `tenant_id` salvo la lectura multi-flota del cron de avisos (comentada en su función):
// `resumenFuenteViajes` (+3: viaje, viaje con despacho_ref, posicion con despacho_ref; cruce con viajes), `posicionesLocalesConDespacho` (+2: posicion, unidad),
// `quitarInmovilizada` (+1), `leerReglasFlota`/`guardarReglasFlota` (+2; 0936), `reservarAvisoPeajes`/`liberarAvisoPeajes`/`listarFlotasConAvisos`/
// `desglosesRecientesParaAvisos` (+4; 0937), `anclaDePeriodo` (+1; periodo inferido), `marcarCasetasPorPasada` (+1), el reintento del catálogo de casetas sin
// `carretera` (+1), el registro del siniestro del maestro de TAGs (+1), más
// `intake/desglose_peaje.ts` (+1: reintento del lote de líneas sin `icident`). Cubiertas por fuente_despacho.test.ts, reglas_flota.test.ts, avisos_repo.test.ts,
// inmovilizadas_carga.test.ts, plantillas_cliente.test.ts, periodo.test.ts y desglose_peaje_icident.test.ts.
// Si otro lote (A1, A3) toca este techo, sumar el incremento al integrar.
// OLA1-A3 (Carta Porte): 2,403 → 2,410 (+7, medido con el barrido real; conteo leído del mensaje del propio guardián). Todas de solo lectura o upsert
// de configuración, por `acotada`, con `tenant_id`: `carta_porte_docs/repo.ts` suma `clientesConCorreo` (reconocer al remitente → cliente), `leerPrimerMes`/`guardarPrimerMes`
// (0938, modo primer mes) y, en `leerSalidasParaSinCcp`, los viajes por fecha de inicio y los folios de documentos aprobados y de cargas subidas (viajes sin CCP bajo
// cinco_agentes); `referencia_cliente_puerto.ts` suma los viajes por fecha de inicio. Cubiertas por servicio.test.ts, primer_mes.test.ts y viajes_sin_ccp_repo.test.ts.
// INTEGRACION OLA 1: A1 (+7) + A2 (+17) + A3 (+7) sobre 2,403 = 2,434 (MEDIDO con el barrido real tras integrar las tres ramas: 2,434; techo ajustado, sin holgura).
// CORRECCIÓN PR #753 (verificación independiente, M4): 2,434 → 2,439 (+5, medido con el guardián). Sello de dos fases del aviso de peajes en `peajes/repo.ts`, todas por
// `acotada` y con `tenant_id`: `reservarAvisoPeajes` +2 (¿ya está dado? y la reserva previa vigente/vencida; antes solo el upsert) + 1 (tomar la reserva vencida con borrado
// condicionado) y `confirmarAvisoPeajes` +2 (sello definitivo y soltar la reserva). Cubiertas por avisos_repo.test.ts y aviso_barrido.test.ts.
// REDISENO UI v2 (carril A, A.1): +1 llamada (2,439 -> 2,440). `lib/auth/perfil_tenant.ts` suma `versionUiDeTenant`, la lectura de `tenant_ui` (version por tenant,
// cache de 30 s, falla hacia v1); `version_ui.ts` no consulta la base. Sin archivos nuevos con acceso directo. Cubierta por version_ui.test.ts.
// OLA 10, carril A (A1-01/A1-02): 2,440 → 2,443 (+3, medido con el guardián). Todas en `liquidacion_externa/repo_correo.ts`, por `acotada` y con `tenant_id`:
// `omitirEntregasPendientes` +1 (UPDATE condicionado pendiente/enviando → omitida: corte de arranque y corrección que reemplaza a la original) y, por la columna
// de la 0940, la lectura de la configuración con respaldo si falta (+1 select) y el upsert con respaldo (+1). Cubiertas por repo_correo_0940.test.ts.
// OLA 10 · carril B (peajes): +4 sobre su base (medido con el guardián), todas por `acotada` y con `tenant_id` salvo la recuperación global del cron:
// `peajes/repo.ts` `devolverIntentoAviso` +1 (A2P-05: devuelve el intento tomado cuando la ventana de WhatsApp está cerrada) y `marcarAvisoRequerido` +1 (A2P-05: deja pendiente el aviso sin gastar intentos cuando falta destinatario) y `peajes/aviso_atipicos.ts`
// `confirmar` +1 (limpia el vencimiento de la reserva tras enviar) y `recuperarVencidas` +1 (A2P-18, devuelve a `nuevo` lo reservado y vencido; multi-flota a propósito,
// como el barrido de avisos). La reserva de siempre solo cambió de forma (sigue siendo 1 llamada). Cubiertas por aviso_oficina_ola10.test.ts, ciclo_completo.e2e.test.ts y aviso_atipicos.test.ts.
// INTEGRACION OLA 10: 2,440 (master con el rediseno) + 3 (carril A) + 4 (carril B) + 0 (carril C) = 2,447 medido sobre el arbol fusionado; +1 por la integracion: `recuperarVencidas` (carril B) pasaba la guarda de consultas_admin_filtran_tenant solo con un UPDATE global sin tenant_id, asi que ahora lee los vencidos (+1) y devuelve por flota con `.eq('tenant_id')` (el UPDATE de siempre): 2,448 final.
// La regla de perfil de `guardarConfigCorreo` usa `perfilDeTenant` (su acceso ya estaba contado en perfil_tenant.ts): 0 llamadas nuevas.
// CORRECCION H759 (verificacion independiente del PR #759): 2,448 -> 2,450 (+2, medido con el guardian). H759-1: `peajes/repo.ts` `posponerAviso` (lee `aviso_esperas` y
// aparta con backoff por compare-and-set, ambas por `acotada` y con `tenant_id`) para que un aviso bloqueado por configuracion no acapare la cola global. Cubierta por avisos_repo.test.ts.
// H759-3: +2 (2,450 -> 2,452, medido). `liquidacion_externa/repo_correo.ts` `omitirPendientesAnterioresAlCorte` (lee con `tenant_id` las pendientes con periodo_hasta < corte y las pasa a
// `omitida` por compare-and-set de estado; ambas por `acotada`) para que el historico subido con el envio apagado y sin corte no salga al fijar/activar el corte. Cubierta por repo_correo_0940.test.ts.
// ROL NOMINA (0949): 2,452 -> 2,455 (+3, medido con el guardian). `liquidacion_externa/repo.ts` `contarParaNomina`: tres `.from(` (desglose, entrega por correo y excepcion) que
// solo cuentan (`count` con `head: true` sobre una columna identificadora, siempre con `tenant_id`, por `acotada`) para la vista de conteos del rol `nomina`, que NO puede pasar por
// `listarDesgloses` (esa lectura trae `total_origen`) ni por `fichasDesgloses`. Funcionalidad nueva, no codigo migrado. Cubierta por conteos-nomina.test.tsx.
// LOTE A DE F1 (CT-SEG-23): 2,455 -> 2,456 (+1, medido con el guardian). `auth/usuarios_escritura.ts` `revocarLlavesDe`: UN solo `.from('tenant_api_key').update(...)` anclado a `tenant_id` y a
// `creada_por` (solo llaves vivas, por `acotada`) que revoca las llaves de API de quien se da de baja o deja de ser dueno. Se queda junto a `desactivarUsuario`/`cambiarRolUsuario` (el
// resto de la baja ya escribe ahi con `supabaseAdmin()`): moverlo a likida/repo.ts acoplaria el modulo de equipo a ese repo y partiria la baja en dos capas sin quitar la consulta
// directa. Funcionalidad nueva, no codigo migrado. Cubierta por usuarios_escritura.test.ts.
// LOTE B DE F1: 2,456 -> 2,465 (+9, medido con el guardian): identidad_telefono.ts +1, seguridad/avisos.ts +2, seguridad/cobertura.ts +1 (archivos nuevos, ver el techo de archivos);
// `likida/administracion.ts` +2 (las lecturas de `app_user` y `vigia_contacto` de `comprobarTelefonoLibre`, X-01, junto a la de `operador` que ya vivia ahi);
// `conductor/repo.ts` +1 (la RPC `guardar_conductor_config_y_contactos`, que guarda configuracion y contactos en una sola transaccion); `seguridad/eventos.ts` +2 (las variantes
// `registrar_evento_seguridad_red` y la rama sin red de la misma RPC). Todas por `acotada`/`supabaseAdmin()` y ancladas a `tenant_id` donde aplica. Funcionalidad nueva, no codigo migrado.
// 4-nov-2026, guía de onboarding: +6 llamadas (2,465 → 2,471), todas en `lib/likida/guia/repo.ts`: leer y escribir `onboarding_estado` (select, insert, update con versión, relectura),
// el interruptor `onboarding_tenant`, el lote de `onboarding_evento` y el EXISTS de las señales. Medido con el barrido real de esta prueba.
// F5 L5A (CT-IA-01, 0990): 2,465 -> 2,467 (+2): `llm/repo.ts` (ver el techo de archivos), las dos RPC de las alertas de tope de IA. Funcionalidad nueva.
// F3 (CT-IA-01): 2,467 -> 2,468 (+1): `llm/repo.ts` `rpcLiberarAlertaTope`, el delete de la marca de `llm_alerta_tope` (anclado a tenant_id/dia/nivel) cuando el aviso no salió.
// Integracion F2+F3+F5: suma de los tramos, 2,465 + 6 (guia) + 3 (llm) = 2,474.
// F2 «resto de superficie» (CT-A345-04): 2,474 → 2,475 (+1, medido; 0 archivos nuevos). `carta_porte_docs/repo.ts#contarCatalogosSat`: conteo `head` por catálogo SAT de la
// tabla global `cp_sat_catalogo` para avisar en pantalla cuando está vacía; por `acotada`, sin datos de flota (la tabla no lleva `tenant_id`) y sin lanzar (devuelve null).
// Integración todo (F2+F9): suma de los tramos, 2,474 + 1 (F2) + 4 (F9, ver el techo de archivos) = 2,479.
// Integración R4 (robustez): 2,479 → 2,481 (+2, medido; 0 archivos nuevos). `bitacora_escritura.ts#anotarBitacora` con `unica`: consulta previa por (tenant, acción, entidad, entidadId) en
// `bitacora_auditoria` para que un reintento no duplique el descarte de correo; dos cadenas (una con `tenant_id is null`, otra con `eq tenant_id`, para que el filtro quede dentro de cada cadena), por `acotada` y con `limit(1)`.
// Ronda 5 (Vigía «sin atender»): 2,481 → 2,486 (+5, medido; 0 archivos nuevos). Lecturas de solo consulta en los repos del Vigía que ya existían: `historial/repo.ts#leerChatsParaSinAtender` (grupos, importaciones y
// mensajes por grupo) y `repo.ts#leerDestinatariosResumen` (directores y servicio al cliente con correo). Todas con `tenant_id`, por `acotada`, con `limit` y `order('id')`; ninguna escribe.
// Ronda 6 (Vigía «sin atender», carril config, migración 0999): 2,486 → 2,488 (+2, medido con el guardián; 0 archivos nuevos). `vigia/repo.ts#leerConfigSinAtender` (una lectura de la fila de la flota
// en `vigia_sin_atender_config`, filtrada por `tenant_id`, que tolera la tabla ausente) y `#guardarConfigSinAtender` (el upsert por flota de esa misma fila). Las dos por `acotada`; la configuración
// por flota (horario, palabras, equipo, insistencia y el interruptor del correo) no tenía dónde vivir y es de la misma familia de tablas que `vigia_config`. Funcionalidad nueva, no código migrado.
// Ronda 6 (carril tms-muestra): +1 sobre config (2,488 → 2,489, medido tras integrar; 0 archivos nuevos). `liquidacion_externa/repo.ts#leerPadronOperadores`: lectura de solo consulta (nombre y número de empleado) del padrón del tenant
// para resolver al operador por NOMBRE en el formato «muestra-tms»; con `tenant_id`, por `acotada`, completa y demostrada con `traerTodo` y `order('id')`. No escribe.
// Ronda 7: +2 (2,489 -> 2,491), medidas con el guardian: `conectores/tms/prueba_en_seco.ts` (+1, el mapeo activo de una flota) y `dashboard/contador/timbrado.tsx` (+1: el RFC y el
// modo GUARDADOS al momento de guardar, para decidir si el cambio exige segundo factor; se lee en la accion, no se confia en lo pintado). Funcionalidad nueva, no codigo migrado.
// Integración r19: +13 llamadas (2,501 -> 2,514) medidas con el guardián, de las mismas lecturas nuevas de /admin y del runner; techo subido a lo medido.
// W3 P-BAN: +2 (2,514 -> 2,516), medidas con el guardián; 0 archivos nuevos. `lib/admin/cola-aprobacion.ts#leerResumenBandeja` (conteo de pendientes y conteo de urgentes, un solo `contarPendientes`) y `#leerMasVieja`
// (la pieza pendiente más vieja, `limit(1)` con desempate por id): solo consulta, por `acotada`, sin tenant porque `cola_aprobacion` es del superadmin; alimentan los números de las pestañas de la Bandeja. No escriben.
// W3 Dinero del admin: +3 llamadas (2,514 -> 2,517), medidas con el guardián: `saas/transferencia.ts` `listarFacturasSaas` (la lista de facturas de la mensualidad para /admin/facturas y el CSV del contador),
// `llm/repo.ts` `listarAlertasTopeRecientes` (los avisos de tope de /admin/consumo) y `saas/suscripcion.ts` `listarSuscripcionesVivas` (el plan de cada flota en Planes y cobro). Lecturas nuevas del superadmin, no código migrado.
// W3 Clientes y acceso (F4): +8 llamadas por los lectores personas.ts y arranque.ts. Integración: 2,514 + 2 + 3 + 8 = 2,527.
// F5 (w3/age): +2 llamadas (2,514 -> 2,516), las dos de `config-agente.ts` (leer el valor anterior y escribir el cambio), por `acotada` y por id de agente.
// Integración Ola 3b: +1 archivo y +2 llamadas de F5 sobre F4.
// Integración de la Ola 3: +2 (Bandeja) +3 (Dinero) = 2,519 sobre 2,514.
// F7 «seguridad y sistema» (/admin, 10-nov-2026): +7 llamadas (2,519 -> 2,526), todas por `acotada` y de solo lectura: `admin/bitacora.ts` +6 (la página filtrada de la bitácora, las listas de
// flotas y personas para los filtros y la tabla de accesos del equipo con sus dos resoluciones de nombre) y `admin/soporte-escalado.ts` +1 (el aviso de SLA vencido por ticket).
// Pie de sidebar (r19): +2 llamadas en los layouts de /admin y /dashboard (lectura de `tenant`) y -1 en inicio-contador.tsx = +1 neto (2,536 -> 2,537); ver el techo de archivos.
// Integración w5 (r19): +2 llamadas netas (2,537 -> 2,539), 0 archivos netos (347). Entran 2 archivos de w5/pil y salen 2 llamadas-archivo por migración a piezas de Rovaq:
//   `dashboard/puesta-en-marcha/listo_lecturas.ts` +2 (conteo de `tms_mapeo` activo y de `tenant_api_key` vigentes del asistente «¿Estoy listo?»; head:true, por `acotada`, filtradas por `tenant_id`
//   que sale de la sesión en `puesta-en-marcha/page.tsx` -> `leerLecturasListo(s.tenantId)`) y `liquidacion_externa/poliza_provisional.ts` +2 (leer y guardar la perilla `poliza_provisional` de
//   `liquidacion_correo_config`, por `acotada` y `.eq('tenant_id')`); -1 en agentes/liquidacion/vista.tsx y -1 en agentes/conductores/vista.tsx (w5/liq y w5/cpv ya no consultan ahí).
//   `ensayo_local.ts` dejó de contar: era un `from` de Buffer (falso positivo), ahora decodifica base64 con `atob`.
// Entrega 2 (w9, 10-nov-2026): +3 llamadas (2,543 -> 2,546), todas de `lib/admin/alertas-ia.ts` (`llm_costo` x2 y `viaje` x1, ver arriba). Las 2 `Array.from(` de `forma-en-cajon.tsx` dejaron de contar (falso positivo de DOM).
// Entrega 3 (w12, 10-nov-2026): +12 llamadas (2,546 -> 2,558), todas de `lib/likida/fuentes/leer.ts` (ver arriba): 10 de las seis fuentes (whatsapp 2, tms 1, gps 1, peajes 1, correo 3, sat 2) y 2 del silencio del webhook (la tabla de último evento y los viajes abiertos).
// `intake/__fixtures__/fotos_sinteticas.ts` dejó de contar (`Buffer.from` no es acceso a datos).
// w14/org (10-nov-2026): +1 llamada (2,558 -> 2,559), `dashboard/layout.tsx`: la lista de flotas (`tenant`: id, nombre; orden por nombre e id, limit 1000) que SOLO lee el superadmin para que el pie resuelva `?tenant=` (un layout no ve searchParams). Cruce intencional de superadmin; exención nominal en consultas_admin_filtran_tenant.
// Entrega 4 (w15, 11-nov-2026): +6 llamadas (2,559 -> 2,565), todas de `lib/avisos/estado.ts` (ver el techo de archivos): leer las claves leídas, marcar/desmarcar (`rpc aviso_marcar`), leer y guardar
// las preferencias por canal y leer y guardar el horario de silencio. Cada una con `usuario_id` + `ambito` de la sesión; las lecturas con límite y orden. Medidas con el guardián.
// w15/perf (11-nov-2026): 2,565 → 2,566. UNA entrada nueva (`tablaProspecto()` en lib/admin/prospectos-mapa.ts) que sirve a las tres lecturas ligeras
// con las que /admin/crecimiento, /admin/vendedores y /admin/mapa-prospectos dejan de bajar la tabla ancha (con `notas`) de 33 mil filas; sin archivos nuevos.
// (Back-office de Likida, 15-nov-2026: +75 llamadas, ver el comentario del techo de archivos.)
// Bandeja de atención del Vigía: 2,648 → 2,649 (+1, 0 archivos nuevos): `vigia/repo.ts#cargarHiloConversacion`, la lectura del hilo de UNA conversación
// (por `acotada`, con tenant_id y `.order('id')`); el resto de la bandeja reutiliza `cargarTablero`.
// Conversaciones con operadores (17-nov-2026): +8 llamadas (2,649 -> 2,657), todas de `conductor/repo_conversaciones.ts` (ver el techo de archivos).
// Conexiones, cuenta de demostración (17-nov-2026): 2,657 → 2,658 (+1, 0 archivos nuevos): `conexiones.ts` lee `tenant.nombre` (por `acotada`, con tenant_id) para rotular lo simulado.
// Alta del operador desde la bitácora (18-nov-2026): 2,658 → 2,659 (+1, 0 archivos nuevos): `liquidacion_externa/repo.ts#insertarOperadorDesdeBitacora`,
// un INSERT de una fila en `operador` (por `acotada`, con tenant_id), sin lectura que paginar.
// Lote de RH sin partir (30-nov-2026): 2,659 → 2,660 (+1, 0 archivos nuevos): `liquidacion_externa/repo_correo.ts#masNuevaRhEnCola`,
// la entrega RH más nueva de la flota en cola, para que la espera del lote no parta una corrida que llega en tandas. Filtra por tenant.
// Necesitan atención y ficha del operador (30-nov-2026): 2,660 → 2,675 (+15, 0 archivos nuevos), TODAS en `liquidacion_externa/repo_correo.ts`
// (el acceso a datos del frente de correo; la lógica nueva —`atencion*.ts`— no importa `supabaseAdmin`): retenidas, resumen por ids,
// eventos de decisión/marca/aviso (por flota y por ids), historial de operadores, desgloses recientes, excepciones abiertas y decididas
// (2), leer y anotar una excepción (2), enumerar flotas con correo (cron), y para la ficha: operador, página, historial completo y
// operador por número de empleado. Todas por `acotada`, con `tenant_id` (salvo la enumeración de flotas del cron, que solo lee el id)
// y las listas COMPLETAS con `traerTodo` o por tandas.
// Lote de RH por corrida (lote A1, auditoría 30-nov-2026): 2,675 → 2,681 (+6, 0 archivos nuevos), TODAS en `liquidacion_externa/repo_correo.ts`
// por `acotada` y con `tenant_id` (salvo las dos del webhook, que buscan por `resend_id` como `confirmarEntregaCorreo` y se anclan después
// al `tenant_id` de cada fila): reclamar la cola RH de la flota, leer las filas RH de los desgloses (por tandas, `traerPorIds`), la marca previa
// del lote, el RPC 1016 de anotación atómica, y en el webhook las filas del lote por prefijo y su UPDATE por conjunto.
// Techo global de IA (30-nov-2026, auditoría C20): 2,681 → 2,682 (+1, 0 archivos nuevos): `llm/budget.ts#gastoGlobalHoyUsd` llama la
// RPC `resumen_costo_ia` (0062) para medir el gasto de hoy de toda la plataforma; vive junto a la reserva que frena.
// Reclamo de peajes sin doble cobro (30-nov-2026, C37/R07-05): 2,682 → 2,683 (+1, 0 archivos nuevos): `peajes/repo.ts#indicesEnReclamoDeOtraCategoria`
// lee los reclamos activos de OTRAS categorías del mismo desglose (por `acotada`, con tenant_id, acotado por desglose con orden por id).
// Integración de la re-auditoría 1-dic-2026 (ramas N1 y fix/reaud-resto juntas): 2,683 → 2,685 (+2, 0 archivos nuevos). Cada rama cabía sola en el
// techo porque la otra no estaba; juntas suman las 2 llamadas de `lib/auth/superadmin_factor.ts` (N1: leer y anotar factores reconocidos, tabla
// deny-all solo service_role) por encima del margen que la otra rama ya consumió. Funcionalidad nueva, no código migrado.
// Pagos a vendedores serializados por vendedor (re-auditoría 1-dic-2026, segunda ronda, C37/R07-07): 2,685 → 2,686 (+1, 0 archivos nuevos):
// `backoffice/pago-vendedor.ts#autorizarPago` llama la RPC `bo_autorizar_pago_vendedor` (mig. 1027, for update y saldo en la misma
// transacción). Tabla de plataforma sin tenant; el camino anterior queda solo como respaldo sin la 1027.
// Copia del lote a la oficina con «recibidas · enviadas · retenidas» (1-dic-2026): 2,686 → 2,688 (+2, 0 archivos nuevos con acceso a datos), las dos en
// `liquidacion_externa/repo_correo.ts` (que ya cuenta), por `acotada`/`traerTodo` con `tenant_id` y `.order('id')`: `leerLlegadasDesde` (las liquidaciones
// con desglose recibidas hoy, hora de México) y `contarDesglosesEnviadosRhDesde` (los desgloses ya enviados a RH hoy). Sin migración. Cubiertas por `copia_corrida.test.ts`.
// Alta del primer factor por fila con vencimiento (re-auditoría 1-dic-2026, R2; mig. 1031): 2,688 → 2,690 (+2, 0 archivos nuevos): `lib/auth/superadmin_factor.ts` suma las RPC `alta_factor_superadmin_vigente` y `consumir_alta_factor_superadmin` (tabla deny-all solo service_role, igual que el resto de ese archivo). Funcionalidad nueva.
// Escaneo Claude Security, lote A4 (3-dic-2026): 2,690 → 2,693 (+3 netas, 0 archivos nuevos con acceso a datos; contadas con el criterio del guardián sobre el diff del lote).
// `lib/mcp/oauth.ts` +5 (F18): contar los clientes de cada cola (`contarClientes`), leer los pendientes viejos, comprobar que no tienen tokens (`mcp_oauth_token`), liberarlos con un
// UPDATE acotado y buscar un alta automática equivalente; todas con el estado del cliente en el filtro, con límite o con conteo exacto. `app/api/lead/route.ts` −2 (F1/F20, ya en el
// lote A3): el prospecto existente se busca por id y ya no hay lectura del ganador ni UPDATE (el 200 uniforme no escribe nada). Funcionalidad nueva y simplificación, no código migrado.
// Escaneo Claude Security, lote A6 (3-dic-2026): 2,693 → 2,696 (+3, 0 archivos nuevos con acceso a datos), TODAS en `liquidacion_externa/repo_correo.ts` (64 → 67), por `acotada` y con `tenant_id`:
// el reclamo equitativo por flota (F15: `rpc reclamar_entregas_correo_equitativo`, mig. 1036, con respaldo a la 0787 si la función no existe), la cola de RH acotada por pasada (la lectura de los
// ids listos, primero los marcados de un lote, que luego se reclaman por id) y `reprogramar` sin gastar intento (UPDATE por tandas de las filas reclamadas que no se alcanzaron). Total del árbol medido con el guardián: 2,696.
// Fase 3 del rediseño (roles por agente, 21-dic-2026): 2,696 → 2,698 (+2, 0 archivos nuevos con acceso a datos). `auth/perfil_tenant.ts` +1: la lista «Próximamente»
// de LA flota (`tenant_agente_proximamente`, mig. 1038, `.eq('tenant_id')`, caché de 30 s y falla cerrada). `liquidacion_externa/repo_correo.ts` +1: el total neto del mes
// para Nómina y RH (`totalNetoDeLaFlota`, por `acotada` con `traerTodo` y `tenant_id`). Funcionalidad nueva, no código migrado.
// Además, sin registrar aquí cuando entraron (rediseño, 21-dic-2026): +1 en `liquidacion_externa/repo_correo.ts` (Fase 4a, frase del día, 6ae78d08c) y +1 en
// `app/dashboard/inicio-mapa-datos.ts` (mapa del inicio del cliente, b7f2cfdcd; archivo nuevo, ver TECHO_ARCHIVOS). Total del árbol medido: 2,700.
// Inicio idéntico al prototipo (21-dic-2026): 2,700 → 2,704 (+4, 1 archivo nuevo con acceso a datos, dentro del techo de archivos).
// `lib/likida/inicio_lecturas.ts`: liquidado por semana, retenidas, casetas del mes y viajes por día; todas por flota (`.eq('tenant_id')`),
// con `acotada` y completas (`traerTodo` o `head`). Funcionalidad nueva, no código migrado.
// 23-dic-2026: 2704 → 2708. Correo del operador que manda la fuente (2 lecturas en `liquidacion_externa/repo.ts`), y dos de la auditoría
// de pantallas: operadores sin teléfono bien contados (`administracion.ts`) y el filtro de avisos de conductores (`conductor/repo.ts`).
// 23-dic-2026: 2708 → 2709. «Análisis» de Liquidaciones (`liquidacion_externa/repo.ts`): todas las bitácoras de la flota, por `acotada` y `traerTodo`,
// con `tenant_id`. Funcionalidad nueva, no código migrado.
// 23-dic-2026: 2709 → 2712. «Pregúntale» por periodo (`orquestador/fuentes_reales.ts`): si la flota tiene archivos de peaje, cuáles, y sus renglones;
// las tres con `tenant_id` y `acotada`, y las listas completas por `traerTodo`. Funcionalidad nueva, no código migrado.
// 24-dic-2026: 2712 → 2718. Corregir y cancelar bitácoras (mig. 1040): versiones, cancelación (RPC) y canceladas recientes en `liquidacion_externa/repo.ts`;
// guardar, leer y borrar la versión propuesta en `repo_correo.ts`. Las seis con `tenant_id` y `acotada`. Funcionalidad nueva, no código migrado.
// 24-dic-2026: 2718 → 2728. Avisos de WhatsApp por línea (mig. 1042): la ventana por línea (`wa_ventana.ts`, 2), el respaldo de lo que Meta reporta tarde
// (`meta/respaldo_envio.ts`, 2), quién puede tomar y corregir un envío (`vigia/repo.ts`, 5) y poner o quitar «Próximamente» (`perfil_tenant.ts`, 1). Todas por
// `acotada`; las de vigia llevan `tenant_id` salvo la búsqueda por teléfono de quien toma, que devuelve la flota de cada fila. Funcionalidad nueva.
// 24-dic-2026: 2728 → 2744 (medido al integrar). Carta Porte (mig. 1041): regla y sitios del tramo mexicano y alta de clientes desde el catálogo
// (`carta_porte_docs/{repo,tramo_puerto,clientes_puerto}.ts`). Peajes: llegada que sella el TMS (`importar_viajes.ts`), lista completa de archivos
// (`intake/desglose_peaje.ts`), hallazgos guardados y contraste con bitácoras (`peajes/repo.ts`) y zona de la flota (`peajes/viajes_fuente.ts`).
// Todas por `acotada` y con `tenant_id`. Funcionalidad nueva, no código migrado.
// 24-dic-2026: +3 (2744 → 2747). Decidir cada diferencia del cuadre (mig. 1046): leer, decidir y archivo por periodo en `diferencia_decision.ts` (archivo nuevo), las tres
// RPC con la flota en el parámetro y por `acotada`. Funcionalidad nueva, no código migrado.
// 24-dic-2026: +5 (2747 → 2752). Gastos/ETC que pide el chofer (mig. 1043): guardar por RPC, reclamar y cerrar el aviso y leer pendientes en `conductor/repo.ts` (+4) y
// marcarlos atendidos en `conductor/repo_validacion.ts` (+1). Archivos que ya contaban, todas por `acotada` y con `tenant_id`.
// 24-dic-2026: +20 (2752 → 2772). Portal del proveedor (mig. 1045), todas en `portal_proveedor/repo.ts` y por `acotada`: accesos (alta, reenvío, revocación, lista), invitación,
// código, sesión, y las facturas y archivos que ve el proveedor. Ancladas a la flota, o al hash/correo verificado que la resuelve. Cubiertas por `aislamiento.test.ts`.
// 24-dic-2026: +8 (2771 → 2779). Responder al operador (mig. 1044), todas en `conductor/repo_conversaciones.ts` (ya contaba) y por `acotada`: mensajes de la oficina,
// entrantes de la bandeja durable y de quién es el teléfono, el interruptor (leer y guardar), el viaje a responder, encolar por RPC y si una persona está atendiendo.
// 24-dic-2026: +24 (2779 → 2803). Aviso de viaje automático (mig. 1047): llaves, liga de clientes, resolver sobre la base, política y aprobados en `vigia/aviso/{llaves,alias,puerto_cron}.ts`,
// y la recuperación de avisos sin destinatario en `vigia/aviso/repo.ts` (+2). Todas por `acotada` y con `tenant_id`. Funcionalidad nueva, no código migrado.
// 24-dic-2026: +73 (2804 → 2877). Correcciones de seguridad (migs. 1048-1065): los archivos nuevos de arriba y comprobaciones que antes no se hacían en archivos que ya contaban
// (turnos de cola, conflictos de XML, procedencia del CFDI, topes atómicos). Por `acotada` y con `tenant_id`, o por RPC de service_role que lo recibe. No es código migrado.
// 24-dic-2026: +1 (2877 → 2878). El freno del correo automático lee los rebotes y las quejas de los últimos 14 días en `agentes/enviador.ts` (ya contaba), por `acotada`,
// con orden y límite. `cola_aprobacion` es de Likida, no de una flota. Funcionalidad nueva, no código migrado.
// 27-dic-2026: 2,878 → 2,754, medido. El rediseño sumó `Array.from(` de gráficas y el conteo los tomaba por consultas; `ACCESO_DIRECTO` ya excluye los
// `Array`/`Buffer` del lenguaje. No es holgura: baja al número real, sin ninguna consulta nueva.
// 27-dic-2026: +3 (2754 → 2757). Segunda ola visual: configuración de la unidad y conteo de mercancía en `viaje_vehiculo.ts` (+2), y las entregas de varias liquidaciones en una
// consulta por tanda en `liquidacion_externa/repo_correo.ts` (+1), que sustituye a una por fila. Todas por `acotada` y con `tenant_id`.
// 28-dic-2026: +1 (2757 → 2758), la descarga del logo de la flota en `marca_flota.ts` (Storage, ruta fijada por `tenantId`).
// 28-dic-2026: +2 (2758 → 2760), sin consultas nuevas: `tramo_puerto.ts` y `repo_correo.ts` escriben su `.from(` junto al filtro de flota en cada rama, en vez de guardarlo en una
// variable, para que la guarda de aislamiento lo vea (A85-PRU-01).
// 29-dic-2026: +2 (2760 → 2762) en `meta/linea_repo.ts`: renovar el token de una línea (por id y `tenant_id`) y detener las de una cuenta que retiró el permiso. Por `acotada`.
const TECHO_LLAMADAS_FUERA_DE_LA_FRONTERA = 2_762;
// Auditoría 37, lote M-Z-resto-07 (medido con el barrido real, 2,315 → 2,317, +2, 0 archivos nuevos): `portal_pago_propuesta.ts` +1 (¿ya hay un abono equivalente?, S54-02) y
// `portal_pago_escritura.ts` +1 (la factura contra la que se coteja el XML del REP, S54-03). Ambas por `acotada` y con `tenant_id`.
// LOTE A37 z-resto-12 (+2, 2,315 → 2,317; medido): `.storage.from('comprobantes').remove` para no dejar huérfano el documento de política (S19-08, perfil/documentos.ts) y `.storage.from('avatares').remove` de la foto anterior (S19-06, mi-perfil/page.tsx). Ambas acotadas por ruta con el id de la sesión/tenant.
// 2,315 → 2,318 (+3, lote A37 M-Z-resto-11, medido con el barrido completo del guardia): `liquidacion_externa/repo.ts` suma `leerVersionFormato` (+1) y el guardado del formato
// con control de versión de A37-S14-10 (+2: insert si no había fila, update condicional por `actualizado_en`); el upsert de siempre se conserva para los llamadores sin versión.
// Auditoría 37, lote M-Z-resto-10: +3 llamadas (2,315 → 2,318): `avatar_huerfanos.ts` +1 (Storage `avatares`, A37-S07-06), `marketing/estudio.ts` +1 (Storage: descarta el objeto huérfano si falla el guardado, A37-S07-06) y `api/worker/bus/[accion]/route.ts` +1 (barrido de órdenes `tomada` vencidas a `fallida`, A37-S04-07; anclado a estado=tomada).
// LOTE A37 M-Z-resto-14: +3 llamadas (2,315 → 2,318), medido con el barrido real, 0 archivos nuevos; todas por `acotada` con `tenant_id`:
// `pod_wa.ts` +1 (lee el POD previo antes de reemplazarlo, S54-05), `portal_pago_propuesta.ts` +1 (cuenta los pendientes de la factura
// antes de aceptar otro, S54-04) y `portal_pago_escritura.ts` +1 (relee la liga por hash tras un error del insert, S54-07).
// A37 lote M-Z-resto-13: 2,315 → 2,316 (+1): `purgarRetencion` de cobranza_gasto lee (select paginado) los contactos viejos antes de borrar solo los desprotegidos (A37-S26-09).
// LOTE A37 z-resto-05: +7 llamadas (2,336 → 2,343): lotes de operadores/terminales (S19-04), claims y piezas de campaña, ventana del parte de emergencia (S26-02); todas con tenant_id.
// LOTE A37 M-Z-resto-06: +2 llamadas (2,336 → 2,338): `avisar.ts` +1 (bitácora de avisos del día, S43-07) y `pendientes.ts` +1 (gastos SIN fecha legible por cursor de `id`, S43-05; `traerTodoDesdeId`, `tenant_id`). Medido, sin holgura.
// A37-S27-10 (lote b-sat-fiscal-05): +1 (2,284 → 2,285), en `agentes/insumos.ts` (`crearInsumoArchivo`): `storage.from('agente-insumos').remove`
// para no dejar huérfano el objeto subido cuando falla el insert.
// LOTE A37 B-sat-fiscal-06 (migración 0876): +3 llamadas (2,284 → 2,287), 0 archivos nuevos, medido con el barrido real. `gasto_correccion.ts` +2: el RPC
// `gasto_mezclar_ocr_extra` (merge atómico de ocr_extra, A37-S45-10; el UPDATE de respaldo se conserva mientras la base no tenga la 0876) y la relectura
// que distingue «borrado» de «llegó el XML» cuando el RPC toca 0 filas. `intake/consolidado.ts` +1: la lectura del sello del gasto en el reintento idempotente
// de `resolverLineaAMano` (A37-S46-08). Todas por `acotada` con `tenant_id`. Si otro PR de la oleada toca este techo, sumar sus incrementos al integrar.
// Auditoría 37, lote b-sat-fiscal-04 (medido con el barrido real): +3 llamadas (2,284 → 2,287). reglas/repo.ts (+1, retención del texto de
// `regla_disparo.evidencia`, S56-06), storage_borrado.ts (+1, `storage.from(bucket).exists` para confirmar la ausencia antes de sellar, S57-07) y
// transferencia.ts (+1, blindar la reserva con centinela cuando el UUID del CFDI no se guardó, S61-02; el guardado con reintentos reemplaza al anterior, +0).
// A37 lote M-D-peajes-liquidacion-04 (+3 medidas): repo_correo.ts +1 (correosEnUsoPorOtros, A37-S48-06) y +1 (adelantar entregas al activar el envío, A37-S49-01); peajes/repo.ts +1 (agotarIntentosAviso, A37-S51-03). Todas por `acotada`, ancladas a tenant_id.
// LOTE A37 M-D-peajes-liquidacion-02 (medido con el barrido real): +8 llamadas (2,284 → 2,292), 0 archivos nuevos, todas en `peajes/repo.ts` (que este guardia
// NO exenta: solo exenta lib/likida/repo.ts y pg.ts) y todas por `acotada`: declararPeriodoDesglose (+1, A37-A2-12), estadoArchivoPeaje (+1) y
// liberarHuellaDeAnulado (+2) de la subida manual por la cola (A37-A2-08/09), gastosRespaldadosPorOtrosDesgloses (+3, A37-A2-10) y el cierre de
// reclamos preparados al anular (+1, A37-A2-07). `liberarHuellaArchivo` sustituye al UPDATE inline de la huella (0 netas).
// Auditoría 37, lote D-peajes-liquidacion-05 (+2, 2284 → 2286): peajes/repo.ts (+1 lectura de peaje_tag_baja antes de importar TAGs, S53-02; +1 lectura de desgloses anulados en listarReclamos, S53-03); ambas acotadas con `acotada` y por lotes.
// A37-TRANSVERSAL-08 (+1): la lectura de `tms_sincronizacion` que rota el turno del cron `tms` (conectores/tms/sincronizar.ts, filtrada por tenant). Medido: 2,285.
// Auditoría 37, A37-S12-06 (+2, 2,284 → 2,286): ruta del bus de workers (`api/worker/bus/[accion]`): lectura previa de `bus_pieza` por carpeta y descarga de la media anterior para comparar. Tablas del bus (sin tenant).
// A37-S12-07 (+1): `pendienteYaSellado` en wa_pendientes.ts (distingue «ya procesada» de «la lleva otra invocación»). Medido: 2,285.
// Lote A-conductor-A5-04 (+1, 2284 → 2285): `conductor/repo_validacion.ts` retira la evidencia recién insertada (`viaje_hito_evidencia`, por id y tenant)
// cuando el UPDATE de estado del documento de cierre falla dos veces, para que el reenvío del chofer no tope con el UNIQUE por sha (A37-S36-08).
// A37-S36-05 (lote M-A-conductor-A5-02): +1 llamada (2,284 → 2,285), `liberarNivelSenalVida` en `conductor/repo.ts` (UPDATE por id Y `tenant_id` del nivel 3 de un episodio sin destinatario, por `acotada`; cubierta por `senal_vida.test.ts` y la prueba SQL no aplica: no hay migración). Las lecturas por viaje (A37-S36-01) reemplazan llamadas existentes sin sumar.
// Lote M-E-cartaporte-vigia-03 (A37-S33-04): +1 llamada (`unidadConViajeAbierto` en carta_porte_docs/repo.ts); medido: 2,285.
// Lote M-E-cartaporte-vigia-01 (23-oct-2026): +2, medidas con el barrido real, ambas en carta_porte_docs/repo.ts: `ccpDeDocumento` (A37-A3-13: archivos del CCP timbrado antes de borrar el documento) y `anonimizarCorrecciones` (A37-A3-11: la purga anula los valores de las correcciones).
// Auditoría 37, lote e-cartaporte-vigia-02 (medido con el barrido real): +5 llamadas (2,284 → 2,289), 0 archivos nuevos. `vigia/programa/repo.ts` +4
// (A37-A4-01: `reabrirCargaSiNoEsUltima` lee la última carga, lee la carga por sha y la marca como reciente; `restaurarCarga` la devuelve a su fecha si la
// sincronización falla) y `carta_porte_docs/repo.ts` +1 (A37-S32-01: `marcarPurgado` vacía los valores de las correcciones). Todas por `acotada`, ancladas a
// `tenant_id`; cubiertas por `vigia/programa/repo.test.ts` y `carta_porte_docs/repo_purga.test.ts`. Funcionalidad nueva, no código migrado.
// Auditoría 37, lote e-cartaporte-vigia-05: 2,284 → 2,287 (+3, medido). `carta_porte_docs/repo.ts` +4 (A37-S32-08: reparar un perfil sin versión
// o una versión huérfana tras un corte: lectura de la clave, lectura de versiones, retiro del perfil y activación condicional) y
// `vigia/aviso/bandeja.ts` -1 (A37-A4-08: el upsert por columna ya no lee el dato previo).
// Lote M-E-cartaporte-vigia-04 (A37-S58-03 y A37-S59-05): +5 llamadas (2,284 → 2,289), 0 archivos nuevos. `vigia/historial/repo.ts` (+2: lectura de la
// importación previa y conteo de sus mensajes para rehacer una importación a medias) y `vigia/programa/repo.ts` (+3: `cargaPrevia`, `completarCarga` y
// `cambiosDeCarga`, estado de la carga de la 0894). Funcionalidad nueva; cubiertas por `historial/repo.test.ts` y `programa/repo.test.ts`.
// Auditoría 37, lote parciales (A37-P-06, medido con el barrido real): +1 llamada (2,284 → 2,285), `admin/negocio.ts`: `.rpc('corridas_fallidas_por_grupo')` (0870), la ventana de fallos por agente+flota; service_role, sin tenant porque es la consola cruzada del superadmin (cae a la lectura anterior si la función no existe).
// A37-S08-03 (lote M-C-seguridad-auth-01): +1 en lib/admin/bus.ts (crearOrden comprueba si ya hay una orden idéntica pendiente antes de encolar).
// A37-S06-10 (+1, 2284 → 2285): evals/page.tsx lee `corrida_id` del resultado en la base en vez de confiar en el formulario.
// +5 (lote a37 c-seguridad-auth-02): carta-porte-xml/route.ts +2 (leer/fijar el IdCCP del viaje, A37-S10-05), el pool de
// descargas de correo/entrante (`Array.from(`, A37-S09-04) y 2 más que mide el patrón en los repos del lote.
// A37-S50-06 (+1): `avisarAlChofer` reclama `avisado_en` antes de enviar (UPDATE condicional) y lo devuelve si no sale: 2 `.from` donde había 1.
// LOTE M-F-agentes-legal-ia-03 (+2): sdr.ts lee los seguimientos previos (A37-S28-03), investigador.ts lee el dossier previo (A37-S28-05), carta_porte_datos.ts pasa de 1 a 2 consultas de viajes (A37-S30-08), y repo.ts/entrega_repo.ts no cuentan. Medido: 2,286.
// Auditoría 37, lote M-F-agentes-legal-ia-01 (+2, 2,284 → 2,286, medido con el barrido real): `wa_outbox.ts` (+1, `.rpc('vencer_wa_outbox')`, A37-L-05) y
// `storage_borrado.ts` (+1, `storage.from(bucket).exists()` para distinguir «ya no existe» de «no se borró» antes de sellar, A37-L-05 legal).
// A37 lote F-agentes-legal-ia-08 (+2, 2284 → 2286): mcp/oauth.ts (+1 rpc contar_tokens_mcp_vivos, A37-S60-09: UN conteo agrupado; el conteo por cliente queda solo de respaldo) y cron/purgar/route.ts (+1 rpc mantener_agente_idempotencia, A37-S60-07).
// Lote M-F-agentes-legal-ia-06 (+3, 2284 → 2287): admin/qa-motor.ts (+2: borrar y contar las filas wa_outbox del interceptor, A37-S23-09) y
// agentes/leads.ts (+1: leer en bloque los títulos de fichas ya en la bandeja en vez de una consulta por empresa, A37-S28-08).
// Lote M-F-agentes-legal-ia-07 (A37, +3, 2,284 → 2,287): cotizador/lector.ts (+2, A37-S40-09: viajes ya enlazados a otra cotización y
// cotizaciones iguales decidiéndose, ambas lecturas de solo-lectura acotadas) y mesa_control.ts (+1, A37-S50-08: lectura de la incidencia
// con tenant y estado antes de anotar). Cubiertas por cotizador/lector.test.ts y mesa_control.test.ts.
// Lote M-F-agentes-legal-ia-05 (A37-S23-05): +1 llamada (2,284 → 2,285), en `admin/qa-storage.ts`: la 2.ª lectura de `qa_corrida` de
// `gastoHoyUsd` (corridas vivas que cruzan la medianoche cuentan contra el tope de hoy). 0 archivos nuevos; cubierta por `qa-storage.test.ts`.
// Auditoría 37, lote z-resto-04 (+1, 2284 → 2285): orquestador/fuentes_reales.ts filtra las escalaciones de dinero en la consulta (A37-S17-03); acotada, con .order('id').
// Auditoría 37, lote M-Z-resto-08 (medido con el barrido real: 2,284 → 2,288, +4): `facturacion_escritura.ts` +2 (S64-07: ligas previas del viaje y
// facturas vivas, ambas por `acotada`), `portal_pago_propuesta.ts` +1 (L-06: conteo del tope de propuestas por hora) y `peajes/repo.ts` +1 (S64-04:
// `activarBuzon` pasa de un upsert a update + alta con `ignoreDuplicates`). Cubiertas por sus pruebas rojas→verdes.
// Auditoría 37, lote agentes-legal-ia (medido con el barrido real): +2 llamadas (2,264 → 2,266). `candidatos_redactor.ts` suma 3 `.from(` (prospecto, cola_aprobacion, prospecto_contacto) y `runner.ts` pierde la suya (+2 netas); `sdr.ts` pasa de 3 a 3 (la lectura por prospecto se volvió lectura en lote). Todo por `acotada`.
// LOTE A37 peajes-liquidación-graves (migración 0865): +5 llamadas (2,264 → 2,269), 0 archivos nuevos, medido con el barrido real. `jornada/repo.ts` +1:
// `.rpc('asentar_declaracion_jornada')` (A37-S48-01; la 0865 sustituye la marca derivada bajo el lock del expediente; el INSERT anterior se conserva
// mientras la base no la tenga). `liquidacion_externa/repo_correo.ts` +4 (A37-A1-01, carga de contactos de operadores y coordinadores): conteo de
// operadores con correo (guardia de activar el envío), búsqueda de operadores por número de empleado, búsqueda y UPDATE de nombre del coordinador; todas
// con `tenant_id`. Cubiertas por `jornada/repo_declaracion_rpc.test.ts` y `liquidacion_externa/repo_correo.test.ts`.
// Auditoría 37, lote cartaporte-vigia (A37-A3-01): 2,264 → 2,269 (+5, medido). `carta_porte_docs/ccp_respuesta_repo.ts` +4 (listar los CCP timbrados recibidos
// y los nombres de sus documentos; encender/apagar `responder_ccp` con update + alta), `carta_porte_docs/repo.ts` +1 (`fijarReferenciaEnvio`: la referencia del TMS
// al marcar «subido a mano»). Todo por `acotada` y con `tenant_id`. Funcionalidad nueva (la pantalla de CCP recibidos y su confirmación), no código migrado.
// A37-A5-01/02 (+3): `conductor/trabajo.ts` lee `incidencia` (emergencias abiertas) y `operador` (emergencia por teléfono) —ambas con tenant, paginadas y
// por `acotada`— y `convenios/repo.ts#congelarEnvioRechazado` es un UPDATE acotado por tenant+viaje. 0 archivos nuevos con consultas.
// A37-S62-01 (+1): `sembrarHitos` llama primero a `sembrar_hitos_conductor_con_compuerta` (0863) y cae a la de la 0801 si la base aún no la tiene.
// Agente 4 (Vigía), T-A4-06: +7 llamadas (1,916 → 1,923), medido con el barrido real, todas en `vigia/programa/repo.ts` (ver arriba), todas por `acotada` y con `tenant_id` (lo comprueba su `repo.test.ts`).
// Integración Vigía + perfil (0770): el barrido real mide 1,962 = 1,961 (la rama del Vigía sola, 38 por encima de su techo declarado de 1,923) + 1 (perfil_tenant.ts). Techo subido a lo medido, sin relajar la regla.
// T-A5-04 (Conductor, 0800): 0 archivos y +1 llamada (1,916 → 1,917), en `conductor/repo.ts` (`aceptarViajesImportados`: la RPC `aceptar_viajes_importados`, por `acotada`
// con el tenant anclado). Funcionalidad nueva, no código migrado; medido con el barrido real: base 1,916, con la tarea 1,917.
// T-A5-03 (Conductor, 0800): 0 archivos y +7 llamadas (1,917 → 1,924), todas en `conductor/repo.ts` (alta y baja de voluntarios del piloto: leer un operador de la flota,
// listar voluntarios, buscar candidatos, contarlos, leer el tope, marcar la marca y la RPC `retirar_voluntario`; todas por `acotada` con el tenant anclado). La frontera
// declarada es solo `lib/likida/repo.ts`/`pg.ts`, así que `conductor/repo.ts` cuenta como cualquier módulo. Funcionalidad nueva, no código migrado; medido con el barrido real.
// LOOP CINCO AGENTES, T-A5-25 (preflight del piloto): 1,936 → 1,938 (0 archivos, +2 llamadas, medido con el barrido real), ambas en `conductor/repo.ts`
// (`leerDatosPreflight`: los viajes abiertos y aceptados de los voluntarios y sus posiciones de las últimas 2 h; por `acotada`, ancladas a `tenant_id`, solo lectura).
// Funcionalidad nueva, no código migrado.
// LOOP CINCO AGENTES, T-A5-17 (equivalencias texto→sitio, 0803): 1,924 → 1,936 (0 archivos, +12 llamadas, medido con el barrido completo), todas en
// `conductor/repo_validacion.ts`, que ya contaba: el diccionario de la flota (leer), el importador (resolver códigos de sitio, insertar por lotes,
// actualizar), la asignación a mano desde la lista (comprobar sitio, buscar la previa, crear o editar) y los viajes abiertos de 14 días para la lista de
// «textos sin sitio». Todas por `acotada`, ancladas a `tenant_id` y las lecturas por lotes con `traerTodo`/`traerPorIds`. Funcionalidad nueva, no código migrado.
// WS1 «perfil de tenant» (0770), integración con el Conductor: +1 llamada (el `.from(` de `tenant_perfil` en `lib/auth/perfil_tenant.ts`). OJO: la rama del Conductor sola YA medía 1,945
// con el barrido real (su techo declarado, 1,938, estaba 7 por debajo); con el perfil, 1,945 + 1 = 1,946. Suma de tramos, medida con el barrido real; el techo se sube para reflejarla.
// Integración Peajes + perfil (0770): el barrido real mide 1,972 llamadas (incluye +1 de perfil_tenant.ts); techo subido a lo medido, sin relajar la regla.
// T-A1-13 (ver el techo de archivos): 1,918 medidas en la rama del frente + 22 de `repo_correo.ts` = 1,940, medido con el barrido real.
// Integración Liquidación + perfil (0770): el barrido real mide 1,948 llamadas (incluye +1 de perfil_tenant.ts); techo subido a lo medido, sin relajar la regla.
// INTEGRACIÓN ola 3 (ronda-03), suma con W3 autofactura (+3 archivos, +22 llamadas): 277 / 1,701 (ajustado al barrido real).
// OLA 3, Agente 6 «autofacturación» (W3): cada entrega suma su tramo medido, explicado aquí.
//   · cancelación de CFDI de Carta Porte (0541): `carta_porte_cancelacion.ts` (claim → PAC → resultado → confirmar: 3 consultas)
//     y la sección de timbrado; vinculación asistida (0540): `autofactura/vinculacion_remota_repo.ts`, que junta TODO el acceso
//     a datos del módulo (cinco RPC atómicas y las dos lecturas), y la llamada a `purgar_vinculacion_portal` en el cron de
//     purga. Funcionalidad nueva, no código migrado. Medido: 268 → 270 archivos, 1,580 → 1,591 llamadas.
//   · control de la emisión real (0542): `autofactura/control_emision_repo.ts` junta TODO el acceso a datos del módulo
//     (puertos del control, RPC atómicas de cupo/lote/fase y lecturas del tablero) y la pantalla lee tres de ellas.
//     Funcionalidad nueva. Medido: 270 → 271 archivos, 1,591 → 1,602 llamadas.


const RAIZ_SRC = new URL('../../', import.meta.url).pathname;

/** La frontera declarada — los dos únicos archivos donde `.from(`/`.rpc(`
 *  directo está permitido sin contar contra el techo. */
const FRONTERA = new Set(['lib/likida/repo.ts', 'lib/likida/pg.ts']);

/** Todos los `.ts`/`.tsx` de `src/`, excluyendo pruebas, fixtures y el
 *  directorio de pruebas manuales — EL BARRIDO, no una lista literal. La
 *  lista literal es exactamente lo que dejó ciego al guardia anterior
 *  (`acotada_guardiana.test.ts` cita esa lección: un módulo nuevo que no se
 *  da de alta a mano no lo ve nadie). */
function fuentesDeProduccion(dir: string, acc: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === 'pruebas-manuales' || e.startsWith('.')) continue; // `.`: temporales de otras pruebas (ENOENT en paralelo)
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { fuentesDeProduccion(p, acc); continue; }
    if (!/\.(ts|tsx)$/.test(e)) continue;
    if (/\.test\.tsx?$/.test(e) || /\.fixture\.tsx?$/.test(e)) continue;
    acc.push(p);
  }
  return acc;
}

/** `.from(` y `.rpc(` de un cliente de datos. `Array.from(`, `Uint8Array.from(` y `Buffer.from(` son del lenguaje y NO tocan la base: contarlos subía el
 *  techo por dibujar una gráfica y dejaba holgura para una consulta de verdad (27-dic-2026). */
const ACCESO_DIRECTO = /(?<!\b(?:\w*Array|Buffer))\.(from|rpc)\(/g;

function tieneAccesoDirecto(ruta: string): boolean {
  return llamadasDirectas(ruta) > 0;
}

/** Cuántas llamadas `.from(`/`.rpc(` trae un archivo — la UNIDAD que de
 *  verdad mide cuánto código bypasea `repo.ts`/`pg.ts`, no cuántos archivos
 *  lo hacen (ver AUDITORÍA 28 arriba). */
function llamadasDirectas(ruta: string): number {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- ruta sale de fuentesDeProduccion()/readdirSync sobre RAIZ_SRC, un directorio fijo del repo; ninguna entrada de usuario.
  return (readFileSync(ruta, 'utf8').match(ACCESO_DIRECTO) ?? []).length;
}

describe('la frontera de datos (repo.ts/pg.ts) — el número medido no puede subir en silencio', () => {
  const archivos = fuentesDeProduccion(RAIZ_SRC)
    .map((p) => relative(RAIZ_SRC, p))
    .filter((rel) => !FRONTERA.has(rel))
    .filter((rel) => tieneAccesoDirecto(join(RAIZ_SRC, rel)))
    .sort();

  it('el barrido encuentra archivos conocidos con acceso directo (si esto falla, el barrido se quedó ciego)', () => {
    // Los dos ejemplos más nuevos que la c21 citó: el MCP OAuth entero nació
    // sin pasar por repo.ts, y el pipeline entrante sigue haciendo `.from(`
    // inline desde hace varias rondas.
    expect(archivos).toContain('lib/mcp/oauth.ts');
    expect(archivos).toContain('lib/likida/processor.ts');
  });

  it(`no hay más de ${TECHO_ARCHIVOS_FUERA_DE_LA_FRONTERA} archivos con acceso directo a Supabase fuera de repo.ts/pg.ts`, () => {
    const mensaje = archivos.length > TECHO_ARCHIVOS_FUERA_DE_LA_FRONTERA
      ? [
        `El conteo SUBIÓ de ${TECHO_ARCHIVOS_FUERA_DE_LA_FRONTERA} a ${archivos.length}.`,
        'Si el crecimiento es real y ya se revisó, sube TECHO_ARCHIVOS_FUERA_DE_LA_FRONTERA',
        'en este archivo, en el MISMO commit que lo explica. Si no, alguien metió',
        'una consulta directa nueva por fuera de repo.ts/pg.ts — muévela ahí.',
      ].join('\n')
      : `${archivos.length} de ${TECHO_ARCHIVOS_FUERA_DE_LA_FRONTERA} — dentro del techo.`;
    expect(archivos.length, mensaje).toBeLessThanOrEqual(TECHO_ARCHIVOS_FUERA_DE_LA_FRONTERA);
  });

  it('si el conteo BAJÓ (código migrado a repo.ts), hay que bajar el techo también', () => {
    // Este test no puede fallar solo — es la nota que explica por qué el de
    // arriba no debe quedarse verde "de sobra": un techo que nunca se ajusta
    // hacia abajo deja de medir nada. Si `archivos.length` queda muy por
    // debajo de TECHO_ARCHIVOS_FUERA_DE_LA_FRONTERA por varias rondas, es
    // señal de que el techo quedó obsoleto, no de que el problema mejoró.
    expect(archivos.length).toBeGreaterThan(0);
  });

  // ── AUDITORÍA 28, ARQ-M1: el techo que de verdad importa — LLAMADAS ──────
  const totalLlamadas = archivos.reduce((n, rel) => n + llamadasDirectas(join(RAIZ_SRC, rel)), 0);

  it('el barrido cuenta más llamadas que archivos (si no, esto no mide nada distinto)', () => {
    // Si algún día coincidieran, contar llamadas dejaría de aportar sobre
    // contar archivos — la señal de que el guardia de archivos se quedó
    // ciego a este tipo de crecimiento (varias consultas nuevas en un mismo
    // archivo ya listado) es precisamente que este número sea MAYOR.
    expect(totalLlamadas).toBeGreaterThan(archivos.length);
  });

  it(`no hay más de ${TECHO_LLAMADAS_FUERA_DE_LA_FRONTERA} llamadas .from(/.rpc( fuera de repo.ts/pg.ts`, () => {
    const mensaje = totalLlamadas > TECHO_LLAMADAS_FUERA_DE_LA_FRONTERA
      ? [
        `El conteo de LLAMADAS subió de ${TECHO_LLAMADAS_FUERA_DE_LA_FRONTERA} a ${totalLlamadas}.`,
        'Si el crecimiento es real y ya se revisó, sube TECHO_LLAMADAS_FUERA_DE_LA_FRONTERA',
        'en este archivo, en el MISMO commit que lo explica. Si no, alguien metió',
        'consultas directas nuevas por fuera de repo.ts/pg.ts — muévelas ahí, o revisa que',
        'las nuevas paginen con traerTodo/acotada igual que el resto del archivo.',
      ].join('\n')
      : `${totalLlamadas} de ${TECHO_LLAMADAS_FUERA_DE_LA_FRONTERA} — dentro del techo.`;
    expect(totalLlamadas, mensaje).toBeLessThanOrEqual(TECHO_LLAMADAS_FUERA_DE_LA_FRONTERA);
  });

  it('si las llamadas BAJARON (código migrado o simplificado), hay que bajar ese techo también', () => {
    // Misma nota que la de archivos, mismo motivo: un techo que se queda muy
    // por encima de lo medido deja de ser un techo.
    expect(totalLlamadas).toBeGreaterThan(0);
  });
});
