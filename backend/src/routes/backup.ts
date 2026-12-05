import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Router } from 'express';
import type { ApiBackupRun, ApiBackupStatus } from '@bodega/shared';

/**
 * Estado del respaldo diario (solo dueña). El servicio "backup" de docker-compose
 * escribe ultimo-respaldo.json en BACKUP_DIR; aquí solo se lee para mostrarlo en Ajustes.
 */
export function backupRoutes(): Router {
  const router = Router();

  router.get('/status', async (_req, res) => {
    const dir = process.env.BACKUP_DIR;
    const status: ApiBackupStatus = { configured: Boolean(dir), last: null };
    if (dir) {
      try {
        const raw = JSON.parse(await readFile(join(dir, 'ultimo-respaldo.json'), 'utf8')) as Partial<ApiBackupRun>;
        if (typeof raw.at === 'string' && !Number.isNaN(Date.parse(raw.at))) {
          status.last = {
            at: raw.at,
            ok: raw.ok === true,
            folder: String(raw.folder ?? ''),
            sizeKb: Number(raw.sizeKb) || 0,
            cloud: raw.cloud === true,
            error: String(raw.error ?? ''),
          };
        }
      } catch {
        // Aún no hay respaldo (o el archivo está a medio escribir): se informa como "sin respaldo".
      }
    }
    res.json(status);
  });

  return router;
}
