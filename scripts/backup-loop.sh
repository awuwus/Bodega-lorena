#!/bin/sh
# Servicio "backup" de docker-compose: hace un respaldo todos los días a BACKUP_HOUR (hora de Lima).
# Si al arrancar no hay un respaldo de las últimas 20 horas, hace uno enseguida.
set -u
HOUR=${BACKUP_HOUR:-3}
STATUS="${BACKUP_DIR:-./respaldos}/ultimo-respaldo.json"

echo "▶ Respaldos diarios a las ${HOUR}:00 ($(date +%Z)). Nube: ${RCLONE_REMOTE:-no configurada}"
if [ -z "$(find "$STATUS" -mmin -1200 2>/dev/null)" ]; then
  sh /scripts/backup.sh || true
fi

while true; do
  now=$(date +%s)
  next=$(date -d "$(date +%Y-%m-%d) $(printf '%02d' "$HOUR"):00:00" +%s)
  [ "$next" -le "$now" ] && next=$((next + 86400))
  sleep $((next - now))
  sh /scripts/backup.sh || true
done
