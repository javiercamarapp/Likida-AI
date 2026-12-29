# Aplicar en producción — orden, riesgos y qué se rompe si no

> **ALTO: NUNCA `supabase db push` NI `supabase migration repair` contra producción (CT-BAS-08, 3-nov-2026).**
> `supabase_migrations.schema_migrations` de producción mezcla DOS esquemas de versión (medido el
> 3-nov-2026 con `select ... from supabase_migrations.schema_migrations`, solo lectura, 538 filas):
> 281 filas con versión numérica de cuatro dígitos (`0001`–`0303`, aplicadas por el CLI) y 257 con
> versión timestamp (`20260907040758` … `20261031221509`, de la 0304 a la 0949, aplicadas con
> `apply_migration`/script una por una; el prefijo numérico solo vive en el NOMBRE de la fila).
> `supabase db push` y `supabase migration list` cotejan por VERSIÓN, así que ven 0304–0949 como
> «solo local» y los 257 timestamps como «solo remoto»: un `db push` intentaría **re-aplicar ~256
> migraciones** (muchas no son idempotentes: `create or replace` que pisa guardas, `drop`/`create`,
> `alter ... add constraint`) o exigiría `migration repair` para «reconciliar», que reescribe el
> registro sin correr SQL. Ninguna de las dos cosas se hace por reflejo. Esto incluye los pasos
> `db push` de `scripts/aplicar-migraciones-y-humos.sh` y del workflow
> `deploy-preview-promote.yml` (jobs de aplicar migraciones y de `repair_migrations`): su
> `--dry-run` listaría ~256 pendientes; si lo hace, se aborta, no se «arregla» con `--include-all`.
> **Desde el 30-nov-2026 (C35/R08-03) esos pasos fallan cerrado contra producción:** el job de migraciones
> del workflow y `repair_migrations` con destino `production` cortan con `exit 1` antes de tocar la base, y
> el script corta con `exit 5` después del dry-run. Staging conserva su camino.
> Evidencia: `likida-loop/cierre-total/audit/94-hueco-migraciones-repo-vs-base-y-repos-duplicados.md`
> (M-01). La normalización de versiones, si algún día se quiere, es una decisión de Javier con
> respaldo y escritura en la base; no es parte de aplicar una migración.

> **Estado al 28-dic-2026: aplicadas en producción 0001 a 1066. No hay migraciones pendientes.** Producción corre el commit `69aef61`
> (`/api/health` → `version`), que se publicó con `[deploy]`: la compuerta (`scripts/ci/compuerta-deploy.mjs`) no construye si a la base le falta
> cualquier número del repo. Eso prueba que están registradas, no que el SQL sea idéntico al archivo. Para comprobarlo (solo lectura):
> `select public.migraciones_aplicadas();` o `node scripts/ci/verificar-migraciones-aplicadas.mjs`.
> Al agregar una migración, anótala aquí abajo como «> **Pendiente (fecha): NNNN…**»; al aplicarla, sube el número de este párrafo y márcala
> como histórica. Lo vigila `scripts/ci/doc_aplicar_sin_db_push.test.ts`.

> **1066, ya aplicada (al 28-dic-2026).** Al quitar la foto de perfil (también en las dos cancelaciones ARCO), un disparador sobre
> `app_user.avatar_url` manda a borrar el archivo del bucket `avatares`; el barrido nocturno lo borra por la API de Storage y sella
> `borrado_en`. No toca filas existentes. Reversa: primera línea del archivo. Comprobación (solo lectura):
> `select tgname from pg_trigger where tgname = 'trg_app_user_foto_quitada';` debe dar una fila.

> **[Histórico: ya aplicadas al 28-dic-2026.] Pendiente cuando se escribió (24-dic-2026): 1051 y 1052, antes del despliegue y en ese orden, una por una.** Compatibles con el código en producción. La 1051
> hace que cambiar un rol borre primero las conexiones MCP de la persona; la 1052 deja a cada quien ver solo su propia fila de `app_user`
> con su JWT (la única lectura así es la de la sesión). Reversa: volver a crear la función de la 0846 y la política anterior.

> **[Histórico: ya aplicadas al 28-dic-2026.] Pendiente cuando se escribió (24-dic-2026): 1057 y 1058, antes del despliegue y en ese orden, una por una.** Compatibles con el código en producción. La 1057
> reparte por turnos entre flotas la cola de archivos de peajes y permite que la subida manual procese solo el suyo; la 1058 agrega el estado
> «en revisión» para lo que llega por correo sin remitente comprobado. **El código nuevo las necesita:** sin la 1057 lo subido a mano espera al
> cron; sin la 1058 un correo sin comprobar contesta 503 y el proveedor lo reintenta. Reversa: en el encabezado de cada archivo.

> **[Histórico: ya aplicadas al 28-dic-2026.] Pendiente cuando se escribió (24-dic-2026): 1059 y 1060, antes del despliegue y en ese orden, una por una.** Compatibles con el código en producción. La 1059
> agrega `factura_proveedor.xml_conflicto` y `pdf_sin_comprobar`, y no deja guardar un folio sin forma de UUID ni importes negativos; la 1060 crea la lista de respuestas
> de campaña por confirmar. **El código nuevo las necesita:** sin la 1059 la bandeja de proveedores no se puede leer; sin la 1060 una BAJA que no se
> pudo comprobar contesta 503 y Resend la reintenta. Reversa: en la cabecera de cada una (con el código anterior desplegado).

> **[Histórico: ya aplicadas al 28-dic-2026.] Pendiente cuando se escribió (24-dic-2026): 1061 y 1062, antes del despliegue y en ese orden, una por una.** Compatibles con el código en producción. La 1061
> agrega a `prospecto` la marca `por_revisar` (visible en el CRM), `coincide_con` y `cita_por_confirmar`, pasa a columna las marcas de copia que
> vivían en el texto de las notas y deja de ligar citas de Cal.com solo por correo; la 1062 crea la purga y el conteo de `sitio_evento`.
> Reversa: las columnas nuevas admiten nulo y se pueden dejar; `reconciliar_eventos_calcom_pendientes` se vuelve a crear desde su migración previa.

> **[Histórico: ya aplicadas al 28-dic-2026.] Pendiente cuando se escribió (24-dic-2026): 1063 y 1064, antes del despliegue, una por una.** Compatibles con el código en producción, que no las llama. La 1063
> registra las propuestas del portal de pago con sus topes en una sola transacción; la 1064 reparte por turnos los avisos del asistente. **El código
> nuevo las necesita:** sin la 1063 el portal contesta «no pudimos registrar tu pago»; sin la 1064 el barrido de avisos no manda y lo deja en el
> registro de errores. Reversa: `drop function` de cada una (con el código anterior desplegado).

> **[Histórico: ya aplicada al 28-dic-2026.] Pendiente cuando se escribió (24-dic-2026): 1065, antes del despliegue.** Compatible con el código en producción y repetible. Guarda de dónde salió cada
> CFDI y qué contestó el SAT, conserva la versión que se sustituye y crea la reconsulta automática. Si una de sus tablas está ocupada se
> rinde a los 5 segundos sin dejar nada a medias: se vuelve a aplicar. **El código nuevo la necesita:** sin ella no se leen los gastos de un
> viaje ni se guarda un XML. Reversa: en el encabezado del archivo (con el código anterior desplegado).

> **Estado verificado el 3-nov-2026 (CT-BAS-16, solo lectura).** Cotejo por nombre de los 537 archivos de
> `supabase/migrations/` contra `supabase_migrations.schema_migrations` de producción: **0 migraciones del repo sin
> aplicar**, prefijo máximo 0949 en ambos lados, ningún prefijo repetido. Las secciones «Pendiente de aplicar» de
> más abajo (0302/0303, 0790–0794, 0842, 0843–0848) son **históricas**: ya figuran aplicadas por nombre. Lo que ese
> cotejo NO prueba es que el SQL aplicado sea idéntico al archivo ni que el esquema vivo tenga cada objeto (la tabla
> registra, no prueba); para eso están `supabase/verificaciones.sql` y las baterías de aislamiento. Única
> aplicada ausente del repo: `0351b_costo_fase_dominio_sintaxis_in` (ver `NUMERACION-SALTADA.md`).

> **Despliegue 20 (1-nov-2026).** Sin migraciones nuevas (la base sigue en 0949). Trae las gráficas
> interactivas (#793) y el onboarding por cobertura (#794). La invitación de primer ingreso del
> onboarding queda APAGADA por omisión: se enciende con `ONBOARDING_INVITACION=1` en Vercel
> (Production) cuando Javier lo decida; el menú «Guía», los recorridos y las pistas funcionan sin ella.

> **Actualización 1-nov-2026.** La **0949** (rol `nomina`: solo amplía el dominio de
> `app_user.rol`) quedó aplicada contra producción antes del despliegue 19 y verificada
> con `pg_get_constraintdef` (el CHECK incluye `nomina`). `/api/health` reporta
> `migracion.base = "0949"`. 0946–0948 ya estaban aplicadas (build 17). Antes de invitar al
> primer usuario `nomina` confirma que 0946/0947 siguen vigentes (REVOKE a authenticated).

> **Actualización 2-sep-2026.** Las migraciones **0272→0301** ya están
> aplicadas contra la base real de producción (proyecto Supabase "Likida"),
> confirmadas en `supabase_migrations.schema_migrations` y contra el esquema
> en vivo. `search_path` de `ejecutar_arco_cancelacion` verificado en
> `public, extensions, pg_catalog`. `master` incluye el PR #303 (auditoría 24
> integrada) más #306/#307/el fix de `fast-uri`, y ya se desplegó con
> `[deploy]`. Esta sección se deja como referencia histórica de por qué el
> orden de aplicación no es un detalle — sigue aplicando para la PRÓXIMA
> tanda de migraciones.
>
> **[Histórico, ya aplicadas: ver «Estado verificado» arriba.] El repo ya trae 0302 y 0303** (`5180c72`, 2-sep 16:06, cinco horas
> después de esta actualización) — **sin la misma confirmación de arriba**:
> nadie las cotejó todavía contra `schema_migrations` ni contra el esquema en
> vivo. NO se dan por aplicadas aquí (auditoría 25, operabilidad ALTO: el job
> `repair_migrations` llegó a marcarlas "applied" por bookkeeping sin correr
> su SQL — un sello de goma que este documento no va a repetir). Antes del
> siguiente `[deploy]`, aplícalas de verdad (una por una, ver «El procedimiento correcto»; NO `supabase db push`) y confirma con
> `/api/health` → `migracion.base = "0303"`.

> **AUDITORÍA 24, DAT-1 (ALTO), contexto histórico.** Producción iba en la
> **0271**. `master` ya llamaba funciones que nacían en la **0272** y en
> adelante. Desplegar sin migrar dejaba el export de póliza en 503 en cada
> intento; aplicar en desorden podía **revertir un CRÍTICO ya cerrado**. Este
> archivo existe para que ninguna de las dos cosas dependa de que alguien se
> acuerde — la próxima vez que haya migraciones pendientes, vuelve a aplicar.

> **No uses `supabase config push` contra producción.** El `supabase/config.toml`
> es solo de la pila local de pruebas (`site_url` localhost, `enable_signup = true`,
> confirmaciones apagadas, `email_sent = 360`, MFA TOTP encendido). Empujarlo
> sobrescribe la configuración de Auth del proyecto real: registro abierto,
> enlaces mágicos a `localhost` y sin la cuota de correo de producción. Las
> migraciones se aplican una por una (ver «El procedimiento correcto»); la configuración de Auth se cambia solo desde el panel de
> Supabase. Ver `docs/conocimiento/DEPLOY.md` → «`supabase/config.toml` es solo local».

## El procedimiento correcto: una por una, con respaldo y verificación

Se aplican **una a una, en orden numérico de archivo**, con respaldo previo y verificación
después de cada una. Nunca con `supabase db push` (ver el aviso de arriba).

1. **Respaldo** fresco y verificado antes de la primera: `node scripts/ci/supabase-preflight.mjs backup`
   (o el respaldo nocturno verificado). Si la migración toca grants o funciones, guarda también la
   reversa exacta (ver cada sección).
2. **Confirmar el destino**: el `project-ref` del proyecto enlazado debe ser el de producción
   (`supabase/.temp/project-ref` en el árbol enlazado) antes de ejecutar nada. El MCP de Supabase de
   algunas sesiones apunta a OTRO proyecto: usa el CLI enlazado.
3. **Aplicar una migración a la vez**, en orden de número, con el script de aplicación una por una
   (`aplicar-migraciones.py`, fuera del repo, o su equivalente) o con
   `supabase db query --linked -f supabase/migrations/NNNN_nombre.sql`. Si alguna sale con error,
   se detiene la serie: no se sigue con la siguiente ni se repite «por si acaso» (ver abajo por qué
   el orden no es un detalle).
4. **Verificar tras cada una** contra la RPC `migraciones_aplicadas()` (0234): debe listar el nombre
   `NNNN_nombre` recién aplicado. `node scripts/ci/verificar-migraciones-aplicadas.mjs` coteja el
   CONJUNTO completo de prefijos del repo contra esa RPC (por nombre, que es lo que sí es fiable aquí)
   y sale con 1 si falta o sobra alguno.
5. **Sonda**: `/api/health` debe reportar `migracion.base` = el prefijo más alto aplicado y
   `migracion.atras = 0`. La compuerta de `[deploy]` (`scripts/ci/compuerta-deploy.mjs`) hace el
   mismo cotejo por conjunto; no construye si falta alguna.
6. La batería de `supabase/verificaciones.sql` (ver «Después de aplicar») para lo que lee la base, no el archivo.

Lo único que rompe cosas peor que un `db push` es pegar migraciones a mano en el SQL editor sin
registrarlas: la base queda con objetos que `migraciones_aplicadas()` no conoce.

## Por qué el orden no es un detalle

`ejecutar_arco_cancelacion` se ha redefinido cinco veces. La **0273** la crea
con `set search_path = public, pg_catalog` — **sin `extensions`** — y la
**0275** lo arregla con `alter function … set search_path = public,
extensions, pg_catalog`.

`create or replace` **reemplaza la cabecera entera**. Así que:

| Orden | Resultado |
|---|---|
| 0273 → 0275 (orden de archivo) | correcto: `proconfig = {public, extensions, pg_catalog}` |
| 0275 → 0273, o repetir la 0273 «por si acaso» | **REGRESIÓN**: vuelve a `{public, pg_catalog}` y la primera cancelación ARCO truena con `42883 function digest(text, unknown) does not exist` |

Esto está **probado** (S41 de la auditoría 24) y **vigilado**: el bloque
`ARCO_TELEFONO_NORM_0286` de `supabase/verificaciones.sql` lee
`pg_proc.proconfig` **en la base**, no en el archivo. Si alguien repite la
0273 en gestionado, la batería lo dice. (La red anterior,
`arco_search_path.test.ts`, lee archivos: pasaba igual con la base rota.)

## Qué usa el código de cada pendiente

| Mig. | Qué es | Si se despliega master SIN aplicarla |
|---|---|---|
| **0272** | `poliza_datos_tenant` | `/api/export/poliza` responde **503 «No se pudieron leer las liquidaciones»** en cada intento (`route.ts:215`). Falla cerrado, pero el entregable del contador no existe. |
| **0273** | ARCO borra texto libre + `incidencia.texto_anonimizado_en` | Sigue corriendo la 0264: la cancelación no retira `incidencia.descripcion` y la resolución archivada dice que sí. |
| **0274** | `uq_wa_conversacion_tenant_telefono_norm` | Vuelve el hilo partido: el mismo chofer con `52…` y `521…` estrena dos conversaciones. |
| **0275** | `search_path` de ARCO con `extensions` | Sin la 0273 no hay regresión que arreglar (la 0264 ya lo tenía). |
| **0276** | `prospecto.empleados` | `/api/lead` tiene red: reintenta sin la columna y anota el valor en `notas`. Se pierde el dato estructurado, no el lead. |
| **0286** | ARCO borra la conversación por teléfono **normalizado** (DAT-2/LEG-2, CRÍTICO) | La cancelación sigue devolviendo `"wa_conversacion": 0` con la conversación viva: la flota firma una anonimización que no ocurrió. |
| **0287** | `ultimas_posiciones_tenant` en forma `lateral` (DAT-8/REN-3) | `/dashboard/mapa` tarda >4 s con 30 días de GPS y cae a timeout con los 90 de retención. |
| **0288** | Purga de `wa_outbox` y `evento_seguridad_flota` + índice de purga en `posicion` (DAT-9/REN-4) | Dos tablas siguen creciendo sin plazo; la purga de `posicion` sigue barriendo heap. |
| **0289** | La geolocalización de incidencia se retira a los 90 días (LEG-6) | El aviso de privacidad promete un plazo que la base no cumple. |
| **0290** | Forma de teléfono/RFC/año/km/placas + `app_user.operador_id` por tenant (DAT-10/11) | Un operador sin celular cargado por el ERP **le impide a CUALQUIER otra flota** dar de alta al suyo (`23505 … Key ()=()`). |
| **0291** | Forma de `wa_conversacion.estado`, `tenant.perfil` y del expediente ARCO (DAT-13) | Una solicitud ARCO puede nacer sin titular y ya vencida. |
| **0292** | Las policies `tenant_data`/`tenant_finanzas` quedan de **solo lectura** (SEG-2) | Un contador con su cookie y la anon key puede `PATCH /rest/v1/liquidacion` con `curl`: la cifra cambia, el PDF archivado dice otra, y la bitácora no tiene entrada. |
| **0300** | Reconcilia `gasto_no_tras_liquidar()`: la 0283 (fiscal) y la 0299 (revision) redefinieron la MISMA función en paralelo sin saberlo, y `create or replace` se queda con la última entera — la 0299 se llevó la mitad de la 0283 (mover un gasto FUERA de un viaje liquidado dejaba de rebotar). Solo lo encontró la batería completa contra Postgres real, no ninguna prueba de TypeScript. | Un gasto puede moverse de un viaje ya liquidado a uno abierto sin que el trigger lo impida: la liquidación firmada deja de reflejar los gastos reales del viaje. |
| **0302** | Retira el overload huérfano de 6 argumentos de `reservar_presupuesto_llm` (el de 8, el único con caller real desde la 0244, sigue intacto). Limpieza de superficie muerta, no cambia comportamiento. | Sin efecto funcional — el overload de 6 sigue sin caller, solo más superficie para que el próximo cambio toque la función que no es. |
| **0303** | Gradúa los 9 agentes que la 0301 marcó `experimental` (ya auditados: `cazador`, `guiones`, `noticias_mercado`, `promos_diarias`, `seo_distribucion`, `visuales`, `video_demo`, `video_marketing`, `pruebas`) — pone `experimental = false`, corrige `descripcion` a lo que el motor real hace y limpia `prompt_ref` (apuntaba a markdown que nunca se escribió). | `/admin/agentes` sigue pintando los 9 como `experimental` aunque ya se auditaron limpios — la etiqueta que la 0301 puso para avisar la promesa recortada del catálogo se queda sin la graduación que la cierra. |

## Antes de aplicar

1. **Respaldo**: las 0290 y 0291 imponen forma a columnas que hoy admiten
   cualquier cosa.
2. Las restricciones nuevas entran **`not valid`** a propósito: se imponen a
   todo lo nuevo sin barrer la tabla al aplicar. El `validate` va envuelto: si
   una fila vieja no cumple, la migración **no aborta** — deja un `NOTICE`
   diciendo qué restricción quedó `not valid` y qué falta limpiar.
   **Léelos.** Una restricción `not valid` sigue protegiendo hacia adelante,
   pero significa que hay filas sucias que alguien tiene que mirar.
3. La 0292 **retira permisos de escritura** por RLS. Es seguro porque la app
   escribe todo con `service_role`, que salta RLS. Si algún día se agrega
   escritura desde el navegador, esa policy hay que volver a crearla a
   propósito, no por accidente.

## Después de aplicar

```bash
PGOPTIONS='-c lc_messages=C' DATABASE_URL='<url de producción>' \
  node scripts/ci/correr-verificaciones.mjs supabase/verificaciones.sql
```

Esperado: **0 fallos**. Los ~19 «sin calificar» son conocidos y están en
`SIN_CALIFICAR_CONOCIDOS`; si aparece uno nuevo, no es normal.

Comprobación rápida del CRÍTICO de ARCO:

```sql
select proconfig from pg_proc where proname = 'ejecutar_arco_cancelacion';
-- esperado: {"search_path=public, extensions, pg_catalog"}
```

## Próxima tanda: Carta Porte, salida al TMS (0790 a 0794)

> **[Histórico: ya aplicada, verificado por nombre el 3-nov-2026.] Pendiente de aplicar cuando se escribió. Este documento no la ejecuta.** Se aplicaba una por una en orden de archivo (ver «El procedimiento correcto», NO `supabase db push`), con copia de seguridad previa y autorización, y siempre ANTES de un `[deploy]` que use el código nuevo.

Orden (el de archivo, que es el correcto):

| # | Archivo | Qué crea | Riesgo |
|---|---|---|---|
| 0790 | `0790_cp_envio_tms.sql` | `cp_envio_tms`, `cp_salida_config`, tres funciones de reserva y alerta única, columna `cp_documento.revisor_asignado`, y **reescribe entera** la restricción de tipos de evento. | La restricción de eventos se recrea con la lista completa: si otra migración la toca en medio, se pierde. No aplicar fuera de orden. |
| 0791 | `0791_cp_formato_json_y_causa_rechazo.sql` | Formato `json` en documentos y perfiles, columna `rechazo_causa`. | Sin tablas nuevas; solo restricciones. |
| 0792 | `0792_cp_catalogo_cliente.sql` | `cp_cliente_numero`, `cp_catalogo_producto`, `cp_catalogo_parte`. | Tablas nuevas, sin datos. |
| 0793 | `0793_cp_sat_catalogo.sql` | `cp_sat_catalogo` (global, sin datos hasta importarlos). | Tabla nueva, sin datos. |
| 0794 | `0794_cp_ccp_timbrado_recibido.sql` | `cp_ccp_timbrado` (UUID fiscal único por flota), columna `cp_salida_config.responder_ccp` (apagada) y dos funciones del candado de respuesta. | Tabla nueva sin datos y columna con default `false`: no cambia nada hasta que una flota active «responder al cliente». |

Qué se rompe si el código llega antes que la base: el cron de Carta Porte y la pantalla de configuración de la salida fallan al leer tablas que no existen. Con la base por delante del código no pasa nada: las tablas esperan vacías.

Después de aplicar: comprobar que existen las cuatro (`select to_regclass('public.cp_envio_tms'), to_regclass('public.cp_sat_catalogo');`), dejar el modo de salida en `descarga` y seguir `docs/operacion/carta-porte-salida-tms.md`. Para deshacer: `docs/operacion/carta-porte-salida-tms-rollback.md`.

Ya escrita: `0842_interruptor_carta_porte_salida_tms.sql` amplía la restricción `interruptor_id_dominio` con `agente:carta_porte_salida_tms` (aditiva, sin quitar ningún nombre); aplicarla es lo que deja al panel apagar esa salida sin recurrir al modo `descarga` (ver el rollback).

## Próxima tanda: 0843 a 0848 (actualización 21-oct-2026)

> **[Histórico: ya aplicadas, verificado por nombre el 3-nov-2026.] Pendiente de aplicar cuando se escribió. Este documento no la ejecuta.** Ya escritas y fusionadas a `master`, sin confirmar
> todavía contra `schema_migrations` ni contra el esquema en vivo de producción. Se aplican una por una
> en orden de archivo (NO `supabase db push`), con copia de seguridad previa y autorización, y siempre ANTES de un `[deploy]` que use el
> código que las necesita.

| # | Archivo | Qué es |
|---|---|---|
| 0843 | `0843_peajes_sftp.sql` | Cuarto canal de ingesta de peajes (SFTP): tabla/columnas de configuración y `peaje_sftp_reclamar` (claim con lease), mismo molde que el pull. |
| 0844 | `0844_gasto_aviso_sin_robot.sql` | Columna `gasto.autofactura_aviso_sin_robot_en` — candado de "ya se avisó una vez" para el fallback "comercio sin adaptador" del Agente 6 (Autofactura). |
| 0845 | `0845_jornada_alerta_enviado_candado.sql` | Candado "ya se envió de verdad" (`jornada_alerta.enviado_en`) para cerrar la ventana entre el WhatsApp real de una alerta de jornada y el cierre de su claim. |
| 0846 | `0846_equipo_candado_ultimo_dueno.sql` | Candado contra el TOCTOU de dos degradaciones concurrentes de `flota_admin` que dejarían a la flota sin ningún dueño activo (auditoría adversarial, hallazgo alto #2). |
| 0847 | `0847_peaje_reclamo_candado_idempotencia.sql` | Índice único parcial en `peaje_reclamo` contra reclamos gemelos por el mismo desglose y categoría (auditoría adversarial, hallazgo alto #1). |
| 0848 | `0848_factura_proveedor_cfdi_tardio.sql` | Dos columnas (`xml_crudo_tardio`, `recibido_tardio_en`) para no perder el XML real de un CFDI que llega después de que un humano ya decidió la factura (auditoría adversarial, hallazgo alto #2). |

Ninguna se da por aplicada aquí — confirmar con `/api/health` → `migracion.base` y contra `schema_migrations`
antes de asumir que ya corrieron.

## Lo que sigue pendiente (auditoría 24, no cerrado aquí)

- ~~**DAT-3 / DAT-4**: piso ≥ 0 en las cinco columnas de dinero de `gasto`, y
  `viaje_id`/`iva_retenido`/`isr_retenido`/`descuento` en el WHEN de
  `trg_gasto_no_tras_liquidar_update`.~~ **Cerrado**: el piso llegó en la 0281
  (`gasto_importes_no_negativos`) y el WHEN completo en la 0283, reconciliado
  con la 0299 en la 0300 — las cuatro columnas que faltaban ya están.
- **DAT-6**: `viaje.estatus='liquidado'` ⇔ existe `liquidacion`. Requiere
  reordenar `reabrir_viaje_tx` y reescribir 16 bloques de la batería que usan
  `estatus='liquidado'` como atajo de fixture. Sigue sin cerrar.
- **DAT-1, tercera parte**: `/api/export/poliza` debería distinguir `PGRST202`
  («la 0272 no está aplicada») de un error de lectura, para que el 503 diga qué
  hacer. Es de otro dueño (`src/app/api/export/poliza/route.ts`). Sigue sin
  cerrar — ya no aplica el escenario original (la 0272 SÍ está aplicada), pero
  la distinción de errores en el 503 sigue siendo una mejora real pendiente.

## Seguridad, Ola 1 · A1 (0946, 0947, 0948) — grants cerrados (29-oct-2026)

**Qué hacen.** 0946: `tenant.buzon_token` deja de ser legible con el JWT de usuario. 0947: REVOKE ALL a `anon`/`authenticated` en todas las tablas, vistas y secuencias de `public`, REVOKE EXECUTE de las SECURITY DEFINER que no usa RLS, `grant select on app_user to authenticated` (la única lectura del producto con JWT) y `alter default privileges` para objetos futuros. 0948: se eliminan las 4 políticas de `avatares` en `storage.objects`. Todas aditivas, idempotentes, con `-- REVERSA:` en la cabecera. No cambian filas ni código.

**Antes (solo lectura, `supabase db query --linked -f`; el MCP de Supabase de la sesión apunta a OTRO proyecto):**
1. Respaldo de la base y, JUSTO ANTES de aplicar, la REVERSA EXACTA: `psql "$URL" -X -At -f scripts/seguridad/generar_reversa_0947.sql > reversa-exacta-0947.sql` (guardarla fuera del repo). Es la única reversa válida: vuelca los ACL reales de anon/authenticated/PUBLIC (tablas, columnas, secuencias, funciones, default privileges).
2. `supabase/pruebas-aislamiento/capa0_grants_tablas.sql` como está: debe dar `abiertos` > 0 (el «rojo» de hoy).
3. Logs de la API de Supabase de 7 días: peticiones a `/rest/v1` o `/rpc` con rol `authenticated`/`anon` a algo distinto de `app_user` (un consumidor externo con la anon key se rompería).
4. `select id, public from storage.buckets; select policyname, cmd from pg_policies where schemaname='storage';`

**Aplicar** (staging primero): 0946, luego 0947 y 0948, con `supabase db query --linked -f` o `aplicar-migraciones.py`. **Después de 0946: rotar los `buzon_token` de todas las flotas.**

**Después:** capa0 otra vez → los seis bloques con 0 / false; `select * from pg_default_acl` sin `anon`/`authenticated` (si `supabase_admin` conserva entradas, la 0947 solo avisó con NOTICE: cerrarlas desde el rol que tenga permiso). Humo: login por enlace y Google, `/dashboard`, `/cuenta`, `/dashboard/mi-perfil` (subida de avatar y que la foto se siga viendo), MFA de superadmin, un chofer, un encargado y un contador. Panel de Supabase: Exposed schemas = solo `public` (quitar `graphql_public`).

**Si algo se rompe:** primero intentar un GRANT puntual de lo que falte (SELECT sobre esa tabla a authenticated); solo si no basta, `psql "$URL" -v ON_ERROR_STOP=1 -f reversa-exacta-0947.sql` (la generada antes de aplicar; NUNCA un «grant ... on all tables» genérico, que es peor que el estado previo) y reaplicar 0946 y la sección 4 de la 0923. Builds de Vercel que provoca aplicar esto: 0.

**Notas de la verificación del PR #766.**
- Prueba de login: `supabase/pruebas-aislamiento/login_bajo_grants_0947.sql` (datos sintéticos, rollback) corre en CI sin restituir grants y se puede correr contra producción tras aplicar: authenticated lee app_user y recibe 42501 en viaje/tenant/liquidacion/tenant_api_key/factura_emitida.
- capa0 bloque C en producción: `postgres` no es miembro de `supabase_admin`, así que el `alter default privileges for role supabase_admin` de la 0947 caerá en NOTICE y capa0 C dará `default-acl-abiertas` > 0 SOLO por entradas de supabase_admin (objetos creados por la plataforma/extensiones, no por migraciones). No es regresión: la señal que importa es `tabla-nueva-hereda=false` (las migraciones corren como postgres). Si se quiere cerrar también eso, hacerlo desde un rol con permiso en el panel/SQL editor de Supabase: `alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated;` (y sequences/functions).
- capa0 bloque C crea y deshace una tabla dentro de un DO: correrlo con `postgres` y sin carga; los demás bloques son lectura pura.
- Orden: 0946, 0947, 0948. No reaplicar la 0946 DESPUÉS de la 0947 salvo por reversa (volvería a dar SELECT de columnas de `tenant` a authenticated y capa0 A lo marcaría).

## Rol `nomina` (0949) — Nómina y RH, solo conteos de Liquidaciones (31-oct-2026)

**Qué hace.** Amplía el CHECK `app_user_rol_dominio` de `app_user.rol` con `'nomina'` y conserva exactamente `superadmin`, `flota_admin`, `contador`, `encargado`, `vendedor`. No redefine `is_superadmin()`, `ve_finanzas()`, `administra_flota()` ni `ve_operacion()` (listas positivas: `nomina` da false), no toca RLS ni grants, no crea tablas ni funciones. Aditiva e idempotente, con `-- REVERSA:` en la cabecera. Sin ella nadie puede tener el rol; el código nuevo es inerte para los demás roles.

**Antes:** las 0946, 0947 y 0948 deben estar aplicadas y VERIFICADAS (capa0 en verde, `authenticated` solo lee `app_user`) ANTES del primer usuario `nomina`: la RLS de las tablas de negocio es por flota, no por rol, y lo único que impide que un JWT de `nomina` lea dinero de su flota es el REVOKE de la 0947 (`supabase/pruebas-aislamiento/nomina_bajo_grants_0947.sql` lo demuestra: 42501 en liquidacion, gasto, viaje, factura_emitida y demás). Respaldo de la base. `select rol, count(*) from app_user group by 1;` (no debe existir ninguna fila fuera del dominio de arriba).

**Aplicar:** la 0949 va PRIMERO: antes del despliegue del código, o junto con él, nunca después (`supabase db query --linked -f supabase/migrations/0949_rol_nomina.sql` o `aplicar-migraciones.py`). Con la migración aplicada y el código viejo, el rol no existe para nadie; con el código nuevo y sin migración, nadie puede tener el rol.

**Después:** `select pg_get_constraintdef(oid) from pg_constraint where conname='app_user_rol_dominio';` debe listar los seis roles. Humo: el dueño de una flota con perfil `cinco_agentes` invita a una persona con el rol «Nómina y RH» desde `/dashboard/usuarios` (la opción no aparece en flotas sin perfil ni para contador/encargado/superadmin); esa persona aterriza en `/dashboard/agentes/liquidacion`, ve seis conteos y ninguna otra pantalla.

**Si algo se rompe:** pasar a esos usuarios a otro rol o darlos de baja, y la REVERSA de la cabecera. Builds de Vercel que provoca aplicar esto: 0.

## Auditoría 30-nov y re-auditoría 1-dic-2026 (1016 a 1026) — [Histórico: ya aplicadas]

**Qué hacen.** Todas aditivas e idempotentes, con la reversa en su cabecera; ninguna cambia filas existentes.
- **1016** (C02/C03): función `marcar_lote_correo_enviado`, anota en una sola sentencia todas las filas de un correo de lote de RH. Sin ella el código cae a anotar fila por fila (el modo que repitió correos el 30-nov).
- **1017** (C09): columna `liquidacion_correo_config.envia_operador` (true por omisión). El código la tolera ausente (vale true); para el modo «solo RH» de la piloto hay que aplicarla y luego poner `envia_operador = false`.
- **1018** (C12): amplía el CHECK `tenant_api_key_area_dominio` con `ingesta_liquidaciones`. **Va antes de emitir la llave de solo ingesta del TMS** (`docs/operacion/liquidacion-externa.md`); sin ella el insert de la llave falla.
- **1019** (C35): disparador que frena `delete from tenant` cuando hay evidencia fiscal (`cfdi_xml` o factura no borrador), salvo QA (`ZZZ `) o baja autorizada en la transacción.
- **1020** (N3): función `purgar_cuerpo_webhook_tms`, que encola para borrado de Storage los cuerpos crudos del webhook del TMS con más de 90 días. El cron `purgar` la tolera ausente (avisa en el log y no cuenta como fallo).

- **1022** (C07): migración de DATOS acotada e idempotente: pasa a `enviada` las liquidaciones `pendiente` cuyo desglose ya salió a RH (canal `correo`; en `ambos` solo las sin PDF) y deja evento `enviada` con origen 1022.
- **1023** (C19): disparador de solo agregar en `bitacora_auditoria` (rebota reescribir, borrar filas de menos de 365 días y TRUNCATE; deja pasar SET NULL de FKs y la purga 0155).
- **1024** (C03): función `cerrar_entregas_correo_a_mano` (solo service_role) con constancia en `bitacora_auditoria`; reemplaza el SQL suelto de cierre.
- **1025** (C35/N9): el freno de la 1019 cuenta también la nómina como evidencia, frena el renombre a «ZZZ » sin baja autorizada e indexa `liquidacion.revisada_por`. **Va después de la 1019.**
- **1026** (N7): columnas `liquidacion_desglose.decision_final`/`decision_final_en`, candado de la decisión final en «Necesitan atención».

**Orden:** 1016, 1017, 1018, 1019, 1020, 1021 (ver su sección abajo), 1022, 1023, 1024, 1025, 1026, una por una (ver «El procedimiento correcto»; nunca `db push`), con respaldo antes. Todas pueden ir antes del despliegue del código: ninguna rompe el código vigente (la 1021 incluso DEBE ir antes).

**Después:** `select proname from pg_proc where proname in ('marcar_lote_correo_enviado', 'purgar_cuerpo_webhook_tms', 'tenant_freno_borrado_fiscal');` debe dar las tres; `select pg_get_constraintdef(oid) from pg_constraint where conname = 'tenant_api_key_area_dominio';` debe incluir `ingesta_liquidaciones`; `select column_default from information_schema.columns where table_name = 'liquidacion_correo_config' and column_name = 'envia_operador';` debe dar `true`. Builds de Vercel que provoca aplicar esto: 0.

## Re-auditoría 1-dic-2026, segunda ronda (1027 y 1028) — [Histórico: ya aplicadas]

**Qué hacen.** Aditivas e idempotentes, con la reversa en su cabecera; ninguna cambia filas existentes.
- **1027** (C37/R07-07): función `bo_autorizar_pago_vendedor` (solo service_role). Autoriza un pago a vendedor con los pagos del vendedor bloqueados `for update` y el saldo recalculado en la misma transacción: dos autorizaciones simultáneas ya no pasan del saldo. Sin ella el código sigue por el camino anterior (sin candado por vendedor).
- **1028** (C35/R08-08): tope de tamaño (`file_size_limit`) en los buckets que no lo tenían: `agente-insumos` y `bus` 10 MB, `buzon-facturas` 25 MB, `qa-fotos`/`qa-evidencia` 20 MB, `liquidaciones` y `cartaporte-docs` 50 MB. Cada tope queda por encima de lo que el código sube hoy; no fija tipos MIME ni pisa topes previos.

**Orden:** después de la 1026, una por una (nunca `db push`), con respaldo antes. Pueden ir antes o después del despliegue del código.

**Después:** `select proname from pg_proc where proname = 'bo_autorizar_pago_vendedor';` debe dar una fila; `select id, file_size_limit from storage.buckets order by id;` no debe tener `null` en los siete buckets de la 1028 (los que existan). Builds de Vercel que provoca aplicar esto: 0.

## Re-auditoría 1-dic-2026, ronda 3 (1029) — [Histórico: ya aplicada]

**Qué hace.** Aditiva e idempotente, con la reversa en su cabecera; no cambia filas.
- **1029** (C22/R04-08): reescribe `corridas_fallidas_por_grupo` (misma firma, mismas columnas, solo service_role) sin la subconsulta correlacionada por fallo: el último ok/parcial se agrega una vez por agente y flota. Crea el índice parcial `agente_corrida_ultimo_ok_idx`. La llama el layout de `/admin` (hoy 294 ms de media). El código no cambia: sin la 1029 sigue funcionando con la formulación de la 0870.

**Orden:** después de la 1028, una sola (nunca `db push`), con respaldo antes. Puede ir antes o después del despliegue del código.

**Después:** `select indexname from pg_indexes where indexname = 'agente_corrida_ultimo_ok_idx';` debe dar una fila y `select count(*) from public.corridas_fallidas_por_grupo();` debe responder sin error. Builds de Vercel que provoca aplicar esto: 0.

## Re-auditoría 1-dic-2026, ronda 4 (1030) — R1: RLS de superadmin exige AAL2 — APLICADA EL 2-DIC-2026

**Estado.** Aplicada en producción el 2-dic-2026 (`db query -f` + registro con versión `1030`; humo con el superadmin real: AAL1 cerrado, AAL2 abierto, su fila legible). Lo que sigue es el procedimiento que se siguió y la reversa vigente; el hallazgo F7 del escaneo del 2-dic (la 1034, más abajo) endurece su helper.

**Qué hace.** `is_superadmin()`, `ve_finanzas()`, `administra_flota()` y `ve_operacion()` exigen `aal = 'aal2'` en el JWT SOLO en su rama de superadmin (flota_admin, contador y encargado no cambian). Sin esto, una sesión AAL1 de un superadmin lee todas las flotas por PostgREST con la llave anon, saltándose la guarda de la consola. Probada en Postgres real (`supabase/tests/1030_*.sql`): AAL1 cerrado, AAL2 abierto, service_role/worker/sin claims igual que antes, su propia fila de `app_user` sigue legible (lo que usa `session.ts`).

**Por qué NO se aplica sola.** No se pudo descartar con pruebas que algún camino de la app lea con el cliente de USUARIO (RLS) como superadmin en AAL1 (p. ej. con el interruptor de emergencia `desactivado-temporal` de `mfa.ts` la consola abre en AAL1 y, con la 1030, vería vacío). Decide el dueño.

**Orden:** (1) 1021 aplicada y revisada; (2) confirmar que el superadmin entra a `/admin` con su código HOY (AAL2 vivo) y tener abierta una sesión SQL de service_role; (3) aplicar la 1030 sola (nunca `db push`), con respaldo; (4) humo inmediato: el superadmin recarga `/admin`, `/admin/elegir-flota` y una flota con «ver como»; si algo sale vacío o con error de permisos, REVERSA.

**Válvula de reversa:** el bloque exacto está en la cabecera de `supabase/migrations/1030_r1_superadmin_exige_aal2.sql` (cuatro `create or replace` con los cuerpos de 0294/0324); no toca datos y se aplica en segundos con service_role. Mismo remedio si algún día se usa `desactivado-temporal`.

**Después:** `select public.sesion_aal2();` existe; como superadmin con sesión AAL2, `select public.is_superadmin();` = true. Builds de Vercel que provoca aplicar esto: 0.

## Re-auditoría 1-dic-2026, ronda 5 (1031 en adelante) — aplicadas el 1-dic-2026

**Estado.** 1031 a 1033 ya están registradas en producción (1-dic, 19:30). El texto de abajo es el procedimiento que se siguió.

**Orden:** después de la 1029, una por una (nunca `db push`), con respaldo antes. La **1030 es un borrador aparte y NO forma parte de esta tanda**; estas migraciones no la suponen aplicada. Todas son aditivas e idempotentes, con la reversa en su cabecera. Builds de Vercel que provoca aplicarlas: 0.

- **1031** (R2): tabla `superadmin_alta_factor` y las funciones `otorgar_alta_factor_superadmin(user_id, minutos, motivo)`, `alta_factor_superadmin_vigente`, `consumir_alta_factor_superadmin` (solo service_role). Autoriza el primer factor de un superadmin **sin redeploy**: `select public.otorgar_alta_factor_superadmin('<id de app_user>', 30, 'teléfono perdido');` (1 a 120 min, un solo uso, queda en `bitacora_auditoria`); la persona inscribe y verifica en Mi perfil, y la autorización se gasta al quedar reconocido el factor (si el registro falla no se gasta). La variable `LIKIDA_SUPERADMIN_ALTA_FACTOR` sigue funcionando igual. Sin la 1031 aplicada el código se comporta como hoy (solo cuenta la variable). Después: `select proname from pg_proc where proname like '%alta_factor_superadmin%';` debe dar tres filas.
- **1032** (C31/R8): reemplaza el disparador de la 1023 (**requiere la 1023 aplicada**) con una excepción acotada para anonimizar el `detalle` de `bitacora_auditoria` y agrega `anonimizar_bitacora_flota(tenant)` y `cerrar_flota(tenant, fecha_corte, simular := true)` (solo service_role). `cerrar_flota` por omisión **solo simula y cuenta** lo que hay de la flota por tabla; con `simular := false` apaga su canal de correo de liquidaciones, anonimiza el detalle de su bitácora (irreversible; dejar antes el respaldo y la instrucción escrita de la flota) y deja constancia en la bitácora. **No borra** operadores, contactos, GPS ni lo fiscal: el paso 5 de `docs/legal/CIERRE-FLOTA.md` sigue siendo manual (ese documento no se editó en esta ronda: su «Lo que falta» aún dice que la RPC no existe). Orden: después de la 1031; correr primero `select public.cerrar_flota('<tenant>', current_date);` (simulación) y revisar. Reversa en su cabecera. Después: `select proname from pg_proc where proname in ('cerrar_flota','anonimizar_bitacora_flota');` debe dar dos filas y `supabase/tests/1023_c19_bitacora_solo_agregar.sql` debe seguir pasando.
- **1033** (C35): nueve índices `create index if not exists` sobre FKs por tenant de tablas calientes de liquidaciones, entregas y atención (`liquidacion_entrega_correo`, `factura_proveedor` parcial, `vigia_conversacion` x3, `vigia_aviso_correo` x2, `incidencia`, `orquestador_escalacion`); la lista y el porqué están en su cabecera. No cambia datos; sin CONCURRENTLY (transaccional, como la 0684): si alguna de esas tablas fuera enorme en producción, crear antes el mismo índice con CONCURRENTLY. Quedan sin índice el resto de las FKs de la cuenta de la re-auditoría (tablas frías), a propósito. Después: `select count(*) from pg_indexes where indexname like '%\_fk\_idx' escape '\' and schemaname = 'public';` debe dar al menos 9.

**No hecho en esta ronda (decisión de producto, no se forzó):** C19, encender por omisión `LIKIDA_BITACORA_ACCESO_SUPERADMIN` (`acceso_superadmin.ts:18`, `banderas.ts`). El propio registro de banderas la deja a decisión del dueño en el Deploy 1 (retención D7 y si la flota ve esa bitácora; la 0997 se aplica a mano), y el registro, `docs/operacion/banderas.md` y sus pruebas asumen que ninguna bandera arranca encendida. Con la 0997 aplicada y D7 decidida, la decisión es cambiar a «activo salvo `inactivo`» en `bitacoraAccesoSuperadminActiva` y moverla de lista en `banderas.ts`.

## Escaneo Claude Security, 2-dic-2026 (1034 a 1036) — [Histórico: ya aplicadas]

**Orden:** una por una (NUNCA `supabase db push` NI `supabase migration repair`: ver el aviso de arriba), con `supabase db query --linked -f <archivo>` y registro en `supabase_migrations.schema_migrations`, con Javier presente. Todas son aditivas e idempotentes (`create or replace`), con su reversa exacta como comentario al final del archivo. **Antes que `[deploy]`**: `scripts/ci/compuerta-deploy.mjs` no construye si la base va atrás de la última migración del repo. Builds de Vercel que provoca aplicar cada una: 0.

- **1034** (F7): `sesion_aal2()` (el helper de la 1030) exige además que la sesión del JWT (`session_id` → `auth.sessions.factor_id`) la haya subido un factor de `superadmin_factor_aprobado` (1021) de la misma cuenta. Cierra el hueco por el que un TOTP propio, inscrito con una sesión AAL1 robada, abría la RLS por PostgREST aunque la consola lo rechazara. Pasa de `sql` INVOKER a `plpgsql` DEFINER con `search_path` vacío y EXECUTE solo para `service_role` (los cuatro wrappers siguen igual). **Depende de** `public.superadmin_factor_aprobado` (nace en la 1021, ya aplicada) y de `auth.sessions` de Supabase Auth.
  - **ANTES de aplicarla (solo lectura; si alguna falla, NO aplicar):** las dos consultas del encabezado de `supabase/migrations/1034_f7_sesion_aal2_factor_aprobado.sql`. Las sesiones AAL2 vivas del superadmin deben salir `reconocido = true`: si `auth.sessions.factor_id` viniera nulo en ellas, el superadmin perdería la RLS por PostgREST (la app no, porque lee con `service_role`).
  - **Después:** como el superadmin real, con su sesión AAL2 vigente `select public.is_superadmin();` = true, y con una sesión AAL1 = false.
  - **Reversa:** el comentario final de la 1034 (cuerpo exacto de la 1030); no toca datos.
- **1035** (F34): `ejecutar_arco_cancelacion_cuenta` (cuerpo exacto de la 0902) revoca además las llaves de API vivas que creó la cuenta cancelada (`tenant_api_key.revocada_en`) y lo deja en la constancia (`llaves_api_revocadas`). **Efecto operativo:** si la cuenta cancelada creó la llave que usa un TMS, esa integración deja de autenticar; otro dueño debe emitir una llave nueva ANTES de cancelar a quien la emitió (es el mismo trato que ya recibe la baja o la degradación desde el panel). **Después:** nada que verificar en datos hasta la primera cancelación ARCO real; su prueba SQL corre en `ci-postgres`.
- **1036** (F15): función NUEVA `reclamar_entregas_correo_equitativo(limite, ahora, lease)`: lo mismo que `reclamar_entregas_correo` (0787, no se toca) pero el tope de filas listas se reparte por TURNOS entre flotas, para que una flota con miles de entregas viejas no llene el reclamo de cada pasada del cron y deje sin turno a las demás. **El código ya la usa primero y cae solo a la 0787 si no existe o falla: aplicarla antes o después de `[deploy]` no rompe nada; hasta aplicarla el reparto equitativo del reclamo global no está activo** (el resto de la corrección F15, que es de código, sí). Aditiva e idempotente (`create or replace`); la reversa exacta es la primera línea del archivo (`drop function if exists public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer);`). **Después:** nada que verificar en datos; su prueba SQL corre en `ci-postgres`. Costo: numera las filas listas (cola viva, índice parcial `liquidacion_entrega_correo_cola_idx`), unos milisegundos con miles de filas.

## Fase 3 del rediseño (1037 y 1038) — roles por agente y «Próximamente» por flota — [Histórico: ya aplicadas]

**Orden:** una por una, con `supabase db query --linked -f <archivo>` y registro en `supabase_migrations.schema_migrations` (NUNCA `supabase db push` ni `migration repair`). Las dos son aditivas e idempotentes, con `-- REVERSA:` en la cabecera, y van ANTES que `[deploy]` (la compuerta lo exige). Builds de Vercel que provoca aplicarlas: 0.

- **1037** (roles por agente): amplía el CHECK `app_user_rol_dominio` con `finanzas`, `captura_cp`, `servicio_cliente`, `monitoreo` y `comprobantes` (además de los seis de la 0949). No toca RLS, funciones ni grants. **Antes:** la 0947 aplicada y verificada (lo único que impide que el JWT de un rol de agente lea dinero de su flota es su REVOKE). **Después:** `select pg_get_constraintdef(oid) from pg_constraint where conname='app_user_rol_dominio';` lista los once roles. **Si algo se rompe:** pasar a esos usuarios a otro rol y la reversa de la cabecera.
- **1038** («Próximamente» por flota): tabla NUEVA `tenant_agente_proximamente (tenant_id, agente)`; nace vacía, así que ninguna flota cambia hasta que se marque. Sin la tabla el código asume «ninguno en Próximamente» (igual que hoy). **Marcar una flota** (con el uuid real de la flota, nunca su nombre en el repo):
  ```sql
  insert into public.tenant_agente_proximamente (tenant_id, agente)
  values ('<uuid-de-la-flota>', 'vigia'), ('<uuid-de-la-flota>', 'conductor')
  on conflict do nothing;
  ```
  **Encender un agente** = borrar su fila (`delete from public.tenant_agente_proximamente where tenant_id = '<uuid>' and agente = 'vigia';`). El cambio se nota en el panel en menos de un minuto (caché de 30 s) y queda en `bitacora_auditoria` (`agente_proximamente.*`). **Después:** `select * from public.tenant_agente_proximamente;` y, en el panel de esa flota, el agente aparece con «Próximamente» y sin enlace.

## Factores reconocidos del superadmin (1021, re-auditoría 1-dic-2026, N1) — ANTES del despliegue

**Qué hace.** Tabla `superadmin_factor_aprobado` (deny-all salvo service_role) y función `reconocer_factores_superadmin_vigentes()`. Con el código de esta rama la consola del superadmin solo abre si **todos** sus factores TOTP verificados están reconocidos; un TOTP inscrito directo contra la API de Auth con una sesión AAL1 ya no abre nada. La migración corre la función una vez: reconoce los factores **ya verificados** de los superadmins activos, no borrados y **no baneados** (vía `respaldo_1021`). Así el superadmin legítimo que hoy tiene factor sigue entrando sin hacer nada.

**Orden (importa):**
1. **Primero banear** en Supabase Auth las cuentas de superadmin comprometidas o dormidas (hoy `2f1f3253`) y revocar sus sesiones: lo que la 1021 reconoce se acepta, y una cuenta baneada queda fuera.
2. Aplicar la 1021 (una por una, nunca `db push`). Revisar el `NOTICE` / el resultado de `select public.reconocer_factores_superadmin_vigentes();`: la lista `factores` debe tener solo los factores de las cuentas que reconoces. Si aparece uno que no, `delete from public.superadmin_factor_aprobado where factor_id = '<id>';` y quitar ese factor en Auth.
3. Desplegar el código. **Si el código sale antes que la 1021, la consola del superadmin no abre** («no se pudo comprobar el segundo factor», falla cerrada); la válvula documentada es `LIKIDA_SUPERADMIN_MFA=desactivado-temporal` mientras se aplica.

**Vías para reconocer un factor después:** (a) la normal: poner el id de la cuenta en `LIKIDA_SUPERADMIN_ALTA_FACTOR`, que la persona verifique su código en Mi perfil (eso lo anota con vía `mi_perfil`) y vaciar la variable; (b) excepcional, solo el dueño con service_role tras revisar la cuenta: volver a correr `select public.reconocer_factores_superadmin_vigentes();`, que reconoce los factores verificados vigentes de los superadmins no baneados y devuelve la lista.

**Después:** `select factor_id, user_id, via from public.superadmin_factor_aprobado;` con los factores esperados; humo: el superadmin entra a `/admin` con su código. Builds de Vercel que provoca aplicar esto: 0.

