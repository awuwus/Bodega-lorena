/**
 * WhatsApp: los caseros escriben su pedido y llega a la bandeja de Pedidos.
 *
 *  - Webhook oficial de WhatsApp Cloud API (Meta): se activa con
 *    WHATSAPP_VERIFY_TOKEN (verificación) y WHATSAPP_APP_SECRET (firma).
 *  - Simulador: "Simular mensaje" en la pantalla de Pedidos, para la demo.
 *
 * Las respuestas automáticas al cliente quedan para una fase posterior.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  parseOrderText,
  type ApiParsedItem,
  type ApiWhatsAppMessage,
  type ParsableProduct,
  type WhatsAppStatus,
} from '@bodega/shared';
import { currentUser } from '../lib/auth.ts';
import { conflict, HttpError, intParam, notFound, parse } from '../lib/http.ts';
import { cents } from '../lib/units.ts';
import type { PrismaClient, WhatsAppMessage } from '../generated/prisma/client.ts';
import { saveDraft } from '../services/sales.ts';
import { cartLine } from './sales.ts';

type CatalogProduct = ParsableProduct & { imageUrl: string | null; icon: string | null };

/** "999 000 001" -> "51999000001". Siempre solo dígitos y con código de país. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length === 9 && digits.startsWith('9') ? `51${digits}` : digits;
}

async function findCustomerByPhone(prisma: PrismaClient, phone: string): Promise<{ id: number; name: string } | null> {
  const last9 = phone.slice(-9);
  if (last9.length < 9) return null;
  const customers = await prisma.customer.findMany({ where: { phone: { not: null }, isActive: true }, select: { id: true, name: true, phone: true } });
  return customers.find((c) => normalizePhone(c.phone ?? '').endsWith(last9)) ?? null;
}

async function loadParsable(prisma: PrismaClient): Promise<CatalogProduct[]> {
  const products = await prisma.product.findMany({
    where: { isActive: true },
    orderBy: [{ isQuickAccess: 'desc' }, { quickAccessOrder: 'asc' }, { name: 'asc' }],
  });
  return products.map((p) => ({
    id: p.id,
    name: p.name,
    barcode: p.barcode,
    aliases: p.aliases,
    saleType: p.saleType,
    priceCents: cents(p.price),
    sellByAmount: p.sellByAmount,
    imageUrl: p.imageUrl,
    icon: p.icon,
  }));
}

type MessageRow = WhatsAppMessage & { customer: { id: number; name: string } | null };

function serializeMessage(m: MessageRow, products: CatalogProduct[]): ApiWhatsAppMessage {
  const parsed = m.status === 'NEW' ? parseOrderText(m.text, products) : { items: [], unmatched: [] };
  return {
    id: m.id,
    fromPhone: m.fromPhone,
    fromName: m.fromName,
    text: m.text,
    receivedAt: m.receivedAt.toISOString(),
    status: m.status,
    simulated: m.simulated,
    customer: m.customer,
    saleId: m.saleId,
    parsed: {
      unmatched: parsed.unmatched,
      items: parsed.items.map(
        (i): ApiParsedItem => ({
          source: i.source,
          productId: i.product.id,
          name: i.product.name,
          imageUrl: i.product.imageUrl,
          icon: i.product.icon,
          saleType: i.product.saleType,
          priceCents: i.product.priceCents,
          quantityMilli: i.quantityMilli,
          subtotalCents: i.subtotalCents,
          captureMethod: i.method,
          note: i.note ?? null,
          alternatives: i.alternatives.map((a) => ({ productId: a.id, name: a.name })),
        }),
      ),
    },
  };
}

const simulatorEnabled = () => process.env.WHATSAPP_SIMULATOR !== 'off';
const webhookConfigured = () => Boolean(process.env.WHATSAPP_VERIFY_TOKEN && process.env.WHATSAPP_APP_SECRET);

// ───────────────────────────── Webhook de Meta (público, con firma) ─────────────────────────────

interface MetaPayload {
  entry?: Array<{
    changes?: Array<{
      value?: {
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: Array<{ id?: string; from?: string; type?: string; text?: { body?: string } }>;
      };
    }>;
  }>;
}

const NON_TEXT_LABEL: Record<string, string> = {
  audio: '🎤 Nota de voz (escúchala en tu WhatsApp)',
  image: '🖼️ Imagen (revísala en tu WhatsApp)',
  document: '📎 Documento (revísalo en tu WhatsApp)',
  location: '📍 Ubicación',
  sticker: 'Sticker',
};

export function whatsappWebhookRoutes(prisma: PrismaClient): Router {
  const router = Router();

  // Meta llama a este GET una vez, al registrar el webhook.
  router.get('/webhook', (req, res) => {
    const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
    if (!verifyToken) throw new HttpError(503, 'El webhook de WhatsApp no está configurado en el servidor', 'WEBHOOK_DISABLED');
    if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === verifyToken) {
      res.status(200).type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
      return;
    }
    throw new HttpError(403, 'Token de verificación incorrecto', 'BAD_VERIFY_TOKEN');
  });

  router.post('/webhook', async (req, res) => {
    const secret = process.env.WHATSAPP_APP_SECRET;
    if (!secret) throw new HttpError(503, 'El webhook de WhatsApp no está configurado en el servidor', 'WEBHOOK_DISABLED');

    const header = req.headers['x-hub-signature-256'];
    const received = typeof header === 'string' ? header : '';
    const expected = `sha256=${createHmac('sha256', secret).update(req.rawBody ?? Buffer.alloc(0)).digest('hex')}`;
    const a = Buffer.from(received);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(403, 'Firma inválida', 'BAD_SIGNATURE');

    const payload = req.body as MetaPayload;
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change.value;
        for (const message of value?.messages ?? []) {
          if (!message.id || !message.from) continue;
          const duplicate = await prisma.whatsAppMessage.findUnique({ where: { waMessageId: message.id } });
          if (duplicate) continue; // Meta reintenta: no se guarda dos veces
          const phone = normalizePhone(message.from);
          const name = value?.contacts?.find((c) => c.wa_id === message.from)?.profile?.name ?? null;
          const text = message.type === 'text' ? (message.text?.body ?? '') : (NON_TEXT_LABEL[message.type ?? ''] ?? `[Mensaje de tipo ${message.type ?? 'desconocido'}]`);
          const customer = await findCustomerByPhone(prisma, phone);
          await prisma.whatsAppMessage.create({
            data: {
              waMessageId: message.id,
              fromPhone: phone,
              fromName: name,
              text: text.slice(0, 2000),
              customerId: customer?.id ?? null,
            },
          });
        }
      }
    }
    res.json({ ok: true }); // Meta exige 200 rápido, o reintenta
  });

  return router;
}

// ───────────────────────────── Bandeja (con sesión) ─────────────────────────────

const simulateSchema = z.object({
  fromPhone: z.string().trim().min(6).max(20),
  fromName: z.string().trim().max(60).nullish(),
  text: z.string().trim().min(1, 'Escribe el mensaje').max(1000),
});

const convertSchema = z.object({
  items: z.array(cartLine).min(1, 'El pedido no tiene productos'),
  customerId: z.number().int().positive().nullish(),
  pickupAt: z.string().max(40).nullish(),
  notes: z.string().trim().max(300).nullish(),
});

export function whatsappRoutes(prisma: PrismaClient): Router {
  const router = Router();

  router.get('/status', (_req, res) => {
    const status: WhatsAppStatus = { webhookConfigured: webhookConfigured(), simulatorEnabled: simulatorEnabled() };
    res.json(status);
  });

  router.get('/messages', async (_req, res) => {
    const [messages, products] = await Promise.all([
      prisma.whatsAppMessage.findMany({
        where: { status: { in: ['NEW', 'CONVERTED'] } },
        include: { customer: { select: { id: true, name: true } } },
        orderBy: { receivedAt: 'desc' },
        take: 60,
      }),
      loadParsable(prisma),
    ]);
    res.json(messages.map((m) => serializeMessage(m, products)));
  });

  router.post('/simulate', async (req, res) => {
    if (!simulatorEnabled()) throw new HttpError(403, 'El simulador de WhatsApp está desactivado', 'SIMULATOR_OFF');
    const input = parse(simulateSchema, req.body);
    const phone = normalizePhone(input.fromPhone);
    const customer = await findCustomerByPhone(prisma, phone);
    const created = await prisma.whatsAppMessage.create({
      data: {
        fromPhone: phone,
        fromName: input.fromName?.trim() || customer?.name || null,
        text: input.text,
        simulated: true,
        customerId: customer?.id ?? null,
      },
      include: { customer: { select: { id: true, name: true } } },
    });
    res.status(201).json(serializeMessage(created, await loadParsable(prisma)));
  });

  // Convierte el mensaje en un pedido por armar (con los ítems que la persona revisó).
  router.post('/messages/:id/convert', async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(convertSchema, req.body);
    const message = await prisma.whatsAppMessage.findUnique({ where: { id }, include: { customer: true } });
    if (!message) throw notFound('El mensaje no existe');
    if (message.status !== 'NEW') throw conflict('Ese mensaje ya fue atendido');

    const customerId = input.customerId ?? message.customerId ?? null;
    const customer = customerId ? await prisma.customer.findUnique({ where: { id: customerId } }) : null;
    const who = customer?.name ?? message.fromName ?? message.fromPhone;

    const sale = await saveDraft(prisma, currentUser(req), 'PREORDER', {
      customerId,
      label: `Pedido WhatsApp · ${who}`,
      notes: input.notes ?? null,
      pickupAt: input.pickupAt ?? null,
      items: input.items,
    });
    await prisma.whatsAppMessage.update({
      where: { id },
      data: { status: 'CONVERTED', saleId: sale.id, customerId },
    });
    res.status(201).json(sale);
  });

  router.post('/messages/:id/ignore', async (req, res) => {
    const id = intParam(req.params.id);
    const message = await prisma.whatsAppMessage.findUnique({ where: { id } });
    if (!message) throw notFound('El mensaje no existe');
    await prisma.whatsAppMessage.update({ where: { id }, data: { status: 'IGNORED' } });
    res.json({ ok: true });
  });

  return router;
}
