/**
 * Fully client-side replacement for the former Express API, so Axis can be
 * hosted as a static site (GitHub Pages). Fonts come from the Fontsource
 * catalog API + jsDelivr CDN; parsing, blending and OTF/WOFF2 compilation
 * all happen in the browser.
 */
import opentype from 'opentype.js';
import { compress as compressWoff2, decompress as decompressWoff2 } from 'woff2-encoder';
import {
  blendPreNormalizedGlyph,
  contoursToOpentypePath,
  normalizeGlyphContours,
  resolveAspectSettings,
  type PreNormalizedSourceEntry,
} from '../engine/glyphMath';
import {
  ALPHANUMERIC_CHARS,
  BASIC_LATIN_CHARS,
  type BlendLayer,
  type BlendMethod,
  type CategoryWeightMap,
  type CharacterOverrideMap,
  type FontCatalogItem,
  type GlyphAspectSettings,
  type PreNormalizedGlyphPayload,
  type RegistrationMode,
} from '../engine/types';

// Fonts that used to ship bundled with the server; they stay at the front of every pool.
const PRIORITY_IDS = [
  'bodoni-moda',
  'bricolage-grotesque',
  'cormorant-garamond',
  'dm-sans',
  'fraunces',
  'ibm-plex-mono',
  'ibm-plex-sans',
  'jetbrains-mono',
  'libre-baskerville',
  'oswald',
  'outfit',
  'playfair-display',
  'plus-jakarta-sans',
  'source-serif-4',
  'syne',
  'work-sans',
];

class LruMap<K, V> extends Map<K, V> {
  maxEntries: number;
  constructor(maxEntries: number) {
    super();
    this.maxEntries = maxEntries;
  }
  override get(key: K): V | undefined {
    const value = super.get(key);
    if (value !== undefined) {
      super.delete(key);
      super.set(key, value);
    }
    return value;
  }
  override set(key: K, value: V): this {
    if (super.has(key)) super.delete(key);
    super.set(key, value);
    if (this.size > this.maxEntries) {
      super.delete(this.keys().next().value as K);
    }
    return this;
  }
}

const binaryCache = new LruMap<string, ArrayBuffer>(200);
const parsedFontCache = new LruMap<string, opentype.Font>(48);
const normalizedGlyphCache = new LruMap<string, PreNormalizedGlyphPayload>(30000);
const readyFontKeys = new Set<string>();
const failedFontKeys = new Set<string>();
const inflightParse = new Map<string, Promise<opentype.Font | null>>();

let catalogPromise: Promise<FontCatalogItem[]> | null = null;
let catalogIdSet: Set<string> | null = null;
let warming = false;
let warmedKey = '';

function defaultWeight(item: { weights: number[] }): number {
  return item.weights.includes(400) ? 400 : item.weights[0] || 400;
}

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function getFullCatalog(): Promise<FontCatalogItem[]> {
  if (catalogPromise) return catalogPromise;
  catalogPromise = (async () => {
    const res = await fetchWithTimeout('https://api.fontsource.org/v1/fonts', 20000);
    if (!res.ok) throw new Error(`Font catalog request failed (${res.status})`);
    const remote = (await res.json()) as Array<{
      id: string;
      family: string;
      category: string;
      weights: number[];
      styles: string[];
      subsets: string[];
      variable?: boolean;
      license?: string;
      type?: string;
    }>;

    const items: FontCatalogItem[] = [];
    for (const f of remote) {
      if (f.type && f.type !== 'google') continue;
      if (Array.isArray(f.subsets) && !f.subsets.includes('latin')) continue;
      items.push({
        id: f.id,
        family: f.family,
        category: f.category || 'sans-serif',
        weights: Array.isArray(f.weights) && f.weights.length > 0 ? f.weights : [400],
        styles: Array.isArray(f.styles) && f.styles.length > 0 ? f.styles : ['normal'],
        bundled: PRIORITY_IDS.includes(f.id),
        variable: Boolean(f.variable),
        license: f.license || 'OFL-1.1',
        type: f.type || 'google',
      });
    }
    items.sort((a, b) => {
      if (a.bundled !== b.bundled) return a.bundled ? -1 : 1;
      return a.family.localeCompare(b.family);
    });
    catalogIdSet = new Set(items.map((i) => i.id));
    return items;
  })().catch((err) => {
    catalogPromise = null;
    throw err;
  });
  return catalogPromise;
}

function resolveCleanOutlineId(id: string): string {
  if (id === 'edu-au-vic-wa-nt-guides') {
    if (!catalogIdSet || catalogIdSet.has('edu-au-vic-wa-nt-hand')) return 'edu-au-vic-wa-nt-hand';
  }
  for (const suffix of ['-guides', '-charted', '-gdl']) {
    if (id.endsWith(suffix)) {
      const clean = id.slice(0, -suffix.length);
      if (!catalogIdSet || catalogIdSet.has(clean)) return clean;
    }
  }
  return id;
}

async function fetchFontBinary(id: string, weight: number): Promise<ArrayBuffer | null> {
  const safeId = id.replace(/[^a-z0-9-]/gi, '');
  const cacheKey = `${safeId}:${weight}`;
  const cached = binaryCache.get(cacheKey);
  if (cached) return cached;

  const base = `https://cdn.jsdelivr.net/fontsource/fonts/${safeId}@latest/latin-${weight}-normal`;
  try {
    const res = await fetchWithTimeout(`${base}.woff`, 12000);
    if (res.ok) {
      const buf = await res.arrayBuffer();
      binaryCache.set(cacheKey, buf);
      return buf;
    }
  } catch {
    // fall through to woff2
  }
  try {
    const res = await fetchWithTimeout(`${base}.woff2`, 12000);
    if (res.ok) {
      const ttf = await decompressWoff2(new Uint8Array(await res.arrayBuffer()));
      const buf = ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.byteLength) as ArrayBuffer;
      binaryCache.set(cacheKey, buf);
      return buf;
    }
  } catch {
    // failed both
  }
  return null;
}

async function getParsedFont(id: string, weight: number): Promise<opentype.Font | null> {
  const key = `${id}:${weight}`;
  const existing = parsedFontCache.get(key);
  if (existing) return existing;
  if (failedFontKeys.has(key)) return null;
  const inflight = inflightParse.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const cleanId = resolveCleanOutlineId(id);
      let bin = await fetchFontBinary(cleanId, weight);
      if (!bin && cleanId !== id && weight !== 400) bin = await fetchFontBinary(cleanId, 400);
      if (!bin && cleanId !== id) bin = await fetchFontBinary(id, weight);
      if (!bin) {
        failedFontKeys.add(key);
        return null;
      }
      const font = opentype.parse(bin.slice(0));
      parsedFontCache.set(key, font);
      readyFontKeys.add(key);
      return font;
    } catch {
      failedFontKeys.add(key);
      return null;
    } finally {
      inflightParse.delete(key);
    }
  })();
  inflightParse.set(key, promise);
  return promise;
}

function extractNormalizedGlyph(
  fontId: string,
  weight: number,
  font: opentype.Font,
  char: string,
  samplePoints: number
): PreNormalizedGlyphPayload | null {
  const cacheKey = `${fontId}:${weight}:${char}:${samplePoints}`;
  const cached = normalizedGlyphCache.get(cacheKey);
  if (cached) return cached;

  const glyph = font.charToGlyph(char);
  if (!glyph || !glyph.path || glyph.path.commands.length === 0) return null;

  const upm = font.unitsPerEm || 1000;
  const scale = 1000 / upm;
  const os2 = font.tables?.os2 as { sCapHeight?: number; sxHeight?: number } | undefined;
  const ascender = (font.ascender || 800) * scale;
  const descender = (font.descender || -200) * scale;
  const capHeight = (os2?.sCapHeight || Math.round((font.ascender || 800) * 0.88)) * scale;
  const xHeight = (os2?.sxHeight || Math.round((font.ascender || 800) * 0.64)) * scale;
  const advanceWidth = (glyph.advanceWidth || Math.round(upm * 0.55)) * scale;

  const contours = normalizeGlyphContours(glyph.path.commands, upm, samplePoints, {
    char,
    advanceWidth,
  });
  if (contours.length === 0) return null;

  const payload: PreNormalizedGlyphPayload = {
    fontId,
    weight,
    advanceWidth,
    ascender,
    descender,
    capHeight,
    xHeight,
    contours,
  };
  normalizedGlyphCache.set(cacheKey, payload);
  return payload;
}

function buildDiversePool(catalog: FontCatalogItem[], targetSize: number): FontCatalogItem[] {
  const priority = catalog.filter((c) => c.bundled);
  const selected = new Map<string, FontCatalogItem>();
  for (const item of priority) selected.set(item.id, item);
  if (selected.size >= targetSize) return Array.from(selected.values()).slice(0, targetSize);

  const buckets: Record<string, FontCatalogItem[]> = {
    'sans-serif': [],
    serif: [],
    display: [],
    monospace: [],
    handwriting: [],
  };
  for (const item of catalog) {
    if (selected.has(item.id)) continue;
    const cat = item.category in buckets ? item.category : 'sans-serif';
    buckets[cat].push(item);
  }

  const ratios: [string, number][] = [
    ['sans-serif', 0.3],
    ['serif', 0.28],
    ['display', 0.22],
    ['monospace', 0.12],
    ['handwriting', 0.08],
  ];
  for (const [cat, share] of ratios) {
    const list = buckets[cat];
    if (list.length === 0) continue;
    const want = Math.max(4, Math.round((targetSize - priority.length) * share));
    const stride = Math.max(1, Math.floor(list.length / want));
    let added = 0;
    for (let i = 0; i < list.length && added < want && selected.size < targetSize; i += stride) {
      selected.set(list[i].id, list[i]);
      added++;
    }
  }
  for (const item of catalog) {
    if (selected.size >= targetSize) break;
    if (!selected.has(item.id)) selected.set(item.id, item);
  }
  return Array.from(selected.values()).slice(0, targetSize);
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (next === undefined) break;
        await fn(next);
      }
    })
  );
}

export interface BrowserPoolResponse {
  totalCatalog: number;
  poolSize: number;
  readyCount: number;
  warming: boolean;
  readyIds: string[];
  fonts: FontCatalogItem[];
}

export async function getPool(size: number): Promise<BrowserPoolResponse> {
  const catalog = await getFullCatalog();
  const pool = buildDiversePool(catalog, Math.min(2000, Math.max(16, size)));

  const warmKey = `${size}:${catalog.length}`;
  if (warmKey !== warmedKey && !warming) {
    warmedKey = warmKey;
    warming = true;
    const queue = pool.filter((i) => !readyFontKeys.has(`${i.id}:${defaultWeight(i)}`));
    runPool(queue, 6, async (item) => {
      await getParsedFont(item.id, defaultWeight(item));
      // yield to the UI thread so the page stays responsive while fonts parse
      await new Promise((r) => setTimeout(r, 0));
    }).finally(() => {
      warming = false;
    });
  }

  const readyIds = pool
    .filter((i) => readyFontKeys.has(`${i.id}:${defaultWeight(i)}`))
    .map((i) => i.id);
  return {
    totalCatalog: catalog.length,
    poolSize: pool.length,
    readyCount: readyIds.length,
    warming,
    readyIds,
    fonts: pool,
  };
}

export async function getGlyphs(
  char: string,
  samplePoints: number,
  fonts: Array<{ fontId: string; weight: number }>
): Promise<{
  glyphs: Record<string, PreNormalizedGlyphPayload>;
  readyCount: number;
  warming: boolean;
}> {
  const glyphs: Record<string, PreNormalizedGlyphPayload> = {};
  const allowFetchUnknown = fonts.length <= 24;
  await runPool(fonts, 12, async (f) => {
    const w = f.weight || 400;
    const fkey = `${f.fontId}:${w}`;
    const cached = normalizedGlyphCache.get(`${f.fontId}:${w}:${char}:${samplePoints}`);
    if (cached) {
      glyphs[fkey] = cached;
      return;
    }
    if (!readyFontKeys.has(fkey) && !allowFetchUnknown) return;
    const parsed = await getParsedFont(f.fontId, w);
    if (!parsed) return;
    const extracted = extractNormalizedGlyph(f.fontId, w, parsed, char, samplePoints);
    if (extracted) glyphs[fkey] = extracted;
  });
  return { glyphs, readyCount: Object.keys(glyphs).length, warming };
}

export interface BrowserCompileOptions {
  familyName: string;
  styleName: string;
  scope: 'basic' | 'alphanumeric';
  layers: BlendLayer[];
  categoryWeights?: CategoryWeightMap;
  globalSettings: GlyphAspectSettings;
  overrides: CharacterOverrideMap;
  format: 'otf' | 'woff2';
  samplePoints?: number;
  registrationMode?: RegistrationMode;
  blendMethod?: BlendMethod;
  fillCutoff?: number;
}

export async function compileFontInBrowser(
  options: BrowserCompileOptions
): Promise<{ blob: Blob; buffer: ArrayBuffer; glyphCount: number }> {
  const {
    familyName = 'AxisBlend Hybrid',
    styleName = 'Regular',
    scope = 'basic',
    layers = [],
    categoryWeights,
    globalSettings,
    overrides = {},
    format = 'otf',
    samplePoints = 48,
    registrationMode = 'baseline',
    blendMethod = 'outline',
    fillCutoff = 0.5,
  } = options;

  const chars = scope === 'alphanumeric' ? ALPHANUMERIC_CHARS : BASIC_LATIN_CHARS;
  const activeLayers = layers.filter((l) => !l.muted && l.blendRatio > 0);

  // Make sure pinned / top layers are parsed even if warming hasn't reached them
  const priorityLayers = [
    ...activeLayers.filter((l) => l.pinned),
    ...activeLayers.filter((l) => !l.pinned).slice(0, 16),
  ];
  await Promise.allSettled(priorityLayers.map((l) => getParsedFont(l.fontId, l.weight || 400)));

  const entriesByChar = new Map<string, PreNormalizedSourceEntry[]>();
  for (const ch of chars) entriesByChar.set(ch, []);
  await runPool(activeLayers, 6, async (layer) => {
    const w = layer.weight || 400;
    if (!readyFontKeys.has(`${layer.fontId}:${w}`)) return;
    const parsed = await getParsedFont(layer.fontId, w);
    if (!parsed) return;
    for (const ch of chars) {
      const payload = extractNormalizedGlyph(layer.fontId, w, parsed, ch, samplePoints);
      if (payload) entriesByChar.get(ch)?.push({ layer, payload });
    }
  });

  const glyphs: opentype.Glyph[] = [
    new opentype.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 500, path: new opentype.Path() }),
    new opentype.Glyph({ name: 'space', unicode: 32, advanceWidth: 270, path: new opentype.Path() }),
  ];
  let ascSum = 0;
  let descSum = 0;
  let count = 0;

  for (const ch of chars) {
    const entries = entriesByChar.get(ch) ?? [];
    if (entries.length === 0) continue;
    const charSettings = resolveAspectSettings(globalSettings, overrides, ch);
    const blended = blendPreNormalizedGlyph(
      ch,
      entries,
      charSettings,
      categoryWeights,
      false,
      registrationMode,
      blendMethod,
      fillCutoff
    );
    ascSum += blended.metrics.ascender;
    descSum += blended.metrics.descender;
    count++;

    const unicode = ch.codePointAt(0) ?? 0;
    glyphs.push(
      new opentype.Glyph({
        name: `uni${unicode.toString(16).toUpperCase().padStart(4, '0')}`,
        unicode,
        advanceWidth: Math.max(120, blended.metrics.advanceWidth),
        path: contoursToOpentypePath(blended.derivedContours),
      })
    );
    // yield so the UI stays responsive during large exports
    if (count % 8 === 0) await new Promise((r) => setTimeout(r));
  }

  const font = new opentype.Font({
    familyName: String(familyName).trim() || 'AxisBlend Hybrid',
    styleName: String(styleName).trim() || 'Regular',
    unitsPerEm: 1000,
    ascender: count > 0 ? Math.max(600, Math.round(ascSum / count)) : 800,
    descender: count > 0 ? Math.min(-100, Math.round(descSum / count)) : -200,
    glyphs,
  });

  const otf = font.toArrayBuffer();
  if (format === 'woff2') {
    const woff2 = await compressWoff2(new Uint8Array(otf));
    const buffer = woff2.buffer.slice(woff2.byteOffset, woff2.byteOffset + woff2.byteLength) as ArrayBuffer;
    return { blob: new Blob([buffer], { type: 'font/woff2' }), buffer, glyphCount: glyphs.length };
  }
  return { blob: new Blob([otf], { type: 'font/otf' }), buffer: otf, glyphCount: glyphs.length };
}
