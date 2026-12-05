#!/usr/bin/env node
/**
 * Descarga las imágenes de los productos de demostración.
 *
 *   node scripts/fetch-product-images.mjs search  <carpeta-candidatos> [slug1,slug2]
 *       Descarga hasta 3 fotos candidatas por marca (Open Food Facts) y las
 *       ilustraciones 3D (Fluent Emoji) para que se REVISEN a ojo. Con una lista
 *       de slugs solo repite esos. Los tonos y collages usan ImageMagick (`magick`).
 *
 *   node scripts/fetch-product-images.mjs finalize <carpeta-candidatos> '{"inca-kola":2}'
 *       Copia las elegidas a frontend/public/img/products y escribe manifest.json
 *       (archivo + crédito de cada imagen). El segundo argumento indica qué
 *       candidata usar por producto (por defecto la 1).
 *
 * Fuentes y licencias:
 *   - Fluent Emoji 3D © Microsoft, licencia MIT.
 *   - Open Food Facts / Open Products Facts: fotos de los colaboradores, CC BY-SA 3.0.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'frontend/public/img/products');
const UA = 'bodega-pos/1.0 (demo de punto de venta)';
const FLUENT_BASE = 'https://raw.githubusercontent.com/microsoft/fluentui-emoji/main/assets';

/**
 * slug -> carpeta de Fluent Emoji (ilustraciones 3D).
 * Con `tint` se ajusta color con ImageMagick (-modulate brillo,saturación,matiz) para
 * acercarse al producto peruano: papa amarilla, cebolla morada, ají amarillo...
 */
const FLUENT = {
  'papa-blanca': { name: 'Potato' },
  'papa-amarilla': { name: 'Potato', tint: '105,160,112' },
  'cebolla-roja': { name: 'Onion', tint: '92,125,72' },
  'tomate-italiano': { name: 'Tomato' },
  limon: { name: 'Lime' },
  zanahoria: { name: 'Carrot' },
  camote: { name: 'Roasted sweet potato' },
  ajo: { name: 'Garlic' },
  choclo: { name: 'Ear of corn' },
  'platano-de-seda': { name: 'Banana' },
  mandarina: { name: 'Tangerine' },
  'manzana-israel': { name: 'Red apple' },
  'palta-fuerte': { name: 'Avocado' },
  // No existe una papaya en Fluent Emoji: se usa el mango, en tono naranja (aproximado).
  papaya: { name: 'Mango', tint: '100,115,88' },
  'aji-amarillo': { name: 'Hot pepper', tint: '108,150,130' },
  huevos: { name: 'Egg' },
  'pan-frances': { name: 'Baguette bread' },
  'pack-sopa': { name: 'Pot of food' },
  'pack-ensalada': { name: 'Green salad' },
  // La foto de Coca-Cola 1.5 L disponible era la versión "Sin azúcar": se usa la ilustración.
  'coca-cola-15l': { name: 'Cup with straw' },
  'frijol-canario': { name: 'Beans', tint: '165,115,140' },
  lentejas: { name: 'Beans', tint: '105,60,119' },
  'arroz-suelto': { name: 'Cooked rice' },
  'sal-emsal': { name: 'Salt' },
  'papel-higienico-suave': { name: 'Roll of paper' },
};

/** Packs: collage de sus ingredientes (se arma con ImageMagick sobre fondo transparente). */
const COMPOSITES = {
  'pack-aderezo': { parts: ['cebolla-roja', 'ajo', 'tomate-italiano', 'aji-amarillo'], tile: '2x2' },
};

/**
 * slug -> búsquedas en Open Food Facts (marcas). `q` puede ser una lista; `brand` y
 * `words` ayudan a elegir la mejor foto. `hosts` por defecto es Open Food Facts.
 */
const OFF = {
  'leche-gloria': { q: ['gloria leche evaporada entera'], brand: 'gloria', words: ['leche'] },
  'arroz-costeno': { q: ['arroz costeño extra'], brand: 'coste', words: ['arroz'] },
  // La única foto es una botella en la mano: se recorta la mano (lado derecho).
  'aceite-primor': { codes: ['7750243067997'], q: ['aceite primor premium'], brand: 'primor', words: ['aceite'], magick: ['-gravity', 'West', '-crop', '80%x100%+0+0', '+repage'] },
  'azucar-rubia': { q: ['azúcar rubia'], brand: '', words: ['azucar', 'azúcar'] },
  'fideos-don-vittorio': { codes: ['7750243040457'], q: ['don vittorio tallarin'], brand: 'vittorio', words: ['fideo', 'spaghetti', 'tallar', 'pasta'] },
  'atun-filete': { q: ['atún florida filete'], brand: 'florida', words: ['atun', 'atún', 'filete'] },
  'agua-san-luis': { q: ['agua san luis'], brand: 'san luis', words: ['agua'] },
  'inca-kola': { q: ['inca kola 500'], brand: 'inca', words: ['inca'] },
  'galleta-soda-field': { q: ['soda field galletas'], brand: 'field', words: ['soda'] },
  'detergente-bolivar': { q: ['detergente bolivar', 'bolivar marsella detergente', 'bolivar'], brand: 'bol', words: ['detergente', 'bol'], hosts: ['world.openproductsfacts.org', 'world.openfoodfacts.org'] },
  'mantequilla-gloria': { q: ['mantequilla gloria'], brand: 'gloria', words: ['mantequilla'] },
  'yogurt-gloria': { q: ['yogurt gloria'], brand: 'gloria', words: ['yogur'] },
  'chocolate-sublime': { q: ['chocolate sublime', 'sublime clásico chocolate leche', 'sublime nestle'], brand: 'sublime', words: ['sublime', 'chocolate'] },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchRetry(url, init = {}, tries = 4) {
  let lastError;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, ...(init.headers ?? {}) } });
      if (res.ok) return res;
      lastError = new Error(`HTTP ${res.status} en ${url}`);
      if (res.status === 404) break;
    } catch (error) {
      lastError = error;
    }
    await sleep(1500 * (i + 1));
  }
  throw lastError;
}

async function download(url, file) {
  const res = await fetchRetry(url);
  const buffer = Buffer.from(await res.arrayBuffer());
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, buffer);
  return buffer.length;
}

function fluentUrl(name) {
  const slug = name.toLowerCase().replace(/ /g, '_');
  return `${FLUENT_BASE}/${encodeURIComponent(name)}/3D/${slug}_3d.png`;
}

function score(product, hint) {
  const name = `${product.product_name ?? ''} ${product.brands ?? ''}`.toLowerCase();
  let s = 0;
  if (hint.brand && name.includes(hint.brand)) s += 5;
  for (const w of hint.words) if (name.includes(w)) s += 2;
  if ((product.countries_tags ?? []).includes('en:peru')) s += 3;
  return s;
}

async function searchOffOnce(host, q, hint) {
  const url =
    `https://${host}/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1` +
    `&page_size=40&fields=code,product_name,brands,countries_tags,image_front_url`;
  const res = await fetchRetry(url);
  const data = JSON.parse(await res.text());
  return (data.products ?? []).filter((p) => p.image_front_url).map((p) => ({ p, host }));
}

async function fetchByCode(host, code) {
  const url = `https://${host}/api/v2/product/${code}.json?fields=code,product_name,brands,countries_tags,image_front_url`;
  const res = await fetchRetry(url);
  const data = JSON.parse(await res.text());
  return data.product?.image_front_url ? { p: { ...data.product, code }, host } : null;
}

async function searchOff(hint) {
  const hosts = hint.hosts ?? ['world.openfoodfacts.org'];
  const seen = new Map();
  const fixed = [];
  for (const code of hint.codes ?? []) {
    try {
      const entry = await fetchByCode(hosts[0], code);
      if (entry) { seen.set(code, entry); fixed.push(entry); }
    } catch (error) {
      console.warn(`  (aviso) código ${code}: ${error.message}`);
    }
  }
  for (const host of hosts) {
    for (const q of hint.q) {
      try {
        for (const entry of await searchOffOnce(host, q, hint)) if (!seen.has(entry.p.code)) seen.set(entry.p.code, entry);
      } catch (error) {
        console.warn(`  (aviso) ${host} "${q}": ${error.message}`);
      }
      await sleep(500);
    }
  }
  const rest = [...seen.values()]
    .filter((entry) => !fixed.includes(entry))
    .map((entry) => ({ ...entry, s: score(entry.p, hint) }))
    .sort((a, b) => b.s - a.s);
  // Los códigos elegidos a mano van primero.
  return [...fixed, ...rest].slice(0, 3);
}

async function tint(file, modulate) {
  await run('magick', [file, '-modulate', modulate, file]);
}

async function composite(dir, slug, { parts, tile }) {
  const inputs = parts.map((part) => join(dir, part, '1.png'));
  const target = join(dir, slug, '1.png');
  await mkdir(dirname(target), { recursive: true });
  await run('magick', ['montage', ...inputs, '-tile', tile, '-geometry', '170x170+0+0', '-background', 'none', target]);
}

async function search(dir, only) {
  await mkdir(dir, { recursive: true });
  const reportFile = join(dir, 'report.json');
  const report = existsSync(reportFile) ? JSON.parse(await readFile(reportFile, 'utf8')) : {};
  const wanted = (slug) => !only || only.includes(slug);

  for (const [slug, { name, tint: modulate }] of Object.entries(FLUENT)) {
    if (!wanted(slug)) continue;
    try {
      const file = join(dir, slug, '1.png');
      await download(fluentUrl(name), file);
      if (modulate) await tint(file, modulate);
      report[slug] = { source: 'fluent', candidates: [`Fluent 3D: ${name}${modulate ? ' (tono ajustado)' : ''}`] };
    } catch (error) {
      report[slug] = { source: 'fluent', error: String(error.message ?? error) };
    }
  }
  for (const [slug, spec] of Object.entries(COMPOSITES)) {
    if (!wanted(slug)) continue;
    try {
      await composite(dir, slug, spec);
      report[slug] = { source: 'fluent', candidates: [`Collage 3D: ${spec.parts.join(' + ')}`] };
    } catch (error) {
      report[slug] = { source: 'fluent', error: String(error.message ?? error) };
    }
  }
  for (const [slug, hint] of Object.entries(OFF)) {
    if (!wanted(slug)) continue;
    try {
      const found = await searchOff(hint);
      const names = [];
      let n = 0;
      for (const { p, host } of found) {
        n += 1;
        const file = join(dir, slug, `${n}.jpg`);
        await download(p.image_front_url, file);
        if (hint.magick) await run('magick', [file, ...hint.magick, file]);
        names.push(`${p.product_name} | ${p.brands} | ${(p.countries_tags ?? []).slice(0, 2).join(',')}`);
        report[slug] = { source: 'off', host, candidates: names };
        await sleep(300);
      }
      if (names.length === 0) report[slug] = { source: 'off', error: 'sin resultados con foto' };
    } catch (error) {
      report[slug] = { source: 'off', error: String(error.message ?? error) };
    }
  }
  await writeFile(reportFile, JSON.stringify(report, null, 2));
  for (const [slug, r] of Object.entries(report)) {
    if (!wanted(slug)) continue;
    console.log(`${r.error ? '✘' : '✔'} ${slug.padEnd(24)} ${r.error ?? r.candidates.map((c, i) => `[${i + 1}] ${c}`).join('  ')}`);
  }
}

async function finalize(dir, picksJson) {
  const picks = picksJson ? JSON.parse(picksJson) : {};
  const report = JSON.parse(await readFile(join(dir, 'report.json'), 'utf8'));
  await mkdir(OUT_DIR, { recursive: true });
  const manifest = {};
  for (const [slug, r] of Object.entries(report)) {
    if (r.error || picks[slug] === 0) continue; // 0 = descartar (se usa el emoji)
    const files = (await readdir(join(dir, slug))).sort();
    const wanted = String(picks[slug] ?? 1);
    const file = files.find((f) => f.startsWith(`${wanted}.`));
    if (!file) continue;
    const ext = file.split('.').pop();
    const target = `${slug}.${ext}`;
    await copyFile(join(dir, slug, file), join(OUT_DIR, target));
    manifest[slug] = {
      file: target,
      source: r.source,
      credit:
        r.source === 'fluent'
          ? `Ilustración 3D: Fluent Emoji © Microsoft (licencia MIT)${/tono ajustado|Collage/.test(r.candidates[0]) ? ', adaptada' : ''}`
          : `Foto del empaque: ${r.host.includes('products') ? 'Open Products Facts' : 'Open Food Facts'} (CC BY-SA 3.0)`,
    };
  }
  await writeFile(join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`✔ ${Object.keys(manifest).length} imágenes copiadas a frontend/public/img/products`);
}

const [command, dir, arg] = process.argv.slice(2);
const picks = arg;
if (!dir || !['search', 'finalize'].includes(command)) {
  console.error('Uso: fetch-product-images.mjs search|finalize <carpeta-candidatos> [picks-json]');
  process.exit(1);
}
await (command === 'search'
  ? search(resolve(dir), arg ? arg.split(',') : undefined)
  : finalize(resolve(dir), picks));
