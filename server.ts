import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import opentype from 'opentype.js';
import { compress as compressWoff2, decompress as decompressWoff2 } from 'woff2-encoder';
import {
  blendPreNormalizedGlyph,
  contoursToOpentypePath,
  normalizeGlyphContours,
  resolveAspectSettings,
  type PreNormalizedSourceEntry,
} from './src/engine/glyphMath.ts';
import {
  ALPHANUMERIC_CHARS,
  BASIC_LATIN_CHARS,
  type BlendLayer,
  type BlendMethod,
  type CategoryWeightMap,
  type CharacterOverrideMap,
  type GlyphAspectSettings,
  type PreNormalizedGlyphPayload,
  type RegistrationMode,
} from './src/engine/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface CatalogEntry {
  id: string;
  family: string;
  category: string;
  weights: number[];
  styles: string[];
  bundled: boolean;
  variable?: boolean;
  license?: string;
  type?: string;
}

const BUNDLED_LOCAL_PATH = path.resolve(__dirname, 'node_modules/@fontsource');
const DISK_CACHE_DIR = path.join(os.tmpdir(), 'axisblend-font-cache');
if (!fs.existsSync(DISK_CACHE_DIR)) {
  fs.mkdirSync(DISK_CACHE_DIR, { recursive: true });
}

function loadBundledCatalog(): CatalogEntry[] {
  const entries: CatalogEntry[] = [];
  if (!fs.existsSync(BUNDLED_LOCAL_PATH)) return entries;

  const dirs = fs.readdirSync(BUNDLED_LOCAL_PATH);
  for (const dir of dirs) {
    const metaPath = path.join(BUNDLED_LOCAL_PATH, dir, 'metadata.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      entries.push({
        id: meta.id,
        family: meta.family,
        category: meta.category || 'sans-serif',
        weights: Array.isArray(meta.weights) ? meta.weights : [400],
        styles: Array.isArray(meta.styles) ? meta.styles : ['normal'],
        bundled: true,
        variable: Boolean(meta.variable),
        license: meta.license || 'OFL-1.1',
        type: meta.type || 'google',
      });
    } catch {
      // Ignore malformed metadata
    }
  }
  return entries.sort((a, b) => a.family.localeCompare(b.family));
}

const bundledCatalog = loadBundledCatalog();
const bundledIdSet = new Set(bundledCatalog.map((f) => f.id));

let cachedFullCatalog: CatalogEntry[] | null = null;
let cachedCatalogIdSet: Set<string> | null = null;
let catalogCacheTime = 0;
const CATALOG_TTL_MS = 1000 * 60 * 60; // 1 hour

function resolveCleanOutlineId(id: string): string {
  if (id === 'edu-au-vic-wa-nt-guides') {
    if (!cachedCatalogIdSet || cachedCatalogIdSet.has('edu-au-vic-wa-nt-hand')) {
      return 'edu-au-vic-wa-nt-hand';
    }
  }
  const suffixes = ['-guides', '-charted', '-gdl'];
  for (const suffix of suffixes) {
    if (id.endsWith(suffix)) {
      const clean = id.slice(0, -suffix.length);
      if (!cachedCatalogIdSet || cachedCatalogIdSet.has(clean)) {
        return clean;
      }
    }
  }
  return id;
}

// Bounded LRU map so loading ~2000 fonts doesn't exhaust the heap.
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
      const oldest = this.keys().next().value as K;
      super.delete(oldest);
    }
    return this;
  }
}

const fontBinaryCache = new LruMap<string, { contentType: string; data: Buffer }>(300);
const parsedFontCache = new LruMap<string, opentype.Font>(48);
// Keys of fonts that have parsed successfully at least once (never evicted; tiny).
const readyFontKeys = new Set<string>();
const inflightParseMap = new Map<string, Promise<opentype.Font | null>>();
const failedFontKeys = new Set<string>();
const normalizedGlyphCache = new LruMap<string, PreNormalizedGlyphPayload>(30000);

async function getFullCatalog(): Promise<CatalogEntry[]> {
  if (cachedFullCatalog && Date.now() - catalogCacheTime < CATALOG_TTL_MS) {
    return cachedFullCatalog;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch('https://api.fontsource.org/v1/fonts', {
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const remoteList = (await res.json()) as Array<{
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

    const merged: CatalogEntry[] = [...bundledCatalog];
    for (const item of remoteList) {
      if (bundledIdSet.has(item.id)) continue;
      if (item.type && item.type !== 'google') continue;
      if (Array.isArray(item.subsets) && !item.subsets.includes('latin')) continue;
      merged.push({
        id: item.id,
        family: item.family,
        category: item.category || 'sans-serif',
        weights: Array.isArray(item.weights) && item.weights.length > 0 ? item.weights : [400],
        styles: Array.isArray(item.styles) && item.styles.length > 0 ? item.styles : ['normal'],
        bundled: false,
        variable: Boolean(item.variable),
        license: item.license || 'OFL-1.1',
        type: item.type || 'google',
      });
    }

    const sorted = [
      ...merged.filter((f) => f.bundled),
      ...merged.filter((f) => !f.bundled).sort((a, b) => a.family.localeCompare(b.family)),
    ];

    cachedFullCatalog = sorted;
    cachedCatalogIdSet = new Set(sorted.map((f) => f.id));
    catalogCacheTime = Date.now();
    return sorted;
  } catch {
    return bundledCatalog;
  }
}

async function resolveFontBinary(
  id: string,
  weight: number,
  style: string
): Promise<{ contentType: string; data: Buffer } | null> {
  const safeId = id.replace(/[^a-z0-9-]/gi, '');
  const safeStyle = style === 'italic' ? 'italic' : 'normal';
  const cacheKey = `${safeId}:${weight}:${safeStyle}`;

  const cached = fontBinaryCache.get(cacheKey);
  if (cached) return cached;

  // 1. Check local bundled @fontsource files
  const localDir = path.join(BUNDLED_LOCAL_PATH, safeId, 'files');
  if (fs.existsSync(localDir)) {
    const woffPath = path.join(localDir, `${safeId}-latin-${weight}-${safeStyle}.woff`);
    if (fs.existsSync(woffPath)) {
      const data = fs.readFileSync(woffPath);
      const entry = { contentType: 'font/woff', data };
      fontBinaryCache.set(cacheKey, entry);
      return entry;
    }

    const woff2Path = path.join(localDir, `${safeId}-latin-${weight}-${safeStyle}.woff2`);
    if (fs.existsSync(woff2Path)) {
      const woff2Buf = fs.readFileSync(woff2Path);
      const ttf = await decompressWoff2(woff2Buf);
      const entry = { contentType: 'font/ttf', data: Buffer.from(ttf) };
      fontBinaryCache.set(cacheKey, entry);
      return entry;
    }

    const fallbackWoff = path.join(localDir, `${safeId}-latin-400-${safeStyle}.woff`);
    if (fs.existsSync(fallbackWoff)) {
      const data = fs.readFileSync(fallbackWoff);
      const entry = { contentType: 'font/woff', data };
      fontBinaryCache.set(cacheKey, entry);
      return entry;
    }
  }

  // 2. Check /tmp disk cache
  const diskWoff = path.join(DISK_CACHE_DIR, `${safeId}-${weight}-${safeStyle}.woff`);
  if (fs.existsSync(diskWoff)) {
    const data = fs.readFileSync(diskWoff);
    const entry = { contentType: 'font/woff', data };
    fontBinaryCache.set(cacheKey, entry);
    return entry;
  }

  // 3. Fetch from Fontsource CDN (.woff or .woff2 -> decompress)
  const woffUrl = `https://cdn.jsdelivr.net/fontsource/fonts/${safeId}@latest/latin-${weight}-${safeStyle}.woff`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(woffUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const arr = Buffer.from(await res.arrayBuffer());
      fs.writeFile(diskWoff, arr, () => {});
      const entry = { contentType: 'font/woff', data: arr };
      fontBinaryCache.set(cacheKey, entry);
      return entry;
    }
  } catch {
    // Fallback to woff2
  }

  const woff2Url = `https://cdn.jsdelivr.net/fontsource/fonts/${safeId}@latest/latin-${weight}-${safeStyle}.woff2`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(woff2Url, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const woff2Buf = new Uint8Array(await res.arrayBuffer());
      const ttf = Buffer.from(await decompressWoff2(woff2Buf));
      const entry = { contentType: 'font/ttf', data: ttf };
      fontBinaryCache.set(cacheKey, entry);
      return entry;
    }
  } catch {
    // Failed both
  }

  return null;
}

async function getParsedFont(id: string, weight: number): Promise<opentype.Font | null> {
  const key = `${id}:${weight}`;
  const existing = parsedFontCache.get(key);
  if (existing) return existing;
  if (failedFontKeys.has(key)) return null;

  const inflight = inflightParseMap.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const cleanId = resolveCleanOutlineId(id);
      let bin = await Promise.race([
        resolveFontBinary(cleanId, weight, 'normal'),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500)),
      ]);
      if (!bin && cleanId !== id && weight !== 400) {
        bin = await Promise.race([
          resolveFontBinary(cleanId, 400, 'normal'),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500)),
        ]);
      }
      if (!bin && cleanId !== id) {
        bin = await Promise.race([
          resolveFontBinary(id, weight, 'normal'),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500)),
        ]);
      }
      if (!bin) {
        failedFontKeys.add(key);
        return null;
      }
      const ab = bin.data.buffer.slice(bin.data.byteOffset, bin.data.byteOffset + bin.data.byteLength);
      const font = opentype.parse(ab);
      parsedFontCache.set(key, font);
      readyFontKeys.add(key);
      return font;
    } catch {
      failedFontKeys.add(key);
      return null;
    } finally {
      inflightParseMap.delete(key);
    }
  })();

  inflightParseMap.set(key, promise);
  return promise;
}

function extractNormalizedGlyph(
  fontId: string,
  weight: number,
  font: opentype.Font,
  char: string,
  samplePoints: number = 48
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

/**
 * Selects a balanced, diverse pool of up to `size` Google open web fonts across all 5 categories.
 */
function buildDiversePool(catalog: CatalogEntry[], targetSize: number): CatalogEntry[] {
  const bundled = catalog.filter((c) => c.bundled);
  const selected = new Map<string, CatalogEntry>();
  for (const item of bundled) selected.set(item.id, item);

  if (selected.size >= targetSize) {
    return Array.from(selected.values()).slice(0, targetSize);
  }

  const buckets: Record<string, CatalogEntry[]> = {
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

  // Spread picks evenly across each category alphabet so we don't just grab "A*" fonts
  const ratios: [string, number][] = [
    ['sans-serif', 0.30],
    ['serif', 0.28],
    ['display', 0.22],
    ['monospace', 0.12],
    ['handwriting', 0.08],
  ];

  for (const [cat, share] of ratios) {
    const list = buckets[cat];
    if (list.length === 0) continue;
    const want = Math.max(4, Math.round((targetSize - bundled.length) * share));
    const stride = Math.max(1, Math.floor(list.length / want));
    let added = 0;
    for (let i = 0; i < list.length && added < want && selected.size < targetSize; i += stride) {
      selected.set(list[i].id, list[i]);
      added++;
    }
  }

  // Top up if needed
  for (const item of catalog) {
    if (selected.size >= targetSize) break;
    if (!selected.has(item.id)) selected.set(item.id, item);
  }

  return Array.from(selected.values()).slice(0, targetSize);
}

let poolWarming = false;
let targetWarmPool: CatalogEntry[] = [];

async function warmFontPool(size: number = 1000) {
  if (poolWarming) return;
  poolWarming = true;
  try {
    // 1. Immediately parse all 16 bundled local fonts
    for (const item of bundledCatalog) {
      const w = item.weights.includes(400) ? 400 : item.weights[0] || 400;
      await getParsedFont(item.id, w);
    }

    // 2. Fetch full Google catalog & warm balanced 500-font pool in parallel batches
    const catalog = await getFullCatalog();
    targetWarmPool = buildDiversePool(catalog, size);

    const concurrency = 24;
    const queue = targetWarmPool.filter((item) => {
      const w = item.weights.includes(400) ? 400 : item.weights[0] || 400;
      return !readyFontKeys.has(`${item.id}:${w}`) && !failedFontKeys.has(`${item.id}:${w}`);
    });

    const worker = async () => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (!next) break;
        const w = next.weights.includes(400) ? 400 : next.weights[0] || 400;
        await getParsedFont(next.id, w);
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } finally {
    poolWarming = false;
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // Start warming 500 Google open web fonts in background immediately
  warmFontPool(1000).catch(() => {});

  app.get('/api/fonts/catalog', async (_req, res) => {
    const catalog = await getFullCatalog();
    res.json({
      total: catalog.length,
      bundledCount: bundledCatalog.length,
      fonts: catalog,
    });
  });

  app.get('/api/fonts/pool', async (req, res) => {
    const requestedSize = Math.min(2000, Math.max(16, Number(req.query.size || 1000)));
    const catalog = await getFullCatalog();
    const pool = buildDiversePool(catalog, requestedSize);

    // Ensure any newly requested pool expansion starts warming in background
    const missingFromWarm = pool.filter((item) => {
      const w = item.weights.includes(400) ? 400 : item.weights[0] || 400;
      const key = `${item.id}:${w}`;
      return !readyFontKeys.has(key) && !failedFontKeys.has(key);
    });
    if (missingFromWarm.length > 0 && !poolWarming) {
      poolWarming = true;
      const queue = [...missingFromWarm];
      Promise.all(
        Array.from({ length: 24 }, async () => {
          while (queue.length > 0) {
            const next = queue.shift();
            if (!next) break;
            const w = next.weights.includes(400) ? 400 : next.weights[0] || 400;
            await getParsedFont(next.id, w);
          }
        })
      ).finally(() => {
        poolWarming = false;
      });
    }

    const readyIds: string[] = [];
    for (const item of pool) {
      const w = item.weights.includes(400) ? 400 : item.weights[0] || 400;
      if (readyFontKeys.has(`${item.id}:${w}`)) {
        readyIds.push(item.id);
      }
    }

    res.json({
      totalCatalog: catalog.length,
      poolSize: pool.length,
      readyCount: readyIds.length,
      warming: poolWarming,
      readyIds,
      fonts: pool,
    });
  });

  app.get('/api/fonts/file', async (req, res) => {
    const id = String(req.query.id || '').trim();
    const weight = Number(req.query.weight || 400);
    const style = String(req.query.style || 'normal');

    if (!id) {
      res.status(400).json({ error: 'Missing font id' });
      return;
    }

    const result = await resolveFontBinary(id, Number.isFinite(weight) ? weight : 400, style);
    if (!result) {
      res.status(404).json({ error: `Font file not found for ${id} (${weight} ${style})` });
      return;
    }

    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(result.data);
  });

  app.post('/api/fonts/glyphs', express.json({ limit: '5mb' }), async (req, res) => {
    try {
      const char = String(req.body?.char || 'R').slice(0, 2);
      const samplePoints = Math.min(64, Math.max(32, Number(req.body?.samplePoints || 48)));
      const requested = Array.isArray(req.body?.fonts)
        ? (req.body.fonts as Array<{ fontId: string; weight: number }>)
        : [];

      // Fonts already known-good re-parse cheaply from the binary/disk cache if evicted;
      // unknown fonts are only fetched on demand when the request is small.
      const allowFetchUnknown = requested.length <= 24;
      const glyphs: Record<string, PreNormalizedGlyphPayload> = {};
      const queue = [...requested];
      const glyphWorker = async () => {
        while (queue.length > 0) {
          const reqFont = queue.shift();
          if (!reqFont) break;
          const w = reqFont.weight || 400;
          const fkey = `${reqFont.fontId}:${w}`;
          const cached = normalizedGlyphCache.get(`${reqFont.fontId}:${w}:${char}:${samplePoints}`);
          if (cached) {
            glyphs[fkey] = cached;
            continue;
          }
          if (!readyFontKeys.has(fkey) && !allowFetchUnknown) continue;
          const parsed = await getParsedFont(reqFont.fontId, w);
          if (!parsed) continue;
          const extracted = extractNormalizedGlyph(reqFont.fontId, w, parsed, char, samplePoints);
          if (extracted) glyphs[fkey] = extracted;
        }
      };
      await Promise.all(Array.from({ length: 16 }, () => glyphWorker()));

      res.json({
        char,
        readyCount: Object.keys(glyphs).length,
        warming: poolWarming,
        glyphs,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Extraction error' });
    }
  });

  app.post('/api/fonts/compile', express.json({ limit: '10mb' }), async (req, res) => {
    try {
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
      } = req.body as {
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
      };

      const chars = scope === 'alphanumeric' ? ALPHANUMERIC_CHARS : BASIC_LATIN_CHARS;

      // Ensure pinned/custom-added fonts and top active layers are parsed before compiling
      const activeLayers = layers.filter((l) => !l.muted && l.blendRatio > 0);
      const priorityLayers = [
        ...activeLayers.filter((l) => l.pinned),
        ...activeLayers.filter((l) => !l.pinned).slice(0, 16),
      ];
      await Promise.allSettled(
        priorityLayers.map((l) => getParsedFont(l.fontId, l.weight || 400))
      );

      const notdefGlyph = new opentype.Glyph({
        name: '.notdef',
        unicode: 0,
        advanceWidth: 500,
        path: new opentype.Path(),
      });
      const spaceGlyph = new opentype.Glyph({
        name: 'space',
        unicode: 32,
        advanceWidth: 270,
        path: new opentype.Path(),
      });

      const glyphs: opentype.Glyph[] = [notdefGlyph, spaceGlyph];
      let ascSum = 0;
      let descSum = 0;
      let count = 0;

      // Font-major extraction: parse each font once (LRU may have evicted it), pull all chars.
      const entriesByChar = new Map<string, PreNormalizedSourceEntry[]>();
      for (const ch of chars) entriesByChar.set(ch, []);
      const layerQueue = [...activeLayers];
      const compileWorker = async () => {
        while (layerQueue.length > 0) {
          const layer = layerQueue.shift();
          if (!layer) break;
          const w = layer.weight || 400;
          if (!readyFontKeys.has(`${layer.fontId}:${w}`)) continue;
          const parsed = await getParsedFont(layer.fontId, w);
          if (!parsed) continue;
          for (const ch of chars) {
            const payload = extractNormalizedGlyph(layer.fontId, w, parsed, ch, samplePoints);
            if (payload) entriesByChar.get(ch)?.push({ layer, payload });
          }
        }
      };
      await Promise.all(Array.from({ length: 8 }, () => compileWorker()));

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

        const otPath = contoursToOpentypePath(blended.derivedContours);
        const unicode = ch.codePointAt(0) ?? 0;

        glyphs.push(
          new opentype.Glyph({
            name: `uni${unicode.toString(16).toUpperCase().padStart(4, '0')}`,
            unicode,
            advanceWidth: Math.max(120, blended.metrics.advanceWidth),
            path: otPath,
          })
        );
      }

      const font = new opentype.Font({
        familyName: String(familyName).trim() || 'AxisBlend Hybrid',
        styleName: String(styleName).trim() || 'Regular',
        unitsPerEm: 1000,
        ascender: count > 0 ? Math.max(600, Math.round(ascSum / count)) : 800,
        descender: count > 0 ? Math.min(-100, Math.round(descSum / count)) : -200,
        glyphs,
      });

      const otfBuf = Buffer.from(font.toArrayBuffer());
      res.setHeader('X-Glyph-Count', String(glyphs.length));

      if (format === 'woff2') {
        const woff2 = await compressWoff2(new Uint8Array(otfBuf));
        res.setHeader('Content-Type', 'font/woff2');
        res.send(Buffer.from(woff2));
      } else {
        res.setHeader('Content-Type', 'font/otf');
        res.send(otfBuf);
      }
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Compile error' });
    }
  });

  app.post(
    '/api/export/woff2',
    express.raw({ type: 'application/octet-stream', limit: '25mb' }),
    async (req, res) => {
      try {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty font payload' });
          return;
        }
        const compressed = await compressWoff2(new Uint8Array(req.body));
        res.setHeader('Content-Type', 'font/woff2');
        res.setHeader('Content-Length', String(compressed.byteLength));
        res.send(Buffer.from(compressed));
      } catch (err) {
        const message = err instanceof Error ? err.message : 'WOFF2 compression failed';
        res.status(500).json({ error: message });
      }
    }
  );

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AxisBlend Studio server listening on http://localhost:${PORT}`);
  });
}

startServer();
