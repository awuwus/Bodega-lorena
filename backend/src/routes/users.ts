import { Router } from 'express';
import { z } from 'zod';
import type { ApiUserFull } from '@bodega/shared';
import { currentUser } from '../lib/auth.ts';
import { conflict, intParam, notFound, parse } from '../lib/http.ts';
import { hashPassword } from '../lib/password.ts';
import type { PrismaClient, User } from '../generated/prisma/client.ts';

const createSchema = z.object({
  name: z.string().trim().min(2).max(60),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, 'Usa 3 a 30 letras minúsculas, números, punto, guion o guion bajo'),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200),
  role: z.enum(['OWNER', 'CASHIER']),
});

const updateSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  role: z.enum(['OWNER', 'CASHIER']).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200).optional(),
});

const serialize = (u: User): ApiUserFull => ({
  id: u.id,
  name: u.name,
  username: u.username,
  role: u.role,
  isActive: u.isActive,
  createdAt: u.createdAt.toISOString(),
});

export function usersRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    res.json((await prisma.user.findMany({ orderBy: { id: 'asc' } })).map(serialize));
  });

  router.post('/', async (req, res) => {
    const input = parse(createSchema, req.body);
    const user = await prisma.user.create({
      data: { name: input.name, username: input.username, role: input.role, passwordHash: await hashPassword(input.password) },
    });
    res.status(201).json(serialize(user));
  });

  router.patch('/:id', async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(updateSchema, req.body);
    const me = currentUser(req);
    const target = await prisma.user.findUnique({ where: { id } });
    if (!target) throw notFound('El usuario no existe');

    const losesOwner = target.role === 'OWNER' && (input.role === 'CASHIER' || input.isActive === false);
    if (losesOwner) {
      const owners = await prisma.user.count({ where: { role: 'OWNER', isActive: true } });
      if (owners <= 1) throw conflict('Debe quedar al menos una dueña activa');
    }
    if (id === me.id && input.isActive === false) throw conflict('No puedes desactivar tu propio usuario');

    const updated = await prisma.user.update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.role !== undefined && { role: input.role }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
        ...(input.password !== undefined && { passwordHash: await hashPassword(input.password) }),
      },
    });
    // Si se desactiva o se cambia la contraseña, se cierran sus sesiones abiertas.
    if (input.isActive === false || input.password !== undefined) {
      await prisma.authSession.deleteMany({ where: { userId: id, ...(id === me.id ? { NOT: { id: req.sessionId } } : {}) } });
    }
    res.json(serialize(updated));
  });

  return router;
}
