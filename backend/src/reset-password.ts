/**
 * Recupera el acceso si alguien olvidó su contraseña (por ejemplo, la dueña):
 *
 *   en tu PC (desarrollo):  npm run user:reset-password -- admin
 *   en el servidor:         docker compose --env-file .env.production exec app node backend/dist/reset-password.js admin
 *
 * Genera una contraseña nueva al azar, la muestra UNA sola vez, reactiva al usuario
 * y cierra todas sus sesiones abiertas. Hay que cambiarla después en Ajustes.
 */
import { createPrismaClient } from './db.ts';
import { hashPassword, randomPassword } from './lib/password.ts';

const username = process.argv[2]?.trim().toLowerCase();
if (!username) {
  console.error('Uso: reset-password <usuario>   (ej. admin)');
  process.exit(1);
}

const prisma = createPrismaClient();
try {
  const user = await prisma.user.findUnique({ where: { username } });
  if (!user) {
    const all = await prisma.user.findMany({ select: { username: true, role: true }, orderBy: { id: 'asc' } });
    console.error(`✖ No existe el usuario "${username}". Usuarios: ${all.map((u) => `${u.username} (${u.role === 'OWNER' ? 'dueña' : 'cajero'})`).join(', ')}`);
    process.exitCode = 1;
  } else {
    const password = randomPassword(12);
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password), isActive: true } }),
      prisma.authSession.deleteMany({ where: { userId: user.id } }),
    ]);
    console.log(`✔ Nueva contraseña para "${user.username}" (${user.name}):\n\n    ${password}\n`);
    console.log('  Anótala: no se vuelve a mostrar. Se cerraron sus sesiones abiertas.');
  }
} finally {
  await prisma.$disconnect();
}
