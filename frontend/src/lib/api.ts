import type {
  ApiBackupStatus,
  ApiCustomer,
  ApiCustomerDetail,
  ApiPaymentQr,
  ApiProduct,
  ApiSale,
  ApiSettings,
  ApiUser,
  ApiUserFull,
  ApiWhatsAppMessage,
  CartLineInput,
  CashCurrentResponse,
  CashSummary,
  CatalogResponse,
  CheckoutInput,
  CheckoutResponse,
  DraftInput,
  PaymentMethod,
  PriceChange,
  ProductLookupResponse,
  CategoryInput,
  TenderStats,
  ApiCategory,
  ProductInput,
  ReportSummary,
  SaleType,
  StockEntryInput,
  WhatsAppStatus,
} from '@bodega/shared';

export class ApiFail extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiFail(0, 'No hay conexión con el servidor. Revisa el internet e intenta de nuevo.', 'OFFLINE');
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* respuesta que no es JSON */
  }
  if (!res.ok) {
    const err = (data ?? {}) as { error?: string; code?: string };
    if (res.status === 401 && path !== '/auth/login' && path !== '/auth/me') onUnauthorized?.();
    throw new ApiFail(res.status, err.error ?? `Error ${res.status}`, err.code);
  }
  return data as T;
}

const get = <T>(path: string) => request<T>('GET', path);
const post = <T>(path: string, body: unknown = {}) => request<T>('POST', path, body);
const patch = <T>(path: string, body: unknown = {}) => request<T>('PATCH', path, body);
const put = <T>(path: string, body: unknown = {}) => request<T>('PUT', path, body);
const del = <T>(path: string) => request<T>('DELETE', path);

export interface StockEntryRow {
  id: number;
  supplier: string | null;
  notes: string | null;
  totalCents: number;
  paidFromCash: boolean;
  createdAt: string;
  userName: string | null;
  items: Array<{ productId: number; name: string; saleType: SaleType; quantity: number; unitCostCents: number; subtotalCents: number }>;
}
export interface WasteRow {
  id: number;
  productId: number;
  name: string;
  saleType: SaleType;
  imageUrl: string | null;
  icon: string | null;
  quantity: number;
  lossCents: number;
  reason: string;
  recordedAt: string;
  userName: string | null;
}
export interface PriceHistoryRow {
  id: number;
  changedAt: string;
  oldCostCents: number;
  newCostCents: number;
  oldPriceCents: number;
  newPriceCents: number;
  source: string;
}

export const api = {
  // sesión
  me: () => get<{ user: ApiUser }>('/auth/me'),
  login: (username: string, password: string) => post<{ user: ApiUser }>('/auth/login', { username, password }),
  logout: () => post<{ ok: true }>('/auth/logout'),
  changePassword: (current: string, next: string) => post<{ ok: true }>('/auth/password', { current, next }),

  // catálogo
  catalog: () => get<CatalogResponse>('/catalog'),
  products: (all = false) => get<ApiProduct[]>(`/products${all ? '?all=1' : ''}`),
  tenderStats: () => get<TenderStats>('/sales/tender-stats'),
  createCategory: (input: CategoryInput) => post<ApiCategory>('/categories', input),
  createProduct: (input: ProductInput) => post<ApiProduct>('/products', input),
  updateProduct: (id: number, input: Partial<ProductInput>) => patch<ApiProduct>(`/products/${id}`, input),
  deleteProduct: (id: number) => del<{ ok: true }>(`/products/${id}`),
  uploadProductImage: (id: number, dataUrl: string, credit?: string | null) =>
    post<ApiProduct>(`/products/${id}/image`, { dataUrl, ...(credit ? { credit } : {}) }),
  lookupBarcode: (barcode: string) => get<ProductLookupResponse>(`/products/lookup/${encodeURIComponent(barcode)}`),
  updatePrices: (changes: PriceChange[]) => patch<{ updated: number }>('/products/prices', { changes }),
  priceHistory: (id: number) => get<PriceHistoryRow[]>(`/products/${id}/price-history`),

  // ajustes
  settings: () => get<ApiSettings>('/settings'),
  saveSettings: (input: Partial<ApiSettings>) => patch<ApiSettings>('/settings', input),
  paymentQr: () => get<ApiPaymentQr>('/settings/payment-qr'),
  savePaymentQr: (input: ApiPaymentQr) => put<ApiPaymentQr>('/settings/payment-qr', input),
  backupStatus: () => get<ApiBackupStatus>('/backup/status'),
  users: () => get<ApiUserFull[]>('/users'),
  createUser: (input: { name: string; username: string; password: string; role: 'OWNER' | 'CASHIER' }) =>
    post<ApiUserFull>('/users', input),
  updateUser: (id: number, input: { name?: string; role?: 'OWNER' | 'CASHIER'; isActive?: boolean; password?: string }) =>
    patch<ApiUserFull>(`/users/${id}`, input),

  // ventas
  checkout: (input: CheckoutInput) => post<CheckoutResponse>('/sales', input),
  pauseSale: (input: DraftInput) => post<ApiSale>('/sales/pause', input),
  pausedSales: () => get<ApiSale[]>('/sales/paused'),
  recentSales: (limit = 20) => get<ApiSale[]>(`/sales/recent?limit=${limit}`),
  sale: (id: number) => get<ApiSale>(`/sales/${id}`),
  discardSale: (id: number) => del<{ ok: true }>(`/sales/${id}`),
  cancelSale: (id: number) => post<ApiSale>(`/sales/${id}/cancel`),
  verifyPayment: (id: number, verified: boolean) => patch<{ ok: true }>(`/payments/${id}/verify`, { verified }),

  // pedidos
  orders: () => get<ApiSale[]>('/orders'),
  createOrder: (input: DraftInput) => post<ApiSale>('/orders', input),
  updateOrder: (id: number, input: DraftInput) => put<ApiSale>(`/orders/${id}`, input),
  setPrepared: (id: number, prepared: boolean) => post<ApiSale>(`/orders/${id}/prepared`, { prepared }),
  discardOrder: (id: number) => del<{ ok: true }>(`/orders/${id}`),

  // WhatsApp
  waStatus: () => get<WhatsAppStatus>('/whatsapp/status'),
  waMessages: () => get<ApiWhatsAppMessage[]>('/whatsapp/messages'),
  waSimulate: (input: { fromPhone: string; fromName?: string | null; text: string }) =>
    post<ApiWhatsAppMessage>('/whatsapp/simulate', input),
  waConvert: (id: number, input: { items: CartLineInput[]; customerId?: number | null; pickupAt?: string | null; notes?: string | null }) =>
    post<ApiSale>(`/whatsapp/messages/${id}/convert`, input),
  waIgnore: (id: number) => post<{ ok: true }>(`/whatsapp/messages/${id}/ignore`),

  // caja
  cash: () => get<CashCurrentResponse>('/cash/current'),
  openCash: (openingCents: number) => post<CashCurrentResponse>('/cash/open', { openingCents }),
  cashMovement: (input: { type: 'IN' | 'OUT'; amountCents: number; reason: string }) =>
    post<CashCurrentResponse>('/cash/movements', input),
  closeCash: (input: { countedCents: number; notes?: string | null }) => post<CashSummary>('/cash/close', input),
  verifyAll: () => post<{ verified: number }>('/cash/verify-all'),
  cashSessions: (limit = 30) => get<CashSummary[]>(`/cash/sessions?limit=${limit}`),

  // fiados
  customers: () => get<ApiCustomer[]>('/customers'),
  customer: (id: number) => get<ApiCustomerDetail>(`/customers/${id}`),
  createCustomer: (input: { name: string; phone?: string | null; creditLimitCents?: number; notes?: string | null }) =>
    post<ApiCustomer>('/customers', input),
  updateCustomer: (id: number, input: { name?: string; phone?: string | null; creditLimitCents?: number; notes?: string | null; isActive?: boolean }) =>
    patch<ApiCustomer>(`/customers/${id}`, input),
  customerPayment: (id: number, input: { method: Exclude<PaymentMethod, 'FIADO'>; amountCents: number; notes?: string | null }) =>
    post<ApiCustomerDetail>(`/customers/${id}/payments`, input),
  customerCharge: (id: number, input: { amountCents: number; notes?: string | null }) => post<ApiCustomer>(`/customers/${id}/charges`, input),
  voidCustomerCharge: (id: number, chargeId: number) => post<ApiCustomer>(`/customers/${id}/charges/${chargeId}/void`),
  deleteCustomer: (id: number) => del<{ ok: true }>(`/customers/${id}`),

  // inventario
  stockEntries: (limit = 20) => get<StockEntryRow[]>(`/stock-entries?limit=${limit}`),
  createStockEntry: (input: StockEntryInput) => post<{ id: number; totalCents: number }>('/stock-entries', input),
  wasteList: (limit = 30) => get<WasteRow[]>(`/waste?limit=${limit}`),
  createWaste: (input: { productId: number; quantity: number; reason: string }) => post<{ id: number; lossCents: number }>('/waste', input),
  adjustStock: (productId: number, stock: number) => post<{ ok: true }>('/stock-adjust', { productId, stock }),

  // reportes
  report: (from?: string, to?: string) => {
    const q = new URLSearchParams();
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    return get<ReportSummary>(`/reports/summary?${q.toString()}`);
  },
};
