# Likida

Liquidación de viajes de flotas de carga en México, por WhatsApp. El operador
manda comprobantes, un motor los cuadra contra el anticipo y la política, y
entrega la liquidación en PDF.

## Los dos paneles

- `/admin` — la consola interna de Likida (superadmin). Costo de IA, flotas, agentes.
  Cruza TODOS los tenants a propósito. Quién más puede leer sin filtrar la flota
  (crons, guardias, `lib/admin/*`) está en una lista cerrada, con su razón, en
  `supabase/pruebas-aislamiento/consultas_admin_filtran_tenant.test.ts`: una
  consulta nueva sin `tenant_id` la pone en rojo.
- `/dashboard` — el panel del CLIENTE (flota_admin, contador, encargado y los
  seis roles por agente, que solo ven el suyo), todo filtrado al tenant. La
  librería de UI viva es `src/app/ui-proto`; `src/app/ui-v2` se está drenando:
  lo nuevo va en `ui-proto`.

## Reglas que NO se rompen

**Nunca inventar una cifra.** Es la regla que define al producto: el contralor
va a cruzar lo que ve contra su PDF y su contador. Si no hay dato real:
- se dice qué falta y por qué (`Vacio` de `ui-proto`),
- no se rellena con datos de ejemplo, ni con ceros que parezcan medición.
Una estimación se puede mostrar, pero declarada y con su supuesto a la vista
(ver `MINUTOS_CAPTURA_MANUAL` en `lib/likida/analytics.ts`).

**Un rótulo tiene que ser verdad.** Si dice "del periodo", la consulta filtra
por fecha. Si un filtro está en pantalla, mueve TODO lo que hay debajo.

**El formato de cifras vive solo en `lib/formato.ts`.** `formato_suelto.test.ts`
falla si aparece `toLocale*String` o `Intl.NumberFormat` en otro archivo; las
excepciones están ahí, cada una con su razón. Una cifra
fiscal que se lee distinto en dos pantallas se lee como dos cálculos.

**Fallar cerrado y decirlo.** supabase-js reporta errores POR VALOR: sin
comprobar `error` explícitamente, una base caída se lee como "no hay nada", y
el panel afirma "aún no hay liquidaciones" estando ciego. Ver `exigir()` y
`traerTodo()` en `lib/likida/pg.ts` (PostgREST recorta a 1,000 filas en silencio).

## Trampas ya pisadas (no volver a caer)

- `gasto.ocr_raw` está MUERTA — `repo.ts` escribe `ocr_confianza`/`ocr_extra`.
  La prueba de que algo pasó por OCR es `ocr_confianza`.
- `politica_gasto` (la tabla) está muerta. La política viva es
  `tenant.config.politica`, vía `getConfig()`.
- `wa_mensaje_procesado` NO tiene `tenant_id`: no se puede atribuir a una flota.
- `viaje.estatus` solo admite `abierto | en_cuadre | liquidado` (constraint
  `viaje_estatus_dominio`). `app_user.rol` admite 11 (constraint
  `app_user_rol_dominio`, 1037): superadmin, flota_admin, contador, encargado,
  vendedor, y uno por agente que solo ve el suyo: nomina, finanzas, captura_cp,
  servicio_cliente, monitoreo, comprobantes (`operador` se retiró en la 0086).
- `cliente`, `unidad`, `tarifa`, `factura_emitida`, `pago_recibido`, `posicion` y
  `geocerca` SÍ EXISTEN (migs. 0047-0050), y `viaje` tiene `km_recorridos` e
  `ingreso_flete`. **Ya tienen escritor**: si vas a construir uno, búscalo antes.
  - `cliente`, `unidad`, `tarifa`, **`factura_emitida` y `pago_recibido` ya
    tienen quien las escriba** (el panel, `POST /v1/{viajes,unidades}` y
    `facturacion_escritura.ts` desde `/dashboard/facturacion`; el pago entra por
    la RPC `registrar_pago_tx`). **Y desde el 29-ago-2026 también** `posicion` (dos escritores:
    el pin del chofer por WhatsApp en `processor.ts` y el poller del conector
    GPS en `conectores/sincronizar_gps.ts` vía `/api/cron/gps`), `cotizacion`
    (el cotizador de la 0225, `cotizador/lector.ts`), `mantenimiento` (el
    taller de la 0209, `mantenimiento.ts`) y **`ticket_mensaje`** (el ciclo de
    soporte de la 0268, `likida/soporte.ts` — responder, tomar, cerrar y
    reabrir, con las dos pantallas cableadas: /admin/soporte y
    /dashboard/soporte). Las cuatro se listaban abajo como huérfanas y hacía
    semanas que no lo eran. El caso de `ticket_mensaje` es el que más costaba:
    tenía dos LECTORES y cero escritores, y por eso la alarma «sin respuesta»
    del agente de Éxito era insatisfacible por construcción.
  - **`terminal` (patios) ya tiene escritor** (1-oct-2026, W2 «producto»):
    `/dashboard/patios` crea, edita y borra patios; `terminales.ts` asigna
    operadores, unidades y jefes de tráfico (`app_user.terminal_id`, 0460) y las
    plantillas de carga masiva traen la columna «patio». Un jefe con patio solo
    corrige lo de su patio (`lib/auth/patio.ts`).
  - `geocerca` ya la escriben `conductor/repo_validacion.ts` y `peajes/repo.ts`, e
    `invitacion` la escribe `lib/auth/invitaciones.ts`. Muertas de facto:
    `campania`/`envio_mensaje` (las sustituyó `campana`, 0123).
  - Producción YA tiene datos de clientes: nada de pruebas ni siembras contra esa base.

  El historial de esta línea es la advertencia: hasta el 4-ago decía "no
  existen" y le prohibía a cada agente construir sobre tablas ya aplicadas;
  después dijo "nadie las escribe" y mandaba a escribir un escritor duplicado.
  Antes de usar cualquiera, mira si tiene filas; si no, la pantalla dice qué falta.
- **Permisos del catálogo operativo (W2).** Corregir operadores, unidades y
  jornadas es `puedeEditarCatalogoOperativo` (dueño, soporte y jefe de tráfico),
  NO `puedeAdministrar` (dinero y configuración, solo dueño). El alcance de un
  jefe con patio lo decide la BASE por id y tenant (`terminalDeRegistro`/
  `terminalDeJornada`), nunca el formulario, y falla cerrado si no se pudo leer.
- **Un solo sistema de avisos/diálogos** (`ui-proto/{resultado,notificaciones,
  capas}.tsx`; los de `admin/ui/` son reenvíos. Ver DESIGN.md §3): no se escribe
  un `Aviso` local ni un `confirm()` nuevo.
- `requireSessionTenant(destino, sp?, querystring?)` (21-oct-2026) recibe un
  tercer argumento OPCIONAL: el querystring real de la página
  (`querystringCompleto(sp)` en `dashboard/sufijo.ts`), que cuelga del
  `next=` del redirect a /login — antes SIEMPRE se perdía porque el redirect
  solo usaba el `destino` literal hardcodeado por cada caller.
  `resolverTenantEfectivo` lo reenvía igual. Lo pasan las páginas con filtros o
  paginación (búscalas con `grep querystringCompleto`); el resto sigue sin
  pasarlo (comportamiento idéntico a antes, el argumento es opcional) hasta
  que alguien lo adopte. `dashboard/sufijo.ts` (`sufijoTenant`) sigue
  resolviendo la OTRA mitad: `?tenant=`/`?vista=`/`?rol=` entre links
  internos, no a través de este redirect.

## Cómo se verifica

1. `npm run typecheck` y `npm run lint:ratchet` (lo que exige el CI) — limpios.
2. `npx vitest run` — más de 37,000 pruebas (la cifra crece; no la cites de memoria).
   El CI la corre con cobertura y falla bajo los umbrales de `vitest.config.ts`.
3. **Mirar el render.** Medir no sustituye a mirar. Las páginas están detrás de
   sesión, así que para verlas: `npm run build` compila todas, y para un
   screenshot se levanta un preview temporal bajo `src/app/zzz-preview-*` que
   importe el componente REAL (nunca una copia — una copia verifica la copia),
   se borra al terminar. Chrome headless con `--force-prefers-reduced-motion`,
   si no el screenshot cae a mitad de la animación de count-up.

## Despliegue

**El push a `master` ya NO despliega solo.** Desde el 5-ago-2026, `vercel.json`
trae un `ignoreCommand` que construye únicamente si **el asunto** (la primera
línea) del commit lleva la bandera. Lee solo el asunto a propósito: leyendo el
mensaje completo, cualquier commit que *mencione* desplegar disparaba un build. Antes se redesplegaba producción en cada push, con un build por
cada arreglo menor.

- **Para publicar:** pon la bandera en la PRIMERA LÍNEA del commit, o usa
  **Redeploy** en el panel de Vercel sobre el último deployment.
- **Los pushes a GitHub no cambian.** La gráfica de contribuciones cuenta
  commits, no builds; puedes seguir subiendo a `master` todo el día.
- **El modo de falla es silencioso:** si olvidas la bandera, el push se ve
  normal en GitHub y el sitio se queda con la versión anterior sin avisar.
  Antes de enseñarle algo a alguien, confirma que el último deployment
  corresponda a tu último commit.
- **Migraciones ANTES que `[deploy]`:** el `ignoreCommand` corre
  `scripts/ci/compuerta-deploy.mjs`, que lee `migracion.base` de `/api/health`
  y NO construye si la base va atrás de la última `supabase/migrations`
  (`[deploy:forzar]` la salta a la vista; `salud-produccion.yml` pinta el
  mismo veredicto en rojo).

`NEXT_PUBLIC_APP_URL` debe ser `https://app.likida.ai`; si no coincide con el
Site URL de Supabase (Auth → URL Configuration), el login deja la cookie en otro
dominio y el usuario queda fuera de su propia cuenta.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
