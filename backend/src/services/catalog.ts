import type { ApiCategory, ApiProduct, ApiSettings, ApiPaymentQr, Role } from '@bodega/shared';
import type { Category, PackComponent, Product, StoreSettings } from '../generated/prisma/client.ts';
import { cents, qty } from '../lib/units.ts';

export type ProductRow = Product & { packComponents: PackComponent[] };

export function serializeProduct(p: ProductRow, role: Role): ApiProduct {
  return {
    id: p.id,
    name: p.name,
    barcode: p.barcode,
    pluCode: p.pluCode,
    categoryId: p.categoryId,
    saleType: p.saleType,
    priceCents: cents(p.price),
    costCents: role === 'OWNER' ? cents(p.costPrice) : null,
    stock: qty(p.stockQuantity),
    minStock: qty(p.minStockAlert),
    trackStock: p.trackStock,
    isQuickAccess: p.isQuickAccess,
    quickAccessOrder: p.quickAccessOrder,
    sellByAmount: p.sellByAmount,
    icon: p.icon,
    imageUrl: p.imageUrl,
    imageCredit: p.imageCredit,
    aliases: p.aliases,
    brand: p.brand,
    manufacturer: p.manufacturer,
    isActive: p.isActive,
    components: p.packComponents.map((c) => ({ productId: c.productId, quantity: qty(c.quantity) })),
  };
}

export function serializeCategory(c: Category): ApiCategory {
  return { id: c.id, name: c.name, defaultSaleType: c.defaultSaleType, color: c.color, sortOrder: c.sortOrder };
}

export function serializeSettings(s: StoreSettings): ApiSettings {
  return {
    storeName: s.storeName,
    address: s.address,
    phone: s.phone,
    ruc: s.ruc,
    ticketFooter: s.ticketFooter,
    ticketWidthMm: s.ticketWidthMm,
    printTicketByDefault: s.printTicketByDefault,
    roundingEnabled: s.roundingEnabled,
    roundingMode: s.roundingMode,
    roundingStepCents: cents(s.roundingStep),
    beepEnabled: s.beepEnabled,
    scaleAutoAdd: s.scaleAutoAdd,
    scaleStableMs: s.scaleStableMs,
    scaleMinWeightKg: qty(s.scaleMinWeightKg),
    bagTareKg: qty(s.bagTareKg),
    prepackPrefix: s.prepackPrefix,
    yapePhone: s.yapePhone,
    plinPhone: s.plinPhone,
  };
}

export function serializePaymentQr(s: StoreSettings): ApiPaymentQr {
  return { yapePhone: s.yapePhone, yapeQrImage: s.yapeQrImage, plinPhone: s.plinPhone, plinQrImage: s.plinQrImage };
}
