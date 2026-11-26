export interface Point2D {
  x: number;
  y: number;
}

export interface CubicSegment {
  p0: Point2D;
  cp1: Point2D;
  cp2: Point2D;
  p1: Point2D;
}

export interface FontCatalogItem {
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

export type FontCategory = 'serif' | 'sans-serif' | 'display' | 'monospace' | 'handwriting';

export type CategoryWeightMap = Record<FontCategory, number>;

export const DEFAULT_CATEGORY_WEIGHTS: CategoryWeightMap = {
  serif: 72,
  'sans-serif': 84,
  display: 48,
  monospace: 28,
  handwriting: 6,
};

export interface BlendLayer {
  id: string;
  fontId: string;
  family: string;
  category: string;
  weight: number;
  availableWeights: number[];
  blendRatio: number; // 0..100 individual multiplier
  strokeOffset: number; // -35..+35 UPM
  color: string;
  visible: boolean;
  solo: boolean;
  muted: boolean;
  pinned?: boolean; // Highlighted in overlay legend & vivid stroke
  loaded?: boolean;
}

export type DesignPhilosophy =
  | 'balanced'
  | 'humanist'
  | 'swiss'
  | 'inktrap'
  | 'didone';

export interface GlyphAspectSettings {
  serif: {
    enabled: boolean;
    intensity: number; // 0..1.5
  };
  height: {
    enabled: boolean;
    scale: number; // 0.75..1.30
    xHeightShift: number; // -80..+80
  };
  philosophy: {
    enabled: boolean;
    mode: DesignPhilosophy;
    intensity: number; // 0..1
  };
  geometricPrecision: {
    enabled: boolean;
    level: number; // 0..1
    gridStep: number; // 5, 10, or 25 UPM
  };
  strokeWeight: {
    enabled: boolean;
    offset: number; // -40..+40 UPM
  };
}

export type CharacterOverrideMap = Record<string, Partial<GlyphAspectSettings>>;

export interface PreNormalizedContour {
  points: Point2D[];
  isHole: boolean;
  area: number;
  centroid: Point2D;
}

export interface PreNormalizedGlyphPayload {
  fontId: string;
  weight: number;
  advanceWidth: number;
  ascender: number;
  descender: number;
  capHeight: number;
  xHeight: number;
  contours: PreNormalizedContour[];
}

export interface OverlayLayerGeometry {
  layerId: string;
  fontId: string;
  family: string;
  category: string;
  color: string;
  normalizedWeight: number;
  pinned: boolean;
  svgPath: string;
  contours: Point2D[][];
  advanceWidth: number;
}

export interface MorphVector {
  layerId?: string;
  from: Point2D;
  to: Point2D;
  color: string;
}

export interface BlendedGlyphMetrics {
  advanceWidth: number;
  ascender: number;
  descender: number;
  capHeight: number;
  xHeight: number;
  leftSidebearing: number;
  rightSidebearing: number;
  contourCount: number;
  nodeCount: number;
  influencingFonts: number;
}

export type BlendMethod = 'outline' | 'fill-ghost' | '3d';

export interface GhostDensityField {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  values: Float32Array;
  cutoff: number;
}

export interface BlendedGlyphResult {
  char: string;
  derivedContours: Point2D[][];
  derivedSvgPath: string;
  sourceOverlays: OverlayLayerGeometry[];
  morphVectors: MorphVector[];
  ghostField?: GhostDensityField;
  metrics: BlendedGlyphMetrics;
}

export type RegistrationMode = 'baseline' | 'bbox-center' | 'upper-counter' | 'lower-counter';

export interface OverlayVisibility {
  showOverlay: boolean;
  sourceOutlines: boolean;
  corpusCloud: boolean;
  morphVectors: boolean;
  anchorNodes: boolean;
  metricGuides: boolean;
}

export interface StageViewState {
  zoom: number;
  panX: number;
  panY: number;
  orbitTheta: number;
  orbitPhi: number;
}

export const DEFAULT_ASPECT_SETTINGS: GlyphAspectSettings = {
  serif: {
    enabled: true,
    intensity: 1.0,
  },
  height: {
    enabled: true,
    scale: 1.0,
    xHeightShift: 0,
  },
  philosophy: {
    enabled: true,
    mode: 'balanced',
    intensity: 0.5,
  },
  geometricPrecision: {
    enabled: false,
    level: 0.45,
    gridStep: 10,
  },
  strokeWeight: {
    enabled: false,
    offset: 0,
  },
};

export const LAYER_COLORS = [
  '#0284C7', // Drafting Cyan
  '#D97706', // Warm Ochre
  '#C026D3', // Engineering Magenta
  '#059669', // Precision Emerald
  '#DC2626', // Swiss Vermilion
  '#4F46E5', // Indigo Ink
];

export const CATEGORY_COLORS: Record<string, string> = {
  serif: '#D97706',
  'sans-serif': '#0284C7',
  display: '#C026D3',
  monospace: '#059669',
  handwriting: '#DC2626',
};

export const BASIC_LATIN_CHARS: string[] = (() => {
  const chars: string[] = [];
  for (let c = 65; c <= 90; c++) chars.push(String.fromCharCode(c));
  for (let c = 97; c <= 122; c++) chars.push(String.fromCharCode(c));
  for (let c = 48; c <= 57; c++) chars.push(String.fromCharCode(c));
  const punct = '.,:;!?&@#$%*+-=/\\()[]{}<>"\'';
  for (const ch of punct) chars.push(ch);
  return chars;
})();

export const ALPHANUMERIC_CHARS: string[] = (() => {
  const chars: string[] = [];
  for (let c = 65; c <= 90; c++) chars.push(String.fromCharCode(c));
  for (let c = 97; c <= 122; c++) chars.push(String.fromCharCode(c));
  for (let c = 48; c <= 57; c++) chars.push(String.fromCharCode(c));
  return chars;
})();
