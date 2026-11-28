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
  // Compilation runs entirely in the browser (static hosting).
  const { compileFontInBrowser } = await import('../services/browserBackend');
  return compileFontInBrowser(options);
}
