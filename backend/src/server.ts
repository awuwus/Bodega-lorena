import { createApp } from './app.ts';
import { createPrismaClient } from './db.ts';

const prisma = createPrismaClient();
const app = createApp(prisma);

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

const server = app.listen(port, host, () => {
  console.log(`✔ API de la bodega escuchando en http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`\n${signal}: cerrando...`);
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
