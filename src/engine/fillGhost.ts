import type { GhostDensityField, Point2D } from './types.ts';

function ringSignedArea(points: Point2D[]): number {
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

function pointInRing(pt: Point2D, poly: Point2D[]): boolean {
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
 * Uniformly resamples a closed polygon ring by arc length into `count` vertices.
 */
export function resamplePolygonRing(points: Point2D[], count: number): Point2D[] {
  const n = points.length;
  if (n < 3 || count < 3) return points;

  const cumLen = new Float64Array(n + 1);
  let totalLen = 0;
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    totalLen += Math.hypot(b.x - a.x, b.y - a.y);
    cumLen[i + 1] = totalLen;
  }

  if (totalLen < 1e-3) {
    return Array.from({ length: count }, () => ({ ...points[0] }));
  }

  const result: Point2D[] = [];
  let cursor = 0;
  for (let k = 0; k < count; k++) {
    const targetDist = (k / count) * totalLen;
    while (cursor < n - 1 && cumLen[cursor + 1] < targetDist) {
      cursor++;
    }
    const segStart = cumLen[cursor];
    const segEnd = cumLen[cursor + 1];
    const span = Math.max(1e-6, segEnd - segStart);
    const t = Math.min(1, Math.max(0, (targetDist - segStart) / span));
    const a = points[cursor];
    const b = points[(cursor + 1) % n];
    result.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    });
  }

  return result;
}

/**
 * Rasterizes all active weighted font glyphs onto a normalized 2D fill-coverage grid
 * using fast nonzero-winding scanline intersections.
 *
 * Each cell value in `values` is the weighted fraction `[0..1]` of active fonts whose
 * solid interior covers that UPM coordinate.
 */
export function computeFillDensityField(
  sources: { normWeight: number; contours: { points: Point2D[] }[] }[],
  cutoff: number = 0.5,
  gridSize: number = 128
): GhostDensityField | null {
  const valid = sources.filter((s) => s.normWeight > 0 && s.contours.length > 0);
  if (valid.length === 0) return null;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const src of valid) {
    for (const c of src.contours) {
      for (const p of c.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
  }

  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return null;

  // Pad around all font ink so outer boundary cells strictly equal 0 coverage
  const pad = 32;
  minX -= pad;
  maxX += pad;
  minY -= pad;
  maxY += pad;

  const width = Math.max(32, gridSize);
  const height = Math.max(32, gridSize);
  const dx = (maxX - minX) / (width - 1);
  const dy = (maxY - minY) / (height - 1);
  const invDx = 1 / dx;

  const values = new Float32Array(width * height);
  const totalWeight = valid.reduce((acc, s) => acc + s.normWeight, 0) || 1;

  // Reusable per-scanline crossing buffers to keep GC zero during 240-font pass
  const crossX: number[] = [];
  const crossDir: number[] = [];
  const rowDiff = new Float32Array(width + 1);

  for (const src of valid) {
    const w = src.normWeight / totalWeight;
    if (w <= 0) continue;

    // Precompute source vertical range so we only scan intersecting rows
    let srcMinY = Infinity;
    let srcMaxY = -Infinity;
    for (const c of src.contours) {
      for (const p of c.points) {
        if (p.y < srcMinY) srcMinY = p.y;
        if (p.y > srcMaxY) srcMaxY = p.y;
      }
    }
    const rStart = Math.max(1, Math.floor((srcMinY - minY) / dy));
    const rEnd = Math.min(height - 2, Math.ceil((srcMaxY - minY) / dy));

    for (let r = rStart; r <= rEnd; r++) {
      const y = minY + r * dy;
      crossX.length = 0;
      crossDir.length = 0;

      for (const contour of src.contours) {
        const pts = contour.points;
        const n = pts.length;
        for (let i = 0; i < n; i++) {
          const a = pts[i];
          const b = pts[(i + 1) % n];

          const aBelow = a.y <= y;
          const bBelow = b.y <= y;
          if (aBelow === bBelow) continue;

          // Upward edge contributes +1, downward contributes -1 (nonzero winding)
          const dir = aBelow && !bBelow ? 1 : -1;
          const xInt = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
          crossX.push(xInt);
          crossDir.push(dir);
        }
      }

      const m = crossX.length;
      if (m < 2) continue;

      // Insertion sort tiny crossing list (typically 2..8 items per scanline)
      for (let i = 1; i < m; i++) {
        const keyX = crossX[i];
        const keyD = crossDir[i];
        let j = i - 1;
        while (j >= 0 && crossX[j] > keyX) {
          crossX[j + 1] = crossX[j];
          crossDir[j + 1] = crossDir[j];
          j--;
        }
        crossX[j + 1] = keyX;
        crossDir[j + 1] = keyD;
      }

      rowDiff.fill(0);
      let winding = 0;
      let minCol = width;
      let maxCol = 0;

      for (let i = 0; i < m - 1; i++) {
        winding += crossDir[i];
        if (winding !== 0) {
          const x0 = crossX[i];
          const x1 = crossX[i + 1];
          if (x1 > x0) {
            const c0 = Math.max(1, Math.ceil((x0 - minX) * invDx));
            const c1 = Math.min(width - 1, Math.ceil((x1 - minX) * invDx));
            if (c1 > c0) {
              rowDiff[c0] += w;
              rowDiff[c1] -= w;
              if (c0 < minCol) minCol = c0;
              if (c1 > maxCol) maxCol = c1;
            }
          }
        }
      }

      if (maxCol > minCol) {
        const rowOffset = r * width;
        let acc = 0;
        for (let c = minCol; c < maxCol; c++) {
          acc += rowDiff[c];
          if (acc > 0) {
            values[rowOffset + c] += acc;
          }
        }
      }
    }
  }

  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    values,
    cutoff,
  };
}

function smoothPolygonRing(points: Point2D[], iterations: number = 2): Point2D[] {
  let curr = points;
  for (let iter = 0; iter < iterations; iter++) {
    const n = curr.length;
    if (n < 5) break;
    const next: Point2D[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const prev = curr[(i - 1 + n) % n];
      const p = curr[i];
      const nxt = curr[(i + 1) % n];

      const v1x = p.x - prev.x;
      const v1y = p.y - prev.y;
      const v2x = nxt.x - p.x;
      const v2y = nxt.y - p.y;
      const l1 = Math.hypot(v1x, v1y) || 1;
      const l2 = Math.hypot(v2x, v2y) || 1;
      const dot = (v1x * v2x + v1y * v2y) / (l1 * l2);

      // Preserve sharp typographic corners while smoothing stair-step diagonals
      const weight = dot < 0.35 ? 0.12 : 0.42;
      const midX = 0.5 * (prev.x + nxt.x);
      const midY = 0.5 * (prev.y + nxt.y);
      next[i] = {
        x: p.x + (midX - p.x) * weight,
        y: p.y + (midY - p.y) * weight,
      };
    }
    curr = next;
  }
  return curr;
}

/**
 * Extracts closed, CFF-oriented (CCW outer, CW hole) vector contours from a
 * `GhostDensityField` by cutting at `cutoff` (0..1) via Marching Squares.
 */
export function extractDensityContours(
  field: GhostDensityField,
  cutoff: number,
  sampleCount: number = 48
): { points: Point2D[]; isHole: boolean; area: number }[] {
  const { minX, minY, maxX, maxY, width, height, values } = field;
  const dx = (maxX - minX) / (width - 1);
  const dy = (maxY - minY) / (height - 1);
  const threshold = Math.min(0.96, Math.max(0.04, cutoff));

  // Canonical integer grid-edge IDs so shared corners stitch cleanly without tolerance drift
  const hStride = width * height;
  const hEdgeKey = (c: number, r: number) => r * width + c;
  const vEdgeKey = (c: number, r: number) => hStride + r * width + c;

  interface EdgeSegment {
    aKey: number;
    bKey: number;
    aPt: Point2D;
    bPt: Point2D;
  }

  const segments: EdgeSegment[] = [];
  const edgeToSegs = new Map<number, number[]>();

  const registerSeg = (aKey: number, aPt: Point2D, bKey: number, bPt: Point2D) => {
    const idx = segments.length;
    segments.push({ aKey, bKey, aPt, bPt });
    const listA = edgeToSegs.get(aKey);
    if (listA) listA.push(idx);
    else edgeToSegs.set(aKey, [idx]);
    const listB = edgeToSegs.get(bKey);
    if (listB) listB.push(idx);
    else edgeToSegs.set(bKey, [idx]);
  };

  const interpT = (va: number, vb: number): number => {
    const denom = vb - va;
    if (Math.abs(denom) < 1e-7) return 0.5;
    return Math.min(0.98, Math.max(0.02, (threshold - va) / denom));
  };

  for (let r = 0; r < height - 1; r++) {
    const y0 = minY + r * dy;
    const y1 = y0 + dy;
    const row0 = r * width;
    const row1 = (r + 1) * width;

    for (let c = 0; c < width - 1; c++) {
      const v0 = values[row0 + c];
      const v1 = values[row0 + c + 1];
      const v2 = values[row1 + c + 1];
      const v3 = values[row1 + c];

      const mask =
        (v0 >= threshold ? 1 : 0) |
        (v1 >= threshold ? 2 : 0) |
        (v2 >= threshold ? 4 : 0) |
        (v3 >= threshold ? 8 : 0);

      if (mask === 0 || mask === 15) continue;

      const x0 = minX + c * dx;
      const x1 = x0 + dx;

      const getEdgePoint = (edge: number): { key: number; pt: Point2D } => {
        if (edge === 0) {
          return {
            key: hEdgeKey(c, r),
            pt: { x: x0 + interpT(v0, v1) * dx, y: y0 },
          };
        }
        if (edge === 1) {
          return {
            key: vEdgeKey(c + 1, r),
            pt: { x: x1, y: y0 + interpT(v1, v2) * dy },
          };
        }
        if (edge === 2) {
          return {
            key: hEdgeKey(c, r + 1),
            pt: { x: x0 + interpT(v3, v2) * dx, y: y1 },
          };
        }
        return {
          key: vEdgeKey(c, r),
          pt: { x: x0, y: y0 + interpT(v0, v3) * dy },
        };
      };

      let pairs: [number, number][] = [];
      if (mask === 1 || mask === 14) pairs = [[3, 0]];
      else if (mask === 2 || mask === 13) pairs = [[0, 1]];
      else if (mask === 3 || mask === 12) pairs = [[3, 1]];
      else if (mask === 4 || mask === 11) pairs = [[1, 2]];
      else if (mask === 6 || mask === 9) pairs = [[0, 2]];
      else if (mask === 7 || mask === 8) pairs = [[3, 2]];
      else if (mask === 5) {
        const centerAbove = 0.25 * (v0 + v1 + v2 + v3) >= threshold;
        pairs = centerAbove
          ? [
              [3, 2],
              [0, 1],
            ]
          : [
              [3, 0],
              [1, 2],
            ];
      } else if (mask === 10) {
        const centerAbove = 0.25 * (v0 + v1 + v2 + v3) >= threshold;
        pairs = centerAbove
          ? [
              [3, 0],
              [1, 2],
            ]
          : [
              [3, 2],
              [0, 1],
            ];
      }

      for (const [eA, eB] of pairs) {
        const pA = getEdgePoint(eA);
        const pB = getEdgePoint(eB);
        registerSeg(pA.key, pA.pt, pB.key, pB.pt);
      }
    }
  }

  // Stitch edge segments into closed contour rings
  const usedSeg = new Uint8Array(segments.length);
  const rawRings: { points: Point2D[]; absArea: number }[] = [];

  for (let i = 0; i < segments.length; i++) {
    if (usedSeg[i]) continue;
    usedSeg[i] = 1;

    const first = segments[i];
    const startKey = first.aKey;
    let currKey = first.bKey;
    const ring: Point2D[] = [first.aPt, first.bPt];

    let guard = 0;
    while (currKey !== startKey && guard < segments.length) {
      guard++;
      const adj = edgeToSegs.get(currKey);
      if (!adj) break;

      let nextSegIdx = -1;
      for (const cand of adj) {
        if (!usedSeg[cand]) {
          nextSegIdx = cand;
          break;
        }
      }
      if (nextSegIdx === -1) break;

      usedSeg[nextSegIdx] = 1;
      const seg = segments[nextSegIdx];
      if (seg.aKey === currKey) {
        ring.push(seg.bPt);
        currKey = seg.bKey;
      } else {
        ring.push(seg.aPt);
        currKey = seg.aKey;
      }
    }

    if (ring.length >= 4 && currKey === startKey) {
      const area = Math.abs(ringSignedArea(ring));
      // Filter tiny isolated sub-pixel specks (< ~7x7 UPM)
      if (area >= 48) {
        const smoothed = smoothPolygonRing(ring, 2);
        const resampled = resamplePolygonRing(smoothed, sampleCount);
        rawRings.push({
          points: resampled,
          absArea: Math.abs(ringSignedArea(resampled)),
        });
      }
    }
  }

  // Classify outer vs hole via containment nesting & enforce CCW outer / CW hole winding
  return rawRings.map((ring, idx) => {
    const probe = ring.points[0];
    let depth = 0;
    for (let j = 0; j < rawRings.length; j++) {
      if (j === idx) continue;
      if (rawRings[j].absArea > ring.absArea && pointInRing(probe, rawRings[j].points)) {
        depth++;
      }
    }
    const isHole = depth % 2 === 1;
    const area = ringSignedArea(ring.points);
    const shouldReverse = isHole ? area > 0 : area < 0;
    const oriented = shouldReverse ? [...ring.points].reverse() : ring.points;

    return {
      points: oriented,
      isHole,
      area: Math.abs(area),
    };
  });
}
