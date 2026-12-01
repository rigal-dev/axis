import opentype from 'opentype.js';
import { computeFillDensityField, extractDensityContours } from './fillGhost.ts';
import type {
  BlendLayer,
  BlendMethod,
  BlendedGlyphResult,
  CategoryWeightMap,
  CharacterOverrideMap,
  CubicSegment,
  DesignPhilosophy,
  FontCategory,
  GlyphAspectSettings,
  MorphVector,
  OverlayLayerGeometry,
  Point2D,
  PreNormalizedContour,
  PreNormalizedGlyphPayload,
  RegistrationMode,
} from './types.ts';

export interface ParsedSourceGlyph {
  layer: BlendLayer;
  unitsPerEm: number;
  ascender: number;
  descender: number;
  capHeight: number;
  xHeight: number;
  advanceWidth: number;
  commands: opentype.PathCommand[];
}

export interface NormalizedContourData {
  points: Point2D[];
  isHole: boolean;
  area: number;
  centroid: Point2D;
}

const TARGET_UPM = 1000;
const DEFAULT_SAMPLE_POINTS = 64;

/**
 * Resolves effective aspect settings for a specific character by merging
 * global settings with any per-character overrides.
 */
export function resolveAspectSettings(
  globalSettings: GlyphAspectSettings,
  overrides: CharacterOverrideMap,
  char: string
): GlyphAspectSettings {
  const charOverride = overrides[char];
  if (!charOverride) return globalSettings;

  return {
    serif: charOverride.serif ? { ...globalSettings.serif, ...charOverride.serif } : globalSettings.serif,
    height: charOverride.height ? { ...globalSettings.height, ...charOverride.height } : globalSettings.height,
    philosophy: charOverride.philosophy
      ? { ...globalSettings.philosophy, ...charOverride.philosophy }
      : globalSettings.philosophy,
    geometricPrecision: charOverride.geometricPrecision
      ? { ...globalSettings.geometricPrecision, ...charOverride.geometricPrecision }
      : globalSettings.geometricPrecision,
    strokeWeight: charOverride.strokeWeight
      ? { ...globalSettings.strokeWeight, ...charOverride.strokeWeight }
      : globalSettings.strokeWeight,
  };
}

/**
 * Computes signed area of a closed polygon via shoelace formula (y-up coordinates).
 * Positive = Counter-Clockwise (CFF outer contour), Negative = Clockwise (CFF hole).
 */
export function signedArea(points: Point2D[]): number {
  const n = points.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return 0.5 * sum;
}

export function polygonCentroid(points: Point2D[]): Point2D {
  const n = points.length;
  if (n === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / n, y: sy / n };
}

export function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Converts opentype.Path commands into normalized 1000 UPM cubic Bezier contours.
 */
export function commandsToCubicContours(
  commands: opentype.PathCommand[],
  unitsPerEm: number
): CubicSegment[][] {
  const scale = TARGET_UPM / (unitsPerEm || 1000);
  const contours: CubicSegment[][] = [];
  let current: CubicSegment[] = [];
  let startPt: Point2D = { x: 0, y: 0 };
  let cursor: Point2D = { x: 0, y: 0 };

  const pt = (x: number, y: number): Point2D => ({ x: x * scale, y: y * scale });

  for (const cmd of commands) {
    if (cmd.type === 'M') {
      if (current.length > 0) {
        contours.push(current);
        current = [];
      }
      startPt = pt(cmd.x, cmd.y);
      cursor = { ...startPt };
    } else if (cmd.type === 'L') {
      const p1 = pt(cmd.x, cmd.y);
      if (Math.hypot(p1.x - cursor.x, p1.y - cursor.y) > 1e-4) {
        current.push({
          p0: { ...cursor },
          cp1: {
            x: cursor.x + (p1.x - cursor.x) / 3,
            y: cursor.y + (p1.y - cursor.y) / 3,
          },
          cp2: {
            x: cursor.x + (2 * (p1.x - cursor.x)) / 3,
            y: cursor.y + (2 * (p1.y - cursor.y)) / 3,
          },
          p1,
        });
      }
      cursor = p1;
    } else if (cmd.type === 'Q') {
      const q1 = pt(cmd.x1, cmd.y1);
      const p1 = pt(cmd.x, cmd.y);
      // Elevate quadratic Bezier to cubic Bezier exactly
      current.push({
        p0: { ...cursor },
        cp1: {
          x: cursor.x + (2 / 3) * (q1.x - cursor.x),
          y: cursor.y + (2 / 3) * (q1.y - cursor.y),
        },
        cp2: {
          x: p1.x + (2 / 3) * (q1.x - p1.x),
          y: p1.y + (2 / 3) * (q1.y - p1.y),
        },
        p1,
      });
      cursor = p1;
    } else if (cmd.type === 'C') {
      const cp1 = pt(cmd.x1, cmd.y1);
      const cp2 = pt(cmd.x2, cmd.y2);
      const p1 = pt(cmd.x, cmd.y);
      current.push({
        p0: { ...cursor },
        cp1,
        cp2,
        p1,
      });
      cursor = p1;
    } else if (cmd.type === 'Z') {
      if (Math.hypot(startPt.x - cursor.x, startPt.y - cursor.y) > 1e-2) {
        current.push({
          p0: { ...cursor },
          cp1: {
            x: cursor.x + (startPt.x - cursor.x) / 3,
            y: cursor.y + (startPt.y - cursor.y) / 3,
          },
          cp2: {
            x: cursor.x + (2 * (startPt.x - cursor.x)) / 3,
            y: cursor.y + (2 * (startPt.y - cursor.y)) / 3,
          },
          p1: { ...startPt },
        });
      }
      if (current.length > 0) {
        contours.push(current);
        current = [];
      }
      cursor = { ...startPt };
    }
  }

  if (current.length > 0) {
    contours.push(current);
  }

  return contours;
}

function evalCubic(seg: CubicSegment, t: number): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const c = 3 * mt * t2;
  const d = t2 * t;
  return {
    x: a * seg.p0.x + b * seg.cp1.x + c * seg.cp2.x + d * seg.p1.x,
    y: a * seg.p0.y + b * seg.cp1.y + c * seg.cp2.y + d * seg.p1.y,
  };
}

/**
 * Uniformly resamples a closed cubic Bezier contour by arc length into `count` points.
 */
export function resampleContour(
  segments: CubicSegment[],
  count: number = DEFAULT_SAMPLE_POINTS
): Point2D[] {
  if (segments.length === 0) return [];

  // Sample densely first to approximate true arc length
  const subSteps = 14;
  const dense: Point2D[] = [];
  for (const seg of segments) {
    for (let s = 0; s < subSteps; s++) {
      dense.push(evalCubic(seg, s / subSteps));
    }
  }
  if (dense.length < 3) return [];

  const cumLen: number[] = [0];
  let totalLen = 0;
  for (let i = 0; i < dense.length; i++) {
    const a = dense[i];
    const b = dense[(i + 1) % dense.length];
    totalLen += Math.hypot(b.x - a.x, b.y - a.y);
    cumLen.push(totalLen);
  }

  if (totalLen < 1e-3) {
    return Array.from({ length: count }, () => ({ ...dense[0] }));
  }

  const result: Point2D[] = [];
  let cursorIdx = 0;
  for (let k = 0; k < count; k++) {
    const targetDist = (k / count) * totalLen;
    while (cursorIdx < dense.length - 1 && cumLen[cursorIdx + 1] < targetDist) {
      cursorIdx++;
    }
    const segStart = cumLen[cursorIdx];
    const segEnd = cumLen[cursorIdx + 1];
    const span = Math.max(1e-6, segEnd - segStart);
    const localT = Math.min(1, Math.max(0, (targetDist - segStart) / span));
    const a = dense[cursorIdx];
    const b = dense[(cursorIdx + 1) % dense.length];
    result.push({
      x: a.x + (b.x - a.x) * localT,
      y: a.y + (b.y - a.y) * localT,
    });
  }

  return result;
}

const HORIZONTAL_PUNCTUATION_CHARS = new Set([
  '-',
  '_',
  '=',
  '~',
  '–',
  '—',
  '―',
  '¯',
  '−',
  '‐',
  '‑',
  '‒',
  '─',
  '━',
  '÷',
  '±',
  '≡',
  '≠',
  '≤',
  '≥',
]);

function resamplePolygonLoop(polygon: Point2D[], count: number): Point2D[] {
  if (polygon.length < 3) return [];
  const cumLen: number[] = [0];
  let totalLen = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    totalLen += Math.hypot(b.x - a.x, b.y - a.y);
    cumLen.push(totalLen);
  }
  if (totalLen < 1e-3) return [];

  const result: Point2D[] = [];
  let cursorIdx = 0;
  for (let k = 0; k < count; k++) {
    const targetDist = (k / count) * totalLen;
    while (cursorIdx < polygon.length - 1 && cumLen[cursorIdx + 1] < targetDist) {
      cursorIdx++;
    }
    const segStart = cumLen[cursorIdx];
    const segEnd = cumLen[cursorIdx + 1];
    const span = Math.max(1e-6, segEnd - segStart);
    const localT = Math.min(1, Math.max(0, (targetDist - segStart) / span));
    const a = polygon[cursorIdx];
    const b = polygon[(cursorIdx + 1) % polygon.length];
    result.push({
      x: a.x + (b.x - a.x) * localT,
      y: a.y + (b.y - a.y) * localT,
    });
  }
  return result;
}

function classifyContours(rings: Point2D[][]): NormalizedContourData[] {
  const rawRings = rings
    .map((points) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      return {
        points,
        absArea: Math.abs(signedArea(points)),
        minX,
        maxX,
        minY,
        maxY,
      };
    })
    .filter((r) => r.points.length >= 3 && r.absArea >= 4);

  return rawRings.map((ring, idx) => {
    const probe = ring.points[0];
    let depth = 0;
    for (let j = 0; j < rawRings.length; j++) {
      if (j === idx) continue;
      const outer = rawRings[j];
      if (
        outer.absArea > ring.absArea * 1.02 &&
        ring.minX >= outer.minX - 1 &&
        ring.maxX <= outer.maxX + 1 &&
        ring.minY >= outer.minY - 1 &&
        ring.maxY <= outer.maxY + 1 &&
        pointInPolygon(probe, outer.points)
      ) {
        depth++;
      }
    }
    const isHole = depth % 2 === 1;
    const area = signedArea(ring.points);
    const shouldReverse = isHole ? area > 0 : area < 0;
    const oriented = shouldReverse ? [...ring.points].reverse() : ring.points;

    return {
      points: oriented,
      isHole,
      area: Math.abs(area),
      centroid: polygonCentroid(oriented),
    };
  });
}

function mergeUniformGridCells(
  contours: NormalizedContourData[],
  sampleCount: number
): NormalizedContourData[] | null {
  if (contours.length < 6 || contours.some((c) => c.isHole)) return null;

  const boxes = contours.map((c) => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of c.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, w: maxX - minX, h: maxY - minY };
  });

  const sortedW = [...boxes].map((b) => b.w).sort((a, b) => a - b);
  const sortedH = [...boxes].map((b) => b.h).sort((a, b) => a - b);
  const medW = sortedW[Math.floor(sortedW.length / 2)];
  const medH = sortedH[Math.floor(sortedH.length / 2)];

  if (medW < 20 || medW > 220 || medH < 20 || medH > 220) return null;
  if (Math.abs(medW - medH) > Math.max(8, medW * 0.15)) return null;

  let uniformCount = 0;
  for (const b of boxes) {
    if (b.w > medW * 1.45 || b.h > medH * 1.45) return null;
    if (Math.abs(b.w - medW) <= medW * 0.2 && Math.abs(b.h - medH) <= medH * 0.2) {
      uniformCount++;
    }
  }
  if (uniformCount < boxes.length * 0.85) return null;

  const step = (medW + medH) * 0.5;
  const originX = Math.min(...boxes.map((b) => b.minX));
  const originY = Math.min(...boxes.map((b) => b.minY));

  const occupied = new Set<string>();
  const cells: Array<{ c: number; r: number }> = [];
  let snappedCount = 0;

  for (const b of boxes) {
    const c = Math.round((b.minX - originX) / step);
    const r = Math.round((b.minY - originY) / step);
    const errX = Math.abs(b.minX - (originX + c * step));
    const errY = Math.abs(b.minY - (originY + r * step));
    if (errX <= step * 0.18 && errY <= step * 0.18) {
      snappedCount++;
    }
    const key = `${c},${r}`;
    if (!occupied.has(key)) {
      occupied.add(key);
      cells.push({ c, r });
    }
  }

  if (snappedCount < boxes.length * 0.85 || cells.length < 4) return null;

  // Require substantial orthogonal adjacency so spaced-dot fonts (e.g. Raleway Dots) stay dots
  let adjacentPairs = 0;
  for (const { c, r } of cells) {
    if (occupied.has(`${c + 1},${r}`)) adjacentPairs++;
    if (occupied.has(`${c},${r + 1}`)) adjacentPairs++;
  }
  if (adjacentPairs < Math.max(3, Math.floor(cells.length * 0.35))) return null;

  interface GridEdge {
    sx: number;
    sy: number;
    ex: number;
    ey: number;
    dx: number;
    dy: number;
    used: boolean;
  }

  const edges: GridEdge[] = [];
  const outgoing = new Map<string, GridEdge[]>();
  const addEdge = (sx: number, sy: number, ex: number, ey: number) => {
    const edge: GridEdge = { sx, sy, ex, ey, dx: ex - sx, dy: ey - sy, used: false };
    edges.push(edge);
    const key = `${sx},${sy}`;
    const list = outgoing.get(key);
    if (list) list.push(edge);
    else outgoing.set(key, [edge]);
  };

  for (const { c, r } of cells) {
    if (!occupied.has(`${c},${r - 1}`)) addEdge(c, r, c + 1, r);
    if (!occupied.has(`${c + 1},${r}`)) addEdge(c + 1, r, c + 1, r + 1);
    if (!occupied.has(`${c},${r + 1}`)) addEdge(c + 1, r + 1, c, r + 1);
    if (!occupied.has(`${c - 1},${r}`)) addEdge(c, r + 1, c, r);
  }

  const loops: Point2D[][] = [];
  const maxSteps = edges.length + 4;

  for (const startEdge of edges) {
    if (startEdge.used) continue;
    const rawPts: Point2D[] = [];
    let curr = startEdge;
    let guard = 0;

    while (!curr.used && guard < maxSteps) {
      curr.used = true;
      rawPts.push({
        x: originX + curr.sx * step,
        y: originY + curr.sy * step,
      });

      if (curr.ex === startEdge.sx && curr.ey === startEdge.sy) {
        break;
      }

      const candidates = (outgoing.get(`${curr.ex},${curr.ey}`) || []).filter((e) => !e.used);
      if (candidates.length === 0) break;

      if (candidates.length === 1) {
        curr = candidates[0];
      } else {
        // Prefer sharpest left turn in y-up coordinates to keep solid cell interior on left
        let best = candidates[0];
        let bestScore = -Infinity;
        for (const cand of candidates) {
          const cross = curr.dx * cand.dy - curr.dy * cand.dx; // +1 left, 0 straight, -1 right
          if (cross > bestScore) {
            bestScore = cross;
            best = cand;
          }
        }
        curr = best;
      }
      guard++;
    }

    if (rawPts.length >= 4) {
      // Drop collinear intermediate vertices along straight horizontal/vertical edges
      const simplified: Point2D[] = [];
      const n = rawPts.length;
      for (let i = 0; i < n; i++) {
        const prev = rawPts[(i - 1 + n) % n];
        const pt = rawPts[i];
        const next = rawPts[(i + 1) % n];
        const dx1 = Math.sign(pt.x - prev.x);
        const dy1 = Math.sign(pt.y - prev.y);
        const dx2 = Math.sign(next.x - pt.x);
        const dy2 = Math.sign(next.y - pt.y);
        if (dx1 !== dx2 || dy1 !== dy2) {
          simplified.push(pt);
        }
      }
      const resampled = resamplePolygonLoop(
        simplified.length >= 3 ? simplified : rawPts,
        sampleCount
      );
      if (resampled.length >= 3) {
        loops.push(resampled);
      }
    }
  }

  if (loops.length === 0) return null;
  const merged = classifyContours(loops);
  return merged.length > 0 ? merged : null;
}

/**
 * Removes baked penmanship horizontal guide bars and merges uniform adjacent pixel-grid cells
 * so grid/guide fonts contribute clean letterforms without overlay/export clutter.
 */
export function sanitizeGlyphContours(
  contours: NormalizedContourData[],
  char?: string,
  advanceWidth?: number,
  sampleCount: number = DEFAULT_SAMPLE_POINTS
): NormalizedContourData[] {
  if (contours.length === 0) return contours;

  let current = contours;

  // 1. Strip full-width horizontal guide bars (e.g. Playwrite Guides fallback)
  if (current.length >= 2 && (!char || !HORIZONTAL_PUNCTUATION_CHARS.has(char))) {
    const metrics = current.map((c) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const p of c.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      return {
        isHole: c.isHole,
        w: maxX - minX,
        h: maxY - minY,
      };
    });

    const hasTallGlyph = metrics.some((m) => !m.isHole && m.h >= 110);
    const minGuideWidth = Math.max(360, (advanceWidth || 500) * 0.8);

    if (hasTallGlyph) {
      const kept = current.filter((_, idx) => {
        const m = metrics[idx];
        const isGuideBar =
          !m.isHole && m.h <= 28 && m.w >= minGuideWidth && m.w / Math.max(1, m.h) >= 16;
        return !isGuideBar;
      });
      if (kept.length > 0 && kept.length < current.length) {
        current = classifyContours(kept.map((c) => c.points));
      }
    }
  }

  // 2. Merge adjacent uniform pixel-grid cells (e.g. Bitcount family)
  const mergedGrid = mergeUniformGridCells(current, sampleCount);
  if (mergedGrid) {
    current = mergedGrid;
  }

  return current;
}

/**
 * Enforces CFF winding convention (CCW outer, CW hole) and classifies nesting.
 */
export function normalizeGlyphContours(
  commands: opentype.PathCommand[],
  unitsPerEm: number,
  sampleCount: number = DEFAULT_SAMPLE_POINTS,
  sanitizeOptions?: { char?: string; advanceWidth?: number }
): NormalizedContourData[] {
  const cubicContours = commandsToCubicContours(commands, unitsPerEm);
  const ringPoints: Point2D[][] = [];

  for (const segs of cubicContours) {
    const pts = resampleContour(segs, sampleCount);
    if (pts.length < 3) continue;
    const area = signedArea(pts);
    if (Math.abs(area) < 4) continue; // Skip degenerate zero-area artifacts
    ringPoints.push(pts);
  }

  const normalized = classifyContours(ringPoints);
  return sanitizeGlyphContours(
    normalized,
    sanitizeOptions?.char,
    sanitizeOptions?.advanceWidth,
    sampleCount
  );
}

/**
 * Circularly shifts `target` points so point[0] aligns closest to `reference` points,
 * normalizing by centroid and RMS radius so shifted/scaled glyphs align without twisting.
 */
export function alignContourPhase(reference: Point2D[], target: Point2D[]): Point2D[] {
  const n = reference.length;
  if (n === 0 || target.length !== n) return target;

  const normalizeRing = (pts: Point2D[]): Point2D[] => {
    const c = polygonCentroid(pts);
    let sumR2 = 0;
    for (const p of pts) {
      const dx = p.x - c.x;
      const dy = p.y - c.y;
      sumR2 += dx * dx + dy * dy;
    }
    const rms = Math.sqrt(sumR2 / pts.length) || 1;
    return pts.map((p) => ({ x: (p.x - c.x) / rms, y: (p.y - c.y) / rms }));
  };

  const refNorm = normalizeRing(reference);
  const tgtNorm = normalizeRing(target);

  let bestShift = 0;
  let bestScore = Infinity;

  for (let shift = 0; shift < n; shift++) {
    let distSq = 0;
    for (let i = 0; i < n; i += 2) {
      const r = refNorm[i];
      const t = tgtNorm[(i + shift) % n];
      const dx = r.x - t.x;
      const dy = r.y - t.y;
      distSq += dx * dx + dy * dy;
    }
    if (distSq < bestScore) {
      bestScore = distSq;
      bestShift = shift;
    }
  }

  if (bestShift === 0) return target;
  return [...target.slice(bestShift), ...target.slice(0, bestShift)];
}

/**
 * Applies smooth normal-vector stroke weight offset in UPM units.
 * Positive offset thickens stems (expands outers, shrinks holes); negative thins.
 */
export function applyStrokeOffset(points: Point2D[], offsetUnits: number): Point2D[] {
  if (Math.abs(offsetUnits) < 0.05 || points.length < 3) return points;
  const n = points.length;
  const normals: Point2D[] = [];

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    // Right-hand outward normal for CCW outer (and inward for CW hole)
    normals.push({ x: ty / len, y: -tx / len });
  }

  // Light 1-pass normal smoothing to prevent sharp corner spikes
  return points.map((p, i) => {
    const nPrev = normals[(i - 1 + n) % n];
    const nCurr = normals[i];
    const nNext = normals[(i + 1) % n];
    const nx = 0.25 * nPrev.x + 0.5 * nCurr.x + 0.25 * nNext.x;
    const ny = 0.25 * nPrev.y + 0.5 * nCurr.y + 0.25 * nNext.y;
    const nLen = Math.hypot(nx, ny) || 1;
    return {
      x: p.x + (nx / nLen) * offsetUnits,
      y: p.y + (ny / nLen) * offsetUnits,
    };
  });
}

/**
 * Modulates serif terminal projections & bracket flares.
 * - intensity < 1.0 suppresses outward horizontal protrusions near baseline & top extremes.
 * - intensity > 1.0 flares & elongates serif brackets.
 */
export function applySerifAspect(points: Point2D[], intensity: number): Point2D[] {
  if (Math.abs(intensity - 1.0) < 0.01 || points.length < 6) return points;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const height = Math.max(1, maxY - minY);
  const centerX = (minX + maxX) * 0.5;
  const terminalBand = height * 0.14;
  const factor = intensity - 1.0; // -1..+0.5

  return points.map((p) => {
    const distFromBottom = Math.abs(p.y - minY);
    const distFromTop = Math.abs(maxY - p.y);
    const bandWeight = Math.max(
      Math.max(0, 1 - distFromBottom / terminalBand),
      Math.max(0, 1 - distFromTop / terminalBand)
    );
    if (bandWeight <= 0) return p;

    const dxFromCenter = p.x - centerX;
    // Scale outward terminal tips gently without collapsing core stems
    const xShift = dxFromCenter * factor * 0.14 * bandWeight;
    return {
      x: p.x + xShift,
      y: p.y,
    };
  });
}

/**
 * Applies vertical height scaling around baseline y=0 and optical midline/x-height shift.
 */
export function applyHeightAspect(
  points: Point2D[],
  scale: number,
  xHeightShift: number
): Point2D[] {
  if (Math.abs(scale - 1.0) < 0.005 && Math.abs(xHeightShift) < 0.5) return points;

  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const span = Math.max(1, maxY - minY);

  return points.map((p) => {
    const scaledY = p.y * scale;
    // Smooth bell weight peaked around the optical waist (45% height)
    const normY = Math.min(1, Math.max(0, (p.y - minY) / span));
    const bell = Math.sin(normY * Math.PI);
    return {
      x: p.x,
      y: scaledY + xHeightShift * bell,
    };
  });
}

/**
 * Applies typographic design philosophy shaping to contour geometry.
 */
export function applyPhilosophyAspect(
  points: Point2D[],
  mode: DesignPhilosophy,
  intensity: number
): Point2D[] {
  if (mode === 'balanced' || intensity <= 0.01 || points.length < 4) return points;

  const n = points.length;
  const out: Point2D[] = [];

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;

    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const tLen = Math.hypot(tx, ty) || 1;
    const ux = tx / tLen;
    const uy = ty / tLen;
    const nx = uy;
    const ny = -ux;

    if (mode === 'humanist') {
      // Broad-nib 28 deg calligraphic pen modulation
      const penAngle = (28 * Math.PI) / 180;
      const penX = Math.cos(penAngle);
      const penY = Math.sin(penAngle);
      const cross = Math.abs(ux * penY - uy * penX); // 1 when stroke is perpendicular to nib
      const mod = (cross - 0.5) * 24 * intensity;
      out.push({ x: curr.x + nx * mod, y: curr.y + ny * mod });
    } else if (mode === 'didone') {
      // Extreme vertical-vs-horizontal stroke contrast
      const verticality = Math.abs(uy); // 1 on vertical stems, 0 on horizontal bars
      const mod = (verticality - 0.45) * 28 * intensity;
      out.push({ x: curr.x + nx * mod, y: curr.y + ny * mod });
    } else if (mode === 'swiss') {
      // Equalize diagonal/curved stress & crisp rectilinear tension
      const angle = Math.atan2(uy, ux);
      const diagFactor = Math.abs(Math.sin(2 * angle));
      const pull = -diagFactor * 6 * intensity;
      out.push({ x: curr.x + nx * pull, y: curr.y + ny * pull });
    } else if (mode === 'inktrap') {
      // Carve subtle typographic ink-traps at sharp acute interior junctions
      const l1 = Math.hypot(v1x, v1y) || 1;
      const l2 = Math.hypot(v2x, v2y) || 1;
      const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
      // Sharp reversal / acute vertex
      if (dot < -0.15) {
        const depth = (-dot - 0.15) * 26 * intensity;
        const bisectorX = (v2x / l2 - v1x / l1);
        const bisectorY = (v2y / l2 - v1y / l1);
        const bLen = Math.hypot(bisectorX, bisectorY) || 1;
        out.push({
          x: curr.x + (bisectorX / bLen) * depth,
          y: curr.y + (bisectorY / bLen) * depth,
        });
      } else {
        out.push(curr);
      }
    } else {
      out.push(curr);
    }
  }

  return out;
}

/**
 * Applies geometric precision: ortho-axis snapping & UPM grid quantization.
 */
export function applyGeometricPrecision(
  points: Point2D[],
  level: number,
  gridStep: number
): Point2D[] {
  if (level <= 0.01 || points.length < 3) return points;
  const step = Math.max(1, gridStep);
  const n = points.length;

  // Step 1: snap near-horizontal / near-vertical segments toward exact ortho lines
  const orthoAdjusted = points.map((p, i) => {
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    let x = p.x;
    let y = p.y;

    if (Math.abs(p.y - prev.y) < 10 * level) {
      y = y + (prev.y - y) * 0.5 * level;
    } else if (Math.abs(next.y - p.y) < 10 * level) {
      y = y + (next.y - y) * 0.5 * level;
    }

    if (Math.abs(p.x - prev.x) < 10 * level) {
      x = x + (prev.x - x) * 0.5 * level;
    } else if (Math.abs(next.x - p.x) < 10 * level) {
      x = x + (next.x - x) * 0.5 * level;
    }

    return { x, y };
  });

  // Step 2: interpolate toward quantized UPM grid coordinates
  return orthoAdjusted.map((p) => {
    const qx = Math.round(p.x / step) * step;
    const qy = Math.round(p.y / step) * step;
    return {
      x: p.x + (qx - p.x) * level,
      y: p.y + (qy - p.y) * level,
    };
  });
}

/**
 * Converts closed point rings into an SVG path string.
 * When `flipY` is true, y coordinates are negated for screen SVG rendering (y-down).
 */
export function contoursToSvgPath(contours: Point2D[][], flipY: boolean = true): string {
  const parts: string[] = [];
  const sign = flipY ? -1 : 1;

  for (const ring of contours) {
    const n = ring.length;
    if (n < 3) continue;

    const corners = new Array<boolean>(n).fill(false);
    for (let i = 0; i < n; i++) {
      const pPrev = ring[(i - 1 + n) % n];
      const pCurr = ring[i];
      const pNext = ring[(i + 1) % n];
      const v1x = pCurr.x - pPrev.x;
      const v1y = pCurr.y - pPrev.y;
      const v2x = pNext.x - pCurr.x;
      const v2y = pNext.y - pCurr.y;
      const l1 = Math.hypot(v1x, v1y) || 1;
      const l2 = Math.hypot(v2x, v2y) || 1;
      const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (dot < 0.78) corners[i] = true; // > ~38 deg turn
    }

    parts.push(`M ${ring[0].x.toFixed(1)} ${(ring[0].y * sign).toFixed(1)}`);
    for (let i = 0; i < n; i++) {
      const p0 = ring[(i - 1 + n) % n];
      const p1 = ring[i];
      const p2 = ring[(i + 1) % n];
      const p3 = ring[(i + 2) % n];

      if (corners[i] && corners[(i + 1) % n]) {
        parts.push(`L ${p2.x.toFixed(1)} ${(p2.y * sign).toFixed(1)}`);
      } else {
        const chord = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
        const maxHandle = chord * 0.42;
        const t = 1 / 6;

        let h1x = corners[i] ? 0 : (p2.x - p0.x) * t;
        let h1y = corners[i] ? 0 : (p2.y - p0.y) * t;
        const h1Len = Math.hypot(h1x, h1y);
        if (h1Len > maxHandle) {
          h1x = (h1x / h1Len) * maxHandle;
          h1y = (h1y / h1Len) * maxHandle;
        }

        let h2x = corners[(i + 1) % n] ? 0 : (p3.x - p1.x) * t;
        let h2y = corners[(i + 1) % n] ? 0 : (p3.y - p1.y) * t;
        const h2Len = Math.hypot(h2x, h2y);
        if (h2Len > maxHandle) {
          h2x = (h2x / h2Len) * maxHandle;
          h2y = (h2y / h2Len) * maxHandle;
        }

        const cp1x = p1.x + h1x;
        const cp1y = p1.y + h1y;
        const cp2x = p2.x - h2x;
        const cp2y = p2.y - h2y;
        parts.push(
          `C ${cp1x.toFixed(1)} ${(cp1y * sign).toFixed(1)} ${cp2x.toFixed(1)} ${(cp2y * sign).toFixed(1)} ${p2.x.toFixed(1)} ${(p2.y * sign).toFixed(1)}`
        );
      }
    }
    parts.push('Z');
  }

  return parts.join(' ');
}

/**
 * Converts blended UPM point contours into an opentype.Path for OTF/WOFF2 font compilation.
 */
export function contoursToOpentypePath(contours: Point2D[][]): opentype.Path {
  const path = new opentype.Path();

  for (const ring of contours) {
    const n = ring.length;
    if (n < 3) continue;

    const corners = new Array<boolean>(n).fill(false);
    for (let i = 0; i < n; i++) {
      const pPrev = ring[(i - 1 + n) % n];
      const pCurr = ring[i];
      const pNext = ring[(i + 1) % n];
      const v1x = pCurr.x - pPrev.x;
      const v1y = pCurr.y - pPrev.y;
      const v2x = pNext.x - pCurr.x;
      const v2y = pNext.y - pCurr.y;
      const l1 = Math.hypot(v1x, v1y) || 1;
      const l2 = Math.hypot(v2x, v2y) || 1;
      const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);
      if (dot < 0.78) corners[i] = true;
    }

    path.moveTo(Math.round(ring[0].x), Math.round(ring[0].y));
    for (let i = 0; i < n; i++) {
      const p0 = ring[(i - 1 + n) % n];
      const p1 = ring[i];
      const p2 = ring[(i + 1) % n];
      const p3 = ring[(i + 2) % n];

      if (corners[i] && corners[(i + 1) % n]) {
        path.lineTo(Math.round(p2.x), Math.round(p2.y));
      } else {
        const chord = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
        const maxHandle = chord * 0.42;
        const t = 1 / 6;

        let h1x = corners[i] ? 0 : (p2.x - p0.x) * t;
        let h1y = corners[i] ? 0 : (p2.y - p0.y) * t;
        const h1Len = Math.hypot(h1x, h1y);
        if (h1Len > maxHandle) {
          h1x = (h1x / h1Len) * maxHandle;
          h1y = (h1y / h1Len) * maxHandle;
        }

        let h2x = corners[(i + 1) % n] ? 0 : (p3.x - p1.x) * t;
        let h2y = corners[(i + 1) % n] ? 0 : (p3.y - p1.y) * t;
        const h2Len = Math.hypot(h2x, h2y);
        if (h2Len > maxHandle) {
          h2x = (h2x / h2Len) * maxHandle;
          h2y = (h2y / h2Len) * maxHandle;
        }

        path.curveTo(
          Math.round(p1.x + h1x),
          Math.round(p1.y + h1y),
          Math.round(p2.x - h2x),
          Math.round(p2.y - h2y),
          Math.round(p2.x),
          Math.round(p2.y)
        );
      }
    }
    path.close();
  }

  return path;
}

/**
 * Computes normalized layer weights respecting solo, mute, blendRatio, and optional category multipliers.
 */
export function computeNormalizedLayerWeights(
  layers: BlendLayer[],
  categoryWeights?: CategoryWeightMap
): Map<string, number> {
  const weights = new Map<string, number>();
  const hasSolo = layers.some((l) => l.solo && !l.muted);

  const effectiveRatio = (l: BlendLayer): number => {
    if (l.muted) return 0;
    if (hasSolo && !l.solo) return 0;
    if (!categoryWeights || l.solo) return l.blendRatio;
    const catKey = (l.category in categoryWeights ? l.category : 'sans-serif') as FontCategory;
    const catMult = (categoryWeights[catKey] ?? 50) / 50;
    return l.blendRatio * catMult;
  };

  const active = layers
    .map((l) => ({ layer: l, eff: effectiveRatio(l) }))
    .filter((item) => item.eff > 0);

  if (active.length === 0) {
    const first = layers.find((l) => !l.muted) || layers[0];
    if (first) weights.set(first.id, 1);
    return weights;
  }

  const total = active.reduce((acc, item) => acc + item.eff, 0);
  for (const item of active) {
    weights.set(item.layer.id, item.eff / total);
  }
  return weights;
}

/**
 * Master glyph hybridization pipeline:
 * 1. Normalizes all source font glyphs to 1000 UPM & classifies outer/hole contours.
 * 2. Matches contours across source fonts by role & centroid proximity and aligns phase.
 * 3. Blends contours & advance widths using normalized layer weights + per-layer stroke offsets.
 * 4. Applies per-character/global aspect modifiers (Serif, Height, Philosophy, Geometric Precision, Weight).
 * 5. Returns derived SVG, numeric contours, source overlay hairlines, and morph vectors.
 */
export function blendGlyph(
  char: string,
  sources: ParsedSourceGlyph[],
  aspectSettings: GlyphAspectSettings,
  sampleCount: number = DEFAULT_SAMPLE_POINTS,
  registrationMode: RegistrationMode = 'baseline',
  blendMethod: BlendMethod = 'outline',
  fillCutoff: number = 0.5
): BlendedGlyphResult {
  const layers = sources.map((s) => s.layer);
  const weightMap = computeNormalizedLayerWeights(layers);

  // Normalize each source glyph
  const normalizedSources = sources.map((src) => {
    const scale = TARGET_UPM / (src.unitsPerEm || 1000);
    const normWeight = weightMap.get(src.layer.id) || 0;
    let contours = normalizeGlyphContours(src.commands, src.unitsPerEm, sampleCount);

    // Apply per-layer stroke weight offset prior to blending
    if (Math.abs(src.layer.strokeOffset) > 0.1) {
      contours = contours.map((c) => ({
        ...c,
        points: applyStrokeOffset(c.points, src.layer.strokeOffset),
      }));
    }

    // Apply serif suppression/emphasis when serif aspect is toggled
    // If serif is OFF, attenuate serif source layers' terminal flares cleanly
    if (!aspectSettings.serif.enabled && src.layer.category === 'serif') {
      contours = contours.map((c) => ({
        ...c,
        points: applySerifAspect(c.points, 0.0),
      }));
    }

    return {
      src,
      normWeight,
      advanceWidth: src.advanceWidth * scale,
      ascender: src.ascender * scale,
      descender: src.descender * scale,
      capHeight: src.capHeight * scale,
      xHeight: src.xHeight * scale,
      contours,
    };
  });

  // Register contours prior to overlay generation, matching, and blending
  registerPreparedSources(normalizedSources, registrationMode);

  // Sort so primary (highest weight) source acts as topological anchor
  const activeSources = normalizedSources
    .filter((s) => s.normWeight > 0 && s.contours.length > 0)
    .sort((a, b) => b.normWeight - a.normWeight);

  // Compute source overlays for ALL visible layers (even 0-weight visible reference layers)
  const sourceOverlays: OverlayLayerGeometry[] = normalizedSources.map((s) => ({
    layerId: s.src.layer.id,
    fontId: s.src.layer.fontId,
    family: s.src.layer.family,
    category: s.src.layer.category,
    color: s.src.layer.color,
    normalizedWeight: s.normWeight,
    pinned: Boolean(s.src.layer.pinned),
    svgPath: contoursToSvgPath(
      s.contours.map((c) => c.points),
      true
    ),
    contours: s.contours.map((c) => c.points),
    advanceWidth: s.advanceWidth,
  }));

  if (activeSources.length === 0) {
    const fallbackAdv = normalizedSources[0]?.advanceWidth || 500;
    return {
      char,
      derivedContours: [],
      derivedSvgPath: '',
      sourceOverlays,
      morphVectors: [],
      metrics: {
        advanceWidth: Math.round(fallbackAdv),
        ascender: 800,
        descender: -200,
        capHeight: 710,
        xHeight: 510,
        leftSidebearing: 0,
        rightSidebearing: Math.round(fallbackAdv),
        contourCount: 0,
        nodeCount: 0,
        influencingFonts: 0,
      },
    };
  }

  // Blend metrics across active sources
  const totalActiveWeight = activeSources.reduce((acc, s) => acc + s.normWeight, 0) || 1;
  let blendedAdvance = 0;
  let blendedAscender = 0;
  let blendedDescender = 0;
  let blendedCap = 0;
  let blendedXHeight = 0;

  for (const s of activeSources) {
    const w = s.normWeight / totalActiveWeight;
    blendedAdvance += s.advanceWidth * w;
    blendedAscender += s.ascender * w;
    blendedDescender += s.descender * w;
    blendedCap += s.capHeight * w;
    blendedXHeight += s.xHeight * w;
  }

  if (blendMethod === 'fill-ghost' || blendMethod === '3d') {
    return buildFillGhostResult(
      char,
      activeSources,
      aspectSettings,
      sampleCount,
      fillCutoff,
      true,
      blendedAdvance,
      blendedAscender,
      blendedDescender,
      blendedCap,
      blendedXHeight
    );
  }

  const outlineSources = filterOutlineSourcesByCutoff(activeSources, fillCutoff);
  const retainedLayerIds = new Set(outlineSources.map((s) => s.src.layer.id));
  const filteredOverlays = sourceOverlays.filter((ov) => retainedLayerIds.has(ov.layerId));
  const retainedWeight = outlineSources.reduce((acc, s) => acc + s.normWeight, 0) || 1;

  const anchor = outlineSources[0];
  const blendedContours: Point2D[][] = [];
  const morphVectors: MorphVector[] = [];

  // Match each anchor contour against each secondary active source
  const usedPerSource = outlineSources.map((s) => new Array<boolean>(s.contours.length).fill(false));

  for (let aIdx = 0; aIdx < anchor.contours.length; aIdx++) {
    const aContour = anchor.contours[aIdx];
    usedPerSource[0][aIdx] = true;

    const matchedRings: { layerId: string; points: Point2D[]; weight: number; color: string }[] = [
      {
        layerId: anchor.src.layer.id,
        points: aContour.points,
        weight: anchor.normWeight / retainedWeight,
        color: anchor.src.layer.color,
      },
    ];

    for (let sIdx = 1; sIdx < outlineSources.length; sIdx++) {
      const candidateSource = outlineSources[sIdx];
      let bestCIdx = -1;
      let bestDist = Infinity;

      for (let cIdx = 0; cIdx < candidateSource.contours.length; cIdx++) {
        if (usedPerSource[sIdx][cIdx]) continue;
        const cContour = candidateSource.contours[cIdx];
        // Prefer same outer/hole role
        const rolePenalty = cContour.isHole === aContour.isHole ? 0 : 1200;
        const dx = cContour.centroid.x - aContour.centroid.x;
        const dy = cContour.centroid.y - aContour.centroid.y;
        const d = Math.hypot(dx, dy) + rolePenalty;
        if (d < bestDist) {
          bestDist = d;
          bestCIdx = cIdx;
        }
      }

      if (bestCIdx !== -1 && bestDist < 900) {
        usedPerSource[sIdx][bestCIdx] = true;
        const aligned = alignContourPhase(aContour.points, candidateSource.contours[bestCIdx].points);
        matchedRings.push({
          layerId: candidateSource.src.layer.id,
          points: aligned,
          weight: candidateSource.normWeight / retainedWeight,
          color: candidateSource.src.layer.color,
        });
      }
    }

    // Renormalize weights across sources that actually contributed this contour
    const matchedWeightSum = matchedRings.reduce((acc, m) => acc + m.weight, 0) || 1;

    // Weighted point-by-point blend with spatial overlap-density consensus + cutoff
    const nPts = aContour.points.length;
    let ring: Point2D[] = [];
    for (let pIdx = 0; pIdx < nPts; pIdx++) {
      ring.push(blendVertexOverlapConsensus(matchedRings, pIdx, matchedWeightSum, fillCutoff));
    }

    ring = applyAspectPipeline(ring, aspectSettings);

    blendedContours.push(ring);

    // Emit sparse morph vectors (every 6th vertex) for construction overlay visualization
    for (let pIdx = 0; pIdx < nPts; pIdx += 6) {
      const derivedPt = ring[pIdx];
      for (const m of matchedRings) {
        const srcPt = m.points[pIdx];
        if (Math.hypot(srcPt.x - derivedPt.x, srcPt.y - derivedPt.y) > 4) {
          morphVectors.push({
            layerId: m.layerId,
            from: srcPt,
            to: derivedPt,
            color: m.color,
          });
        }
      }
    }
  }

  // Compute tight bounding box for sidebearing telemetry
  let minX = Infinity;
  let maxX = -Infinity;
  let nodeCount = 0;
  for (const ring of blendedContours) {
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      nodeCount++;
    }
  }
  const lsb = Number.isFinite(minX) ? Math.round(minX) : 0;
  const rsb = Number.isFinite(maxX) ? Math.round(blendedAdvance - maxX) : Math.round(blendedAdvance);
  const heightScale = aspectSettings.height.enabled ? aspectSettings.height.scale : 1.0;

  return {
    char,
    derivedContours: blendedContours,
    derivedSvgPath: contoursToSvgPath(blendedContours, true),
    sourceOverlays: filteredOverlays,
    morphVectors,
    metrics: {
      advanceWidth: Math.round(blendedAdvance),
      ascender: Math.round(blendedAscender * heightScale),
      descender: Math.round(blendedDescender * heightScale),
      capHeight: Math.round(blendedCap * heightScale),
      xHeight: Math.round(blendedXHeight * heightScale),
      leftSidebearing: lsb,
      rightSidebearing: rsb,
      contourCount: blendedContours.length,
      nodeCount,
      influencingFonts: activeSources.length,
    },
  };
}

export interface PreNormalizedSourceEntry {
  layer: BlendLayer;
  payload: PreNormalizedGlyphPayload;
}

/**
 * High-throughput blending pipeline for hundreds of pre-normalized Google Fonts.
 * Accepts already-resampled 1000 UPM contours (from server batch extractor or local cache)
 * and blends up to 500+ fonts in milliseconds.
 */
export function blendPreNormalizedGlyph(
  char: string,
  entries: PreNormalizedSourceEntry[],
  aspectSettings: GlyphAspectSettings,
  categoryWeights?: CategoryWeightMap,
  includeOverlayPaths: boolean = true,
  registrationMode: RegistrationMode = 'baseline',
  blendMethod: BlendMethod = 'outline',
  fillCutoff: number = 0.5
): BlendedGlyphResult {
  const layers = entries.map((e) => e.layer);
  const weightMap = computeNormalizedLayerWeights(layers, categoryWeights);

  const prepared = entries.map(({ layer, payload }) => {
    const normWeight = weightMap.get(layer.id) || 0;
    let contours: PreNormalizedContour[] = payload.contours;

    if (Math.abs(layer.strokeOffset) > 0.1) {
      contours = contours.map((c) => ({
        ...c,
        points: applyStrokeOffset(c.points, layer.strokeOffset),
      }));
    }

    if (!aspectSettings.serif.enabled && layer.category === 'serif') {
      contours = contours.map((c) => ({
        ...c,
        points: applySerifAspect(c.points, 0.0),
      }));
    }

    return {
      layer,
      normWeight,
      advanceWidth: payload.advanceWidth,
      ascender: payload.ascender,
      descender: payload.descender,
      capHeight: payload.capHeight,
      xHeight: payload.xHeight,
      contours,
    };
  });

  // Register contours prior to overlay generation, matching, and blending
  registerPreparedSources(prepared, registrationMode);

  const activeSources = prepared
    .filter((s) => s.normWeight > 0 && s.contours.length > 0)
    .sort((a, b) => b.normWeight - a.normWeight);

  const sourceOverlays: OverlayLayerGeometry[] = includeOverlayPaths
    ? prepared
        .filter((s) => s.layer.visible)
        .map((s) => ({
          layerId: s.layer.id,
          fontId: s.layer.fontId,
          family: s.layer.family,
          category: s.layer.category,
          color: s.layer.color,
          normalizedWeight: s.normWeight,
          pinned: Boolean(s.layer.pinned),
          svgPath: contoursToSvgPath(
            s.contours.map((c) => c.points),
            true
          ),
          contours: s.contours.map((c) => c.points),
          advanceWidth: s.advanceWidth,
        }))
    : [];

  if (activeSources.length === 0) {
    const fallbackAdv = prepared[0]?.advanceWidth || 500;
    return {
      char,
      derivedContours: [],
      derivedSvgPath: '',
      sourceOverlays,
      morphVectors: [],
      metrics: {
        advanceWidth: Math.round(fallbackAdv),
        ascender: 800,
        descender: -200,
        capHeight: 710,
        xHeight: 510,
        leftSidebearing: 0,
        rightSidebearing: Math.round(fallbackAdv),
        contourCount: 0,
        nodeCount: 0,
        influencingFonts: 0,
      },
    };
  }

  const totalActiveWeight = activeSources.reduce((acc, s) => acc + s.normWeight, 0) || 1;
  let blendedAdvance = 0;
  let blendedAscender = 0;
  let blendedDescender = 0;
  let blendedCap = 0;
  let blendedXHeight = 0;

  for (const s of activeSources) {
    const w = s.normWeight / totalActiveWeight;
    blendedAdvance += s.advanceWidth * w;
    blendedAscender += s.ascender * w;
    blendedDescender += s.descender * w;
    blendedCap += s.capHeight * w;
    blendedXHeight += s.xHeight * w;
  }

  if (blendMethod === 'fill-ghost' || blendMethod === '3d') {
    const sampleCount = activeSources[0]?.contours[0]?.points.length || 48;
    return buildFillGhostResult(
      char,
      activeSources,
      aspectSettings,
      sampleCount,
      fillCutoff,
      includeOverlayPaths || blendMethod === '3d',
      blendedAdvance,
      blendedAscender,
      blendedDescender,
      blendedCap,
      blendedXHeight
    );
  }

  const outlineSources = filterOutlineSourcesByCutoff(activeSources, fillCutoff);
  const retainedLayerIds = new Set(outlineSources.map((s) => s.layer.id));
  const filteredOverlays = sourceOverlays.filter((ov) => retainedLayerIds.has(ov.layerId));
  const retainedWeight = outlineSources.reduce((acc, s) => acc + s.normWeight, 0) || 1;

  // Prefer pinned or highest-weight serif/sans font with clean standard contour topology as anchor
  const anchor = outlineSources.find((s) => s.layer.pinned) || outlineSources[0];
  const anchorIdx = outlineSources.indexOf(anchor);
  const blendedContours: Point2D[][] = [];
  const morphVectors: MorphVector[] = [];
  const usedPerSource = outlineSources.map((s) => new Array<boolean>(s.contours.length).fill(false));

  for (let aIdx = 0; aIdx < anchor.contours.length; aIdx++) {
    const aContour = anchor.contours[aIdx];
    usedPerSource[anchorIdx][aIdx] = true;

    const matchedRings: {
      layerId: string;
      points: Point2D[];
      weight: number;
      color: string;
      pinned: boolean;
    }[] = [
      {
        layerId: anchor.layer.id,
        points: aContour.points,
        weight: anchor.normWeight / retainedWeight,
        color: anchor.layer.color,
        pinned: Boolean(anchor.layer.pinned),
      },
    ];

    for (let sIdx = 0; sIdx < outlineSources.length; sIdx++) {
      if (sIdx === anchorIdx) continue;
      const candidateSource = outlineSources[sIdx];
      let bestCIdx = -1;
      let bestDist = Infinity;

      for (let cIdx = 0; cIdx < candidateSource.contours.length; cIdx++) {
        if (usedPerSource[sIdx][cIdx]) continue;
        const cContour = candidateSource.contours[cIdx];
        const rolePenalty = cContour.isHole === aContour.isHole ? 0 : 1200;
        const dx = cContour.centroid.x - aContour.centroid.x;
        const dy = cContour.centroid.y - aContour.centroid.y;
        const d = Math.hypot(dx, dy) + rolePenalty;
        if (d < bestDist) {
          bestDist = d;
          bestCIdx = cIdx;
        }
      }

      if (bestCIdx !== -1 && bestDist < 900) {
        usedPerSource[sIdx][bestCIdx] = true;
        const aligned = alignContourPhase(aContour.points, candidateSource.contours[bestCIdx].points);
        matchedRings.push({
          layerId: candidateSource.layer.id,
          points: aligned,
          weight: candidateSource.normWeight / retainedWeight,
          color: candidateSource.layer.color,
          pinned: Boolean(candidateSource.layer.pinned),
        });
      }
    }

    const matchedWeightSum = matchedRings.reduce((acc, m) => acc + m.weight, 0) || 1;
    const nPts = aContour.points.length;
    let ring: Point2D[] = [];
    for (let pIdx = 0; pIdx < nPts; pIdx++) {
      ring.push(blendVertexOverlapConsensus(matchedRings, pIdx, matchedWeightSum, fillCutoff));
    }

    ring = applyAspectPipeline(ring, aspectSettings);

    blendedContours.push(ring);

    // Emit morph vectors only for pinned hero layers (or top 5 layers) to keep large-pool overlays crisp
    if (includeOverlayPaths) {
      const vectorSources = matchedRings.filter((m) => m.pinned).slice(0, 6);
      const fallbackVectorSources =
        vectorSources.length > 0 ? vectorSources : matchedRings.slice(0, 4);

      for (let pIdx = 0; pIdx < nPts; pIdx += 6) {
        const derivedPt = ring[pIdx];
        for (const m of fallbackVectorSources) {
          const srcPt = m.points[pIdx];
          if (Math.hypot(srcPt.x - derivedPt.x, srcPt.y - derivedPt.y) > 4) {
            morphVectors.push({
              layerId: m.layerId,
              from: srcPt,
              to: derivedPt,
              color: m.color,
            });
          }
        }
      }
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let nodeCount = 0;
  for (const ring of blendedContours) {
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      nodeCount++;
    }
  }
  const lsb = Number.isFinite(minX) ? Math.round(minX) : 0;
  const rsb = Number.isFinite(maxX) ? Math.round(blendedAdvance - maxX) : Math.round(blendedAdvance);
  const heightScale = aspectSettings.height.enabled ? aspectSettings.height.scale : 1.0;

  return {
    char,
    derivedContours: blendedContours,
    derivedSvgPath: contoursToSvgPath(blendedContours, true),
    sourceOverlays: filteredOverlays,
    morphVectors,
    metrics: {
      advanceWidth: Math.round(blendedAdvance),
      ascender: Math.round(blendedAscender * heightScale),
      descender: Math.round(blendedDescender * heightScale),
      capHeight: Math.round(blendedCap * heightScale),
      xHeight: Math.round(blendedXHeight * heightScale),
      leftSidebearing: lsb,
      rightSidebearing: rsb,
      contourCount: blendedContours.length,
      nodeCount,
      influencingFonts: activeSources.length,
    },
  };
}

function applyAspectPipeline(
  ring: Point2D[],
  aspectSettings: GlyphAspectSettings
): Point2D[] {
  let out = ring;
  if (aspectSettings.serif.enabled) {
    out = applySerifAspect(out, aspectSettings.serif.intensity);
  } else {
    out = applySerifAspect(out, 0.15);
  }

  if (aspectSettings.philosophy.enabled) {
    out = applyPhilosophyAspect(
      out,
      aspectSettings.philosophy.mode,
      aspectSettings.philosophy.intensity
    );
  }

  if (aspectSettings.strokeWeight.enabled) {
    out = applyStrokeOffset(out, aspectSettings.strokeWeight.offset);
  }

  if (aspectSettings.height.enabled) {
    out = applyHeightAspect(
      out,
      aspectSettings.height.scale,
      aspectSettings.height.xHeightShift
    );
  }

  if (aspectSettings.geometricPrecision.enabled) {
    out = applyGeometricPrecision(
      out,
      aspectSettings.geometricPrecision.level,
      aspectSettings.geometricPrecision.gridStep
    );
  }

  return out;
}

function buildFillGhostResult(
  char: string,
  activeSources: { normWeight: number; contours: NormalizedContourData[] }[],
  aspectSettings: GlyphAspectSettings,
  sampleCount: number,
  fillCutoff: number,
  includeGhostField: boolean,
  blendedAdvance: number,
  blendedAscender: number,
  blendedDescender: number,
  blendedCap: number,
  blendedXHeight: number
): BlendedGlyphResult {
  const cutoff = Math.min(0.95, Math.max(0.05, fillCutoff));
  // High-res grid when the field is drawn on the stage; lighter grid for bulk blends (matrix/export)
  const field = computeFillDensityField(activeSources, cutoff, includeGhostField ? 300 : 140);
  const extracted = field ? extractDensityContours(field, cutoff, sampleCount) : [];
  const derivedContours = extracted.map((c) => applyAspectPipeline(c.points, aspectSettings));

  let minX = Infinity;
  let maxX = -Infinity;
  let nodeCount = 0;
  for (const ring of derivedContours) {
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      nodeCount++;
    }
  }
  const lsb = Number.isFinite(minX) ? Math.round(minX) : 0;
  const rsb = Number.isFinite(maxX) ? Math.round(blendedAdvance - maxX) : Math.round(blendedAdvance);
  const heightScale = aspectSettings.height.enabled ? aspectSettings.height.scale : 1.0;

  return {
    char,
    derivedContours,
    derivedSvgPath: contoursToSvgPath(derivedContours, true),
    sourceOverlays: [],
    morphVectors: [],
    ghostField: includeGhostField && field ? field : undefined,
    metrics: {
      advanceWidth: Math.round(blendedAdvance),
      ascender: Math.round(blendedAscender * heightScale),
      descender: Math.round(blendedDescender * heightScale),
      capHeight: Math.round(blendedCap * heightScale),
      xHeight: Math.round(blendedXHeight * heightScale),
      leftSidebearing: lsb,
      rightSidebearing: rsb,
      contourCount: derivedContours.length,
      nodeCount,
      influencingFonts: activeSources.length,
    },
  };
}

function getContourBoxMetrics(contours: { points: Point2D[] }[]): {
  cx: number;
  cy: number;
  w: number;
  h: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of contours) {
    for (const p of c.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { cx: 0, cy: 0, w: 0, h: 0 };
  return {
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
    w: maxX - minX,
    h: maxY - minY,
  };
}

function filterOutlineSourcesByCutoff<
  T extends { normWeight: number; contours: { points: Point2D[] }[] }
>(sources: T[], cutoff: number): T[] {
  if (sources.length <= 2) return sources;
  const cNorm = Math.min(0.95, Math.max(0.05, cutoff));
  const retainWeightShare = Math.max(0.08, Math.min(1, 1 - cNorm * 0.9));
  if (retainWeightShare >= 0.99) return sources;

  const boxes = sources.map((s) => getContourBoxMetrics(s.contours));
  let totalW = 0;
  let meanCx = 0;
  let meanCy = 0;
  let meanW = 0;
  let meanH = 0;
  for (let i = 0; i < sources.length; i++) {
    const w = sources[i].normWeight;
    totalW += w;
    meanCx += boxes[i].cx * w;
    meanCy += boxes[i].cy * w;
    meanW += boxes[i].w * w;
    meanH += boxes[i].h * w;
  }
  if (totalW <= 0) return sources;
  meanCx /= totalW;
  meanCy /= totalW;
  meanW /= totalW;
  meanH /= totalW;

  const ranked = sources.map((src, idx) => {
    const b = boxes[idx];
    const dist = Math.hypot(
      (b.cx - meanCx) * 1.1,
      (b.cy - meanCy) * 1.1,
      (b.w - meanW) * 1.25,
      (b.h - meanH) * 0.9
    );
    return { src, dist, weight: src.normWeight };
  });

  ranked.sort((a, b) => a.dist - b.dist);

  const targetWeight = totalW * retainWeightShare;
  const minKeep = Math.min(sources.length, 2);
  const kept: T[] = [];
  let accW = 0;
  for (const item of ranked) {
    if (kept.length >= minKeep && accW >= targetWeight) break;
    kept.push(item.src);
    accW += item.weight;
  }
  kept.sort((a, b) => b.normWeight - a.normWeight);
  return kept;
}

/**
 * Blends matched contour vertices using spatial overlap-density consensus:
 * starts from the weighted linear mean, then runs smooth Gaussian-kernel IRLS
 * steps parameterized by `cutoff` (0.1..0.9) so lower cutoffs retain minority
 * typographic flares while higher cutoffs isolate the densest overlapping core.
 */
function blendVertexOverlapConsensus(
  matchedRings: { points: Point2D[]; weight: number }[],
  pIdx: number,
  matchedWeightSum: number,
  cutoff: number = 0.5
): Point2D {
  const count = matchedRings.length;
  if (count === 0) return { x: 0, y: 0 };
  if (count === 1) return { ...matchedRings[0].points[pIdx] };

  let muX = 0;
  let muY = 0;
  for (const m of matchedRings) {
    const w = m.weight / matchedWeightSum;
    muX += m.points[pIdx].x * w;
    muY += m.points[pIdx].y * w;
  }

  if (count === 2) {
    return { x: muX, y: muY };
  }

  const cNorm = Math.min(0.95, Math.max(0.05, cutoff));
  const sigmaFactor = 1.25 - 0.95 * cNorm;
  const outlierFloor = Math.max(0.01, (1 - cNorm) * 0.45);

  for (let iter = 0; iter < 3; iter++) {
    let varSum = 0;
    for (const m of matchedRings) {
      const w = m.weight / matchedWeightSum;
      const pt = m.points[pIdx];
      const dx = pt.x - muX;
      const dy = pt.y - muY;
      varSum += w * (dx * dx + dy * dy);
    }
    const sigma = Math.max(12, Math.sqrt(varSum));
    const invTwoSigmaSq = 1 / (2 * sigmaFactor * sigmaFactor * sigma * sigma);

    let nextX = 0;
    let nextY = 0;
    let kSum = 0;
    for (const m of matchedRings) {
      const w = m.weight / matchedWeightSum;
      const pt = m.points[pIdx];
      const dx = pt.x - muX;
      const dy = pt.y - muY;
      const kernel = Math.exp(-(dx * dx + dy * dy) * invTwoSigmaSq);
      const u = w * (outlierFloor + (1 - outlierFloor) * kernel);
      nextX += pt.x * u;
      nextY += pt.y * u;
      kSum += u;
    }
    if (kSum > 1e-9) {
      muX = nextX / kSum;
      muY = nextY / kSum;
    }
  }

  return { x: muX, y: muY };
}

function translateNormalizedContours(
  contours: NormalizedContourData[],
  dx: number,
  dy: number
): NormalizedContourData[] {
  if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) return contours;
  return contours.map((c) => ({
    ...c,
    centroid: { x: c.centroid.x + dx, y: c.centroid.y + dy },
    points: c.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
  }));
}

function hasCounterHole(contours: Point2D[][]): boolean {
  return contours.some((ring) => signedArea(ring) < -4);
}

/**
 * Translates all prepared source contours prior to matching and blending so their
 * spatial overlap locks at the chosen typographic registration point while keeping
 * the corpus centered around the active weighted-mean anchor.
 */
function registerPreparedSources(
  sources: { normWeight: number; contours: NormalizedContourData[] }[],
  mode: RegistrationMode
): void {
  if (mode === 'baseline') return;

  const activeWithInk = sources.filter((s) => s.normWeight > 0 && s.contours.length > 0);
  if (activeWithInk.length === 0) return;

  const isCounterMode = mode === 'upper-counter' || mode === 'lower-counter';

  // Always compute weighted-mean bbox center for grounding/fallback
  let bboxWeightSum = 0;
  let bboxMeanX = 0;
  let bboxMeanY = 0;
  for (const s of activeWithInk) {
    const pts = s.contours.map((c) => c.points);
    const c = getContoursBBoxCenter(pts);
    bboxMeanX += c.x * s.normWeight;
    bboxMeanY += c.y * s.normWeight;
    bboxWeightSum += s.normWeight;
  }
  const meanBBoxCenter: Point2D =
    bboxWeightSum > 0
      ? { x: bboxMeanX / bboxWeightSum, y: bboxMeanY / bboxWeightSum }
      : { x: 0, y: 0 };

  let targetAnchor: Point2D = meanBBoxCenter;
  let hasHoleTarget = false;

  if (isCounterMode) {
    let holeWeightSum = 0;
    let holeMeanX = 0;
    let holeMeanY = 0;
    for (const s of activeWithInk) {
      const pts = s.contours.map((c) => c.points);
      if (!hasCounterHole(pts)) continue;
      const a = getGlyphAnchorPoint(pts, mode);
      holeMeanX += a.x * s.normWeight;
      holeMeanY += a.y * s.normWeight;
      holeWeightSum += s.normWeight;
    }
    if (holeWeightSum > 0) {
      hasHoleTarget = true;
      targetAnchor = {
        x: holeMeanX / holeWeightSum,
        y: holeMeanY / holeWeightSum,
      };
    }
  }

  for (const s of sources) {
    if (s.contours.length === 0) continue;
    const pts = s.contours.map((c) => c.points);
    if (isCounterMode && hasHoleTarget && hasCounterHole(pts)) {
      const srcAnchor = getGlyphAnchorPoint(pts, mode);
      s.contours = translateNormalizedContours(
        s.contours,
        targetAnchor.x - srcAnchor.x,
        targetAnchor.y - srcAnchor.y
      );
    } else {
      const srcBBox = getContoursBBoxCenter(pts);
      s.contours = translateNormalizedContours(
        s.contours,
        meanBBoxCenter.x - srcBBox.x,
        meanBBoxCenter.y - srcBBox.y
      );
    }
  }
}

function getRingBoundsCenter(ring: Point2D[]): Point2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0 };
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
  };
}

function getContoursBBoxCenter(contours: Point2D[][]): Point2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ring of contours) {
    for (const p of ring) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0 };
  return {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
  };
}

/**
 * Computes the registration anchor point in 1000 UPM y-up coordinates:
 * - 'baseline': metrics origin (baseline y=0, LSB x=0)
 * - 'bbox-center': glyph bounding-box center
 * - 'upper-counter': center of the highest interior counter (falls back to BBox center if solid)
 * - 'lower-counter': center of the lowest interior counter (falls back to BBox center if solid)
 */
export function getGlyphAnchorPoint(
  contours: Point2D[][],
  mode: RegistrationMode
): Point2D {
  if (mode === 'baseline' || contours.length === 0) {
    return { x: 0, y: 0 };
  }

  const bboxCenter = getContoursBBoxCenter(contours);
  if (mode === 'bbox-center') {
    return bboxCenter;
  }

  // Counters (holes) have negative signedArea in CFF/y-up convention
  const allHoles = contours
    .map((ring) => ({
      ring,
      area: signedArea(ring),
      center: getRingBoundsCenter(ring),
    }))
    .filter((item) => item.area < -4);

  if (allHoles.length === 0) {
    return bboxCenter;
  }

  const majorHoles = allHoles.filter((item) => Math.abs(item.area) >= 120);
  const candidates = majorHoles.length > 0 ? majorHoles : allHoles;

  // Higher y in y-up UPM coordinates is closer to the top of the glyph
  candidates.sort((a, b) => b.center.y - a.center.y);

  return mode === 'upper-counter'
    ? candidates[0].center
    : candidates[candidates.length - 1].center;
}

/**
 * Returns the (dx, dy) translation in y-up UPM coordinates required to register
 * `sourceContours` onto `derivedContours` according to `mode`.
 */
export function computeOverlayOffset(
  sourceContours: Point2D[][],
  derivedContours: Point2D[][],
  mode: RegistrationMode
): { dx: number; dy: number } {
  if (mode === 'baseline' || sourceContours.length === 0 || derivedContours.length === 0) {
    return { dx: 0, dy: 0 };
  }
  const srcAnchor = getGlyphAnchorPoint(sourceContours, mode);
  const targetAnchor = getGlyphAnchorPoint(derivedContours, mode);
  return {
    dx: targetAnchor.x - srcAnchor.x,
    dy: targetAnchor.y - srcAnchor.y,
  };
}



