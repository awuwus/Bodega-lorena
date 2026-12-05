/**
 * Catálogo de demostración de una bodega peruana. Lo usan el seed de la base
 * de datos y las pruebas (buscador y lector de pedidos de WhatsApp).
 *
 * Los abarrotes llevan EAN-13 DE EJEMPLO (prefijo 775 de Perú + 99 + correlativo),
 * no los códigos reales de las marcas: al registrar tus productos en Inventario
 * escanea el empaque y el código se reemplaza.
 */

export type DemoSaleType = 'UNIT' | 'WEIGHT' | 'PACK';

export type DemoCategoryKey =
  | 'fv'
  | 'menestras'
  | 'lacteos'
  | 'abarrotes'
  | 'panaderia'
  | 'bebidas'
  | 'snacks'
  | 'limpieza'
  | 'packs';

export interface DemoCategory {
  name: string;
  defaultSaleType: DemoSaleType;
  color: string;
  sortOrder: number;
}

export const DEMO_CATEGORIES: Record<DemoCategoryKey, DemoCategory> = {
  fv: { name: 'Frutas y Verduras', defaultSaleType: 'WEIGHT', color: '#16a34a', sortOrder: 1 },
  menestras: { name: 'Menestras y Granos', defaultSaleType: 'WEIGHT', color: '#b45309', sortOrder: 2 },
  lacteos: { name: 'Lácteos', defaultSaleType: 'UNIT', color: '#0ea5e9', sortOrder: 3 },
  abarrotes: { name: 'Abarrotes', defaultSaleType: 'UNIT', color: '#d97706', sortOrder: 4 },
  panaderia: { name: 'Panadería y Huevos', defaultSaleType: 'UNIT', color: '#ca8a04', sortOrder: 5 },
  bebidas: { name: 'Bebidas', defaultSaleType: 'UNIT', color: '#2563eb', sortOrder: 6 },
  snacks: { name: 'Snacks y Dulces', defaultSaleType: 'UNIT', color: '#e11d48', sortOrder: 7 },
  limpieza: { name: 'Limpieza y Hogar', defaultSaleType: 'UNIT', color: '#7c3aed', sortOrder: 8 },
  packs: { name: 'Packs', defaultSaleType: 'PACK', color: '#db2777', sortOrder: 9 },
};

export interface DemoProduct {
  /** Nombre del archivo de imagen (sin extensión) en frontend/public/img/products. */
  slug: string;
  name: string;
  /** Otros nombres con que se pide: "leche", "inka", "papita". */
  aliases: string[];
  icon: string;
  category: DemoCategoryKey;
  saleType: DemoSaleType;
  /** Costo y precio por unidad o por kilo, en soles. */
  cost: string;
  price: string;
  /** Stock y stock mínimo (unidades o kilos). */
  stock: string;
  min: string;
  /** Número PLU (frutas, verduras y granos): PLU001... y etiquetas de bolsas pre-pesadas. */
  plu?: number;
  /** Correlativo para el EAN-13 de ejemplo de los abarrotes. */
  seq?: number;
  quick?: boolean;
  quickOrder: number;
  sellByAmount?: boolean;
}

/** Frutas, verduras y menestras a granel: se venden por kilo. */
export const DEMO_WEIGHT_PRODUCTS: DemoProduct[] = [
  { slug: 'papa-blanca', name: 'Papa blanca', aliases: ['papa', 'papas', 'papita'], icon: '🥔', category: 'fv', saleType: 'WEIGHT', cost: '1.80', price: '2.50', stock: '40', min: '8', plu: 1, quick: true, quickOrder: 1 },
  { slug: 'papa-amarilla', name: 'Papa amarilla', aliases: ['amarilla', 'papas amarillas'], icon: '🥔', category: 'fv', saleType: 'WEIGHT', cost: '3.50', price: '4.80', stock: '25', min: '5', plu: 2, quick: true, quickOrder: 2 },
  { slug: 'cebolla-roja', name: 'Cebolla roja', aliases: ['cebolla', 'cebollas', 'cebollita'], icon: '🧅', category: 'fv', saleType: 'WEIGHT', cost: '2.20', price: '3.00', stock: '30', min: '6', plu: 3, quick: true, quickOrder: 3 },
  { slug: 'tomate-italiano', name: 'Tomate italiano', aliases: ['tomate', 'tomates'], icon: '🍅', category: 'fv', saleType: 'WEIGHT', cost: '2.50', price: '3.50', stock: '20', min: '5', plu: 4, quick: true, quickOrder: 4 },
  { slug: 'limon', name: 'Limón', aliases: ['limon', 'limones', 'limoncito'], icon: '🍋', category: 'fv', saleType: 'WEIGHT', cost: '3.50', price: '5.00', stock: '15', min: '3', plu: 5, quick: true, quickOrder: 5 },
  { slug: 'zanahoria', name: 'Zanahoria', aliases: ['zanahorias'], icon: '🥕', category: 'fv', saleType: 'WEIGHT', cost: '1.50', price: '2.20', stock: '15', min: '3', plu: 6, quick: true, quickOrder: 6 },
  { slug: 'camote', name: 'Camote', aliases: ['camotes', 'batata'], icon: '🍠', category: 'fv', saleType: 'WEIGHT', cost: '1.80', price: '2.50', stock: '15', min: '3', plu: 7, quick: true, quickOrder: 7 },
  { slug: 'ajo', name: 'Ajo', aliases: ['ajos'], icon: '🧄', category: 'fv', saleType: 'WEIGHT', cost: '8.00', price: '12.00', stock: '3', min: '0.5', plu: 8, quick: true, quickOrder: 8 },
  { slug: 'choclo', name: 'Choclo', aliases: ['maiz', 'choclos', 'mazorca'], icon: '🌽', category: 'fv', saleType: 'WEIGHT', cost: '2.50', price: '3.50', stock: '12', min: '3', plu: 9, quick: true, quickOrder: 9 },
  { slug: 'platano-de-seda', name: 'Plátano de seda', aliases: ['platano', 'platanos', 'banana', 'bananas'], icon: '🍌', category: 'fv', saleType: 'WEIGHT', cost: '2.50', price: '3.50', stock: '15', min: '3', plu: 10, quick: true, quickOrder: 10 },
  { slug: 'mandarina', name: 'Mandarina', aliases: ['mandarinas'], icon: '🍊', category: 'fv', saleType: 'WEIGHT', cost: '2.80', price: '4.00', stock: '15', min: '3', plu: 11, quick: true, quickOrder: 11 },
  { slug: 'manzana-israel', name: 'Manzana Israel', aliases: ['manzana', 'manzanas'], icon: '🍎', category: 'fv', saleType: 'WEIGHT', cost: '4.00', price: '5.50', stock: '10', min: '2', plu: 12, quick: true, quickOrder: 12 },
  { slug: 'palta-fuerte', name: 'Palta fuerte', aliases: ['palta', 'paltas', 'aguacate'], icon: '🥑', category: 'fv', saleType: 'WEIGHT', cost: '6.00', price: '8.50', stock: '10', min: '2', plu: 13, quick: true, quickOrder: 13 },
  { slug: 'papaya', name: 'Papaya', aliases: ['papayas'], icon: '🍈', category: 'fv', saleType: 'WEIGHT', cost: '2.50', price: '3.50', stock: '12', min: '3', plu: 14, quick: true, quickOrder: 14 },
  { slug: 'aji-amarillo', name: 'Ají amarillo', aliases: ['aji', 'ajies'], icon: '🌶️', category: 'fv', saleType: 'WEIGHT', cost: '4.00', price: '6.00', stock: '4', min: '1', plu: 15, quick: true, quickOrder: 15 },
  { slug: 'frijol-canario', name: 'Frijol canario', aliases: ['frijol', 'frejol', 'frijoles', 'menestra'], icon: '🫘', category: 'menestras', saleType: 'WEIGHT', cost: '7.50', price: '10.00', stock: '20', min: '4', plu: 16, quickOrder: 16 },
  { slug: 'lentejas', name: 'Lentejas', aliases: ['lenteja', 'menestra'], icon: '🫘', category: 'menestras', saleType: 'WEIGHT', cost: '6.00', price: '8.00', stock: '15', min: '4', plu: 17, quickOrder: 17 },
  { slug: 'arroz-suelto', name: 'Arroz a granel', aliases: ['arroz suelto', 'arroz graneado'], icon: '🍚', category: 'menestras', saleType: 'WEIGHT', cost: '3.80', price: '4.80', stock: '40', min: '8', plu: 18, quickOrder: 18 },
];

/** Abarrotes y productos empaquetados: se venden por unidad con código de barras. */
export const DEMO_UNIT_PRODUCTS: DemoProduct[] = [
  { slug: 'leche-gloria', name: 'Leche Gloria evaporada tarro azul', aliases: ['leche', 'gloria', 'tarro', 'evaporada'], icon: '🥛', category: 'lacteos', saleType: 'UNIT', cost: '3.60', price: '4.20', stock: '48', min: '12', seq: 1, quick: true, quickOrder: 1 },
  { slug: 'arroz-costeno', name: 'Arroz Costeño 1 kg', aliases: ['arroz', 'costeno', 'costeño'], icon: '🍚', category: 'abarrotes', saleType: 'UNIT', cost: '4.30', price: '5.20', stock: '30', min: '10', seq: 2, quickOrder: 2 },
  { slug: 'aceite-primor', name: 'Aceite Primor 1 L', aliases: ['aceite', 'primor'], icon: '🫗', category: 'abarrotes', saleType: 'UNIT', cost: '9.50', price: '11.50', stock: '20', min: '6', seq: 3, quickOrder: 3 },
  { slug: 'azucar-rubia', name: 'Azúcar rubia 1 kg', aliases: ['azucar', 'rubia'], icon: '🍬', category: 'abarrotes', saleType: 'UNIT', cost: '3.60', price: '4.50', stock: '25', min: '8', seq: 4, quickOrder: 4 },
  { slug: 'fideos-don-vittorio', name: 'Fideos Don Vittorio 500 g', aliases: ['fideo', 'fideos', 'tallarin', 'tallarines', 'spaghetti', 'pasta'], icon: '🍝', category: 'abarrotes', saleType: 'UNIT', cost: '2.60', price: '3.30', stock: '30', min: '10', seq: 5, quickOrder: 5 },
  { slug: 'atun-filete', name: 'Atún filete', aliases: ['atun', 'florida', 'conserva'], icon: '🐟', category: 'abarrotes', saleType: 'UNIT', cost: '5.20', price: '6.50', stock: '5', min: '6', seq: 6, quickOrder: 6 },
  { slug: 'huevos', name: 'Huevos por unidad', aliases: ['huevo', 'huevos'], icon: '🥚', category: 'panaderia', saleType: 'UNIT', cost: '0.45', price: '0.60', stock: '180', min: '30', seq: 7, quick: true, quickOrder: 7, sellByAmount: true },
  { slug: 'pan-frances', name: 'Pan francés', aliases: ['pan', 'panes', 'pancito'], icon: '🥖', category: 'panaderia', saleType: 'UNIT', cost: '0.15', price: '0.20', stock: '200', min: '40', seq: 8, quick: true, quickOrder: 8, sellByAmount: true },
  { slug: 'agua-san-luis', name: 'Agua San Luis 625 ml', aliases: ['agua', 'san luis', 'sin gas'], icon: '💧', category: 'bebidas', saleType: 'UNIT', cost: '1.20', price: '1.80', stock: '36', min: '12', seq: 9, quick: true, quickOrder: 9 },
  { slug: 'inca-kola', name: 'Inca Kola 500 ml', aliases: ['inca', 'inka', 'inka cola', 'gaseosa', 'kola'], icon: '🥤', category: 'bebidas', saleType: 'UNIT', cost: '2.00', price: '2.80', stock: '36', min: '12', seq: 10, quick: true, quickOrder: 10 },
  { slug: 'coca-cola-15l', name: 'Coca-Cola 1.5 L', aliases: ['coca', 'cocacola', 'gaseosa', 'cola'], icon: '🥤', category: 'bebidas', saleType: 'UNIT', cost: '5.00', price: '6.50', stock: '18', min: '6', seq: 11, quickOrder: 11 },
  { slug: 'galleta-soda-field', name: 'Galleta Soda Field', aliases: ['galleta', 'galletas', 'soda', 'field'], icon: '🍪', category: 'snacks', saleType: 'UNIT', cost: '0.55', price: '0.80', stock: '60', min: '15', seq: 12, quick: true, quickOrder: 12 },
  { slug: 'detergente-bolivar', name: 'Detergente Bolívar', aliases: ['detergente', 'bolivar', 'jabon de ropa'], icon: '🧺', category: 'limpieza', saleType: 'UNIT', cost: '4.80', price: '6.00', stock: '12', min: '4', seq: 13, quickOrder: 13 },
  { slug: 'papel-higienico-suave', name: 'Papel higiénico Suave', aliases: ['papel', 'papel higienico', 'suave'], icon: '🧻', category: 'limpieza', saleType: 'UNIT', cost: '4.50', price: '5.80', stock: '12', min: '4', seq: 14, quickOrder: 14 },
  { slug: 'mantequilla-gloria', name: 'Mantequilla Gloria', aliases: ['mantequilla', 'gloria'], icon: '🧈', category: 'lacteos', saleType: 'UNIT', cost: '3.30', price: '4.20', stock: '3', min: '4', seq: 15, quickOrder: 15 },
  { slug: 'yogurt-gloria', name: 'Yogurt Gloria 1 L', aliases: ['yogurt', 'yogur', 'gloria'], icon: '🥛', category: 'lacteos', saleType: 'UNIT', cost: '5.90', price: '7.50', stock: '12', min: '4', seq: 16, quickOrder: 16 },
  { slug: 'chocolate-sublime', name: 'Chocolate Sublime', aliases: ['sublime', 'chocolate'], icon: '🍫', category: 'snacks', saleType: 'UNIT', cost: '1.10', price: '1.50', stock: '40', min: '10', seq: 17, quick: true, quickOrder: 17 },
  { slug: 'sal-emsal', name: 'Sal Emsal 1 kg', aliases: ['sal', 'emsal'], icon: '🧂', category: 'abarrotes', saleType: 'UNIT', cost: '1.60', price: '2.20', stock: '20', min: '6', seq: 18, quickOrder: 18 },
];

export interface DemoPack {
  slug: string;
  /** Código interno del pack (se escanea o se busca): PCK001... */
  code: string;
  name: string;
  aliases: string[];
  icon: string;
  price: string;
  /** [nombre del producto, cantidad en kg]. */
  components: ReadonlyArray<readonly [string, string]>;
}

export const DEMO_PACKS: DemoPack[] = [
  {
    slug: 'pack-sopa',
    code: 'PCK001',
    name: 'Pack Verduras para Sopa',
    aliases: ['pack sopa', 'verduras para sopa', 'sopa'],
    icon: '🍲',
    price: '3.00',
    components: [['Zanahoria', '0.200'], ['Papa amarilla', '0.250'], ['Choclo', '0.300']],
  },
  {
    slug: 'pack-aderezo',
    code: 'PCK002',
    name: 'Pack Aderezo Básico',
    aliases: ['pack aderezo', 'aderezo', 'aderezo basico'],
    icon: '🧄',
    price: '2.50',
    components: [['Cebolla roja', '0.250'], ['Ajo', '0.030'], ['Ají amarillo', '0.100'], ['Tomate italiano', '0.150']],
  },
  {
    slug: 'pack-ensalada',
    code: 'PCK003',
    name: 'Pack Ensalada Fresca',
    aliases: ['pack ensalada', 'ensalada', 'ensalada fresca'],
    icon: '🥗',
    price: '4.00',
    components: [['Tomate italiano', '0.250'], ['Cebolla roja', '0.150'], ['Limón', '0.120'], ['Palta fuerte', '0.200']],
  },
];

/** Cambios de precio de hace 3 días (después de ir al mercado mayorista). */
export const DEMO_PRICE_CHANGES = [
  { name: 'Limón', oldCost: '3.00', oldPrice: '4.50' },
  { name: 'Tomate italiano', oldCost: '2.80', oldPrice: '4.00' },
  { name: 'Palta fuerte', oldCost: '6.50', oldPrice: '9.00' },
  { name: 'Papa amarilla', oldCost: '3.20', oldPrice: '4.50' },
  { name: 'Ají amarillo', oldCost: '3.50', oldPrice: '5.50' },
] as const;
