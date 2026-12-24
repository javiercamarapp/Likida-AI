# Vigía de servicio al cliente (Agente 4)

Atiende por WhatsApp a los **clientes** de la flota (quien espera su carga): clasifica
lo que preguntan, contesta con datos reales del viaje, el gerente aprueba con un
toque, y lo molesto o sin respuesta escala por niveles. Migraciones `0400` y `0401` (base), `0481`-`0482` (costo de IA propio y
adjuntos), `0484` (grupos críticos, histórico exportado y alertas), `0647` (respuestas rápidas aprobadas), `0673`-`0674` (directores por nivel y copia por correo) y `0795`-`0799` (aviso proactivo de viaje, servicio al cliente, turnos, prioridad y «solo avisar»; ver «Aviso proactivo y alcance inicial»). Estado al 19-oct-2026:
construido y probado con dobles y, para 0795-0799, contra una base local de pruebas; **todas esas migraciones (0400, 0401, 0481-0484, 0647, 0673-0674, 0795-0799) ya están aplicadas en la base real** (verificado hoy contra `/api/health`, base en 0840; ver «Puesta en marcha» para encenderlo por flota).

Antes de este agente, un número que no era chofer, oficina ni proveedor recibía
«no te tengo registrado como operador». Esa regla **se conserva** para cualquier
número que la flota no haya autorizado.

## El camino de un mensaje

```
cliente ──► webhook (idempotencia por wamid, kill switch global, ventana 24 h)
        ──► processor: ¿chofer? ¿oficina? ¿proveedor? ── no ──► atenderMensajeCliente
                                                                │ no está autorizado → «no te tengo registrado» (como siempre)
                                                                ▼
   vigia_recibir_mensaje (RPC atómica: hilo + mensaje, dedupe por wamid, reloj del SLA)
        ──► spam / hilo en manos de una persona → solo se registra
        ──► clasificar (reglas → modelo barato `vigia_cliente`) → molestia → viaje del propio cliente
        ──► borrador con datos reales (o «lo consulto» + escalamiento)
        ──► política: ¿autoenviar o aprobar?
        ──► gerente: Enviar / No enviar / Yo me encargo (botones; plantilla fuera de 24 h)
        ──► enviarAlCliente (consentimiento, baja, 24 h → plantilla)
cron /api/cron/vigia (cada minuto): SLA → nivel 1 (responsable) → nivel 2 (dueño); cada 5 min además: atorados, ciclos muertos, retención
```

Código: `src/lib/likida/vigia/` (`servicio.ts` orquesta; `repo.ts` es el único acceso a datos).
Tablero: `/dashboard/agentes/vigia`. Cron: `/api/cron/vigia` (`* * * * *`).

## Número directo (1039)

`vigia_config.modo_aprobacion = 'directo'`, desde Configuración del agente. El cliente le escribe al número del agente, sin grupos:

- **Contesta solo** ubicación, ETA, documentos, saludo y datos de la unidad del viaje del propio cliente, cuando el dato está registrado,
  la clasificación es confiable y el texto salió de plantilla (`politica.ts`, `motivoParaDerivar`).
- **Todo lo demás lo deriva**: le pide que lo solicite en su grupo de servicio al cliente y avisa al coordinador (nivel 1) con lo que
  pidió. Quejas, cambios, cobros, fotos y audios entran aquí. Al cliente se le repite como mucho cada 10 minutos.
- El coordinador recibe el aviso ANTES de que se le conteste al cliente; si nadie lo recibió, el texto no dice que se avisó.
- Nace apagado y no cambia a ninguna flota. Mientras rige, `solo_avisar` no aplica. El contacto debe estar autorizado y con consentimiento.
- De Meta sigue haciendo falta el número en la API, el método de pago y las plantillas `vigia_respuesta_cliente_v1` y
  `vigia_escalamiento_v1`. No hacen falta grupos.

## Aviso proactivo y alcance inicial (0795-0799)

Estado del Vigía al 15-oct-2026. El alcance que pidió el cliente al inicio es **avisar y priorizar, no contestar**: el Vigía clasifica, calcula molestia y prioridad y
escala a gerentes y directores, pero no redacta respuestas al cliente (`solo_avisar`, abajo). Además arma por su cuenta el **aviso de viaje** (caja, placas,
unidad y operador) desde el programa de despacho, siempre por confirmación humana al inicio. Cómo funciona, cómo se enciende y qué hacer cuando falla:
[vigia-aviso-proactivo.md](vigia-aviso-proactivo.md). Apagado de emergencia y reversión: [vigia-aviso-rollback.md](vigia-aviso-rollback.md).

| Migración | Qué pone | Si falta en la base |
|---|---|---|
| `0795` | Programa de despacho: cargas, filas con su huella y historia de cambios por campo | Sin programa no hay aviso; la pantalla dice que la base no está lista |
| `0796` | Cajas, captura a mano por servicio (operador, licencia, teléfono, placas) y política de qué dato se le da al cliente | Los datos personales del operador quedan ocultos |
| `0797` | Configuración del aviso por flota (nace **apagada**) y bandeja de avisos con reclamo atómico de envío | No se arma ni se envía ningún aviso |
| `0798` | «Servicio al cliente» (a quién avisar de noche y en festivos), turnos de directores, festivos, prioridad, intención `datos_unidad` y `solo_avisar` | Se avisa al gerente y al director como antes; la prioridad es 0; **`solo_avisar` se comporta como falso** |
| `0799` | Estatus de importación por caja (patio, pendiente de cruce, en ruta; documentos listos o pendientes) | Sin estatus por caja |

- **`solo_avisar`** (`vigia_config.solo_avisar`, activo por omisión desde la 0798): ver «Grupos críticos, molestia y la alerta» más abajo. Quitar la 0798 devuelve el copiloto con aprobación.
- **Destinatario de servicio al cliente** (`vigia_servicio_cliente`): a quién se avisa cuando un cliente no es contestado o está molesto, por WhatsApp, correo o ambos. Una
  fila con `cliente_id` vacío vale para todos los clientes de la flota. Único por flota y teléfono y por flota y correo (sin importar mayúsculas), tope de 10 por flota. Altas,
  correcciones y bajas atómicas; las edita solo la dueña. Sin lista, se avisa al gerente o al director como hoy.
- **N, el plazo de aviso.** El «5 minutos» que se oye en las llamadas es un ejemplo hablado, no una regla: el plazo lo fija cada flota (`sla_respuesta_min` 5-1440 y, para clientes
  críticos, `sla_critico_min` 2-1440; rige el menor), 10 minutos para el crítico por omisión. La horquilla, la prueba que la ata a la pantalla y a la base, y lo que sigue abierto
  con el cliente (¿5 o 10?, ¿cobertura 24/7?) están en «Grupos críticos, molestia y la alerta de 10 minutos».
- **Turnos** (`vigia_director.turno`): cuándo recibe la alerta cada persona de la lista de directores: `siempre` (por omisión, como antes), `noche` o `festivos_y_fin_de_semana`.
  El calendario de festivos es por flota (`vigia_festivo`, uno por fecha). Hoy el turno se escribe con UPDATE directo del servicio: no hay pantalla.
- **Prioridad** (`vigia_conversacion.prioridad`, `vigia_mensaje.prioridad`): 0 normal, 1 alta, 2 urgente.
- **Lo que sigue abierto** (bloqueos externos, no se resuelven en el código): el archivo real con los colores del programa, el acceso de lectura a los Drive de las terminales,
  la política real sobre datos del operador y el aviso de privacidad para clientes finales, la aprobación de las plantillas en Meta, el formato del control de unidad de la
  plataforma de seguimiento y la API de grupos de Meta.

## Qué garantiza (y dónde está probado)

| Garantía | Dónde |
|---|---|
| Solo contesta a contactos autorizados con constancia de consentimiento; un número activo = una flota | `0400` (índice único parcial, CHECK) · `supabase/tests/0400_vigia_cliente.sql` |
| El tenant y el cliente salen del contacto autorizado, nunca del texto; folio de otro cliente → «no encuentro ese folio», sin confirmar ni negar | `estatus_viaje.test.ts`, `servicio.test.ts` (AISLAMIENTO), `repo.test.ts` |
| Toda consulta lleva `tenant_id`; las dos que cruzan flotas (número del webhook, barrido del cron) están rotuladas | `repo.test.ts` (cliente grabador) |
| Cada cifra de una respuesta sale de un dato; sin dato → «lo consulto» y escala | `redactor.test.ts`, `servicio.test.ts` |
| Prompt injection: el modelo ni ve el texto con intento de manipulación, emite solo un enum, nunca se autoenvía, queda en bitácora | `entrada.test.ts`, `clasificador.test.ts`, `servicio.test.ts` |
| Duplicados y carreras: un wamid = un mensaje; una respuesta del agente por entrante; un envío por aprobación | `supabase/tests/0400_vigia_concurrencia.sh`, `servicio.test.ts` |
| Fuera de 24 h solo plantilla del catálogo; sin consentimiento o con BAJA no se envía | `enviar.test.ts` |
| Escalera por niveles con sello anti-repetición (`vigia_evento.clave`) | `escalamiento.test.ts`, `servicio.test.ts` (barrido) |
| Lista de directores sin repetidos y con tope; un correo de respaldo por aviso y persona (reclamo con arriendo), sin duplicar con la cola de Meta | `supabase/tests/0673_vigia_directores_correo.sql`, `0674_vigia_correo_concurrencia.sh`, bloque 325 · `respaldo_correo.test.ts`, `respaldo_correo.e2e.test.ts` |
| La cola del barrido no se tapa: lo que llegó al nivel 2 no entra, se ordena por próximo vencimiento y una flota con plazo largo no tapa a otra con plazo corto; los ciclos muertos (7 días) se cierran | `cola_barrido.test.ts`, `repo.test.ts` |
| Una respuesta rápida solo reemplaza al «no entendí», nunca se autoenvía y no se pule con modelo; una por pregunta y flota, tope de 200 | `respuestas_rapidas.test.ts`, `ciclo_completo.e2e.test.ts` · `supabase/tests/0647_vigia_respuesta_rapida.sql` |
| Retención y ARCO (supresión) | `0400` (`vigia_purgar`, `vigia_suprimir_contacto`) · SQL test · `repo.test.ts` |

## Puesta en marcha para una flota

1. Aplicar `0400`, `0401`, `0481`, `0482`, `0484` y `0647` —y `0673`/`0674` si se quiere la lista de directores y el respaldo por correo— (la compuerta de despliegue exige migraciones antes de `[deploy]`; sin la 0484 no hay grupos, histórico ni plazo crítico, y sin la 0647 no hay respuestas rápidas: el Vigía contesta como siempre). Ya aplicadas en la base real (19-oct-2026); este paso queda para quien levante una base nueva desde cero.
2. Plantillas de Meta: aprobar `vigia_respuesta_cliente_v1`, `vigia_aprobacion_v1` y
   `vigia_escalamiento_v1` (texto exacto en `docs/operacion/plantillas-meta.md`). Sin ellas
   todo funciona **dentro** de la ventana de 24 h; fuera, el envío se rechaza y queda como fallido.
3. Dueño de la flota, en `/dashboard/agentes/vigia`:
   - dar de alta a los clientes en «Clientes autorizados» (WhatsApp + casilla de consentimiento);
   - «Configuración y SLA»: SLA de respuesta, tiempo para avisar al dueño, retención, liga de su
     aviso de privacidad, y **encender** el Vigía (apagado por omisión: sin fila o apagado = silencio).
4. Registrar el teléfono del gerente (`app_user.telefono`) o asignar un responsable por cliente.
5. Dejar el modo en **Siempre aprobar** hasta tener evidencia; después, si se quiere, pasar a
   «Autoenviar solo preguntas de bajo riesgo ya validadas» (cada tipo de pregunta se gana tras N
   aprobaciones sin editar).

## Lo que el Vigía le dice al cliente (y de dónde sale)

- **Hora de llegada**: sale de la cita o la ETA que el Conductor guarda en el viaje (la cita manda sobre la ETA; `desde_conductor.ts`).
  Dice que es la cita capturada, **no GPS**. Sin cita ni ETA contesta «lo consulto» y **escala al gerente**: no inventa una hora.
- **Dónde va**: el último hito que el operador reportó, con su hora, y si sigue en el andén; es la hora del mensaje del chofer, no
  telemetría, y el texto lo dice. Si la flota tiene posición en `posicion` agrega el último punto con su antigüedad; si no, dice que no la tiene.
- **Documentos**: hoy solo el POD es comprobable; los demás no se inventan.
- **POD adjunto (0482)**: si el POD existe, la respuesta lo lleva, con tres reglas: nunca sin aprobación del gerente (el borrador con
  adjunto es de riesgo medio y muestra «adjuntará: POD»); solo dentro de la ventana de 24 h (si el texto salió como plantilla el archivo no
  sale, queda un evento `adjunto_pendiente` a la vista del gerente); y solo el POD de un viaje de ESE cliente (URL firmada de 10 min). Si el archivo ya no existe o
  Meta lo rechaza queda `adjunto_fallo` y el texto sale igual; el doble toque manda un solo texto y un solo documento.

## Grupos críticos, molestia y la alerta de 10 minutos (0484)

- Cada cliente puede tener **grupos** (`vigia_grupo`) y marcar algunos como **críticos**. Un cliente con algún grupo crítico se atiende con el
  plazo corto `sla_critico_min` (10 por omisión; se aplica el **menor** entre este y `sla_respuesta_min`).
- **Rango real de los plazos** (lo que la base y la pantalla aceptan): `sla_critico_min` **2–1440** min (CHECK de la 0484) y `sla_respuesta_min`
  **5–1440** min (CHECK de la 0400); el default de ambos al encender el agente es 10 para el crítico y 30 para el general. Los «5 minutos» y
  «10 minutos» que se oyen en las llamadas son **ejemplos hablados**, no reglas: el plazo y el horario de cobertura (¿24/7?) los fija cada flota
  y siguen abiertos con el cliente. La prueba `limites_sla.test.ts` mantiene alineados esta tabla, la pantalla y los CHECK.
- **Solo avisar (0798, `vigia_config.solo_avisar`, activo por omisión)**: alcance inicial pedido por el cliente, «avisar, no contestar». Con
  `solo_avisar` el Vigía guarda y clasifica cada mensaje, calcula molestia y prioridad y escala a gerentes y directores (aviso al cumplirse el plazo
  que la flota haya fijado, «pide humano», folio ajeno, molestia), pero **no redacta borradores por aprobar ni manda nada al cliente**
  (tampoco en el modo de autoenvío). Desactivarlo (`solo_avisar = false`) devuelve el copiloto con aprobación, las respuestas rápidas y el
  autoenvío, que siguen en el código en stand-by. Una base sin la 0798 no trae la columna y se comporta como `solo_avisar = false` (idéntico a antes).
- **Molestia**: `molestia_aviso_nivel` (2 o 3, por omisión 2) decide desde qué nivel de molestia se avisa al gerente responsable; el nivel 3 siempre sube
  también al dueño. Una queja nunca se autoenvía y «Yo me encargo» detiene al agente en ese hilo.
- **Lo que NO hace**: leer un grupo de WhatsApp **en vivo**. Eso depende de la API de grupos de Meta (elegibilidad y alta del WABA) y no está simulado:
  la API de Business no lee los grupos de un WhatsApp común. Hoy el grupo se alimenta del **histórico exportado**; el camino en vivo exige que los
  grupos críticos migren a un número Business. Verificar la API de grupos de Meta antes de prometer grupos en vivo.
- **Hoy no se promete** lectura de grupos. Las opciones, los costos, lo no verificado y las preguntas pendientes están en [vigia-grupos-decision.md](vigia-grupos-decision.md).
- **Copiloto**: el agente solo sugiere; un humano aprueba y envía. Ningún flujo depende de leer grupos.

## Histórico exportado → preguntas frecuentes y tendencias (0484)

Pantalla `/dashboard/agentes/vigia/historial`. Se sube el `.txt` de «Exportar chat» de WhatsApp o el `.zip` que lo trae (iOS y Android, varios
formatos de fecha; máx. 50,000 mensajes por importación y 1,500 caracteres por mensaje).

- **Privacidad** (datos de clientes finales): el autor nunca se guarda en claro, solo un hash corto con sal de la flota; los teléfonos y correos
  escritos dentro del texto se tapan antes de guardar; las líneas de sistema y lo multimedia omitido se descartan y el reporte lo cuenta.
  Se purga con la misma retención del Vigía (`vigia_historial_purgar`). La misma exportación (huella sha256) no entra dos veces al mismo grupo.
- **Qué calcula** (determinista, sin modelo): temas (ubicación, hora de llegada, documentos, factura/POD, citas y andén, tarifas, quejas, pide hablar
  con alguien y «otros»), preguntas frecuentes con lo que el **equipo** contestó de verdad, tendencia semanal por tema contra las 4 semanas previas y
  tiempos de respuesta contra el umbral. Lo que ninguna regla reconoce es «otros»; no se inventa un tema.
- Las respuestas típicas no se publican solas: el gerente las **aprueba** y pasan a ser respuestas rápidas (siguiente sección). El reporte baja a Excel/PDF.

## Lo que NO existe todavía (dicho sin adornos)

- **Coexistencia de WhatsApp** (que los chats de servicio que la flota ya tiene en su número lleguen
  a Likida): no hay código; depende de Meta y del número real de la flota.
- **Otros documentos** además del POD (factura, carta porte): el Vigía dice el estado y avisa al gerente; no los adjunta.
- **Correo funcionando en producción**: el respaldo por correo está construido y probado con dobles (sección siguiente), pero Resend necesita la llave y el dominio verificado; sin eso queda registrado «no se pudo mandar por correo: falta configuración».
- **Aviso de privacidad para clientes finales**: el texto legal no existe en Likida (el aviso integral
  cubre choferes). La liga configurable y la primera respuesta (que explica el asistente, la liga y la
  baja con BAJA) están listas; el documento lo redacta legal. **Antes de cualquier uso con clientes finales.**
- **Solicitud ARCO de un cliente por WhatsApp**: `PRIVACIDAD` registra la solicitud a nombre de su
  flota; la supresión de sus chats la ejecuta el dueño desde su fila en el tablero.

## A quién se avisa (lista de directores) y el respaldo por correo (0673, 0674)

Hasta la ronda 14 el escalamiento avisaba a **un solo teléfono** por nivel y, si el WhatsApp no salía (plantilla sin aprobar, ventana de 24 h
cerrada, rechazo de Meta), el aviso **no llegaba a nadie**. Ahora:

- **Lista por nivel** (`vigia_director`): nivel 1 = gerente de servicio, nivel 2 = director o dueño; hasta 10 personas por nivel y flota, cada una
  con WhatsApp, correo o ambos (el mismo teléfono o correo no se repite dentro de un nivel). La edita **solo el dueño** (`flota_admin`) en
  `/dashboard/agentes/vigia`, bloque «A quién avisa el Vigía»; el resto de los roles la ve sin teléfonos completos ni correos. El nivel 1 también
  avisa al responsable asignado al cliente (si lo hay). **Sin lista, todo funciona como antes** (responsable del cliente o jefe de la flota para el
  nivel 1, dueño para el 2).
- **Respaldo por correo** (`vigia_config.respaldo_correo`, **apagado por omisión**, casilla en «Configuración y SLA»): si el aviso de WhatsApp a una
  persona no salió y tiene correo, se le manda el mismo aviso por correo (Resend, `lib/correo/enviar.ts`; sin teléfonos ni texto del cliente, con la
  liga al tablero). Una persona con solo correo se avisa por correo. Si el WhatsApp falló pero **quedó en la cola de reintento de Meta** (429, bloqueo
  temporal), NO se manda el correo: saldría doble. Con el respaldo apagado una persona con solo correo queda como «fallo de envío» en la bitácora.
- **Un correo por aviso y persona** (`vigia_aviso_correo`): el envío se **reclama antes de salir** (insertar la llave `<aviso>:<huella del correo>` es
  reclamarla, con arriendo de 5 min, el mismo patrón que «Mis reglas», 0660); la misma llave viaja a Resend como `Idempotency-Key`. Dos corridas del
  cron no mandan dos correos. Si la corrida murió entre reclamar y cerrar, el cron (en la pasada de mantenimiento, cada 5 min) retoma el arriendo
  vencido y manda una vez; lo que lleva más de 6 h sin cerrar se abandona como `red`.
- **Nada falla en silencio**: sin `RESEND_API_KEY` o sin `RESEND_EMAIL_DOMAIN` el resultado es «No se pudo mandar por correo: falta configuración»; queda
  en `vigia_aviso_correo`, en la bitácora (`correo_fallo`) y en el bloque «Avisos por correo (respaldo)» del tablero. Los estados finales
  (`sin_configurar`, `rechazado`, `red`) **no se reintentan solos**: un aviso viejo mandado horas después, cuando por fin haya llave, sería ruido.
- Base sin las migraciones: el Vigía usa el destino único de siempre, el tablero no muestra esos dos bloques y guardar el interruptor del respaldo
  avisa que necesita la 0673.

**Para encenderlo en una flota** (pendiente externo): verificar el dominio de envío en Resend (SPF/DKIM), poner `RESEND_API_KEY` y `RESEND_EMAIL_DOMAIN`
en Vercel, aplicar `0673` y `0674` (con respaldo y rollback), cargar la lista de directores y marcar «Respaldo por correo».

## Respuestas rápidas aprobadas (0647)

El reporte del histórico (`/dashboard/agentes/vigia/historial`) calcula las preguntas frecuentes y lo que el equipo suele contestar.
Desde ahí, el dueño o el encargado **aprueba** (y puede corregir) la respuesta de una pregunta: queda guardada con la pregunta que
la originó. Cuándo se usa:

- Solo cuando el cliente escribe algo que el Vigía **no entendió** («otro») y se parece a una pregunta aprobada (mismas palabras
  con contenido que las FAQs, parecido ≥ 0.5, al menos dos palabras). Una pregunta de dato del viaje (ubicación, hora, documentos,
  factura) se contesta SIEMPRE con el dato real de ese viaje; una queja o «quiero hablar con alguien» las atiende una persona.
- El borrador sale con ese texto, riesgo medio, **siempre al gerente** (lo no entendido nunca se autoenvía, ni en modo
  «autoenviar bajo riesgo»), con la advertencia «es una respuesta rápida que tú aprobaste: revisa que conteste lo que preguntó el
  cliente». El pulido con modelo no la toca.
- Cada uso se cuenta (`vigia_respuesta_rapida_usar`, atómico) y se ve en la pantalla; una respuesta se retira sin borrarla.
- Tope: 200 aprobadas por flota. Sin la 0647 en la base no hay respuestas rápidas y el Vigía contesta como siempre.

## Reporte de preguntas frecuentes y tendencias en Excel o PDF

`GET /api/export/vigia-faqs?[grupo=<uuid>]&formato=xlsx|pdf` (botones en la pantalla del histórico). Mismas cifras que la pantalla:
preguntas frecuentes con la respuesta del equipo, temas por semana con su cambio contra las 4 semanas previas y tiempos de
respuesta contra el umbral. Puertas: área `operacion` + `puedeExportar`, rate limit por IP y por flota, grupo buscado con la flota
de la sesión (otro grupo = 404), sin las tablas de la 0484 = 409.

## Cuándo llega la alerta de «más de 10 minutos»

El plazo de un cliente con grupo crítico es de 10 min por omisión (`sla_critico_min`, rango 2–1440; el 10 es un ejemplo, ver «Grupos críticos»). El cron del Vigía pasa **cada minuto**
(decisión de la ronda 08: con `*/5` la alerta salía entre el minuto 10 y el 15; ahora sale entre el 10 y el 11). Un webhook no
puede sustituir al cron: la alerta nace de que NO llegó nada, así que alguien tiene que mirar el reloj. La pasada de cada
minuto es una lectura acotada (≤100 hilos, sin modelo) que casi siempre vuelve vacía; atorados, ciclos muertos y retención
corren solo en los minutos múltiplo de 5. Cuesta ~1,440 invocaciones diarias de una función de segundos: si en producción
se prefiere abaratar, volver a `*/5` en `vercel.json` y `CADENCIA_MS.vigia` (el plazo efectivo sube hasta 5 min).

## Variables de entorno

| Variable | Efecto |
|---|---|
| `LIKIDA_MODEL_VIGIA_CLIENTE` | Cambia el modelo del rol (default `google/gemini-3.5-flash-lite`). |
| `LIKIDA_VIGIA_MODELO=no` | Apaga el clasificador por modelo: quedan solo las reglas. |
| `RESEND_API_KEY` + `RESEND_EMAIL_DOMAIN` | Sin ambas, el respaldo por correo registra «falta configuración» y no manda nada (ver arriba). |
| `LIKIDA_VIGIA_PULIR=si` | Enciende el pulido de redacción (apagado por omisión); su salida pasa por la guardia de cifras/ligas y se tira si falla. |

## Operación

- Si el cron `vigia` envejece, `/api/health` lo declara; `salud.ts` espera un latido cada minuto.
- Un mensaje «aprobado» que no llegó a «enviado» en 5 minutos se marca fallido **sin reenviar**
  (podría haber salido): se revisa a mano en el tablero.
- Costo de IA: una clasificación por modelo solo ocurre cuando las reglas no reconocen el mensaje;
  se carga al presupuesto de IA de la flota (fase `chat` del ledger).
