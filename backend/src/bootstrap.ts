/**
 * Primer arranque en producción: si no hay ningún usuario, crea la cuenta de la dueña
 * con ADMIN_USERNAME (por defecto "admin") y ADMIN_PASSWORD. Si ya hay usuarios no hace nada.
 */
import { createPrismaClient } from './db.ts';
import { hashPassword } from './lib/password.ts';

const prisma = createPrismaClient();
try {
  if ((await prisma.user.count()) === 0) {
    const password = process.env.ADMIN_PASSWORD ?? '';
    if (password.length < 10) {
      console.error('✖ No hay usuarios y falta ADMIN_PASSWORD (mínimo 10 caracteres) para crear la cuenta de la dueña.');
      process.exit(1);
    }
    const username = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
    await prisma.user.create({
      data: { name: process.env.ADMIN_NAME || 'Dueña', username, role: 'OWNER', passwordHash: await hashPassword(password) },
    });
    console.log(`✔ Cuenta de la dueña creada: usuario "${username}"`);
  } else {
    console.log('✔ Ya existen usuarios: no se crea nada.');
  }
} finally {
  await prisma.$disconnect();
}
