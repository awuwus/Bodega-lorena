import type { RoundingMode } from './money.ts';

/**
 * Contrato de la API REST: lo importan el servidor y las pantallas.
 * Dinero siempre en CÉNTIMOS enteros y cantidades en MILÉSIMAS enteras.
 */

export type Role = 'OWNER' | 'CASHIER';
export type SaleType = 'UNIT' | 'WEIGHT' | 'PACK';
export type PaymentMethod = 'CASH' | 'YAPE' | 'PLIN' | 'FIADO';
export type SaleStatus = 'COMPLETED' | 'PAUSED' | 'PREORDER' | 'CANCELLED';
export type CaptureMethod =
  | 'BARCODE'
  | 'PLU_SCAN'
  | 'BUTTON'
  | 'SEARCH'
  | 'SCALE'
  | 'MANUAL_WEIGHT'
  | 'BY_AMOUNT'
  | 'PREPACK_LABEL';

export interface ApiError {
  error: string;
  code?: string;
}

export interface ApiUser {
  id: number;
  name: string;
  username: string;
  role: Role;
}

export interface ApiCategory {
  id: number;
  name: string;
  defaultSaleType: SaleType;
  color: string;
  sortOrder: number;
}

export interface ApiProduct {
  id: number;
  name: string;
  barcode: string | null;
  pluCode: number | null;
  categoryId: number;
  saleType: SaleType;
  priceCents: number;
  /** Solo lo ve la dueña. */
  costCents: number | null;
  /** Unidades o kilos. */
  stock: number;
  minStock: number;
  /** false = no se controla el stock (ej. frutas y verduras del mercado): no se descuenta ni avisa. */
  trackStock: boolean;
  isQuickAccess: boolean;
  quickAccessOrder: number;
  sellByAmount: boolean;
  icon: string | null;
  imageUrl: string | null;
  imageCredit: string | null;
  aliases: string[];
  brand: string | null;
  manufacturer: string | null;
  isActive: boolean;
  /** Packs: ingredientes (kilos o unidades). */
  components: Array<{ productId: number; quantity: number }>;
}

export interface ApiSettings {
  storeName: string;
  address: string | null;
  phone: string | null;
  ruc: string | null;
  ticketFooter: string | null;
  ticketWidthMm: number;
  printTicketByDefault: boolean;
  roundingEnabled: boolean;
  roundingMode: RoundingMode;
  roundingStepCents: number;
  beepEnabled: boolean;
  scaleAutoAdd: boolean;
  scaleStableMs: number;
  scaleMinWeightKg: number;
  bagTareKg: number;
  prepackPrefix: string;
  yapePhone: string | null;
  plinPhone: string | null;
}

export interface ApiPaymentQr {
  yapePhone: string | null;
  yapeQrImage: string | null;
  plinPhone: string | null;
  plinQrImage: string | null;
}

export interface CatalogResponse {
  categories: ApiCategory[];
  products: ApiProduct[];
  settings: ApiSettings;
  /** Más vendidos de los últimos 30 días (tickets en los que aparece), de mayor a menor. */
  topSellers: Array<{ productId: number; tickets: number }>;
  /** Productos vendidos más recientemente (sin repetir), el último primero. */
  recent: number[];
}

// ───────────────────────────── Ventas ─────────────────────────────

export interface CartLineInput {
  productId: number;
  /** Milésimas: 0.250 kg = 250, 3 unidades = 3000. */
  quantityMilli: number;
  /** Venta por monto ("S/ 2 de limón"): el servidor calcula el peso o las unidades. */
  amountCents?: number;
  captureMethod: CaptureMethod;
}

export interface PaymentInput {
  method: PaymentMethod;
  amountCents: number;
  /** Efectivo: lo que entregó el cliente. */
  tenderedCents?: number;
}

export interface CheckoutInput {
  /** Venta en espera o pedido que se está cobrando. */
  saleId?: number;
  customerId?: number | null;
  items: CartLineInput[];
  payments: PaymentInput[];
  /** false = no redondear aunque esté activado en Ajustes. */
  applyRounding?: boolean;
}

export interface DraftInput {
  saleId?: number;
  customerId?: number | null;
  label?: string | null;
  notes?: string | null;
  pickupAt?: string | null;
  items: CartLineInput[];
}

export interface ApiSaleItem {
  id: number;
  productId: number;
  name: string;
  saleType: SaleType;
  quantityMilli: number;
  unitPriceCents: number;
  subtotalCents: number;
  captureMethod: CaptureMethod;
  imageUrl: string | null;
  icon: string | null;
}

export interface ApiSalePayment {
  id: number;
  method: PaymentMethod;
  amountCents: number;
  tenderedCents: number | null;
  changeCents: number | null;
  verified: boolean;
}

export interface ApiSale {
  id: number;
  ticketNumber: number | null;
  status: SaleStatus;
  origin: 'COUNTER' | 'WHATSAPP';
  label: string | null;
  notes: string | null;
  customer: { id: number; name: string; phone: string | null } | null;
  pickupAt: string | null;
  preparedAt: string | null;
  subtotalCents: number;
  roundingCents: number;
  totalCents: number;
  createdAt: string;
  completedAt: string | null;
  cashier: string | null;
  items: ApiSaleItem[];
  payments: ApiSalePayment[];
}

export interface CheckoutResponse {
  sale: ApiSale;
  /** Productos que quedaron con stock bajo o negativo tras la venta. */
  lowStock: Array<{ productId: number; name: string; stock: number; minStock: number }>;
}

// ───────────────────────────── Caja ─────────────────────────────

export interface CashSummary {
  sessionId: number;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  closedAt: string | null;
  openedBy: string | null;
  closedBy: string | null;
  openingCents: number;
  cashSalesCents: number;
  abonosCashCents: number;
  cashInCents: number;
  cashOutCents: number;
  /** Lo que debería haber en el cajón. */
  expectedCashCents: number;
  countedCashCents: number | null;
  differenceCents: number | null;
  yapeCents: number;
  plinCents: number;
  fiadoCents: number;
  /** Abonos de caseros recibidos por Yape/Plin. */
  abonosDigitalCents: number;
  tickets: number;
  revenueCents: number;
  /** Ventas menos costo de lo vendido. */
  profitCents: number;
  roundingCents: number;
  /** Pagos Yape/Plin sin marcar como verificados. */
  unverifiedDigital: number;
  pausedSales: number;
  notes: string | null;
}

export interface CashMovementDto {
  id: number;
  type: 'IN' | 'OUT';
  amountCents: number;
  reason: string;
  createdAt: string;
  /** Quién metió o sacó el dinero. */
  userName: string | null;
}

export interface CashCurrentResponse {
  session: CashSummary | null;
  movements: CashMovementDto[];
}

// ───────────────────────────── Reportes ─────────────────────────────

export interface ReportTotals {
  revenueCents: number;
  profitCents: number;
  tickets: number;
  avgTicketCents: number;
  wasteCents: number;
  roundingCents: number;
}

export interface ReportSummary {
  from: string;
  to: string;
  totals: ReportTotals;
  previous: ReportTotals;
  byDay: Array<{ date: string; revenueCents: number; profitCents: number; tickets: number }>;
  byHour: Array<{ hour: number; tickets: number; revenueCents: number }>;
  byPayment: Array<{ method: PaymentMethod; amountCents: number; count: number }>;
  byCategory: Array<{ category: string; color: string; revenueCents: number; profitCents: number }>;
  topProducts: Array<{
    productId: number;
    name: string;
    imageUrl: string | null;
    icon: string | null;
    saleType: SaleType;
    quantityMilli: number;
    revenueCents: number;
    profitCents: number;
  }>;
  lowStock: Array<{
    productId: number;
    name: string;
    imageUrl: string | null;
    icon: string | null;
    saleType: SaleType;
    stock: number;
    minStock: number;
  }>;
  captureMethods: Array<{ method: CaptureMethod; count: number }>;
}

// ───────────────────────────── Fiados ─────────────────────────────

export interface ApiCustomer {
  id: number;
  name: string;
  phone: string | null;
  creditLimitCents: number;
  debtCents: number;
  notes: string | null;
  lastPurchaseAt: string | null;
}

export interface ApiCustomerDetail extends ApiCustomer {
  fiados: Array<{ saleId: number; ticketNumber: number | null; at: string; amountCents: number; items: string[] }>;
  abonos: Array<{ id: number; at: string; method: PaymentMethod; amountCents: number; notes: string | null; userName: string | null }>;
  /** Deudas anotadas a mano (lo que ya debía en el cuaderno), sin las anuladas. */
  charges: Array<{ id: number; at: string; amountCents: number; notes: string | null; userName: string | null }>;
}

// ───────────────────────────── WhatsApp ─────────────────────────────

export interface ApiParsedItem {
  source: string;
  productId: number;
  name: string;
  imageUrl: string | null;
  icon: string | null;
  saleType: SaleType;
  priceCents: number;
  quantityMilli: number | null;
  subtotalCents: number | null;
  captureMethod: CaptureMethod;
  note: string | null;
  alternatives: Array<{ productId: number; name: string }>;
}

export interface ApiWhatsAppMessage {
  id: number;
  fromPhone: string;
  fromName: string | null;
  text: string;
  receivedAt: string;
  status: 'NEW' | 'CONVERTED' | 'IGNORED';
  simulated: boolean;
  customer: { id: number; name: string } | null;
  saleId: number | null;
  parsed: { items: ApiParsedItem[]; unmatched: string[] };
}

export interface WhatsAppStatus {
  webhookConfigured: boolean;
  simulatorEnabled: boolean;
}

// ───────────────────────────── Inventario ─────────────────────────────

export interface PriceChange {
  id: number;
  costCents?: number;
  priceCents?: number;
}

export interface StockEntryInput {
  supplier?: string | null;
  notes?: string | null;
  paidFromCash?: boolean;
  items: Array<{ productId: number; quantity: number; unitCostCents: number; newPriceCents?: number }>;
}

export interface CategoryInput {
  name: string;
  defaultSaleType: SaleType;
  color: string;
}

export interface ProductInput {
  name: string;
  barcode?: string | null;
  pluCode?: number | null;
  categoryId: number;
  saleType: SaleType;
  priceCents: number;
  costCents: number;
  stock?: number;
  minStock?: number;
  trackStock?: boolean;
  isQuickAccess?: boolean;
  quickAccessOrder?: number;
  sellByAmount?: boolean;
  icon?: string | null;
  aliases?: string[];
  brand?: string | null;
  manufacturer?: string | null;
  isActive?: boolean;
  components?: Array<{ productId: number; quantity: number }>;
}

export interface ApiUserFull extends ApiUser {
  isActive: boolean;
  createdAt: string;
}

// ───────────────────────────── Respaldos ─────────────────────────────

/** Resultado del último respaldo automático (lo escribe scripts/backup.sh). */
export interface ApiBackupRun {
  at: string;
  ok: boolean;
  folder: string;
  sizeKb: number;
  cloud: boolean;
  error: string;
}

export interface ApiBackupStatus {
  /** false = este servidor no tiene respaldos automáticos configurados (ej. en desarrollo). */
  configured: boolean;
  last: ApiBackupRun | null;
}

// ───────────────────────────── Registro por código de barras ─────────────────────────────

/** Datos sugeridos (Open Food Facts) para un código que aún no está en la bodega. */
export interface ProductSuggestion {
  name: string;
  brand: string | null;
  /** Empresa dueña de la marca (Open Food Facts: brand_owner), si se conoce. */
  manufacturer: string | null;
  quantity: string | null;
  /** Foto del empaque lista para subir (data URL), o null. */
  imageDataUrl: string | null;
  imageCredit: string | null;
}

export type ProductLookupResponse =
  | { barcode: string; existing: ApiProduct; suggestion: null }
  | { barcode: string; existing: null; suggestion: ProductSuggestion | null };
