# Desglose de liquidación por correo: operación y rollback

Documento neutro: describe el mecanismo, no a ninguna flota concreta. Los nombres, importes y direcciones de ejemplo son
inventados. Para el contrato de la API de recepción de la liquidación anterior, ver `liquidacion-externa.md`.

## 1. Qué es

El sistema de transporte de la flota calcula la liquidación de cada bitácora. Likida **no la recalcula**: la recibe (por
lectura periódica o por el plan B), arma un Excel **con valores, sin fórmulas**, con el formato que la flota ya usa
(encabezado de operador, unidad, bitácora y periodo; bloque «Percepción» a la izquierda y «Deducción» a la derecha; total
por bloque y neto), y lo **entrega por correo**. El correo es sobrio: sin logotipo, sin pie de Likida y sin importes en
el asunto ni en el cuerpo. El detalle va solo en el archivo adjunto.
Likida no edita los importes de un desglose recibido: el agente solo envía el desglose y no procesa bonos ni condiciones.

Se envía **un correo por destinatario**, nunca uno solo con copias. Así el rebote o la queja de uno no oculta lo de los
demás y cada envío tiene su propio estado. Excepción: desde el 28-nov-2026 el rol `rh` sale en **un correo por corrida**
(ver 7.1, «Lote a RH»).

| Rol | Quién es | De dónde sale |
|---|---|---|
| `operador` | Quien trabajó la bitácora | `operador.correo` |
| `coordinador` | Coordinador de operaciones del operador | `liquidacion_coordinador.correo`, vía `operador.coordinador_id` |
| `rh` | Recursos humanos (hasta 3 correos fijos) | `liquidacion_correo_config.rh_correos` |
| `archivo` | Buzón de «Enviados» que sirve de archivo | `liquidacion_correo_config.archivo_correo` |

Si dos roles resuelven al mismo correo se envía una sola vez, con el rol más específico
(operador, coordinador, rh, archivo). Un operador sin correo (o con el correo rebotado) **no recibe**, pero coordinador,
RH y archivo sí; la excepción `operador_sin_correo` lo deja a la vista.

## 2. Flujo

```
Origen (API del sistema de transporte)  ─┐
Plan B: POST /api/v1/liquidaciones-externas/desgloses ─┤
Plan B: importador de CSV/Excel         ─┘
        │  validar (contrato DesgloseBitacora v1) → idempotencia por bitácora → resolver operador
        │  → reglas (renombres, renglón de viaje, conceptos prohibidos) → guardas previas al envío
        │  → Excel (Storage) → filas de entrega por destinatario
        ▼
liquidacion_entrega_correo  ──cron cada 5 min──▶  Resend  ──webhook──▶  entregada / rebotada / queja
```

- **Lectura periódica (pull):** el cron existente `/api/cron/liquidaciones-externas` (cada 5 minutos) lee del origen con
  un cursor propio (`liquidacion_pull_estado`) y una ventana de traslape de 24 horas, porque la póliza puede llegar tarde.
  Procesa a lo más 100 bitácoras nuevas por pasada. Si el origen falla, el cursor no avanza y la siguiente corrida
  reintenta. Likida es solo consumidor: no guarda credenciales del origen en este módulo.
- **Sin póliza:** la bitácora no se envía. Abre la excepción `sin_poliza`, que se resuelve sola cuando una lectura
  posterior ya trae la póliza.
- **Idempotencia:** misma clave de bitácora y mismo contenido no inserta ni reenvía nada.
- **Entrega:** el cron reclama las filas listas con `reclamar_entregas_correo` (reclamo atómico con arrendamiento; dos
  trabajadores nunca toman la misma fila). Envía con Resend usando una llave de idempotencia por entrega.
- **Confirmación:** el webhook `/api/correo/eventos` registra entregado, rebotado o queja sobre la fila de entrega.
  Un rebote de nómina **no** entra a la lista de supresión global de campañas.

## 3. Estados

Entrega por destinatario (`liquidacion_entrega_correo.estado`):

| Estado | Significa |
|---|---|
| `pendiente` | En cola; sale cuando vence `proximo_intento_en` (y dentro de la ventana de envío si hay una). |
| `enviando` | Reclamada por un trabajador; si el arrendamiento vence sin terminar, vuelve a reclamarse. |
| `enviada` | Resend aceptó el correo. Todavía no hay confirmación de buzón. |
| `entregada` | El webhook confirmó la entrega al buzón. |
| `rebotada` | La dirección no existe o el buzón no lo acepta. Marca `operador.correo_rebotado_en` si era el operador. |
| `queja` | El destinatario lo marcó como no deseado. |
| `fallida` | Se agotaron los intentos o el proveedor lo rechazó sin remedio. Queda **visible** con su motivo en lenguaje llano. |
| `omitida` | No se envía (por ejemplo, destinatario sin correo válido). |

La liquidación en sí (`liquidacion_externa.estado`) reutiliza los estados existentes sin añadir otros: `pendiente`
(recibida, sin enviar), `enviada` (el correo al operador fue aceptado) y `fallida` (agotó reintentos). Los estados
`en_cola` y `acusada` pertenecen al canal anterior y no se usan en el canal correo.

Reintentos: espera de 2, 4, 8 y 16 minutos entre intentos y un máximo de 5 intentos por entrega. Un fallo transitorio
(red, 429, 5xx) reintenta solo; un rechazo por correo inválido no reintenta y pide corregir la dirección.

## 4. Tablas

| Tabla | Para qué |
|---|---|
| `operador` (columnas `correo`, `correo_rebotado_en`, `coordinador_id`) | Contacto del operador. Se vacían al anonimizar (ARCO) por el disparador `operador_anonimiza_correo`. |
| `liquidacion_coordinador` | Coordinadores a quienes se copia el desglose. Un correo por flota. |
| `liquidacion_correo_config` | Una fila por flota: canal, remitente, destinatarios fijos, reglas. Sin fila equivale al canal anterior. |
| `liquidacion_desglose` | Encabezado de la bitácora (bitácora, terminal, póliza, unidad, tipo de operador, días, motivo de retención). |
| `liquidacion_excepcion` | Lo que requiere atención humana. Una abierta por flota, clave y tipo. Sin importes ni nombres en el detalle. |
| `liquidacion_pull_estado` | Cursor y contadores de la última lectura periódica, una fila por flota. |
| `liquidacion_entrega_correo` | La cola: una fila por (liquidación, generación, rol, correo). La unicidad es la idempotencia. |

Todas son de lectura para quien ve finanzas de la flota y de escritura solo para `service_role`. Todo el acceso a datos
nuevo vive en un solo módulo (`liquidacion_externa/repo_correo.ts`); la prueba de frontera de datos congela el número de
archivos y de llamadas directas a Supabase fuera de la frontera, y sus techos se suben en el mismo commit que añade
acceso, con explicación (hoy 326 archivos y 2 448 llamadas).

## 5. Configuración por flota

Pantalla: Agentes, Liquidación, Configuración (solo la persona que administra la flota). **Nace apagada**: guardar la
configuración no envía nada hasta que se enciende `activa`. Para una flota nueva sigue el procedimiento de arranque de la 5.5.

| Campo | Efecto | Defecto |
|---|---|---|
| `canal` | `whatsapp`, `correo` o `ambos` | `whatsapp` |
| `activa` | Interruptor del canal correo. **Nace apagado y el perfil `cinco_agentes` lo deja apagado** (el script `aplicar-cinco-agentes.sh` pone `activa = false`, también al reaplicarlo). Bajo ese perfil, guardar con `activa = true` y sin fecha de corte se **rechaza** (las flotas sin perfil, que ya estaban activas, no cambian) | `false` |
| `no_enviar_antes_de` (0940) | **Fecha de corte del arranque** (AAAA-MM-DD, `NULL` = sin corte): un desglose cuyo periodo termina **antes** de esa fecha se guarda con sus entregas en `omitida` y no sale ningún correo (ver 5.5) | sin corte |
| `remitente_nombre`, `responder_a` | Nombre del remitente y dirección de respuesta; sin marca de Likida | vacío |
| `remitente_correo` (0933) | Correo emisor de la empresa. Es la dirección de respuesta **por omisión** cuando `responder_a` está vacío (fail-cerrado: sin ninguno de los dos no sale nada y la fila espera) y el punto de extensión del transporte propio (ver 5.1) | vacío |
| `revisores`, `primer_mes_hasta` (0933) | **Modo primer mes**: hasta 5 revisores (uno por departamento: nómina, RH…) que reciben cada desglose enviado o retenido hasta la fecha indicada (inclusive, hora de México); después se apaga solo (ver 5.2) | apagado |
| `rh_correos` | Hasta 3 destinatarios fijos de recursos humanos | vacío |
| `archivo_correo` | Buzón de archivo que recibe copia de todo lo enviado | vacío |
| `envia_coordinador`, `envia_rh` | Si se escribe a esos roles | sí |
| `etiqueta_viaje`, `agrupar_viaje`, `conceptos_viaje` | Colapsa los conceptos indicados en un solo renglón «de viaje» | no agrupa |
| `renombres` | Cambia el nombre de un concepto al mostrarlo | ninguno |
| `conceptos_prohibidos` | Un desglose que los contenga se **retiene** y no se envía | ninguno |
| `tipos_que_reciben` | Tipos de operador que reciben desglose | foráneo y local |
| `neto_negativo` | `retener` (no enviar y avisar) o `enviar` | `retener` |
| `enviar_desde_hora` | Hora local (0 a 23) desde la que se puede enviar; antes de ella la fila se libera sin gastar intento | sin ventana |

Con `canal = 'correo'` el camino anterior no corre para esa flota (el gate por canal lo impide); con `ambos` corren los
dos; con `whatsapp` todo sigue como antes. El interruptor global del agente (`agente:liquidacion`) apaga el cron entero.

### 5.1 Correo emisor y transporte propio del cliente (punto de extensión, NO construido)

Hoy todos los correos salen por Resend, desde `avisos@<dominio de Likida>` con el nombre configurable, y las respuestas llegan a
`responder_a` o, si falta, a `remitente_correo`. El cliente quiere además que los envíos queden en la carpeta «Enviados» de su
buzón: eso exige mandar **desde** su Microsoft 365 (Graph o SMTP), que depende de la autorización de su área de TI y no se
construyó. El punto de extensión es `EnvioCorreoPuerto` (`src/lib/likida/liquidacion_externa/entrega_correo.ts`,
`dependenciasEntregaCorreo().enviar`): un transporte nuevo es una función con esa firma que devuelva el mismo `ResultadoEnvio`; la
cola, el lease, la idempotencia (`Idempotency-Key` por liquidación, generación y rol), los reintentos y la ventana de hora no
cambian. `remitente_correo` es la identidad desde la que ese transporte enviaría.

### 5.2 Modo primer mes (revisores por departamento)

Durante el primer mes cada desglose que llega (por la API, el archivo o la lectura del origen) se copia por correo al revisor de
cada departamento, con el mismo Excel:

- desglose que **se envía**: copia con asunto «[Revisión] Desglose de pago…» y el departamento del revisor;
- desglose **retenido**: ningún correo al operador, coordinador, RH ni archivo, pero el revisor recibe «[Revisión] RETENIDO…» con el
  motivo (sin importes) para que alguien lo libere o lo corrija en el origen;
- una corrección `-R<n>` es otra recepción y también se copia;
- un buzón que ya recibe el desglose por otro rol no recibe además la copia; un rebote del revisor no abre excepciones del operador;
- fuera de alcance de esta versión: la **liberación** manual de un retenido y el **reenvío** manual no vuelven a copiar al revisor
  (ya recibió el aviso de retenido con el Excel).

Se configura en Agentes, Liquidación, Configuración, sección «Primer mes». Aplica la migración 0933; sin ella la pantalla lo dice y
no ofrece el modo.

## 5.3 Operadores sin WhatsApp

Con `canal = 'correo'` (o con el perfil `cinco_agentes`, que siempre es correo: el mismo criterio de canal que la entrega) un operador se puede dar de alta (una por una, por la carga masiva de Operadores o por `POST /v1/operadores`)
solo con **número de empleado y correo**. Se guarda con un marcador interno en `operador.telefono` (migración 0932: sin dígitos, no
marcable, fuera de los índices únicos de teléfono) que nunca se muestra; con cualquier otro canal el teléfono sigue siendo
obligatorio. El número de empleado es único entre los operadores sin teléfono de una flota, y un correo no puede repetirse entre
operadores.

## 5.4 Cargas por archivo en el panel

En el panel de desgloses (canal correo) el dueño puede subir: (1) el export de bitácoras (CSV o Excel, una fila por concepto; con
`numero_liquidacion` las bitácoras de una misma liquidación —misma unidad— salen como un solo desglose; `numero_pago` va al
encabezado), por el mismo camino que el POST; y (2) los correos de operadores y coordinadores
(`numero_empleado;correo;coordinador_nombre;coordinador_correo`; nunca crea operadores). Repetir un archivo es seguro. **Sin póliza no se
envía**: la bitácora sin póliza no se guarda, abre la excepción «sin póliza» y entra normal cuando llega con póliza (por la API, el
archivo o el pull).

## 5.5 Arranque seguro: fecha de corte, vista previa y confirmación (migración 0940)

El TMS devuelve histórico: sin freno, el primer barrido mandaría a los operadores los desgloses de meses atrás. Tres topes:

- **Fecha de corte** (`no_enviar_antes_de`, campo en Configuración). Un desglose cuyo periodo termina antes de ella (o que el origen ya
  marca como enviado) **se guarda, pero sus entregas nacen `omitida`** en la misma transacción (`recibir_desglose_atomico` redefinida en la
  0940): no hay instante en que el cron pueda reclamarlas. Cargar 50 desgloses anteriores al corte produce 0 correos.
- **Vista previa con confirmación.** La subida del export en el panel tiene dos pasos: la **vista previa** cuenta «N desgloses / M correos»
  sin escribir nada, y la subida real exige **escribir M** para confirmar. La confirmación repite la cuenta; si no coincide con lo escrito (por ejemplo, si el archivo es otro), no se sube nada. Con 0 correos no se pide confirmación.
- **La corrección reemplaza a la original.** Al guardar una corrección `-R<n>` se **omiten** las entregas aún `pendiente`/`enviando` de la
  original y de las correcciones anteriores (el operador recibe un solo correo) y se cierran sus excepciones de retención; reintentar la
  misma corrección repite la omisión sin duplicar.

**Procedimiento de arranque de una flota** (en este orden; el envío sigue apagado hasta el paso 6):

1. Aplicar la migración **0940** (con respaldo; aditiva e idempotente; la reversa viene en su cabecera). Sin ella la pantalla dice que
   falta y no deja guardar fecha de corte.
2. Cargar los **contactos** de operadores y coordinadores (`POST /v1/liquidaciones-externas/contactos` o el archivo de correos del panel).
   Activar por correo sin ningún operador con correo se rechaza.
3. En Configuración, poner la **fecha de corte** (primer periodo que sí debe enviarse) y guardar, con `activa` todavía apagado.
4. **Subir** el export de bitácoras desde el panel con la **vista previa**: revisar N y M (lo anterior al corte debe aparecer omitido).
5. **Confirmar** la subida escribiendo M.
6. **Activar** el envío en Configuración. Bajo `cinco_agentes` solo se deja activar si ya hay fecha de corte.

Si algo sale mal después del paso 6: `activa = false` (rollback 1 de la sección 10).

## 5.6 Quién ve qué en «Necesitan atención» (rol `nomina`)

El rol `nomina` (Nómina y RH, mig. 0949) es de conteos en todo el agente, con **una excepción deliberada** desde el
30-nov-2026: en `/dashboard/agentes/liquidacion/atencion` ve, de cada bitácora retenida o extraordinaria y de cada
excepción, el **nombre del operador y el neto** (y abre su desglose), porque es quien decide liberarla, dejarla pendiente
o descartarla (`DECIDE_ATENCION` en `src/lib/auth/permisos.ts`; puerta en `src/lib/auth/visibilidad.ts`). Fuera de esa
bandeja sigue viendo solo conteos.

| Rol | Ve la bandeja | Ve nombres y netos | Decide |
|---|---|---|---|
| `flota_admin` (dueño) y soporte de Likida | Sí | Sí | Sí |
| `nomina` (Nómina y RH) | Sí | Sí, solo de lo que está en la bandeja | Sí |
| `contador` | Sí (área dinero) | Sí | No |
| `encargado` | No | No | No |

Cambia el principio de «solo conteos» del rol (re-auditoría 1-dic-2026, N10). Pendiente del dueño: reflejarlo en la
matriz de roles que se entrega al cliente y en el aviso de privacidad (sección de nómina, `privacidad_nomina.ts`), que
es texto legal y no se cambia sin revisión.

## 6. Plan B si la API del origen no está disponible

Ambos caminos pasan por el mismo servicio de recepción (mismas guardas, mismo Excel, mismas entregas):

1. `POST /api/v1/liquidaciones-externas/desgloses` con el JSON de la bitácora (contrato `DesgloseBitacora` v1). Llave de
   API con permiso de administración.
2. Importador de CSV o Excel del export de bitácoras (una fila por concepto; agrupa por terminal y bitácora; reporta
   por número de fila lo que no entiende y no frena las demás). Los encabezados aceptan alias; ajustar el formato real es
   añadir una línea de alias.

## 7. Qué hacer ante cada caso

**Rebote.** La entrega queda `rebotada` y, si era el operador, `operador.correo_rebotado_en` se marca: no se le vuelve a
escribir hasta corregir. Corregir la dirección y reenviar desde el detalle del desglose, con «correo corregido»: valida
la dirección antes de guardarla, limpia el rebote y crea una generación nueva. El rebote de un operador **no** suprime
a nadie globalmente.

**Sin póliza.** No se envía; excepción `sin_poliza`. No hay nada que liberar a mano: se corrige en el origen y la
siguiente lectura la resuelve sola.

**Corrección de un desglose ya enviado.** Si llega la misma bitácora con contenido distinto, Likida **no sobrescribe ni
envía** (el operador pudo haber recibido ya el primero): abre `correccion_pendiente` con el neto anterior y el nuevo.
Una persona decide mandar la corrección: vuelve a enviar la bitácora corregida a `POST /api/v1/liquidaciones-externas/desgloses`
con `"correccion": { "motivo": "…" }` en el sobre (llave de administración). Entra como liquidación nueva con la clave terminada en `-R1`
(`-R2`, etc.), con su archivo nuevo; el operador la recibe con el asunto «CORRECCIÓN — Desglose de pago…» y el aviso de que reemplaza
al anterior; la original queda como constancia y la excepción `correccion_pendiente` se cierra. Reintentar la misma corrección no
crea otra. Ese sufijo es de Likida: un desglose que llegue con
un número terminado en `-R<n>` no entra como corrección; se compara contra la bitácora original (y queda `correccion_pendiente`) y, si no
hay original, queda retenido en «Necesitan atención» sin guardarse ni enviarse.

**Retenido por una guarda.** Un neto negativo o un tipo de operador sin regla dejan el desglose guardado sin entregas y
con su excepción. Quien administra la flota puede **liberar el envío** desde el detalle (queda en la auditoría quién y
cuándo); es idempotente, dos clics no duplican nada. Un concepto prohibido o la falta de póliza no se liberan a mano:
son datos que se corrigen en el origen.

**Operador sin correo o coordinador sin asignar.** Excepciones `operador_sin_correo` y `coordinador_sin_correo`. Se
cargan con el importador de contactos o desde el detalle. Los demás roles reciben mientras tanto.

**Reclamo de un operador («no me llegó mi desglose»).** Reenvío manual desde el detalle: solo administradores; nunca a
un rol cuya entrega anterior sigue `pendiente` o `enviando`; máximo 5 reenvíos por desglose y por día (hora de México);
siempre queda un evento de auditoría con quién lo pidió y por qué.

**Errores en lenguaje llano.** La pantalla muestra una frase por código (`sin_configurar`, `correo_invalido`,
`reintentando`, `red`, `rebotada`, `queja`, `sin_confirmar`, `interno`); el texto crudo del proveedor nunca llega a la
pantalla ni a `/v1`. El latido del cron reporta `parcial` si algo quedó sin terminar. El aviso al operador de guardia
solo se dispara si la lectura falla 3 pasadas seguidas o si las rebotadas superan el umbral.

**Corregir un importe: se corrige en el origen.** Ninguna pantalla ni ruta de Likida modifica `concepto`, `monto`, `total` ni `neto` de un desglose
ya recibido (lo vigila la prueba `guardia_sin_edicion.test.ts`). Lo permitido es reenviar, corregir el correo del operador y registrar o
resolver excepciones. Si un pago está mal, se corrige en el sistema de origen y se reimporta; el camino previsto es que entre como una nueva generación, con su motivo,
y la anterior quede como constancia (hoy reintentar la misma liquidación no pisa el desglose recibido). Si el dueño pide algún día poder editar un pago, el contrato `aprobacion_mancomunada.ts` ya fija la
regla (dos personas distintas y bitácora sin importes); nace apagado y sin pantalla, y encenderlo es una decisión aparte.

## 7.1 Lote a RH (vigente desde el 28-nov-2026)

**Qué cambia.** Las entregas con rol `rh` ya no salen una por una: es la excepción a la regla de «un correo por
destinatario» de la sección 1. Por cada corrida del sistema de origen sale **un correo** a los buzones de
`rh_correos` (hasta 3, todos en el mismo «para»), con copia oculta y dirección de respuesta `ventas@likida.ai`. El
remitente es `remitente_correo` de la flota si está configurado, y si no, `ventas@likida.ai`. Lleva un Excel por
desglose. Si hay más de 60 adjuntos, sale en varias partes («parte 1 de N»). El asunto y el cuerpo no llevan importes.
Operador, coordinador y archivo siguen saliendo uno por uno.

**Cuándo sale.** Cada pasada reclama hasta 150 filas. El lote espera 10 minutos (`ESPERA_LOTE_MS`) contados desde la
entrega `rh` **más nueva de toda la cola de la flota**, no solo desde lo reclamado; así, una corrida que llega en dos
tandas sale en un solo correo. Se respetan `activa` y `enviar_desde_hora`, igual que en el envío suelto.

**Cómo queda anotado.** La primera fila del correo lleva el id del proveedor en `resend_id` y las demás
`<id>/<id de la entrega>`, porque `resend_id` es único en la tabla. El webhook de eventos solo casa con la primera, así
que las demás se quedan en `enviada` (sin pasar a `entregada`): es lo esperado en este modo. La llave de idempotencia
es `liqlote:` más una huella del **conjunto** de filas: si el conjunto cambia, el proveedor no lo deduplica.

### Incidente del 30-nov-2026 (S1)

El primer lote real se mandó tres veces (14:10, 14:15 y 14:20, hora de México), y el primero iba incompleto: 20 de
31 desgloses. Hubo dos causas:

1. Todas las filas del lote se anotaban con el mismo `resend_id`. La segunda anotación chocaba con el índice único, la
   pasada se cortaba y las filas sin anotar volvían a salir cada 5 minutos, con otro conjunto y otra llave.
2. La espera se medía solo con lo reclamado. La corrida llegó en dos tandas y la primera cumplió su espera sola.

Lo detectó una persona: ningún código. La corrección está en el commit `2678649` (PR #888) y sus pruebas en
`entrega_correo_lote.test.ts`. El estado se cerró a mano con SQL directo: 90 filas quedaron en `enviada` con el texto
del cierre en `ultimo_error`, sin `resend_id` y sin registro en `bitacora_auditoria`. El postmortem completo, con
datos del cliente, va en el wiki privado y no en este repositorio público.

### Señales de que se repite

- Línea de log `liqcorreo.enviada_sin_anotar`: el correo salió pero la fila no quedó anotada. Suma a `errores` y deja
  el latido de `liquidaciones-externas` en `parcial`. **Es la señal que precedió al triple envío**: trátala como S1.
- Más de un `liqcorreo.lote_enviado` de la misma flota en menos de 30 minutos (fuera de «parte N de M»).
- Consulta de solo lectura: filas `rh` que salieron hace poco, por minuto y estado, y filas en vuelo sin `resend_id`.

```sql
select date_trunc('minute', enviada_en) as minuto, estado, count(*) as filas
from public.liquidacion_entrega_correo
where tenant_id = '<tenant>' and rol = 'rh' and enviada_en > now() - interval '1 day'
group by 1, 2 order by 1 desc;

select estado, count(*) as filas, min(updated_at) as desde
from public.liquidacion_entrega_correo
where tenant_id = '<tenant>' and rol = 'rh' and estado in ('pendiente', 'enviando') and resend_id is null
group by 1;
```

### Pausar el lote

1. **Solo esa flota.** Pon `activa = false` desde Configuración o con
   `update public.liquidacion_correo_config set activa = false, actualizado_en = now(), actualizado_por = '<quién: motivo>' where tenant_id = '<tenant>';`.
   En la pasada siguiente, las filas reclamadas se reprograman 6 horas y no sale nada nuevo. Lo que esté en cola se
   conserva. Una fila que ya estaba en `enviando` termina su envío.
2. **No cambies `canal` para pausar.** `canal = 'whatsapp'` vuelve a encender el camino anterior: es el paso 1 del
   rollback (sección 10), no una pausa.
3. **Todas las flotas.** Apaga el interruptor `agente:liquidacion`.
4. **Verifica.** El latido de `liquidaciones-externas` debe contar las filas en `apagada`, y no debe aparecer otro
   `liqcorreo.lote_enviado` de esa flota.

### Cerrar filas que ya salieron, sin reenviar

Regla: **no reenvíes nada a RH sin confirmar con RH qué recibió.** Un reenvío por duda duplica un pago.

1. Pausa la flota (arriba).
2. Confirma qué salió. En el panel del proveedor, busca los correos de lote por hora y buzones y anota el id de cada
   uno. Cruza los adjuntos con las filas. El log `liqcorreo.lote_enviado` da la hora y cuántos desgloses llevó.
3. Cierra las filas con la función versionada `cerrar_entregas_correo_a_mano` (mig. 1024). Antes, un `select` con el
   mismo filtro que cuente lo esperado. Esto lo hace una persona con service_role, nunca un agente ni la app:

   ```sql
   select public.cerrar_entregas_correo_a_mano(
     '<tenant>', 'rh', array[<ids de las filas que iban en ese correo>]::uuid[], <cuántas son>,
     '<id del correo>', '<hora del correo>', '<quién cierra>', '<motivo: qué se confirmó con RH>');
   ```

   Anota cada fila como lo haría `marcarEnviada` (`resend_id = <id del correo>/<fila>`, sin lease ni `ultimo_error`).
   Solo toca filas de esa flota y ese rol sin `resend_id` en `pendiente`, `enviando` o `enviada`. Si las que puede
   cerrar no son exactamente las que dijiste, no cambia nada y lanza un error. Deja una fila `liqcorreo.cierre_manual`
   en `bitacora_auditoria` con quién, por qué, el id del correo y los ids (sin correos ni nombres).
4. Las 90 filas cerradas a mano el 30-nov (`enviada`, sin `resend_id`, con el texto del cierre en `ultimo_error`) se
   documentan igual: una llamada por correo de lote con su id y su hora. Quedan rastreables al correo y con constancia.
   El detalle del incidente, con datos del cliente, sigue en el wiki privado.
5. Reactiva `activa = true` solo cuando la cola de esa flota no tenga filas `rh` en `pendiente` o `enviando` sin
   `resend_id` que ya hayan salido.

## 8. Retención

- La entrega por correo se conserva 13 meses (piso de 12). Pasado ese plazo, y solo para entregas en estado terminal
  (`enviada`, `entregada`, `rebotada`, `queja`, `fallida`, `omitida`), la función `purgar_liquidacion_entrega_correo`
  (la invoca el cron `purgar`) borra el Excel del almacenamiento y sustituye el correo por la constancia literal `purgado`.
  La fila queda para estadística sin dato personal. Una entrega `pendiente` o `enviando` jamás se toca.
- La liquidación misma (`liquidacion_externa`) sigue su retención propia de 60 meses (piso de 24); al purgarla, sus
  entregas se van en cascada.
- El archivo de consulta de la flota es la carpeta de «Enviados» de su buzón (`archivo_correo`), no esta base.
- Al anonimizar a un operador (ARCO) se vacían su correo, su rebote y su coordinador.

## 9. Frontera de datos (ceiling)

El desglose es dato de dinero y dato personal. Reglas que no se rompen: ninguna ruta lo expone sin la flota de la
credencial; el asunto y el cuerpo del correo no llevan importes ni nombre de la flota; los registros de log llevan el
correo enmascarado y ningún importe; el detalle de las excepciones no lleva cifras ni nombres. La prueba de frontera
(`frontera_datos_guardiana.test.ts`) congela el techo de accesos directos a la base fuera de `repo.ts` y `pg.ts`; es
un techo, no un objetivo, y no se sube sin explicarlo en el commit.

## 10. Runbook de rollback

Orden de menor a mayor impacto. Nada de esto requiere migrar hacia atrás para detener el correo.

**1. Detener el correo de una flota y volver al camino anterior (sin migrar).**
En `liquidacion_correo_config` de esa flota: `activa = false` y `canal = 'whatsapp'`. Desde la pantalla de
configuración, o con una actualización a esa fila por `service_role`. Efecto: el cron deja de reclamar entregas de
correo para la flota y el camino anterior vuelve a correr. Las filas ya en cola quedan guardadas, sin enviarse.
Para parar a todas las flotas a la vez, apagar el interruptor `agente:liquidacion`.

**2. Revertir el código.** Revertir con `git revert` los commits del frente (uno por tarea, en orden inverso al de
integración). No se reescribe historia. La tabla nueva queda inerte: ningún código la lee.

**3. SQL de reversa de las migraciones 0785 a 0788 (documentado, NO ejecutado).** Solo si se decide quitar el esquema.
Respaldar antes. Orden inverso a la aplicación:

```sql
-- 0788: función de purga y ajustes a la tabla de entregas
drop function if exists public.purgar_liquidacion_entrega_correo(integer, integer, timestamptz);
-- Solo si NO hay filas con correo = 'purgado' (la regla vieja no las admite):
alter table public.liquidacion_entrega_correo drop constraint liquidacion_entrega_correo_correo_forma;
alter table public.liquidacion_entrega_correo add constraint liquidacion_entrega_correo_correo_forma check (
  correo ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' and char_length(correo) <= 254);
drop index if exists public.liquidacion_entrega_correo_destinatario_unico;
create unique index liquidacion_entrega_correo_destinatario_unico
  on public.liquidacion_entrega_correo (liquidacion_externa_id, generacion, rol, lower(correo));

-- 0787: cola de entrega
drop function if exists public.reclamar_entregas_correo(integer, timestamptz, integer);
drop table if exists public.liquidacion_entrega_correo;

-- 0786: encabezado, excepciones y estado del pull
drop table if exists public.liquidacion_pull_estado;
drop table if exists public.liquidacion_excepcion;
drop table if exists public.liquidacion_desglose;

-- 0785: contactos y configuración
drop trigger if exists operador_anonimiza_correo on public.operador;
drop function if exists public.operador_anonimiza_correo();
drop table if exists public.liquidacion_correo_config;
alter table public.operador drop constraint if exists operador_coordinador_tenant_fkey;
alter table public.operador drop constraint if exists operador_correo_forma;
drop table if exists public.liquidacion_coordinador;
alter table public.operador drop column if exists coordinador_id;
alter table public.operador drop column if exists correo_rebotado_en;
alter table public.operador drop column if exists correo;
```

Antes de ejecutar: comprobar que
ningún código desplegado sigue leyendo esas tablas (paso 2 primero) y que se respaldaron las entregas y las excepciones
si hace falta evidencia de lo enviado. Estas sentencias no se corren desde un agente: las aplica una persona.

**4. Reenviar a mano lo pendiente tras un corte.** Con el canal otra vez activo:
(a) en la lista de desgloses, filtrar los que están `pendiente` o `fallida`; (b) abrir el detalle y usar «Reenviar» al
rol que falte; (c) para un desglose retenido por guarda, «Liberar envío»; (d) verificar en el detalle que el estado pase
a `enviada` y luego `entregada`. No reenviar una entrega que sigue `pendiente` o `enviando`: el sistema lo rechaza para
no duplicar un pago. Si fueron muchas, subir `enviar_desde_hora` para escalonar y revisar el tope de 5 reenvíos diarios
por desglose.

**5. Si Resend cae.** No hay que hacer nada de inmediato: las entregas reintentan solas a los 2, 4, 8 y 16 minutos
(5 intentos) y, agotados, quedan `fallida` y visibles con su frase en la lista. El latido del cron marca `parcial`.
Cuando el servicio vuelva: usar el reenvío del paso 4 sobre las `fallida`. Si faltan `RESEND_API_KEY` o el dominio
verificado, las entregas esperan con el motivo «el envío de correo todavía no está configurado» y salen solas al
configurarlo; ningún intento se pierde. Si el webhook de eventos no está configurado, los envíos quedan `enviada` sin
pasar a `entregada` (frase «sin confirmar»): revisar antes de reenviar, para no duplicar.

## 11. Stand-by (se conserva, no se borra)

El canal anterior (entrega por mensajería con botones y aviso de discrepancia), la lectura propia por CSV de Likida y el
modo de fotos siguen intactos, ocultos y apagados mientras la flota use el canal correo. Reactivarlos es el paso 1 del
rollback.
