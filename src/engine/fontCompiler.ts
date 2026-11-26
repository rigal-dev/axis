import type {
  BlendLayer,
  BlendMethod,
  CategoryWeightMap,
  CharacterOverrideMap,
  GlyphAspectSettings,
  RegistrationMode,
} from '../engine/types';

export interface ServerCompileOptions {
  familyName: string;
  styleName: string;
  scope: 'basic' | 'alphanumeric';
  layers: BlendLayer[];
  categoryWeights: CategoryWeightMap;
  globalSettings: GlyphAspectSettings;
  overrides: CharacterOverrideMap;
  format: 'otf' | 'woff2';
  samplePoints?: number;
  registrationMode?: RegistrationMode;
  blendMethod?: BlendMethod;
  fillCutoff?: number;
}

export async function compileFontOnServer(
  options: ServerCompileOptions
): Promise<{ blob: Blob; buffer: ArrayBuffer; glyphCount: number }> {
  const res = await fetch('/api/fonts/compile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `Compilation failed (${res.status})`);
  }

  const glyphCount = Number(res.headers.get('X-Glyph-Count') || 0);
  const buffer = await res.arrayBuffer();
  const mime = options.format === 'woff2' ? 'font/woff2' : 'font/otf';

  return {
    blob: new Blob([buffer], { type: mime }),
    buffer,
    glyphCount,
  };
}
