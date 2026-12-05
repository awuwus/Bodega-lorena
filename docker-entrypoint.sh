#!/bin/sh
set -e
cd /app/backend
# La clave de ejemplo de la base de datos no se acepta en un servidor real.
case "${DATABASE_URL:-}" in
  *://bodega:bodega@*|*://bodega:@*)
    echo "✖ POSTGRES_PASSWORD falta o es la de ejemplo ('bodega'). Pon una clave larga en .env.production." >&2
    exit 1 ;;
esac
echo "▶ Aplicando migraciones…"
node ../node_modules/prisma/build/index.js migrate deploy
echo "▶ Preparando la cuenta de la dueña…"
node dist/bootstrap.js
# SEED_DEMO=1 carga el catálogo y 30 días de ventas de ejemplo (solo si la base está vacía).
if [ "$SEED_DEMO" = "1" ]; then
  echo "▶ Cargando datos de demostración…"
  node --import tsx prisma/seed.ts || true
fi
echo "▶ Iniciando la bodega…"
exec node dist/server.js
