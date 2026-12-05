// Empaqueta la API en un solo archivo (dist/server.js) para producción.
// - Incluye el código propio y @bodega/shared (que es TypeScript sin compilar).
// - Deja afuera las dependencias de npm (express, prisma, pg...): se instalan en la imagen.
import { build } from 'esbuild';

await build({
  entryPoints: { server: 'src/server.ts', bootstrap: 'src/bootstrap.ts', 'reset-password': 'src/reset-password.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  packages: 'external',
  // El cliente de Prisma generado vive en src/generated y sí se empaqueta.
  alias: { '@bodega/shared': '../shared/src/index.ts' },
  logLevel: 'info',
});
