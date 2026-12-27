# Retención de datos personales — tabla dato → tabla → plazo → purga

**Cómo se construyó:** no es una promesa, es una lectura del código. Cada
fila del bloque "con purga real" viene de `mantenimiento_de_datos`
(`supabase/migrations/0335_db_retencion_r3_forward.sql`, la definición
vigente: la llamada a cada `purgar_*` va de la línea ~330 a la ~343) — si esa función cambia, esta tabla debe
cambiar con ella. Cada fila del bloque "sin purga" se verificó por su
ausencia: `grep` de la tabla contra el cuerpo de esa función. Regla del
repo (CLAUDE.md): un plazo que no ejecuta ningún código no se declara como
si lo hiciera — por eso hay dos bloques, no uno con una columna optimista.

## Con purga automática (verificada en `mantenimiento_de_datos`)

| Dato | Tabla | Plazo | Función de purga |
|---|---|---|---|
| Registro técnico de mensajes de WhatsApp ya procesados | `wa_mensaje_procesado` | 30 días | `purgar_wa_mensaje_procesado` |
| Peticiones a la API (idempotencia) | `api_idempotencia` | 7 días | `purgar_api_idempotencia` |
| Intake de correo ya procesado | `correo_procesado` | 90 días | `purgar_correo_procesado` |
| Historial de corridas de los agentes | `agente_corrida` | 180 días | `purgar_agente_corrida` |
| Estado de conversación de WhatsApp sin actividad | `wa_conversacion` | 180 días | `purgar_wa_conversacion` |
| Códigos de facturación que nunca encontraron su comprobante | `codigo_pendiente` | 180 días | `purgar_codigo_pendiente` |
| Prospecto: nombre, puesto, correo, teléfono | `prospecto_persona` (+ correos, piezas, dossiers, toques) | 365 días | `purgar_prospecto_persona` |
| Evento comercial del prospecto (anonimiza, no borra la fila) | `comercial_evento` | 365 días | `purgar_comercial_evento` |
| Eventos de WhatsApp pendientes de procesar | `wa_evento_pendiente` | 30 / 90 días (dos etapas) | `purgar_wa_evento_pendiente` |
| **Posición GPS de la unidad** (poller y pin del chofer) | `posicion` | 90 días | `purgar_posicion` |
| Resultado de las herramientas mutadoras de los agentes (liga de PDF, folio, cifras; solo filas terminadas) | `agente_mutacion_idempotencia` | 90 días (default técnico, piso 7; no es decisión legal) | `mantener_agente_idempotencia` (0909; cron `purgar`) — A37-S60-07 |
| **Cuerpo crudo del webhook del TMS** (nómina con nombres e importes tal como llegó, C11) | Storage `liquidaciones/<flota>/webhook-tms/…` | 90 días (piso 30); lo normalizado sigue en `liquidacion_externa` | `purgar_cuerpo_webhook_tms` (1020; cron `purgar`, encola en `storage_huerfano_candidato`) — re-auditoría N3 |
| Costo de LLM por llamada (se consolida antes) | `llm_costo` | 13 meses | `purgar_llm_costo` |
| Vistas y conversiones del sitio público (página, evento y fecha; ningún dato del visitante) | `sitio_evento` | 92 días (piso 35) | `purgar_sitio_evento` (1062; cron `purgar`) |
| Bitácora de auditoría | `bitacora_auditoria` | 365 días | `purgar_bitacora_auditoria` |
| Contacto de cobranza | `cobranza_contacto` | 180 días | `purgar_cobranza_contacto` |
| **Evento de Trust & Safety** (actor, detalle de lo detectado) | `evento_seguridad` | info 90 / media 180 / alta 365 días | `purgar_evento_seguridad` vía `mantener_ledgers` (0680; cron `purgar`) |
| Eventos de Stripe ya aplicados (payload) | `evento_stripe` | 400 días | `mantener_ledgers` (0680) |
| Bitácora de la conversación del Vigía (huella del destinatario) | `vigia_evento` | 365 días | `mantener_ledgers` (0680) |
| Historia de auditoría de documentos de Carta Porte (el documento caduca por `retener_hasta`) | `cp_documento_evento` | 730 días | `mantener_ledgers` (0680) |
| Intentos de entrega del buzón al contador | `buzon_entrega_evento` | 365 días | `mantener_ledgers` (0680) |
| Lotes de emisión de autofactura ya cerrados y cupos diarios (solo ids y montos) | `autofactura_lote`, `autofactura_cupo_dia` | 180 días | `purgar_autofactura` (0542; cron `purgar` desde la Ola 9) |
| **Evento de cámara/telemetría de la flota** (todos, no solo los graves) | `evento_seguridad_flota` | no graves 180 días / graves 365 días | `purgar_evento_seguridad_flota` (0288; vigente en `mantenimiento_de_datos`, 0335:341) |
| **Coordenadas del pin de asistencia** | `incidencia.lat`, `incidencia.lng` y `incidencia_evento.detalle` (llaves `lat`/`lng`) | 90 días desde que la incidencia se resuelve | `purgar_geolocalizacion_incidencia` (0289; vigente en `mantenimiento_de_datos`, 0335) |
| Salidas de WhatsApp ya enviadas o muertas | `wa_outbox` | 90 días (lo `pending`/`sending` nunca se toca) | `purgar_wa_outbox` (0288) |
| Archivo de Storage huérfano (sin gasto que lo respalde) | Storage (marcado en `storage_huerfano_candidato`) | 7 días desde que se marca | `limpiar_storage_huerfano` |
| Fotos de comprobantes que SÍ respaldan un gasto | Storage (bucket `comprobantes`) | **No se borran** — CFF art. 30 obliga a conservarlas ≥5 años; la cancelación ARCO las desliga del titular, no las elimina | El ejecutor ARCO (`ejecutar_arco_cancelacion`), no `mantenimiento_de_datos` |

> **Plazos de la Ola 9 (0680):** son defaults técnicos con piso de 30 días, no una decisión legal. Si el abogado fija otro plazo se cambia en `src/lib/likida/retencion_ledgers.ts` (`PLAZOS_LEDGERS`) y en la cabecera de la 0680 en el mismo cambio.

## Sin purga (hueco medido — dueño del código: `datos`, salvo donde se anota otro)

| Dato | Tabla / columna | Lo que el aviso dice hoy | Estado real | Hallazgo |
|---|---|---|---|---|
| Texto libre del reporte de un evento | `incidencia_evento.detalle` | — | Sin purga | LEG-6 (dueño: `datos`) |
| Registro de jornada laboral derivado del GPS | `jornada_dia`, `jornada_asiento`, `jornada_revision_historial` | Sin plazo declarado | Sin purga — **a propósito**: el plazo laboral lo fija el abogado (la 0680 NO la incluye para no decidir política desde una migración) | LEG-6 (dueño: `datos`) |
| Contacto de emergencia del operador (nombre, teléfono, parentesco de un familiar) | `contacto_emergencia` | Antes de esta auditoría: 0 menciones. El aviso integral ahora lo declara (LEG-8, cerrado en este ciclo) | Sin purga por antigüedad; la cancelación ARCO del operador SÍ lo borra (0356) | LEG-8 (texto, cerrado por `legal`) / purga pendiente (dueño: `datos`) |
| Parte de incidente hacia la bandeja de aprobación de Likida — incluye descripción cruda (con datos de salud) y teléfonos de contactos de emergencia | `cola_aprobacion` (tipo `parte_incidente`) | El aviso dice "se guarda para escalarlo a tu empresa" (categoría salud) | Sin purga (la única purga de `cola_aprobacion` es para piezas de tipo `correo_frio`/`correo_seguimiento`, 0258:188); no entra al alcance de la cancelación ARCO | LEG-5 — **NO CERRADO por `legal`**: el código vive en `src/lib/likida/agentes/direccion.ts` y `cola.ts`, fuera de los archivos asignados a este agente. Ver `CIERRE.md` para el diff propuesto (dueño: `agentes`) |
| Evidencia de entrega (`pod`): coordenadas, nota y `operador_id` | `pod` | Sin plazo declarado | La cancelación ARCO del operador anula coordenadas y nota (0902); sin purga por antigüedad — plazo pendiente del abogado | A37-L-04 |
| Correos congelados como firma en expedientes de jornada y revisión de liquidaciones | `jornada_dia.cerrado_por_email`, `jornada_asiento.{registrado,anulado}_por_email`, `jornada_politica.declarada_por_email`, `liquidacion.revisada_por_email` | La constancia ARCO de cuentas de oficina los declara retenidos | Se CONSERVAN a propósito (prueba de quién firmó); fundamento y plazo pendientes del abogado | A37-L-03 |
| Banco de tickets REALES de QA: fotos (con RFC, domicilio y a veces titular) y su ficha | Storage `qa-fotos` y `qa-evidencia` (privados; se crean en caliente desde `qa-storage.ts`, no por migración); tabla `qa_foto` | Sin plazo declarado | Sin purga ni ruta de baja: las fotos de terceros se conservan indefinidamente y no se purgan si una flota cancela. **Plazo y base legal: decisión del abogado/dueño** (o anonimizar al ingerir); el script de ingesta (`scripts/qa/ingesta-banco-tickets.ts`) las sube tal cual | A37-S04-03 (documentado aquí; plazo pendiente) |
| Fotos de personajes (choferes) y lugares del estudio de marketing | Storage `marketing_referencias` (privado); tabla `marketing_referencia` | Sin plazo declarado | Sin purga automática. Desde A37-S07-04: el formulario exige el consentimiento de la persona para un personaje y hay baja manual (`borrarReferencia`: objeto + fila, con rastro en bitácora). La tabla es de plataforma, sin tenant ni identificador del titular: un ARCO no se puede enlazar solo; se atiende buscando por nombre en `/admin/marketing` y usando «Borrar». **Plazo: decisión del abogado** | A37-S07-04 (baja y consentimiento hechos; plazo pendiente) |
| Mensajes de tickets de soporte | `ticket_mensaje` | — | Sin purga (0 filas en prod al medir, 28-ago-2026) | LEG-6 (dueño: `datos`) |

## Nota sobre `posicion` vs. la señal declarada del aviso

`posicion` sí purga a 90 días — eso lo verifica esta tabla y coincide con lo
que `avisoIntegral()` declara. El hallazgo LEG-1 (compuerta de aviso antes de
la PRIMERA escritura del poller de GPS/cámara) es otro tema: aquí se
documenta CUÁNTO tiempo se conserva un dato ya escrito, no si se debió
escribir sin aviso previo. LEG-1 es de `datos`, no de este documento.

## Cómo se mantiene esta tabla al día

Si `mantenimiento_de_datos` gana o pierde una llamada `purgar_*`, esta tabla
tiene que reflejarlo en el mismo cambio — igual que `docs/legal/PENDIENTES-ABOGADO.md` para lo contractual. No hay una prueba automática que
lo vigile todavía (candidato para quien posea `supabase/migrations/` y
`mantenimiento_de_datos`): comparar las llamadas `purgar_*` del cuerpo de la
función contra las filas de este archivo.
