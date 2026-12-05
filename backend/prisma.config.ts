import { defineConfig, env } from 'prisma/config';
import { loadEnv } from './src/env.ts';

loadEnv();

// Prisma 7 ya no lee la URL de la base desde schema.prisma: se configura aquí.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
