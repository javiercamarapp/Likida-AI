# Runbook de incidentes S1, S2 y S3

CT-INF-16 (F5, 4-nov-2026). Este documento junta en un solo lugar lo que ya existe disperso: la matriz de severidad que aplica
`src/lib/admin/guardia.ts`, los primeros pasos de `docs/conocimiento/DEPLOY.md` («Algo se rompió»), el rollback de
`.github/workflows/rollback-production.yml` y los interruptores de `src/lib/likida/interruptores.ts`. No inventa herramientas nuevas.

Quién lee esto: quien reciba un aviso de `ALERTA_EMAIL` (hoy, Javier). Lo que NO existe todavía y se dice a propósito: segundo
destinatario, `ALERTA_WA` definido en Vercel y monitor externo independiente de la plataforma (INF-10, panel de Javier).

## 1. Qué severidad es

| Sev. | Definición | Ejemplos reales del repo | Quién la detecta |
|---|---|---|---|
| **S1** | El sistema **miente o ejecuta de más**: una cifra falsa afirmada, un mensaje o CFDI que no debía salir, dinero mal calculado, datos de una flota vistos por otra. | Liquidación cerrada con monto equivocado; WhatsApp a quien no correspondía; fuga entre flotas. | Una persona o Sentry. **Ningún código lo detecta**: `guardia.ts` no deriva S1 de la bandeja y lo declara en vez de fingir. |
| **S2** | **Una función dejó de operar, pero nada miente**; o un plazo legal está por vencer. | Corrida de agente en fallo; fuente ciega de la bandeja; ticket con SLA vencido; ARCO a menos de 5 días del plazo (LFPDPPP art. 31); `/api/health` en `degraded`; llave de IA caída (`llm.credencial_caida`); tope de IA al 100 % (`presupuesto_ia.tope_tenant`). | Bandeja (corrida en fallo, fuente ciega, SLA vencido, ARCO): `guardia.ts` la clasifica y `/api/cron/guardia` (cada 5 min) manda un correo por `ALERTA_EMAIL` por cada S1/S2 **nuevo**. `/api/health` `degraded`: `salud-produccion`. Llave de IA y tope de IA: **no pasan por la clasificación de la guardia**; son correos directos de `alertarOperador` (ver nota abajo). |
| **S3** | Espera una decisión humana; **el sistema opera**. | Ticket dentro de SLA; ARCO dentro de plazo; talachas, facturas de proveedor o liquidaciones por revisar; tope de IA al 80 % (`presupuesto_ia.tope_80`). | La bandeja `/admin/escalaciones`: se ve al abrirla y **no manda correo**. Excepción: el tope de IA al 80 % no está en la bandeja, solo llega como correo de `alertarOperador`. |

**Qué manda correo y qué no, según el código.** Todo aviso al operador es un correo de `alertarOperador` a `ALERTA_EMAIL` (con
tope de un correo por evento por hora; sin `ALERTA_EMAIL` no sale nada y solo queda en el log). El segundo canal, `ALERTA_WA` (WhatsApp, solo
dinero y `guardia.*`), existe en el código pero hoy no está definido en Vercel (sección 7). Quién lo dispara:

- `/api/cron/guardia` (cada 5 min) clasifica la bandeja y manda `guardia.incidente_nuevo` solo por S1/S2 nuevos o fuentes ciegas
  nuevas; además `guardia.base_inalcanzable`, `guardia.base_volvio` y `guardia.app_sin_respuesta`. Un incidente solo se da por
  «visto» si el correo salió; si no salió, se reintenta en la siguiente pasada.
- `llm.credencial_caida` lo manda `src/lib/llm/credencial.ts` al primer 401/402/403 de una llamada al modelo (no la guardia). La
  sonda de llave (que también avisa si falta `OPENROUTER_API_KEY`) y el barrido de topes de IA (`presupuesto_ia.tope_80` y
  `presupuesto_ia.tope_tenant`) solo corren si `IA_GOBIERNO=encendido`, colgados del cron de la guardia, una pasada de cada tres
  (~15 min). El aviso de tope se registra en la base una vez por flota, día y nivel; si el correo no sale, la marca se libera y el
  siguiente barrido lo reintenta.

Regla de duda: ante la duda entre S1 y S2, es **S1** hasta demostrar que ningún dato falso salió. Un guardia que se calla es peor
que no tener guardia (la fuente ciega es S2 por sí misma).

## 2. Los primeros diez minutos (todas las severidades)

1. **Confirmar el pulso.** `curl -s -H "x-health-token: $HEALTH_TOKEN" https://app.likida.ai/api/health`. Mirar `status`,
   `checks.db`, `checks.crons` y `migracion.{atras,adelante,motivo}`. **El token no es opcional en este paso:** sin él la ruta
   contesta sólo el pulso público (`{"ok":true,"status":"ok","acceso":"publico","version":…,"hora":…}`) y vuelve ANTES de tocar
   la base, así que diría `ok` con la base caída y los crons muertos, y los campos de arriba no vendrían. `degraded` con
   `migracion.atras > 0` es la base sin migraciones que el código ya pide; `adelante > 0` es el esquema aplicado con un build
   sin publicar. Ver `DEPLOY.md`, punto 6 de «Algo se rompió».
2. **Mirar el issue `salud-produccion`** en GitHub: si hay uno abierto, ya trae el motivo y la corrida que lo abrió.
3. **Logs.** `vercel logs https://app.likida.ai --since 1h`. La retención de esa vista es corta y no hay log drain: si el
   incidente importa, copiar las líneas antes de cerrar la pestaña. Los identificadores salen como huella `id:xxxxxxxxxxxx`
   (`huellaId` de `src/lib/logger.ts` convierte un UUID a su huella).
4. **Anotar la hora de inicio** (hora de México) y qué flotas pudieron verse afectadas. Sin esa nota la bitácora del incidente
   no se puede reconstruir.

## 3. S1 — el sistema miente o ejecuta de más

Objetivo: **dejar de hacer daño primero, entender después.**

1. **Apagar lo que ejecuta.** Interruptores (`/admin/observabilidad`, menú «Salud › Observabilidad», o ⌘K): `global` corta todos los crons de agentes; los hay por
   agente (`agente:liquidacion`, `agente:facturas`, `agente:cobranza`, `agente:conductores`, `agente:peajes`, `agente:proveedores`,
   `agente:ventas`, `agente:redactor`). Sin fila = encendido; un interruptor ilegible falla **cerrado** (apagado) y avisa.
   Apagado es neutro para el health, pero después de 3 días (`DIAS_APAGADO_ALERTA`) el health lo avisa: no dejarlo olvidado.
2. **Si el defecto está en el último build: rollback.** GitHub → Actions → «Vercel rollback production» → `deployment_url`
   (el deployment estable anterior, HTTPS explícito) y `confirmation` = `ROLLBACK_PRODUCTION`. Verificar después con `/api/health`
   que `version` cambió. **Un rollback no deshace migraciones**: si el build nuevo traía una, revisar `migracion.adelante` y no
   revertir el esquema sin respaldo previo (ver `docs/operacion/restauracion-guion-y-acta.md`).
3. **Contener los datos.** Si salió algo al cliente (WhatsApp, correo, PDF, CFDI), listar a quién y cuándo desde la bitácora
   del agente; **no** mandar correcciones al cliente desde el sistema: lo decide Javier. Si lo que salió o se vio son datos
   personales (de un operador, de un contacto o de quien usa el panel), además corre el reloj legal: seguir la **sección 8**.
4. **Preservar evidencia** antes de corregir: líneas de log, filas afectadas (consulta de solo lectura), versión del build.
5. **Corregir con una prueba que reproduzca el caso**, no solo el síntoma.
6. **Cerrar.** Reencender los interruptores uno por uno, verificar con una flota de prueba y dejar nota en el wiki
   (qué falló, desde cuándo, a quién tocó, qué lo detectó y qué lo hubiera detectado antes).

## 4. S2 — algo dejó de operar, nada miente

1. Identificar **qué función** y desde cuándo: `/admin/salud-sistema` (menú «Salud › Estado»: latidos por cron) y `/admin/escalaciones` (menú «Bandeja › Escalaciones»).
2. Casos frecuentes:
   - **Cron muerto o `parcial`**: leer el `detalle` del latido; si es un hueco de configuración declarado (falta una variable),
     llega por `alertarHuecoConfiguracion` una vez por semana y no es una regresión.
   - **Llave de IA caída** (`llm.credencial_caida`, `claseDeStatus`): 401 = llave inválida, 402 = saldo agotado, 403 = permiso o
     moderación. Con 401/402 repetidos el circuito corta las llamadas (60 s) y el sistema degrada a determinístico. Rotar o
     recargar en el panel de OpenRouter y `credencialExito` lo cierra solo; si `IA_GOBIERNO=encendido`, la sonda (cada 15 min,
     `GET /api/v1/key`) lo confirma sin gastar tokens. El 18-23 de octubre la llave estuvo muerta sin que nadie lo supiera: por
     eso existe el aviso al primer fallo.
   - **Tope de IA al 100 %** (`presupuesto_ia.tope_tenant`): subir `tenant.config.presupuestoLlmUsdDia` de esa flota solo si es un
     día legítimo de volumen; si no, buscar qué agente se comió el presupuesto (`/admin/consumo`).
   - **WhatsApp sin fotos**: token caducado, ver «Rotar el token de WhatsApp» en `DEPLOY.md`.
   - **Base inalcanzable**: la guardia avisa una vez por racha por `ALERTA_EMAIL` (sin tocar la base) y avisa cuando vuelve.
3. **ARCO a menos de 5 días del plazo**: es S2 por incumplimiento legal inminente, no por falla técnica; se atiende hoy.
4. Si la función estuvo caída más de un turno de operación, avisar a las flotas afectadas con un texto de Javier, no automático.

## 5. S3 — se atiende en el día

Entran a la lista del día de `/admin/escalaciones`. No despiertan a nadie. Se revisan con el borrador que la guardia ya armó; si
un S3 envejece pasa a S2 por regla (SLA vencido, ARCO a 5 días).

## 6. Qué NO hacer

- No correr migraciones ni `supabase config push` para «arreglar rápido» en producción (ver `DEPLOY.md`).
- No borrar filas para que un panel «cuadre»: un cero solo es cero cuando alguien lo midió.
- No subir un tope de IA o un interruptor sin anotar quién, cuándo y por qué.
- No prometerle tiempos al cliente desde el sistema.

## 7. Lo que falta fuera del código (se dice, no se disimula)

| Falta | Quién | Efecto mientras no esté |
|---|---|---|
| Monitor externo (UptimeRobot o equivalente) a `/api/health` | Javier (gasto, decisión D10) | Si cae TODA la plataforma, la guardia tampoco corre y nadie avisa. |
| `ALERTA_WA` en Vercel (Sensitive) | Javier | Las alertas de dinero y de la guardia solo llegan por correo. |
| Segundo destinatario de alertas | Javier | Un solo punto de falla humano. |
| `IA_GOBIERNO=encendido` y migración 0990 aplicada | Javier (corre la migración) | Sin la sonda de llave ni el aviso de tope al 80 %; el aviso al 100 % y al primer 401/402/403 sí funcionan. |

## 8. Vulneración de datos personales

Agregado el 30-nov-2026 (auditoría, C31 · H13-08). Antes, el aviso a la flota dependía de que alguien se acordara.

**Qué es.** Cualquier pérdida, destrucción, robo, copia, uso, acceso o tratamiento no autorizado de datos personales, o un daño,
alteración o modificación no autorizada (LFPDPPP vigente, deber de seguridad del responsable y del encargado). Ejemplos del
producto: un Excel de nómina enviado al buzón equivocado o a uno personal, una flota que ve datos de otra, una liga o un
archivo de Storage expuesto, una llave filtrada con acceso a la base, un correo de prueba con datos reales.

**Quién avisa a quién.** Para los datos de los operadores, Likida es **persona encargada**: el responsable es la flota. Likida
avisa a la flota; la flota decide y avisa a sus operadores (titulares) cuando la vulneración afecte de forma significativa sus
derechos patrimoniales o morales. Para los datos de quien usa el panel y de los prospectos, Likida es responsable y avisa
directamente a los titulares.

### 8.1 Pasos y plazos

| Cuándo | Qué | Quién |
|---|---|---|
| De inmediato | Contener: los pasos 1 a 4 de la sección 3 (apagar, revertir, listar a quién salió, preservar evidencia). Pedir el borrado de copias que no debían existir y guardar la respuesta. | Quien la detecta, con Javier |
| Antes de 24 h | Valorar si es **significativa**: ¿hay datos patrimoniales (nómina, descuentos, cuentas, montos), de salud, de familia (pensión alimenticia) o de identificación? ¿cuántos titulares? ¿la copia sigue fuera de control? Ante la duda, es significativa. | Javier |
| Antes de **72 h** desde que se supo | Aviso **por escrito** a la flota responsable con la plantilla de 8.2, aunque la valoración siga abierta (se completa después). | Javier |
| Cuando la flota lo decida | Aviso a los titulares. Likida le entrega a la flota la lista de afectados y un borrador; no les escribe por su cuenta. | La flota |
| Al cerrar | Fila en el registro de 8.3 y postmortem en el wiki privado (no en este repo: es público). | Javier |

### 8.2 Plantilla para la flota

> Asunto: Aviso de vulneración de datos personales — [fecha]
>
> Les informamos, como persona encargada del tratamiento, que el [fecha y hora] detectamos [qué ocurrió, en una frase].
> Datos afectados: [categorías, sin copiar los datos]. Titulares afectados: [número] ([lista anexa, por canal seguro]).
> Medidas tomadas: [contención y estado de las copias]. Lo que recomendamos: [p. ej., avisar a los operadores, vigilar cobros].
> Lo que falta por saber y cuándo lo sabremos: [...]. Contacto para este caso: [nombre y correo de privacidad de Likida].

### 8.3 Registro de vulneraciones

Una fila por caso, también cuando se concluye que **no** fue significativa (la conclusión es lo que se audita). El registro
vive en el wiki privado, no en este repo, porque nombraría flotas.

| Fecha detectada | Fecha de aviso a la flota | Qué pasó | Datos y titulares | Significativa (sí/no y por qué) | Medidas | Estado |
|---|---|---|---|---|---|---|

**Pendiente fuera del código:** que el abogado revise el criterio de «significativa» y la plantilla, y que el contrato con
cada flota (DPA, `docs/legal/01-DPA-PLANTILLA.md`) fije el mismo plazo de 72 h.
