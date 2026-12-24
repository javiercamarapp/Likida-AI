#!/usr/bin/env bash
# Respaldo verificable de Supabase Storage.
#
# Solo lee del origen, nunca borra origen ni destino remoto, verifica tamaño y
# SHA-256 de cada objeto y publica tres artefactos atómicos:
# MANIFIESTO.json (máquina), MANIFIESTO.tsv (humano) y MANIFIESTO.sha256.
# Falla ante errores de API, rutas inseguras o un respaldo vacío no declarado.
#
# Variables:
#   NEXT_PUBLIC_SUPABASE_URL       URL del proyecto (obligatoria)
#   SUPABASE_SERVICE_ROLE_KEY      llave de respaldo (obligatoria)
#   RESPALDO_BUCKETS               buckets separados por espacios; si no se define,
#                                  se usa la lista única scripts/respaldo-buckets.txt.
#                                  Si se define y OMITE alguno de la lista única, falla
#                                  (A37-S04-10) salvo RESPALDO_PERMITIR_PARCIAL=true
#   RESPALDO_S3_DESTINO             s3://.../prefijo
#   RESPALDO_ALLOW_EMPTY=true      permite explícitamente un respaldo vacío
#   RESPALDO_REQUIRE_REMOTE=true   exige destino remoto (CI)
#
# Uso: bash scripts/respaldo-storage.sh /ruta/backup
set -euo pipefail
# RESPALDO_BUCKETS es configuración, no un patrón de archivos local.
set -f
ORIGEN_PWD="$(pwd -P)"
cd "$(dirname "$0")/.."
REPO_RAIZ="$(pwd -P)"

# A37-S04-01: el respaldo trae CFDI, comprobantes y liquidaciones de TODAS las
# flotas; el repo es PÚBLICO. Por omisión va FUERA del repo y un destino dentro
# del repo se rechaza (exit 2). Una ruta relativa se lee desde donde se invocó.
DESTINO="${1:-${RESPALDO_ROOT:-$HOME/likida-respaldos/storage}}"
case "$DESTINO" in /*) ;; *) DESTINO="$ORIGEN_PWD/$DESTINO" ;; esac
# Lista única de buckets (auditoría 35, R09-01): una prueba la cruza contra las
# migraciones. RESPALDO_BUCKETS, si se define, la sustituye por completo.
LISTA_BUCKETS="scripts/respaldo-buckets.txt" # ya estamos en la raíz del repo (cd de arriba)
[ -f "$LISTA_BUCKETS" ] || { echo "ERROR: falta $LISTA_BUCKETS." >&2; exit 2; }
LISTA_UNICA="$(sed 's/#.*//' "$LISTA_BUCKETS" | tr -s ' \t\n' ' ')"
if [ -z "${RESPALDO_BUCKETS:-}" ]; then
  RESPALDO_BUCKETS="$LISTA_UNICA"
elif [ "${RESPALDO_PERMITIR_PARCIAL:-false}" != "true" ]; then
  # A37-S04-10: una variable vieja (p. ej. la de GitHub con solo cuatro buckets) sustituía la lista única EN SILENCIO
  # y dejaba la evidencia fiscal fuera del respaldo. Una sustitución que omite algún bucket de la lista única es un
  # error; un respaldo parcial a propósito se declara con RESPALDO_PERMITIR_PARCIAL=true.
  OMITIDOS=""
  for b in $LISTA_UNICA; do
    case " $RESPALDO_BUCKETS " in *" $b "*) ;; *) OMITIDOS="$OMITIDOS $b" ;; esac
  done
  if [ -n "$OMITIDOS" ]; then
    echo "ERROR: RESPALDO_BUCKETS omite buckets de $LISTA_BUCKETS:$OMITIDOS." >&2
    echo "       Quita la variable (se usa la lista única) o declara el respaldo parcial con RESPALDO_PERMITIR_PARCIAL=true." >&2
    exit 2
  fi
fi
BUCKETS="$RESPALDO_BUCKETS"
REQUIRE_REMOTE="${RESPALDO_REQUIRE_REMOTE:-false}"
ALLOW_EMPTY="${RESPALDO_ALLOW_EMPTY:-false}"
URL="${NEXT_PUBLIC_SUPABASE_URL:-}"
LLAVE="${SUPABASE_SERVICE_ROLE_KEY:-}"

leer_env_local() {
  local clave="$1"
  if [ -n "${!clave:-}" ]; then printf '%s' "${!clave}"; return; fi
  [ -f .env.local ] || return
  sed -n "s/^${clave}=//p" .env.local | head -n1 | sed "s/^['\"]//;s/['\"]$//"
}

URL="${URL:-$(leer_env_local NEXT_PUBLIC_SUPABASE_URL)}"
LLAVE="${LLAVE:-$(leer_env_local SUPABASE_SERVICE_ROLE_KEY)}"
[ -n "$URL" ] || { echo "ERROR: falta NEXT_PUBLIC_SUPABASE_URL." >&2; exit 2; }
LLAVE="${LLAVE%$'\n'}"; LLAVE="${LLAVE%$'\r'}"
[ -n "$LLAVE" ] || { echo "ERROR: falta SUPABASE_SERVICE_ROLE_KEY." >&2; exit 2; }
case "$LLAVE" in *[[:space:]]*|*[[:cntrl:]]*) echo "ERROR: SUPABASE_SERVICE_ROLE_KEY trae espacios o saltos de línea." >&2; exit 2 ;; esac
command -v jq >/dev/null || { echo "ERROR: falta jq." >&2; exit 2; }
command -v curl >/dev/null || { echo "ERROR: falta curl." >&2; exit 2; }

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    echo "ERROR: se necesita sha256sum o shasum." >&2
    exit 2
  fi
}

# F136: los logs de Actions de este repo son públicos y las rutas llevan identificadores de flotas y de documentos. En una terminal
# se dice la ruta completa; en un log, solo el bucket y una huella corta de la ruta.
nombrar() {
  if [ -t 2 ]; then printf '%s/%s' "$1" "$2"; else
    printf '%s (objeto %.12s)' "$1" "$(printf '%s' "$1/$2" | sha256_file -)"
  fi
}

# aws sin rutas en la salida: solo dice qué paso falló y los códigos de error. El detalle completo, solo en una terminal.
aws_callado() {
  local paso="$1" estado=0 detalle="$TMP_DIR/aws.err"
  shift
  aws "$@" --only-show-errors >/dev/null 2>"$detalle" || estado=$?
  [ "$estado" -eq 0 ] && return 0
  echo "ERROR: falló $paso (aws salió con $estado, $(wc -l < "$detalle" | tr -d '[:space:]') línea(s) de error)." >&2
  if [ -t 2 ]; then cat "$detalle" >&2; else
    sed -nE 's/.*An error occurred \(([A-Za-z0-9]+)\).*/  código: \1/p' "$detalle" | sort | uniq -c >&2
  fi
  return "$estado"
}

validar_bucket() {
  local bucket="$1"
  case "$bucket" in
    ''|.|..|*[!A-Za-z0-9._-]*)
      echo "ERROR: nombre de bucket inseguro: $bucket" >&2
      exit 2
      ;;
  esac
}

codificar_ruta_url() {
  jq -rn --arg ruta "$1" '$ruta | split("/") | map(@uri) | join("/")'
}

ruta_dentro() {
  local candidata="$1" raiz="${2%/}"
  [[ "$candidata" == "$raiz" || "$candidata" == "$raiz/"* ]]
}

crear_directorio_confinado() {
  local raiz="$1" relativa="$2" actual="$1" parte
  local -a partes
  IFS='/' read -r -a partes <<< "$relativa"
  for parte in "${partes[@]}"; do
    [ -n "$parte" ] && [ "$parte" != "." ] && [ "$parte" != ".." ] || {
      echo "ERROR: componente de ruta inseguro: $(nombrar "${relativa%%/*}" "${relativa#*/}")" >&2
      return 1
    }
    actual="$actual/$parte"
    [ ! -L "$actual" ] || { echo "ERROR: directorio destino es symlink: $(nombrar "${relativa%%/*}" "${relativa#*/}")" >&2; return 1; }
    if [ -e "$actual" ]; then
      [ -d "$actual" ] || { echo "ERROR: componente destino no es directorio: $(nombrar "${relativa%%/*}" "${relativa#*/}")" >&2; return 1; }
    else
      mkdir -- "$actual"
    fi
  done
  actual="$(cd "$actual" && pwd -P)"
  ruta_dentro "$actual" "$raiz" || { echo "ERROR: directorio fuera del backup: $(nombrar "${relativa%%/*}" "${relativa#*/}")" >&2; return 1; }
  printf '%s' "$actual"
}

URL="${URL%/}"
destino_en_repo() {
  local d="${1%/}"
  [[ "$d" == "$REPO_RAIZ" || "$d" == "$REPO_RAIZ/"* ]]
}
# Antes de crear nada: rechazo léxico (incluye `..`).
destino_lexico="$(cd "$(dirname "$DESTINO")" 2>/dev/null && pwd -P || true)/$(basename "$DESTINO")"
if destino_en_repo "$destino_lexico" || destino_en_repo "$DESTINO"; then
  echo "ERROR: el destino ($DESTINO) cae dentro del repo (público). Usa una ruta fuera de $REPO_RAIZ." >&2
  exit 2
fi
mkdir -p "$DESTINO"
DESTINO="$(cd "$DESTINO" && pwd -P)"
# Y después de resolver symlinks.
if destino_en_repo "$DESTINO"; then
  echo "ERROR: el destino resuelto ($DESTINO) cae dentro del repo (público)." >&2
  exit 2
fi
TMP_BASE="${TMPDIR:-/tmp}"
TMP_DIR="$(mktemp -d "${TMP_BASE%/}/likida-respaldo.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT
OBJETOS="$TMP_DIR/objetos.tsv"
# F114: la llave va en un archivo solo del dueño y nunca en los argumentos de curl, que ve cualquier proceso del equipo. `printf` es
# interno de bash, así que tampoco pasa por ahí. El trap de arriba borra el archivo al salir.
CABECERAS="$TMP_DIR/cabeceras"
( umask 077; printf 'Authorization: Bearer %s\napikey: %s\n' "$LLAVE" "$LLAVE" > "$CABECERAS" )
unset LLAVE SUPABASE_SERVICE_ROLE_KEY
: > "$OBJETOS"

listar_bucket() {
  local bucket="$1" prefijo respuesta offset n nombre id bytes ruta
  local -a pendientes=("")
  local cabeza=0
  while [ "$cabeza" -lt "${#pendientes[@]}" ]; do
    prefijo="${pendientes[$cabeza]}"
    cabeza=$((cabeza + 1))
    offset=0
    while :; do
      respuesta="$(curl -sS -f --retry 3 --retry-delay 1 -X POST \
        "$URL/storage/v1/object/list/$bucket" \
        -H "@$CABECERAS" \
        -H 'Content-Type: application/json' \
        -d "$(jq -nc --arg p "$prefijo" --argjson o "$offset" \
          '{prefix:$p,limit:1000,offset:$o,sortBy:{column:"name",order:"asc"}}')")" \
        || { echo "ERROR: falló el listado de $(nombrar "$bucket" "$prefijo")." >&2; exit 1; }
      [ "$(jq -r 'type' <<<"$respuesta")" = "array" ] || {
        echo "ERROR: Storage devolvió un error al listar $bucket: $(jq -r 'if type == "object" then (.message // .error // "sin mensaje") else type end' <<<"$respuesta")" >&2
        exit 1
      }
      jq -e 'all(.[]; (.name | type) == "string" and (.name | length) > 0 and ((.name | test("[\\t\\n\\r]")) | not))' \
        <<<"$respuesta" >/dev/null || {
        echo "ERROR: Storage devolvió un nombre no representable en $(nombrar "$bucket" "$prefijo")." >&2
        exit 1
      }
      n="$(jq 'length' <<<"$respuesta")"
      [ "$n" -eq 0 ] && break
      while IFS=$'\t' read -r nombre id bytes; do
        ruta="${prefijo:+$prefijo/}$nombre"
        case "/$ruta/" in
          *'//'*|*'/../'*|*'/./'*|*$'\t'*|*$'\n'*|*$'\r'*)
            echo "ERROR: ruta de Storage insegura o no representable: $(nombrar "$bucket" "$ruta")" >&2
            exit 1
            ;;
        esac
        if [ "$id" = "null" ]; then
          pendientes+=("$ruta")
        else
          printf '%s\t%s\t%s\n' "$bucket" "$ruta" "$bytes" >> "$OBJETOS"
        fi
      done < <(jq -r '.[] | [.name, (.id // "null"), (.metadata.size // 0)] | @tsv' <<<"$respuesta")
      offset=$((offset + n))
      [ "$n" -lt 1000 ] && break
    done
  done
}

echo "Listando buckets: $BUCKETS"
for bucket in $BUCKETS; do
  validar_bucket "$bucket"
  listar_bucket "$bucket"
done
TOTAL="$(wc -l < "$OBJETOS" | tr -d '[:space:]')"
if [ "$TOTAL" -eq 0 ] && [ "$ALLOW_EMPTY" != "true" ]; then
  echo "ERROR: Storage devolvió cero objetos. Usa RESPALDO_ALLOW_EMPTY=true solo si es intencional." >&2
  exit 3
fi

TS="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
TSV_TMP="$TMP_DIR/MANIFIESTO.tsv"
JSON_TMP="$TMP_DIR/MANIFIESTO.json"
SHA_TMP="$TMP_DIR/MANIFIESTO.sha256"
: > "$TSV_TMP"; : > "$SHA_TMP"
BAJADOS=0
VERIFICADOS=0
while IFS=$'\t' read -r bucket ruta bytes; do
  validar_bucket "$bucket"
  case "$bytes" in ''|*[!0-9]*) echo "ERROR: tamaño inválido: $(nombrar "$bucket" "$ruta")" >&2; exit 1 ;; esac
  destino="$DESTINO/$bucket/$ruta"
  destino_padre="$(crear_directorio_confinado "$DESTINO" "$(dirname "$bucket/$ruta")")"
  destino="$destino_padre/$(basename "$ruta")"
  [ ! -L "$destino" ] || { echo "ERROR: destino local es symlink: $(nombrar "$bucket" "$ruta")" >&2; exit 1; }
  [ ! -e "$destino" ] || [ -f "$destino" ] || { echo "ERROR: destino local no es archivo: $(nombrar "$bucket" "$ruta")" >&2; exit 1; }

  # Nunca se reutiliza un archivo solo porque tiene el mismo tamaño: dos
  # versiones distintas pueden medir lo mismo. Se descarga a temporal, se
  # verifica y recién entonces se reemplaza atómicamente la copia local.
  temporal="$(mktemp "$TMP_DIR/objeto.XXXXXX")"
  ruta_url="$(codificar_ruta_url "$ruta")"
  curl -sS -f --retry 3 --retry-delay 1 -o "$temporal" \
    -H "@$CABECERAS" \
    "$URL/storage/v1/object/$bucket/$ruta_url" \
    || { echo "ERROR: no se pudo descargar $(nombrar "$bucket" "$ruta")." >&2; exit 1; }
  actual_bytes="$(wc -c < "$temporal" | tr -d '[:space:]')"
  actual_sha="$(sha256_file "$temporal")"
  [ "$actual_bytes" = "$bytes" ] || { echo "ERROR: tamaño inconsistente: $(nombrar "$bucket" "$ruta")" >&2; exit 1; }
  mv "$temporal" "$destino"
  BAJADOS=$((BAJADOS + 1))
  printf '%s\t%s\t%s\t%s\n' "$bucket" "$ruta" "$bytes" "$actual_sha" >> "$TSV_TMP"
  printf '%s  %s\n' "$actual_sha" "$bucket/$ruta" >> "$SHA_TMP"
  VERIFICADOS=$((VERIFICADOS + 1))
done < "$OBJETOS"

jq -Rn --arg created "$TS" --arg source "$URL" --argjson count "$VERIFICADOS" \
  '[inputs | select(length > 0) | split("\t") | {bucket:.[0],path:.[1],bytes:(.[2]|tonumber),sha256:.[3]}] |
   {format:"likida-storage-manifest",version:1,created_at:$created,source:$source,object_count:$count,objects:.}' \
  < "$TSV_TMP" > "$JSON_TMP"

mv "$TSV_TMP" "$DESTINO/MANIFIESTO.tsv"
mv "$JSON_TMP" "$DESTINO/MANIFIESTO.json"
mv "$SHA_TMP" "$DESTINO/MANIFIESTO.sha256"
printf '%s\n' "$TS" > "$DESTINO/RESPALDO_COMPLETADO_UTC"

if [ -n "${RESPALDO_S3_DESTINO:-}" ]; then
  command -v aws >/dev/null || { echo "ERROR: falta aws CLI para RESPALDO_S3_DESTINO." >&2; exit 2; }
  REMOTE_BASE="${RESPALDO_S3_DESTINO%/}"
  case "$REMOTE_BASE" in
    s3://?*) ;;
    *) echo "ERROR: RESPALDO_S3_DESTINO debe ser una URI s3:// explícita." >&2; exit 2 ;;
  esac
  echo "Sincronizando respaldo remoto sin --delete."
  # Los controles se publican después de los objetos y la marca va AL FINAL:
  # nunca existe un respaldo remoto declarado completo con objetos a medias.
  aws_callado 'la sincronización de los objetos' s3 sync "$DESTINO/" "$REMOTE_BASE/" \
    --exclude 'MANIFIESTO.*' --exclude 'RESPALDO_COMPLETADO_UTC'
  aws_callado 'la copia de MANIFIESTO.tsv' s3 cp "$DESTINO/MANIFIESTO.tsv" "$REMOTE_BASE/MANIFIESTO.tsv"
  aws_callado 'la copia de MANIFIESTO.json' s3 cp "$DESTINO/MANIFIESTO.json" "$REMOTE_BASE/MANIFIESTO.json"
  aws_callado 'la copia de MANIFIESTO.sha256' s3 cp "$DESTINO/MANIFIESTO.sha256" "$REMOTE_BASE/MANIFIESTO.sha256"
  REMOTE_CHECK="$TMP_DIR/manifiesto-remoto.json"
  aws_callado 'la relectura del manifiesto remoto' s3 cp "$REMOTE_BASE/MANIFIESTO.json" "$REMOTE_CHECK"
  cmp -s "$DESTINO/MANIFIESTO.json" "$REMOTE_CHECK" || {
    echo "ERROR: el manifiesto remoto no coincide con el local." >&2
    exit 1
  }
  aws_callado 'la copia de RESPALDO_COMPLETADO_UTC' s3 cp "$DESTINO/RESPALDO_COMPLETADO_UTC" "$REMOTE_BASE/RESPALDO_COMPLETADO_UTC"
elif [ "$REQUIRE_REMOTE" = "true" ]; then
  echo "ERROR: RESPALDO_REQUIRE_REMOTE=true exige RESPALDO_S3_DESTINO." >&2
  exit 2
else
  echo "ADVERTENCIA: no se configuró destino remoto; solo existe copia local." >&2
fi

echo "OK: $VERIFICADOS objeto(s), $BAJADOS descarga(s), manifiesto y hashes verificados en $DESTINO."
