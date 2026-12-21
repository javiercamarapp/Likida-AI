# El runbook de llaves — qué está configurado y qué falta, con dueño (16-ago-2026)

Auditado comparando `.env.example` (54 vars) contra Vercel production (31) y
`.env.local` (26) — solo NOMBRES, ningún valor se leyó. Regla de lectura: una
var ausente con default en código NO es un hueco; una ausente que apaga una
función SÍ, y se dice cuál.

## ✅ COMPLETO en producción (nada que hacer)

- **WhatsApp Cloud API**: token, phone id, verify token, app secret.
- **Supabase**: URL, anon, service role.
- **OpenRouter** (todo el stack de modelos + override del OCR barato).
- **QStash entero**: `UPSTASH_QSTASH_TOKEN` + `QSTASH_CURRENT_SIGNING_KEY` +
  `QSTASH_NEXT_SIGNING_KEY` + URL — la cola de facturación firma y verifica.
- **Resend** (envío + secret del webhook), **Sentry**, **CRON_SECRET** (todos los
  crons de `vercel.json`: hoy 20), **cofre** (`LIKIDA_COFRE_LLAVE`), `NEXT_PUBLIC_APP_URL`.
  (`LIKIDA_DEDUP_FOTOS` YA NO EXISTE: el hash de la foto se calcula siempre
  desde DAT-01 —una protección de dinero que una env var podía apagar es una
  protección que un despliegue apagó sin que nadie lo notara.)

## 🔴 Falta en Vercel y APAGA algo — dueño: Javier (minutos)

| Var | Qué apaga | De dónde sale |
|---|---|---|
| `GITHUB_TOKEN` | La sección de PRs abiertos de `/admin/tu-turno` dice «Falta conectar GitHub» | github.com → Settings → Developer settings → Fine-grained token, READ-only del repo likida.ai |
| ~~`UPSTASH_REDIS_REST_URL` + `_TOKEN`~~ | **YA ESTÁ EN PRODUCCIÓN** (verificado 22-ago-2026, auditoría prod SEG-1). Se deja el renglón tachado, no borrado, porque el estado se puede perder al recrear el proyecto: sin ellas el rate limit vuelve al modo LOCAL POR INSTANCIA (cada lambda cuenta por su lado — quien insiste reparte y multiplica el techo) y el piso de una hora de `alertarOperador` también. Cómo comprobarlo sin entrar a Vercel: `curl -s https://app.likida.ai/api/health` → `"ratelimit":"redis"`. | upstash.com → Redis → Create database (free) → REST API |

Además, **no es env pero es config pendiente**: el webhook de entrega de
Resend debe apuntar a `https://app.likida.ai/api/correo/eventos` (panel de
Resend → Webhooks) — sin eso `entrega_estado` de la cola nunca se llena.

## 🟡 Falta y ESPERA su momento (no se configura antes de tiempo)

| Var | Espera a | Nota |
|---|---|---|
| `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` | Activar cobro (primer cliente) | Sin ellas no hay botón de pago — el panel lo dice |
| `FACTURAPI_SECRET_KEY` | La ENTIDAD LEGAL con RFC (Fase C) | Timbrado de la mensualidad SaaS |
| `META_ADS_TOKEN` | Tener campañas de ads | Solo lectura de gasto + pausar |
| `FACTURACION_MODO` + `FACTURACION_MANDATO_ACEPTADO` | Mandato firmado con revisión legal | **Ausentes = emisión APAGADA = correcto por diseño** (el candado de dos llaves) |

## 🔵 Cal.com — integración CRM (configuración explícita)

| Var | Uso | Nota operativa |
|---|---|---|
| `CALCOM_API_URL` | Provisioning y reconciliación de reservas | Default `https://api.cal.com`; cambiar solo para un endpoint compatible |
| `CALCOM_API_KEY` | Provisionar webhooks y leer `/v2/bookings` | Llave solo servidor; sin ella provisioning/reconciliación quedan reportando configuración faltante |
| `CALCOM_WEBHOOK_SECRET` | Verificar HMAC del endpoint `/api/webhook/calcom` | Obligatoria para aceptar eventos; no sustituir por la API key |
| `CALCOM_EVENT_TYPE_ID` | Limitar provisioning y reconciliación al event type | Opcional; si está vacía se procesan todos los event types |

El webhook registra cada evento una sola vez en `comercial_evento` y liga la reserva
a un prospecto por el correo que el reservante teclea en Cal.com
(`prospecto.correo_normalizado`). **Likida no verifica ese correo**, y hoy ni
`calcom_webhook.ts` ni la RPC `aplicar_evento_calcom_tx` exigen un `tenant_id` en el
metadata del event type (este runbook lo prometía y no existe).

Hallazgo F17 del escaneo de seguridad del 2-dic-2026 (BAJO): quien agende con el
correo de un prospecto que aún no llegó a `demo` puede moverlo de estado; agendar y
cancelar lo deja en `cancelled`, fuera del pool de los agentes de ventas.
Mitigación que se hace en Cal.com, no en el repo: activar «Require booker email
verification» en el event type, y fijar `CALCOM_EVENT_TYPE_ID` (vacío = se procesan
todos). Pendiente de decisión: enlaces de reserva con una referencia firmada por
prospecto, y si `cancelled` debe seguir sacando al lead del pool.

## ⚪ Ausentes con DEFAULT en código (opcionales, cero urgencia)

Los tunables `LIKIDA_TOPE_*` (7 de tiempos + correo frío + runner ×2),
`LIKIDA_CHAT_TOPE_DIA_USD` (default $1), `LIKIDA_COPILOTO_TOPE_TURNOS_DIA`
(default 300), `LLM_RAZONAMIENTO_OCR`, `RATELIMIT_REDIS_FALLA_CERRADO`,
`LIKIDA_CAPTURAS_DIR`/`LIKIDA_CHROMIUM_PATH` (solo dev local). Se declaran en
`.env.example` para que el override exista; su ausencia usa el default.

## 💻 `.env.local` (la Mac) — estado

Tiene lo que las 21 rutinas y el dev necesitan (Supabase, OpenRouter,
WhatsApp, `LIKIDA_WA_JAVIER`). Los que le "faltan" contra el example son de
SERVIDOR (webhooks firmados, Sentry, QStash) y no aplican en local — los
webhooks nunca llegan a la laptop. Sin acción.

## 🔑 La llave que desbloquea TODO lo demás (Supabase)

Las migraciones 0115–0125 están escritas y verificadas en CI; producción no
las tiene y cada cierre de liquidación ya grita `corridas.no_registrada`.
La secuencia completa es UN comando una vez que exista la credencial:

    SUPABASE_ACCESS_TOKEN=sbp_xxx bash scripts/aplicar-migraciones-y-humos.sh

(o con `SUPABASE_DB_URL='postgresql://...'` — cualquiera de las dos). El
script: aplica → verifica cada pieza nueva contra la base real → corre humos
→ imprime el comando del `[deploy]`. El token se usa solo en ese proceso y
se revoca al terminar.
