import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.ts';
import { loadEnv, requireEnv } from './env.ts';

/**
 * Crea el cliente de Prisma 7 con el adaptador nativo de PostgreSQL (node-postgres).
 *
 * La sesión se fija en UTC: el adaptador envía las fechas como hora UTC sin
 * zona horaria, y si el servidor usa America/Lima (como el contenedor de
 * docker-compose) las guardaría 5 horas corridas. Los reportes por día
 * convierten explícitamente con AT TIME ZONE 'America/Lima'.
 */
export function createPrismaClient(): PrismaClient {
  loadEnv();
  const adapter = new PrismaPg({
    connectionString: requireEnv('DATABASE_URL'),
    options: '-c TimeZone=UTC',
  });
  return new PrismaClient({ adapter });
}
