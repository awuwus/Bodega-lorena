import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';

/** Error con mensaje para mostrar al usuario (siempre en español). */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const badRequest = (message: string, code?: string) => new HttpError(400, message, code);
export const unauthorized = (message = 'Inicia sesión para continuar') => new HttpError(401, message, 'UNAUTHENTICATED');
export const forbidden = (message = 'No tienes permiso para hacer esto') => new HttpError(403, message, 'FORBIDDEN');
export const notFound = (message = 'No se encontró lo que buscas') => new HttpError(404, message, 'NOT_FOUND');
export const conflict = (message: string, code?: string) => new HttpError(409, message, code);

/** Valida con zod y devuelve el primer problema en lenguaje claro. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue?.path.join('.') || 'datos';
  throw badRequest(`${field}: ${issue?.message ?? 'valor inválido'}`, 'VALIDATION');
}

export function intParam(value: unknown, label = 'id'): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`${label} inválido`);
  return n;
}

/** Último middleware: convierte cualquier error en JSON `{ error }`. */
export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  const maybe = error as { type?: string; status?: number; code?: string };
  if (maybe.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'El cuerpo de la petición no es JSON válido', code: 'BAD_JSON' });
    return;
  }
  if (maybe.type === 'entity.too.large') {
    res.status(413).json({ error: 'El archivo es demasiado grande', code: 'TOO_LARGE' });
    return;
  }
  if (maybe.code === 'P2002') {
    res.status(409).json({ error: 'Ya existe un registro con ese valor (código, usuario o nombre repetido)', code: 'DUPLICATE' });
    return;
  }
  // Archivo inexistente en /uploads (express.static) u otro error HTTP de una librería: no es un fallo del servidor.
  if (maybe.status === 404 || (maybe as { statusCode?: number }).statusCode === 404) {
    res.status(404).json({ error: 'No encontrado', code: 'NOT_FOUND' });
    return;
  }
  console.error('[error]', error);
  res.status(500).json({ error: 'Ocurrió un error inesperado. Intenta de nuevo.', code: 'INTERNAL' });
}

export const optionalString = z
  .string()
  .trim()
  .max(500)
  .nullish()
  .transform((v) => (v ? v : null));
