#!/usr/bin/env bash
# Funciones compartidas por aplicar / revertir / verificar `cinco_agentes`. Se hace `source`; no se ejecuta solo.
# Nunca imprime DATABASE_URL (lleva la contraseña): solo el host, y la ruta del archivo de entorno si se usó.

perfil_uso_error() { echo "$1" >&2; exit 2; }

# Lee DATABASE_URL de un archivo de entorno SIN ejecutarlo (ni imprimirlo). Acepta `DATABASE_URL=...` o `export DATABASE_URL=...`.
perfil_cargar_env_file() {
  local ruta="$1" linea
  [ -f "$ruta" ] || perfil_uso_error "❌ No existe el archivo de entorno: $ruta"
  linea="$(grep -E '^[[:space:]]*(export[[:space:]]+)?DATABASE_URL=' "$ruta" | tail -1 || true)"
  [ -n "$linea" ] || perfil_uso_error "❌ $ruta no define DATABASE_URL."
  linea="${linea#*DATABASE_URL=}"
  linea="${linea%\"}"; linea="${linea#\"}"; linea="${linea%\'}"; linea="${linea#\'}"
  DATABASE_URL="$linea"
}

perfil_validar_uuid() {
  printf '%s' "$1" | grep -Eq '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' \
    || perfil_uso_error "❌ '$1' no es un UUID."
}

perfil_requerir_db() {
  DB="${DATABASE_URL:-}"
  [ -n "$DB" ] || perfil_uso_error "❌ Falta DATABASE_URL (o --env-file <ruta>)."
  command -v psql >/dev/null 2>&1 || perfil_uso_error "❌ Falta psql."
  perfil_rechazar_url_ambigua   # antes de leer el host: cubre aplicar, revertir y verificar (también en solo lectura)
  perfil_guardar_contrasena
  perfil_exigir_tls
}

# F115: los argumentos de un proceso los ve cualquier usuario del equipo. La contraseña sale de la URL y pasa a psql en un archivo de
# contraseñas temporal, solo del dueño, que se borra al salir; `$DB` queda sin ella y ya se puede usar como argumento.
perfil_guardar_contrasena() {
  local esquema="${DB%%://*}" resto="${DB#*://}" authority cola usuario clave
  authority="${resto%%[/?]*}"; cola="${resto#"$authority"}"
  case "$authority" in *@*) ;; *) return 0 ;; esac
  usuario="${authority%@*}"
  case "$usuario" in *:*) ;; *) return 0 ;; esac
  clave="${usuario#*:}"
  DB="$esquema://${usuario%%:*}@${authority##*@}$cola"
  [ -n "$clave" ] || return 0
  # De la forma de URL (%XX) al texto real; las diagonales inversas propias se protegen antes de interpretar.
  clave="$(printf '%s' "$clave" | sed -e 's/\\/\\\\/g' -e 's/%\([0-9A-Fa-f][0-9A-Fa-f]\)/\\x\1/g')"
  clave="$(printf '%b.' "$clave")"; clave="${clave%.}"
  case "$clave" in *$'\n'*|*$'\r'*) perfil_uso_error "❌ La contraseña de DATABASE_URL trae un salto de línea." ;; esac
  # En ese archivo `:` y la diagonal inversa van escapados.
  clave="$(printf '%s' "$clave" | sed -e 's/\\/\\\\/g' -e 's/:/\\:/g')"
  PERFIL_DIR_SECRETO="$(mktemp -d "${TMPDIR:-/tmp}/likida-perfil.XXXXXX")"
  trap 'rm -rf "$PERFIL_DIR_SECRETO"' EXIT
  trap 'exit 130' INT TERM HUP
  ( umask 077; printf '*:*:*:*:%s\n' "$clave" > "$PERFIL_DIR_SECRETO/pgpass" )
  export PGPASSFILE="$PERFIL_DIR_SECRETO/pgpass"
  unset PGPASSWORD DATABASE_URL
}

# TLS verificado contra toda base que no esté en esta máquina: sin él, quien esté en medio de la red puede hacerse pasar por la base. En
# libpq los parámetros de la URL mandan sobre las variables PGSSL*, así que los ssl* que traiga se quitan y aquí se fijan los buenos; las
# variables se dejan iguales para la CLI de Supabase. El loopback sigue como estaba (la pila local no habla TLS; un túnel ya va cifrado).
# PERFIL_SSLROOTCERT: el certificado raíz de una base que no sea de Supabase.
perfil_exigir_tls() {
  local ca base query parte resto ruta
  case "$(perfil_host)" in 127.0.0.1|localhost|::1) return 0 ;; esac
  ca="${PERFIL_SSLROOTCERT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/ci/certs/supabase-root-2021.crt}"
  if [ ! -r "$ca" ]; then
    echo "❌ No se puede leer el certificado raíz ($ca). Sin él no se comprueba con qué base se habla, y no se conecta." >&2; exit 4
  fi
  base="${DB%%\?*}"; query=""
  case "$DB" in *\?*) resto="${DB#*\?}&" ;; *) resto="" ;; esac
  while [ -n "$resto" ]; do
    parte="${resto%%&*}"; resto="${resto#*&}"
    [ -n "$parte" ] || continue
    # El nombre se compara ya decodificado: `%73slmode` también es sslmode.
    case "$(printf '%b' "$(printf '%s' "${parte%%=*}" | sed 's/%\([0-9A-Fa-f][0-9A-Fa-f]\)/\\x\1/g')" | tr '[:upper:]' '[:lower:]')" in
      ssl*|gssencmode|requiressl) ;;
      *) query="$query$parte&" ;;
    esac
  done
  ruta="$(printf '%s' "$ca" | sed -e 's/%/%25/g' -e 's/ /%20/g' -e 's/&/%26/g' -e 's/?/%3F/g' -e 's/=/%3D/g')"
  DB="$base?${query}sslmode=verify-full&sslrootcert=$ruta"
  export PGSSLMODE=verify-full PGSSLROOTCERT="$ca"
  echo "Conexión con TLS verificado. Si la base no presenta un certificado de esa raíz, psql lo dirá y no se hace nada." >&2
}

# Host de la URL (sin usuario ni contraseña): postgres://u:p@HOST:5432/db -> HOST
perfil_host() {
  local h="${DB#*://}"
  h="${h#*@}"; h="${h%%/*}"; h="${h%%\?*}"
  case "$h" in \[*\]*) h="${h%%\]*}"; h="${h#\[}" ;; *) h="${h%%:*}" ;; esac
  printf '%s' "$h"
}

# Puerto de la URL (el de la pila local de Supabase por defecto no es el 5432): postgres://u:p@HOST:54322/db -> 54322
perfil_puerto() {
  local h="${DB#*://}" resto
  h="${h#*@}"; h="${h%%/*}"; h="${h%%\?*}"
  case "$h" in
    \[*\]:*) resto="${h##*\]:}" ;;
    \[*\]) resto="" ;;
    *:*) resto="${h##*:}" ;;
    *) resto="" ;;
  esac
  printf '%s' "${resto:-5432}"
}

# A37-S04-08: «local» ya no es solo el NOMBRE del host. Un túnel `ssh -L 5432:produccion:5432` hace que producción
# se vea como localhost; por eso, además de un host de loopback, el puerto tiene que ser el de la pila local de
# Supabase (54322) o uno declarado a propósito en PERFIL_PUERTOS_LOCALES (lista separada por espacios).
# Cualquier otra cosa cae en la ruta «remota»: --produccion y confirmación con el UUID de la flota.
perfil_es_local() {
  local host puerto p
  host="$(perfil_host)"; puerto="$(perfil_puerto)"
  case "$host" in 127.0.0.1|localhost|::1) ;; *) return 1 ;; esac
  for p in ${PERFIL_PUERTOS_LOCALES:-54322}; do
    [ "$puerto" = "$p" ] && return 0
  done
  return 1
}

# Rehúsa (exit 4) toda URL cuyo host real pueda diferir del que lee perfil_host: libpq deja que host=, hostaddr= y service=
# en la query manden sobre el authority, y que el authority lleve varios hosts separados por coma. Solo se acepta
# postgres:// o postgresql:// (una cadena `clave=valor` tampoco se interpreta aquí).
perfil_rechazar_url_ambigua() {
  local sin_esquema authority resto query decodificada
  case "$DB" in postgres://*|postgresql://*) ;; *)
    echo "❌ DATABASE_URL debe ser una URL postgres:// o postgresql:// (otras formas pueden esconder el host real)." >&2; exit 4 ;;
  esac
  sin_esquema="${DB#*://}"
  authority="${sin_esquema%%[/?]*}"
  case "$authority" in *,*)
    echo "❌ La URL lista varios hosts; se rechaza porque el host real puede no ser el local." >&2; exit 4 ;;
  esac
  case "$sin_esquema" in *\?*) query="${sin_esquema#*\?}" ;; *) query="" ;; esac
  if [ -n "$query" ]; then
    decodificada="$(printf '%b' "$(printf '%s' "$query" | sed 's/%\([0-9A-Fa-f][0-9A-Fa-f]\)/\\x\1/g')" | tr '[:upper:]' '[:lower:]')"
    if printf '%s' "$decodificada" | grep -Eq '(^|&)[[:space:]]*(host|hostaddr|service|password|passfile)[[:space:]]*='; then
      echo "❌ La URL trae host=, hostaddr=, service=, password= o passfile= en la query: cambian el destino que se valida o dejan la contraseña a la vista. Quítalo." >&2
      exit 4
    fi
  fi
  # Las variables de libpq que cambian el destino por fuera de la URL no se heredan.
  unset PGHOST PGHOSTADDR PGSERVICE PGSERVICEFILE
  resto="${authority#*@}"
  case "$resto" in *@*) echo "❌ La URL tiene más de un '@' en el authority; ambigua." >&2; exit 4 ;; esac
}

# Rehúsa host no local salvo --produccion Y confirmación interactiva (escribir el UUID de la flota).
# $1 = 0|1 (se pasó --produccion), $2 = UUID, $3 = acción para el mensaje.
perfil_guardia_host() {
  local produccion="$1" tenant="$2" accion="$3" host respuesta
  host="$(perfil_host)"
  if perfil_es_local; then echo "Base LOCAL ($host:$(perfil_puerto)): $accion sin confirmación extra."; return 0; fi
  if [ "$produccion" != "1" ]; then
    echo "❌ El host '$host:$(perfil_puerto)' no se reconoce como la pila local (127.0.0.1/localhost en el puerto 54322, o uno de PERFIL_PUERTOS_LOCALES). Este script rehúsa $accion contra una base que podría ser remota sin --produccion." >&2
    exit 4
  fi
  if [ ! -t 0 ]; then
    echo "❌ Base remota ('$host') con --produccion: se exige confirmación interactiva y no hay terminal." >&2
    exit 4
  fi
  echo "⚠️  Vas a $accion en la base REMOTA '$host' para la flota $tenant." >&2
  printf 'Para confirmar, escribe el UUID de la flota: ' >&2
  read -r respuesta
  if [ "$respuesta" != "$tenant" ]; then echo "❌ Confirmación distinta. No se hizo nada." >&2; exit 4; fi
}

# Escribe el estado previo (tenant_perfil + interruptor_tenant de ESA flota) en ~/likida-respaldos/perfil/<fecha>-<tenant8>.json
# y deja la ruta en $RESPALDO. Se hace ANTES de cambiar nada; si falla, el script aborta.
perfil_respaldar() {
  local tenant="$1" dir="$HOME/likida-respaldos/perfil" fecha
  fecha="$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$dir"; chmod 700 "$dir"
  RESPALDO="$dir/${fecha}-${tenant%%-*}.json"
  psql "$DB" -X -v ON_ERROR_STOP=1 -v tenant="$tenant" -tA > "$RESPALDO" <<'SQL'
select json_build_object(
  'tenant_id', :'tenant'::text,
  'respaldado_en', now(),
  'tenant_perfil', (select coalesce(json_agg(t order by t.tenant_id), '[]'::json) from public.tenant_perfil t where t.tenant_id = :'tenant'::uuid),
  'interruptor_tenant', (select coalesce(json_agg(i order by i.pipeline), '[]'::json) from public.interruptor_tenant i where i.tenant_id = :'tenant'::uuid),
  -- Puede faltar (migración 0785 sin aplicar): to_regclass la trata como «sin tabla», nunca como error.
  'liquidacion_correo_config', (case when to_regclass('public.liquidacion_correo_config') is null then null
    else (select coalesce(json_agg(c), '[]'::json) from public.liquidacion_correo_config c where c.tenant_id = :'tenant'::uuid) end)
);
SQL
  chmod 600 "$RESPALDO"
  [ -s "$RESPALDO" ] || { echo "❌ El respaldo quedó vacío: $RESPALDO. No se cambia nada." >&2; exit 5; }
  echo "Respaldo del estado previo: $RESPALDO"
}

# Huella del estado de la flota (para comparar antes/después): md5 de tenant_perfil + interruptor_tenant, sin el instante.
perfil_huella() {
  psql "$DB" -X -v ON_ERROR_STOP=1 -v tenant="$1" -tA <<'SQL'
select md5(
  coalesce((select string_agg(perfil, ',' order by tenant_id) from public.tenant_perfil where tenant_id = :'tenant'::uuid), '')
  || '|' ||
  coalesce((select string_agg(pipeline || ':' || apagado::text || ':' || coalesce(motivo, ''), ',' order by pipeline)
              from public.interruptor_tenant where tenant_id = :'tenant'::uuid), '')
  || '|' ||
  -- Puede faltar (migración 0785 sin aplicar): to_regclass la trata como «sin tabla» (cadena fija), nunca como error.
  (case when to_regclass('public.liquidacion_correo_config') is null then 'sin-0785'
    else coalesce((select string_agg(canal || ':' || activa::text, ',' order by tenant_id)
                     from public.liquidacion_correo_config where tenant_id = :'tenant'::uuid), '') end)
);
SQL
}

# A37-S04-05: ¿esta respuesta de curl es una NEGACIÓN del perfil? $1 = código HTTP, $2 = redirect_url. El perfil niega
# redirigiendo a /dashboard (3xx cuyo destino, sin host ni query, es /dashboard) o con 403. Cualquier otra cosa
# (200, redirección a otro lado, «error» de curl) NO prueba que la ruta esté cerrada.
perfil_ruta_negada() {
  local codigo="$1" destino="${2:-}" ruta
  case "$codigo" in
    403) return 0 ;;
    3[0-9][0-9])
      ruta="${destino#*://}"; ruta="/${ruta#*/}"; ruta="${ruta%%[?#]*}"; ruta="${ruta%/}"
      [ "$ruta" = "/dashboard" ] && return 0 ;;
  esac
  return 1
}
