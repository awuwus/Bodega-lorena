#!/bin/sh
# ─────────────────────────────────────────────────────────────────────────────
# Restaura un respaldo. ¡REEMPLAZA los datos actuales por los del respaldo!
#
#   En el servidor (con la app detenida para que nadie venda mientras tanto):
#     docker compose --env-file .env.production stop app
#     docker compose --env-file .env.production exec backup sh /scripts/restore.sh /respaldos/2026-12-03_0300
#     docker compose --env-file .env.production start app
#
#   Si el respaldo está solo en la nube, primero bájalo:
#     docker compose --env-file .env.production exec backup rclone copy nube-cifrada:2026-12-03_0300 /respaldos/2026-12-03_0300
# ─────────────────────────────────────────────────────────────────────────────
set -eu
DIR=${1:-}
if [ -z "$DIR" ] || [ ! -f "$DIR/bodega.dump" ]; then
  echo "Uso: restore.sh <carpeta-del-respaldo>   (debe contener bodega.dump)" >&2
  exit 1
fi

echo "Vas a reemplazar TODOS los datos actuales por el respaldo de: $DIR"
if [ "${RESTORE_CONFIRM:-}" != "RESTAURAR" ]; then
  printf 'Escribe RESTAURAR para continuar: '
  read -r answer
  [ "$answer" = "RESTAURAR" ] || { echo "Cancelado."; exit 1; }
fi

echo "▶ Comprobando el respaldo…"
(cd "$DIR" && sha256sum -c SHA256SUMS)

echo "▶ Restaurando la base de datos…"
if [ -n "${DATABASE_URL:-}" ]; then
  pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --dbname="$DATABASE_URL" "$DIR/bodega.dump"
else
  pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction --dbname="${PGDATABASE:-bodega}" "$DIR/bodega.dump"
fi

if [ -f "$DIR/fotos.tar.gz" ] && [ -n "${UPLOADS_DIR:-}" ]; then
  echo "▶ Restaurando las fotos…"
  mkdir -p "$UPLOADS_DIR"
  tar -xzf "$DIR/fotos.tar.gz" -C "$UPLOADS_DIR"
fi
echo "✔ Respaldo restaurado. Vuelve a iniciar la app."
