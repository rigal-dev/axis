import {
  CATEGORY_COLORS,
  LAYER_COLORS,
  type BlendLayer,
  type FontCatalogItem,
  type PreNormalizedGlyphPayload,
} from '../engine/types';
import { getFullCatalog, getGlyphs, getPool } from './browserBackend';

export interface FontPoolResponse {
  totalCatalog: number;
  poolSize: number;
  readyCount: number;
  warming: boolean;
  readyIds: string[];
  fonts: FontCatalogItem[];
}

let catalogCache: FontCatalogItem[] | null = null;
const glyphVectorCache = new Map<string, PreNormalizedGlyphPayload>();

const PINNED_DEFAULTS = new Set([
  'playfair-display',
  'outfit',
  'fraunces',
  'plus-jakarta-sans',
  'jetbrains-mono',
  'syne',
]);

export async function fetchFontCatalog(): Promise<FontCatalogItem[]> {
  if (catalogCache) return catalogCache;
  catalogCache = await getFullCatalog();
  return catalogCache;
}

export async function fetchFontPool(size: number = 500): Promise<FontPoolResponse> {
  return getPool(size);
}

export function poolItemsToLayers(
  items: FontCatalogItem[],
  readyIds: Set<string>,
  existingLayers?: BlendLayer[]
): BlendLayer[] {
  const existingMap = new Map<string, BlendLayer>();
  if (existingLayers) {
    for (const l of existingLayers) existingMap.set(l.fontId, l);
  }

  let pinnedColorIdx = 0;
  return items.map((item) => {
    const prev = existingMap.get(item.id);
    if (prev) {
      return {
        ...prev,
        loaded: readyIds.has(item.id),
      };
    }

    const isPinned = PINNED_DEFAULTS.has(item.id);
    const defaultWeight = item.weights.includes(400) ? 400 : item.weights[0] || 400;
    const color = isPinned
      ? LAYER_COLORS[pinnedColorIdx++ % LAYER_COLORS.length]
      : CATEGORY_COLORS[item.category] || '#64748B';

    return {
      id: `${item.id}-pool`,
      fontId: item.id,
      family: item.family,
      category: item.category,
      weight: defaultWeight,
      availableWeights: item.weights.length > 0 ? item.weights : [400],
      blendRatio: isPinned ? 65 : 22,
      strokeOffset: 0,
      color,
      visible: true,
      solo: false,
      muted: false,
      pinned: isPinned,
      loaded: readyIds.has(item.id),
    };
  });
}

export async function fetchBatchGlyphVectors(
  char: string,
  layers: BlendLayer[],
  samplePoints: number = 48
): Promise<{
  glyphs: Map<string, PreNormalizedGlyphPayload>;
  readyCount: number;
  warming: boolean;
}> {
  const result = new Map<string, PreNormalizedGlyphPayload>();
  const missing: Array<{ fontId: string; weight: number }> = [];

  for (const l of layers) {
    const cacheKey = `${l.fontId}:${l.weight}:${char}:${samplePoints}`;
    const cached = glyphVectorCache.get(cacheKey);
    if (cached) {
      result.set(`${l.fontId}:${l.weight}`, cached);
    } else {
      missing.push({ fontId: l.fontId, weight: l.weight });
    }
  }

  if (missing.length === 0) {
    return { glyphs: result, readyCount: result.size, warming: false };
  }

  const data = await getGlyphs(char, samplePoints, missing);

  for (const [k, payload] of Object.entries(data.glyphs || {})) {
    glyphVectorCache.set(`${k}:${char}:${samplePoints}`, payload);
    result.set(k, payload);
  }

  return {
    glyphs: result,
    readyCount: result.size,
    warming: Boolean(data.warming),
  };
}
