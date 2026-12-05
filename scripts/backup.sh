#!/bin/sh
# ─────────────────────────────────────────────────────────────────────────────
# Respaldo de la bodega: base de datos + fotos de productos, con copia a la nube.
#
#   En el servidor lo corre solo el servicio "backup" de docker-compose (todos los días).
#   A mano:  docker compose --env-file .env.production exec backup sh /scripts/backup.sh
#   En tu PC: DATABASE_URL=postgresql://... npm run backup
#
# Variables:
#   DATABASE_URL            postgresql://usuario:clave@host:5432/base  (o PGHOST, PGUSER, PGPASSWORD, PGDATABASE)
#   UPLOADS_DIR             carpeta de las fotos subidas (opcional)
#   BACKUP_DIR              dónde se guardan los respaldos (por defecto ./respaldos)
#   BACKUP_KEEP_DAYS        días que se guardan en este equipo (por defecto 14)
#   RCLONE_REMOTE           destino en la nube, ej. "nube-cifrada:" (vacío = solo en este equipo)
#   BACKUP_KEEP_CLOUD_DAYS  días que se guardan en la nube (por defecto 90)
#
# Deja el resultado en $BACKUP_DIR/ultimo-respaldo.json: la app lo muestra en Ajustes → Respaldos.
# ─────────────────────────────────────────────────────────────────────────────
set -eu

BACKUP_DIR=${BACKUP_DIR:-./respaldos}
KEEP=${BACKUP_KEEP_DAYS:-14}
KEEP_CLOUD=${BACKUP_KEEP_CLOUD_DAYS:-90}
REMOTE=${RCLONE_REMOTE:-}
STAMP=$(date +%Y-%m-%d_%H%M)
DEST="$BACKUP_DIR/$STAMP"
STATUS="$BACKUP_DIR/ultimo-respaldo.json"
CLOUD=false

mkdir -p "$DEST"

# Si algo falla, se anota en el estado (la dueña lo ve en Ajustes) y se sale con error.
write_status() { # ok error
  size=$(du -sk "$DEST" 2>/dev/null | cut -f1)
  error=$(printf '%s' "${2:-}" | tr '"\\\n' "'/ ")
  printf '{"at":"%s","ok":%s,"folder":"%s","sizeKb":%s,"cloud":%s,"error":"%s"}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$STAMP" "${size:-0}" "$CLOUD" "$error" > "$STATUS.tmp"
  mv "$STATUS.tmp" "$STATUS"
}
STEP="inicio"
on_exit() {
  code=$?
  [ "$code" -eq 0 ] && return
  write_status false "Falló en: $STEP"
  # Una copia a medias no sirve para restaurar: se borra (si solo falló la nube, la copia local se queda).
  [ -f "$DEST/SHA256SUMS" ] || rm -rf "$DEST"
  echo "✖ El respaldo falló en: $STEP" >&2
}
trap on_exit EXIT

# 1) Base de datos (formato propio de PostgreSQL: comprimido y se restaura con pg_restore)
STEP="copiar la base de datos"
if [ -n "${DATABASE_URL:-}" ]; then
  pg_dump --format=custom --no-owner --no-privileges --dbname="$DATABASE_URL" --file="$DEST/bodega.dump"
else
  pg_dump --format=custom --no-owner --no-privileges --file="$DEST/bodega.dump"
fi
STEP="comprobar la copia de la base"
pg_restore --list "$DEST/bodega.dump" > /dev/null

# 2) Fotos de productos subidas desde la app
if [ -n "${UPLOADS_DIR:-}" ] && [ -d "$UPLOADS_DIR" ]; then
  STEP="copiar las fotos"
  tar -czf "$DEST/fotos.tar.gz" -C "$UPLOADS_DIR" .
fi

STEP="calcular sumas de control"
(cd "$DEST" && sha256sum * > SHA256SUMS)

# 3) Copia a la nube (cifrada si el remoto de rclone es de tipo "crypt")
if [ -n "$REMOTE" ]; then
  case "$REMOTE" in
    *:) CLOUD_ROOT=$REMOTE; CLOUD_DEST="$REMOTE$STAMP" ;;          # "nube:"        -> nube:2026-12-03_0300
    *) CLOUD_ROOT=${REMOTE%/}; CLOUD_DEST="${REMOTE%/}/$STAMP" ;;  # "nube:bodega/" -> nube:bodega/2026-12-03_0300
  esac
  STEP="subir a la nube ($REMOTE)"
  rclone copy "$DEST" "$CLOUD_DEST" --retries 5 --low-level-retries 10
  CLOUD=true
  STEP="limpiar copias viejas en la nube"
  rclone delete "$CLOUD_ROOT" --min-age "${KEEP_CLOUD}d" || true
  rclone rmdirs "$CLOUD_ROOT" --leave-root --min-age "${KEEP_CLOUD}d" || true
fi

# 4) Borra en este equipo los respaldos de más de $KEEP días
STEP="limpiar respaldos viejos"
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]_[0-9][0-9][0-9][0-9]' -mtime +"$KEEP" -exec rm -rf {} +

write_status true ""
echo "✔ Respaldo listo: $DEST ($(du -sh "$DEST" | cut -f1))$([ "$CLOUD" = true ] && echo ' · copiado a la nube')"
