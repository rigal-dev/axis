import test from 'node:test';
import assert from 'node:assert/strict';
import opentype from 'opentype.js';
import {
  alignContourPhase,
  applyGeometricPrecision,
  applyHeightAspect,
  applyPhilosophyAspect,
  applySerifAspect,
  applyStrokeOffset,
  blendGlyph,
  blendPreNormalizedGlyph,
  computeNormalizedLayerWeights,
  computeOverlayOffset,
  contoursToOpentypePath,
  getGlyphAnchorPoint,
  normalizeGlyphContours,
  resolveAspectSettings,
  signedArea,
  type ParsedSourceGlyph,
} from './glyphMath';
import {
  DEFAULT_ASPECT_SETTINGS,
  DEFAULT_CATEGORY_WEIGHTS,
  type BlendLayer,
  type Point2D,
} from './types';

function makeRectCommands(x0: number, y0: number, x1: number, y1: number): opentype.PathCommand[] {
  return [
    { type: 'M', x: x0, y: y0 },
    { type: 'L', x: x1, y: y0 },
    { type: 'L', x: x1, y: y1 },
    { type: 'L', x: x0, y: y1 },
    { type: 'Z' },
  ];
}

function makeLayer(id: string, ratio: number, category = 'sans-serif'): BlendLayer {
  return {
    id,
    fontId: id,
    family: id,
    category,
    weight: 400,
    availableWeights: [400],
    blendRatio: ratio,
    strokeOffset: 0,
    color: '#0284C7',
    visible: true,
    solo: false,
    muted: false,
  };
}

test('signedArea returns positive for CCW and negative for CW in y-up coordinates', () => {
  const ccwSquare: Point2D[] = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];
  assert.ok(signedArea(ccwSquare) > 0);
  assert.ok(signedArea([...ccwSquare].reverse()) < 0);
});

test('normalizeGlyphContours classifies outer contour CCW and inner hole CW', () => {
  const outer = makeRectCommands(0, 0, 600, 700);
  const inner = makeRectCommands(150, 150, 450, 550);
  const contours = normalizeGlyphContours([...outer, ...inner], 1000, 32);

  assert.equal(contours.length, 2);
  const outerRes = contours.find((c) => !c.isHole);
  const holeRes = contours.find((c) => c.isHole);
  assert.ok(outerRes && holeRes);
  assert.ok(signedArea(outerRes.points) > 0);
  assert.ok(signedArea(holeRes.points) < 0);
  assert.equal(outerRes.points.length, 32);
});

test('alignContourPhase eliminates circular starting-point rotation offset', () => {
  const ref: Point2D[] = [];
  const count = 16;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    ref.push({ x: Math.cos(a) * 100, y: Math.sin(a) * 100 });
  }
  const shifted = [...ref.slice(7), ...ref.slice(0, 7)];
  const aligned = alignContourPhase(ref, shifted);
  const dist0 = Math.hypot(aligned[0].x - ref[0].x, aligned[0].y - ref[0].y);
  assert.ok(dist0 < 1e-6);
});

test('computeNormalizedLayerWeights respects solo, mute, and ratio normalization', () => {
  const l1 = makeLayer('a', 60);
  const l2 = makeLayer('b', 40);
  const l3 = { ...makeLayer('c', 50), muted: true };
  const w1 = computeNormalizedLayerWeights([l1, l2, l3]);
  assert.equal(w1.get('a'), 0.6);
  assert.equal(w1.get('b'), 0.4);
  assert.equal(w1.has('c'), false);

  const l2Solo = { ...l2, solo: true };
  const w2 = computeNormalizedLayerWeights([l1, l2Solo, l3]);
  assert.equal(w2.get('b'), 1);
  assert.equal(w2.has('a'), false);
});

test('blendGlyph produces exact midpoint geometry and valid opentype compilation', () => {
  const srcA: ParsedSourceGlyph = {
    layer: makeLayer('fontA', 50),
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    capHeight: 700,
    xHeight: 500,
    advanceWidth: 500,
    commands: makeRectCommands(100, 0, 400, 700),
  };
  const srcB: ParsedSourceGlyph = {
    layer: makeLayer('fontB', 50),
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    capHeight: 700,
    xHeight: 500,
    advanceWidth: 700,
    commands: makeRectCommands(200, 0, 500, 700),
  };

  const result = blendGlyph('H', [srcA, srcB], DEFAULT_ASPECT_SETTINGS, 32);
  assert.equal(result.metrics.advanceWidth, 600);
  assert.equal(result.derivedContours.length, 1);
  assert.ok(result.derivedSvgPath.startsWith('M '));

  const minX = Math.min(...result.derivedContours[0].map((p) => p.x));
  const maxX = Math.max(...result.derivedContours[0].map((p) => p.x));
  assert.ok(Math.abs(minX - 150) < 5);
  assert.ok(Math.abs(maxX - 450) < 5);

  const otPath = contoursToOpentypePath(result.derivedContours);
  const notdef = new opentype.Glyph({
    name: '.notdef',
    unicode: 0,
    advanceWidth: 500,
    path: new opentype.Path(),
  });
  const glyphH = new opentype.Glyph({
    name: 'H',
    unicode: 72,
    advanceWidth: result.metrics.advanceWidth,
    path: otPath,
  });
  const font = new opentype.Font({
    familyName: 'UnitTestHybrid',
    styleName: 'Regular',
    unitsPerEm: 1000,
    ascender: 800,
    descender: -200,
    glyphs: [notdef, glyphH],
  });
  const buf = font.toArrayBuffer();
  assert.ok(buf.byteLength > 200);
});

test('blendPreNormalizedGlyph blends 240 pre-normalized fonts cleanly with category weights', () => {
  const baseContours = normalizeGlyphContours(makeRectCommands(100, 0, 400, 700), 1000, 48);
  const entries = Array.from({ length: 240 }, (_, i) => ({
    layer: makeLayer(`google-font-${i}`, 50, i % 2 === 0 ? 'serif' : 'sans-serif'),
    payload: {
      fontId: `google-font-${i}`,
      weight: 400,
      advanceWidth: 500 + (i % 40),
      ascender: 800,
      descender: -200,
      capHeight: 700,
      xHeight: 500,
      contours: baseContours,
    },
  }));

  const t0 = Date.now();
  const result = blendPreNormalizedGlyph(
    'H',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    true
  );
  const elapsed = Date.now() - t0;

  assert.equal(result.metrics.influencingFonts, 240);
  assert.equal(result.derivedContours.length, 1);
  assert.ok(elapsed < 500, `Expected <500ms for 240 fonts, got ${elapsed}ms`);
});

test('per-character aspect modifiers transform coordinates predictably', () => {
  const base: Point2D[] = [
    { x: 103, y: 0 },
    { x: 204, y: 0 },
    { x: 204, y: 500 },
    { x: 103, y: 500 },
  ];

  const taller = applyHeightAspect(base, 1.2, 0);
  assert.equal(Math.max(...taller.map((p) => p.y)), 600);

  const snapped = applyGeometricPrecision(base, 1.0, 25);
  assert.ok(snapped.every((p) => p.x % 25 === 0 && p.y % 25 === 0));

  const thicker = applyStrokeOffset(base, 10);
  assert.ok(Math.min(...thicker.map((p) => p.x)) < 103);

  const flared = applySerifAspect(base, 1.5);
  assert.ok(flared.length === base.length);

  const humanist = applyPhilosophyAspect(base, 'humanist', 1.0);
  assert.equal(humanist.length, base.length);

  const resolved = resolveAspectSettings(
    DEFAULT_ASPECT_SETTINGS,
    { R: { serif: { enabled: false, intensity: 0 } } },
    'R'
  );
  assert.equal(resolved.serif.enabled, false);
  assert.equal(resolved.height.scale, 1.0);
});

test('computeOverlayOffset registers overlays by bbox-center, upper-counter, lower-counter, or baseline', () => {
  // Construct two two-hole glyphs (like "8") shifted horizontally and vertically
  const srcCmds = [
    ...makeRectCommands(0, 0, 400, 700),
    ...makeRectCommands(100, 400, 300, 600), // upper counter centered at (200, 500)
    ...makeRectCommands(80, 100, 320, 300), // lower counter centered at (200, 200)
  ];
  const targetCmds = [
    ...makeRectCommands(100, 50, 500, 750),
    ...makeRectCommands(220, 460, 420, 660), // upper counter centered at (320, 560)
    ...makeRectCommands(160, 120, 400, 320), // lower counter centered at (280, 220)
  ];

  const srcContours = normalizeGlyphContours(srcCmds, 1000, 32).map((c) => c.points);
  const targetContours = normalizeGlyphContours(targetCmds, 1000, 32).map((c) => c.points);

  const baselineOffset = computeOverlayOffset(srcContours, targetContours, 'baseline');
  assert.deepEqual(baselineOffset, { dx: 0, dy: 0 });

  const bboxOffset = computeOverlayOffset(srcContours, targetContours, 'bbox-center');
  assert.ok(Math.abs(bboxOffset.dx - 100) < 2);
  assert.ok(Math.abs(bboxOffset.dy - 50) < 2);

  const upperOffset = computeOverlayOffset(srcContours, targetContours, 'upper-counter');
  assert.ok(Math.abs(upperOffset.dx - 120) < 2);
  assert.ok(Math.abs(upperOffset.dy - 60) < 2);

  const lowerOffset = computeOverlayOffset(srcContours, targetContours, 'lower-counter');
  assert.ok(Math.abs(lowerOffset.dx - 80) < 2);
  assert.ok(Math.abs(lowerOffset.dy - 20) < 2);

  // No-hole fallback should match BBox center cleanly
  const solidSrc = normalizeGlyphContours(makeRectCommands(0, 0, 200, 400), 1000, 24).map((c) => c.points);
  const anchor = getGlyphAnchorPoint(solidSrc, 'upper-counter');
  assert.ok(Math.abs(anchor.x - 100) < 1 && Math.abs(anchor.y - 200) < 1);
});

test('blendPreNormalizedGlyph recalculates derived contour shape when registrationMode changes', () => {
  // Asymmetric multi-font cluster with offset upper and lower counters so each registration mode
  // shifts spatial overlap density differently.
  const makeEntry = (
    id: string,
    outer: [number, number, number, number],
    upperHole: [number, number, number, number],
    lowerHole: [number, number, number, number]
  ) => {
    const cmds = [
      ...makeRectCommands(...outer),
      ...makeRectCommands(...upperHole),
      ...makeRectCommands(...lowerHole),
    ];
    return {
      layer: makeLayer(id, 50),
      payload: {
        fontId: id,
        weight: 400,
        advanceWidth: outer[2] + 60,
        ascender: 800,
        descender: -200,
        capHeight: 700,
        xHeight: 500,
        contours: normalizeGlyphContours(cmds, 1000, 32),
      },
    };
  };

  const entries = [
    makeEntry('f1', [40, 0, 420, 700], [130, 430, 330, 610], [110, 90, 350, 290]),
    makeEntry('f2', [50, 0, 430, 705], [140, 440, 340, 620], [120, 95, 360, 295]),
    makeEntry('f3', [210, 40, 630, 780], [260, 470, 500, 680], [320, 120, 560, 330]),
    makeEntry('f4', [20, -20, 520, 690], [220, 410, 430, 580], [70, 60, 320, 250]),
  ];

  const baseRes = blendPreNormalizedGlyph('8', entries, DEFAULT_ASPECT_SETTINGS, DEFAULT_CATEGORY_WEIGHTS, false, 'baseline');
  const bboxRes = blendPreNormalizedGlyph('8', entries, DEFAULT_ASPECT_SETTINGS, DEFAULT_CATEGORY_WEIGHTS, false, 'bbox-center');
  const upperRes = blendPreNormalizedGlyph('8', entries, DEFAULT_ASPECT_SETTINGS, DEFAULT_CATEGORY_WEIGHTS, false, 'upper-counter');
  const lowerRes = blendPreNormalizedGlyph('8', entries, DEFAULT_ASPECT_SETTINGS, DEFAULT_CATEGORY_WEIGHTS, false, 'lower-counter');

  assert.notEqual(baseRes.derivedSvgPath, bboxRes.derivedSvgPath);
  assert.notEqual(bboxRes.derivedSvgPath, upperRes.derivedSvgPath);
  assert.notEqual(upperRes.derivedSvgPath, lowerRes.derivedSvgPath);

  // Verify the actual centered shape (invariant to pure global translation) differs across modes
  const centerSignature = (contours: Point2D[][]) => {
    const outer = contours[0];
    const cx = outer.reduce((s, p) => s + p.x, 0) / outer.length;
    const cy = outer.reduce((s, p) => s + p.y, 0) / outer.length;
    return outer.map((p) => `${(p.x - cx).toFixed(1)},${(p.y - cy).toFixed(1)}`).join('|');
  };

  assert.notEqual(centerSignature(baseRes.derivedContours), centerSignature(bboxRes.derivedContours));
  assert.notEqual(centerSignature(upperRes.derivedContours), centerSignature(lowerRes.derivedContours));
});

test('fill-ghost mode builds density field, cuts at manual threshold, and differs from outline mode', () => {
  // Overlapping corpus of stem + variable serif flares:
  // Core vertical stem covered by all fonts (100%); top/bottom serif flares covered by only 30% of fonts.
  const makeFontEntry = (id: string, hasSerif: boolean, weightMult = 50) => {
    const cmds: opentype.PathCommand[] = hasSerif
      ? [
          // Wide top/bottom slab serif I-beam
          { type: 'M', x: 80, y: 0 },
          { type: 'L', x: 420, y: 0 },
          { type: 'L', x: 420, y: 110 },
          { type: 'L', x: 310, y: 110 },
          { type: 'L', x: 310, y: 590 },
          { type: 'L', x: 420, y: 590 },
          { type: 'L', x: 420, y: 700 },
          { type: 'L', x: 80, y: 700 },
          { type: 'L', x: 80, y: 590 },
          { type: 'L', x: 190, y: 590 },
          { type: 'L', x: 190, y: 110 },
          { type: 'L', x: 80, y: 110 },
          { type: 'Z' },
        ]
      : makeRectCommands(185, 0, 315, 700);

    return {
      layer: makeLayer(id, weightMult),
      payload: {
        fontId: id,
        weight: 400,
        advanceWidth: 500,
        ascender: 800,
        descender: -200,
        capHeight: 700,
        xHeight: 500,
        contours: normalizeGlyphContours(cmds, 1000, 48),
      },
    };
  };

  // 3 serif fonts (30%) + 7 sans fonts (70%)
  const entries = [
    ...Array.from({ length: 3 }, (_, i) => makeFontEntry(`serif-${i}`, true)),
    ...Array.from({ length: 7 }, (_, i) => makeFontEntry(`sans-${i}`, false)),
  ];

  const outlineRes = blendPreNormalizedGlyph(
    'I',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    true,
    'baseline',
    'outline',
    0.5
  );
  const ghost50 = blendPreNormalizedGlyph(
    'I',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    true,
    'baseline',
    'fill-ghost',
    0.5
  );
  const ghost20 = blendPreNormalizedGlyph(
    'I',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    true,
    'baseline',
    'fill-ghost',
    0.2
  );
  const ghost80 = blendPreNormalizedGlyph(
    'I',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    true,
    'baseline',
    'fill-ghost',
    0.8
  );

  assert.ok(ghost50.ghostField, 'ghostField must be present in fill-ghost overlay mode');
  assert.equal(ghost50.derivedContours.length, 1);
  assert.ok(signedArea(ghost50.derivedContours[0]) > 0, 'outer contour must be CCW');

  // Outline blend differs geometrically from 50% Fill Ghost cutoff
  assert.notEqual(outlineRes.derivedSvgPath, ghost50.derivedSvgPath);

  // At 20% cutoff (<30% serif minority), the wide serif slab flares are included!
  // At 50% cutoff (>30% serif minority), the serif flares are cut off leaving clean sans stem!
  const widthOf = (res: typeof ghost50) => {
    const xs = res.derivedContours.flat().map((p) => p.x);
    return Math.max(...xs) - Math.min(...xs);
  };
  assert.ok(widthOf(ghost20) > widthOf(ghost50) + 120, '20% cutoff should include 30% serif slabs');
  assert.ok(signedArea(ghost20.derivedContours[0]) > signedArea(ghost50.derivedContours[0]));
  assert.ok(signedArea(ghost50.derivedContours[0]) >= signedArea(ghost80.derivedContours[0]) - 500);
});

test('blendPreNormalizedGlyph handles 240-font fill-ghost blend rapidly', () => {
  const outer = makeRectCommands(60, 0, 540, 700);
  const inner = makeRectCommands(190, 150, 410, 550);
  const contours = normalizeGlyphContours([...outer, ...inner], 1000, 48);

  const entries = Array.from({ length: 240 }, (_, i) => ({
    layer: makeLayer(`g-${i}`, 50, i % 2 === 0 ? 'serif' : 'sans-serif'),
    payload: {
      fontId: `g-${i}`,
      weight: 400,
      advanceWidth: 600,
      ascender: 800,
      descender: -200,
      capHeight: 700,
      xHeight: 500,
      contours,
    },
  }));

  const t0 = Date.now();
  const res = blendPreNormalizedGlyph(
    'O',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    true,
    'baseline',
    'fill-ghost',
    0.5
  );
  const elapsed = Date.now() - t0;

  assert.equal(res.metrics.influencingFonts, 240);
  assert.equal(res.derivedContours.length, 2, 'O must preserve outer contour + counter hole');
  assert.ok(signedArea(res.derivedContours[0]) > 0, 'outer contour CCW');
  assert.ok(signedArea(res.derivedContours[1]) < 0, 'counter hole CW');
  assert.ok(elapsed < 400, `Expected <400ms for 240-font fill-ghost, got ${elapsed}ms`);
});

test('blendPreNormalizedGlyph blends 500 fonts cleanly in both outline and fill-ghost modes', () => {
  const outer = makeRectCommands(60, 0, 540, 700);
  const inner = makeRectCommands(190, 150, 410, 550);
  const contours = normalizeGlyphContours([...outer, ...inner], 1000, 48);

  const entries = Array.from({ length: 500 }, (_, i) => ({
    layer: makeLayer(`g500-${i}`, 50, i % 2 === 0 ? 'serif' : 'sans-serif'),
    payload: {
      fontId: `g500-${i}`,
      weight: 400,
      advanceWidth: 600,
      ascender: 800,
      descender: -200,
      capHeight: 700,
      xHeight: 500,
      contours,
    },
  }));

  const outlineRes = blendPreNormalizedGlyph(
    'O',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    true,
    'baseline',
    'outline',
    0.5
  );
  assert.equal(outlineRes.metrics.influencingFonts, 500);
  assert.equal(outlineRes.derivedContours.length, 2);

  const ghostRes = blendPreNormalizedGlyph(
    'O',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    true,
    'baseline',
    'fill-ghost',
    0.5
  );
  assert.equal(ghostRes.metrics.influencingFonts, 500);
  assert.equal(ghostRes.derivedContours.length, 2);
});

test('normalizeGlyphContours strips horizontal guide bars from letters while preserving punctuation', () => {
  const letterStem = makeRectCommands(140, 0, 520, 880);
  const letterHole = makeRectCommands(210, 460, 460, 810);
  const guideBaseline = makeRectCommands(0, 0, 700, 18);
  const guideCap = makeRectCommands(0, 875, 700, 885);
  const guideDesc = makeRectCommands(0, -375, 700, -365);

  const sanitizedLetter = normalizeGlyphContours(
    [...letterStem, ...letterHole, ...guideBaseline, ...guideCap, ...guideDesc],
    1000,
    48,
    { char: 'R', advanceWidth: 700 }
  );
  assert.equal(sanitizedLetter.length, 2, 'guide bars must be removed leaving outer + hole');
  assert.equal(sanitizedLetter[0].isHole, false);
  assert.equal(sanitizedLetter[1].isHole, true);

  const equalsTop = makeRectCommands(60, 360, 480, 382);
  const equalsBottom = makeRectCommands(60, 210, 480, 232);
  const equalsContours = normalizeGlyphContours(
    [...equalsTop, ...equalsBottom],
    1000,
    32,
    { char: '=', advanceWidth: 540 }
  );
  assert.equal(equalsContours.length, 2, 'horizontal punctuation (=) must keep both bars');
});

test('normalizeGlyphContours merges adjacent uniform pixel-grid cells into solid outer + counter contours', () => {
  // Build a 3x4 hollow 'O' ring out of 10 individual 100x100 square cells
  const cells: [number, number][] = [
    [0, 0], [1, 0], [2, 0],
    [0, 1],         [2, 1],
    [0, 2],         [2, 2],
    [0, 3], [1, 3], [2, 3],
  ];
  const cmds: opentype.PathCommand[] = [];
  for (const [c, r] of cells) {
    cmds.push(...makeRectCommands(c * 100, r * 100, (c + 1) * 100, (r + 1) * 100));
  }

  const merged = normalizeGlyphContours(cmds, 1000, 48, { char: 'O', advanceWidth: 400 });
  assert.equal(merged.length, 2, '10 adjacent grid cells must merge into 1 outer + 1 hole');
  const outer = merged.find((c) => !c.isHole);
  const hole = merged.find((c) => c.isHole);
  assert.ok(outer && hole, 'both outer and hole must exist');
  assert.ok(Math.abs(outer.area - 120000) < 2500, `outer area expected ~120000, got ${outer.area}`);
  assert.ok(Math.abs(hole.area - 20000) < 1500, `hole area expected ~20000, got ${hole.area}`);
});

test('3d blendMethod populates continuous density field even when overlay paths are off', () => {
  const wide = normalizeGlyphContours(makeRectCommands(80, 0, 420, 700), 1000, 32);
  const narrow = normalizeGlyphContours(makeRectCommands(180, 0, 320, 700), 1000, 32);
  const makeEntry = (id: string, contours: ReturnType<typeof normalizeGlyphContours>) => ({
    layer: makeLayer(id, 50),
    payload: {
      fontId: id,
      weight: 400,
      advanceWidth: 500,
      ascender: 800,
      descender: -200,
      capHeight: 700,
      xHeight: 500,
      contours,
    },
  });

  const entries = [
    makeEntry('w1', wide),
    makeEntry('w2', wide),
    makeEntry('n1', narrow),
    makeEntry('n2', narrow),
  ];

  const res3d = blendPreNormalizedGlyph(
    'I',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    false,
    'baseline',
    '3d',
    0.5
  );

  assert.ok(res3d.ghostField, 'ghostField must always be populated in 3d mode');
  assert.equal(res3d.derivedContours.length, 1);

  const gf = res3d.ghostField!;
  let maxDensity = 0;
  let midDensityCount = 0;
  for (let i = 0; i < gf.values.length; i++) {
    const v = gf.values[i];
    if (v > maxDensity) maxDensity = v;
    if (v > 0.35 && v < 0.65) midDensityCount++;
  }
  assert.ok(maxDensity >= 0.95, `core overlap density should reach ~1.0, got ${maxDensity}`);
  assert.ok(midDensityCount > 0, 'outer wings overlapped by half the fonts should yield ~0.5 elevation');
});

test('outline blendMethod responds to cutoff threshold by tightening consensus core', () => {
  const wide = normalizeGlyphContours(makeRectCommands(60, 0, 440, 700), 1000, 32);
  const narrow = normalizeGlyphContours(makeRectCommands(190, 0, 310, 700), 1000, 32);
  const makeEntry = (id: string, contours: ReturnType<typeof normalizeGlyphContours>) => ({
    layer: makeLayer(id, 50),
    payload: {
      fontId: id,
      weight: 400,
      advanceWidth: 500,
      ascender: 800,
      descender: -200,
      capHeight: 700,
      xHeight: 500,
      contours,
    },
  });

  // 30% wide outliers + 70% narrow core
  const entries = [
    ...Array.from({ length: 3 }, (_, i) => makeEntry(`wide-${i}`, wide)),
    ...Array.from({ length: 7 }, (_, i) => makeEntry(`core-${i}`, narrow)),
  ];

  const lowCut = blendPreNormalizedGlyph(
    'I',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    false,
    'baseline',
    'outline',
    0.15
  );
  const highCut = blendPreNormalizedGlyph(
    'I',
    entries,
    DEFAULT_ASPECT_SETTINGS,
    DEFAULT_CATEGORY_WEIGHTS,
    false,
    'baseline',
    'outline',
    0.85
  );

  const widthOf = (res: typeof lowCut) => {
    const xs = res.derivedContours.flat().map((p) => p.x);
    return Math.max(...xs) - Math.min(...xs);
  };

  assert.notEqual(lowCut.derivedSvgPath, highCut.derivedSvgPath);
  assert.ok(
    widthOf(lowCut) > widthOf(highCut) + 15,
    `Lower cutoff (${widthOf(lowCut).toFixed(1)}) should retain more wide outlier width than high cutoff (${widthOf(highCut).toFixed(1)})`
  );
});


