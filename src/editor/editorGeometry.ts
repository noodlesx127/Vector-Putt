/**
 * Editor Geometry — Pure geometry, snapping, and alignment helpers.
 * Extracted from levelEditor.ts as part of Wave 6 monolith refactor.
 *
 * All functions are pure (or accept callbacks for object-bound operations)
 * so that LevelEditorImpl can delegate without circular imports.
 */

import type { EditorTool, EditorEnv } from './levelEditor';

// ---- Local type aliases (mirrors levelEditor.ts internal types) -----------

type Rect = { x: number; y: number; w: number; h: number; rot?: number };
type Circle = { x: number; y: number; r: number };
type Poly = { points: number[] };
type Decoration = { x: number; y: number; w: number; h: number; kind: string };
type Wall = Rect;
type OneWayOrientation = 'N' | 'E' | 'S' | 'W';
type OneWayWall = Rect & { orientation: OneWayOrientation };
type Slope = { x: number; y: number; w: number; h: number; dir: 'N' | 'S' | 'E' | 'W' | string; strength?: number; falloff?: number; rot?: number };

type SelectableObject =
  | { type: 'tee'; object: { x: number; y: number } }
  | { type: 'cup'; object: { x: number; y: number; r: number } }
  | { type: 'wall'; object: Wall; index: number }
  | { type: 'oneWayWall'; object: OneWayWall; index: number }
  | { type: 'wallsPoly'; object: Poly; index: number }
  | { type: 'post'; object: Circle; index: number }
  | { type: 'decoration'; object: Decoration; index: number }
  | { type: 'water'; object: Rect; index: number }
  | { type: 'waterPoly'; object: Poly; index: number }
  | { type: 'sand'; object: Rect; index: number }
  | { type: 'sandPoly'; object: Poly; index: number }
  | { type: 'bridge'; object: Rect; index: number }
  | { type: 'hill'; object: Slope; index: number }
  | { type: 'overlay'; object: any };

// ---- Geometry helpers --------------------------------------------------------

/**
 * Compute the minimum distance from point (x, y) to a polyline defined by pts.
 */
export function distanceToPolyline(
  pts: Array<{ x: number; y: number }>,
  x: number,
  y: number
): number {
  if (!pts || pts.length === 0) return Infinity;
  if (pts.length === 1) return Math.hypot(x - pts[0].x, y - pts[0].y);
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]; const b = pts[i];
    const vx = b.x - a.x, vy = b.y - a.y;
    const wx = x - a.x, wy = y - a.y;
    const L2 = vx * vx + vy * vy || 1e-6;
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / L2));
    const px = a.x + t * vx, py = a.y + t * vy;
    const d = Math.hypot(x - px, y - py);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Constrain a point to 45-degree increments from a previous point.
 * Optionally applies grid snapping first.
 */
export function constrainTo45(
  prevX: number,
  prevY: number,
  px: number,
  py: number,
  gridOn: boolean,
  gridSize: number
): { x: number; y: number } {
  const snap = (n: number) => (gridOn ? Math.round(n / gridSize) * gridSize : n);
  let x = snap(px);
  let y = snap(py);
  const dx = x - prevX;
  const dy = y - prevY;
  if (dx === 0 || Math.abs(dx) < 1e-6) return { x: prevX, y };
  if (dy === 0 || Math.abs(dy) < 1e-6) return { x, y: prevY };
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);
  const axisBias = 1.5;
  if (adx > ady * axisBias) return { x, y: prevY };
  if (ady > adx * axisBias) return { x: prevX, y };
  const len = Math.max(adx, ady);
  const sx = dx < 0 ? -1 : 1;
  const sy = dy < 0 ? -1 : 1;
  return { x: prevX + sx * len, y: prevY + sy * len };
}

/**
 * Snap a coordinate to the nearest grid line offset by radius (for post edge-alignment).
 */
export function snapCoordEdgeAligned(n: number, grid: number, radius: number): number {
  const kFloor = Math.floor(n / grid);
  const kCeil = Math.ceil(n / grid);
  const candidates = [
    kFloor * grid - radius,
    kFloor * grid + radius,
    kCeil * grid - radius,
    kCeil * grid + radius
  ];
  let best = candidates[0];
  let bestD = Math.abs(n - best);
  for (let i = 1; i < candidates.length; i++) {
    const d = Math.abs(n - candidates[i]);
    if (d < bestD) { bestD = d; best = candidates[i]; }
  }
  return best;
}

/**
 * Snap post center so its edges align to grid lines when the grid is enabled.
 */
export function snapPostPosition(
  x: number,
  y: number,
  r: number,
  env: EditorEnv,
  showGrid: boolean
): { x: number; y: number } {
  try {
    if (showGrid && env.getShowGrid()) {
      const g = env.getGridSize();
      const sx = snapCoordEdgeAligned(x, g, r);
      const sy = snapCoordEdgeAligned(y, g, r);
      const { x: fx, y: fy, w: fw, h: fh } = env.fairwayRect();
      return {
        x: Math.max(fx, Math.min(fx + fw, sx)),
        y: Math.max(fy, Math.min(fy + fh, sy))
      };
    }
  } catch {}
  return { x, y };
}

/**
 * Find the nearest snap point (vertex or edge midpoint) on existing polygon objects.
 */
export function findNearestPolySnap(
  px: number,
  py: number,
  env: EditorEnv,
  exclude?: { x: number; y: number } | null
): { x: number; y: number; kind: 'vertex' | 'edge'; x1?: number; y1?: number; x2?: number; y2?: number } | null {
  const gs = env.getGlobalState();
  const threshold = 10;
  let best: { x: number; y: number; kind: 'vertex' | 'edge'; x1?: number; y1?: number; x2?: number; y2?: number } | null = null;
  let bestDist = Infinity;

  const testPoly = (points: number[]) => {
    for (let i = 0; i + 1 < points.length; i += 2) {
      const vx = points[i], vy = points[i + 1];
      if (exclude && Math.abs(vx - exclude.x) < 1e-6 && Math.abs(vy - exclude.y) < 1e-6) continue;
      const dvx = vx - px, dvy = vy - py;
      const dv = Math.hypot(dvx, dvy);
      if (dv < bestDist && dv <= threshold) { bestDist = dv; best = { x: vx, y: vy, kind: 'vertex' as const }; }
    }
    for (let i = 0; i + 3 < points.length; i += 2) {
      const x1 = points[i], y1 = points[i + 1];
      const x2 = points[i + 2], y2 = points[i + 3];
      const dx = x2 - x1, dy = y2 - y1;
      const len2 = dx * dx + dy * dy;
      if (len2 < 1e-6) continue;
      let t = ((px - x1) * dx + (py - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const sx = x1 + t * dx, sy = y1 + t * dy;
      const dist = Math.hypot(px - sx, py - sy);
      if (dist < bestDist && dist <= threshold) { bestDist = dist; best = { x: sx, y: sy, kind: 'edge' as const, x1, y1, x2, y2 }; }
    }
  };

  const polys: any[] = [];
  try { if (Array.isArray((gs as any).polyWalls)) polys.push(...(gs as any).polyWalls); } catch {}
  try { if (Array.isArray((gs as any).watersPoly)) polys.push(...(gs as any).watersPoly); } catch {}
  try { if (Array.isArray((gs as any).sandsPoly)) polys.push(...(gs as any).sandsPoly); } catch {}
  for (const poly of polys) {
    if (Array.isArray(poly?.points)) testPoly(poly.points);
  }
  return best;
}

/**
 * Compute constrained and snapped point for polygon drawing tools.
 */
export function computePolygonSnap(
  prev: { x: number; y: number } | null,
  desired: { x: number; y: number },
  tool: EditorTool,
  modifiers: { ctrl: boolean; shift: boolean },
  env: EditorEnv,
  objectSnapToGrid: boolean,
  showGrid: boolean,
  gridSize: number
): { x: number; y: number; guide?: { kind: 'vertex' | 'edge'; x: number; y: number; x1?: number; y1?: number; x2?: number; y2?: number } } {
  const gridOn = (() => { try { return objectSnapToGrid && showGrid && env.getShowGrid(); } catch { return false; } })();
  const gs = (() => { try { return env.getGridSize(); } catch { return gridSize; } })();
  const snapGrid = (n: number) => (gridOn ? Math.round(n / gs) * gs : n);
  let nx = snapGrid(desired.x);
  let ny = snapGrid(desired.y);
  if (prev) {
    const use45 = (
      (tool === 'wallsPoly' || tool === 'waterPoly' || tool === 'sandPoly') && modifiers.shift
    );
    if (use45) {
      const c = constrainTo45(prev.x, prev.y, nx, ny, gridOn, gs);
      nx = c.x; ny = c.y;
    }
  }
  const snap = findNearestPolySnap(nx, ny, env, prev);
  if (snap) {
    nx = snap.x; ny = snap.y;
    return { x: nx, y: ny, guide: snap };
  }
  return { x: nx, y: ny };
}

/**
 * Compute alignment snapping for a mouse position against nearby object edges/centers
 * and fairway edges. Returns snapped coords and any guide lines activated.
 */
export function computeAlignmentSnap(
  px: number,
  py: number,
  env: EditorEnv,
  showAlignmentGuides: boolean,
  persistentGuides: Array<{ kind: 'x' | 'y'; pos: number }>,
  selectedObjects: SelectableObject[],
  objectSnapToGrid: boolean,
  showGrid: boolean,
  getObjectBounds: (obj: SelectableObject) => { x: number; y: number; w: number; h: number }
): { x: number; y: number; guides: Array<{ kind: 'x' | 'y'; pos: number }> } {
  const guides: Array<{ kind: 'x' | 'y'; pos: number }> = [];
  if (!showAlignmentGuides) return { x: px, y: py, guides };
  const threshold = 6;
  const gs = env.getGlobalState();
  const { x: fairX, y: fairY, w: fairW, h: fairH } = env.fairwayRect();
  const candX: number[] = [fairX, fairX + Math.floor(fairW / 2), fairX + fairW];
  const candY: number[] = [fairY, fairY + Math.floor(fairH / 2), fairY + fairH];
  for (const g of persistentGuides) {
    if (g.kind === 'x') candX.push(g.pos); else candY.push(g.pos);
  }
  const pushB = (b: { x: number; y: number; w: number; h: number }) => {
    candX.push(b.x, b.x + Math.floor(b.w / 2), b.x + b.w);
    candY.push(b.y, b.y + Math.floor(b.h / 2), b.y + b.h);
  };
  const arrays: Array<{ arr: any[]; type: SelectableObject['type'] }> = [
    { arr: gs.walls || [], type: 'wall' as any },
    { arr: gs.polyWalls || [], type: 'wallsPoly' as any },
    { arr: gs.waters || [], type: 'water' as any },
    { arr: gs.watersPoly || [], type: 'waterPoly' as any },
    { arr: gs.sands || [], type: 'sand' as any },
    { arr: gs.sandsPoly || [], type: 'sandPoly' as any },
    { arr: gs.bridges || [], type: 'bridge' as any },
    { arr: gs.hills || [], type: 'hill' as any },
    { arr: gs.posts || [], type: 'post' as any },
    { arr: gs.decorations || [], type: 'decoration' as any },
  ];
  for (const { arr, type } of arrays) {
    const a = arr as any[];
    for (let i = 0; i < a.length; i++) {
      const obj: SelectableObject = { type: type, object: a[i], index: i } as any;
      if (selectedObjects.some(o => o.type === obj.type && (o as any).index === (obj as any).index)) continue;
      const b = getObjectBounds(obj);
      if (b.w > 0 && b.h > 0) pushB(b);
    }
  }
  let sx = px, sy = py;
  let bestDx = Number.POSITIVE_INFINITY; let bestX: number | null = null;
  for (const cx of candX) {
    const d = Math.abs(px - cx);
    if (d < bestDx) { bestDx = d; bestX = cx; }
  }
  if (bestX !== null && bestDx <= threshold) { sx = bestX; guides.push({ kind: 'x', pos: bestX }); }
  let bestDy = Number.POSITIVE_INFINITY; let bestY: number | null = null;
  for (const cy of candY) {
    const d = Math.abs(py - cy);
    if (d < bestDy) { bestDy = d; bestY = cy; }
  }
  if (bestY !== null && bestDy <= threshold) { sy = bestY; guides.push({ kind: 'y', pos: bestY }); }
  try {
    const gridOn = objectSnapToGrid && showGrid && env.getShowGrid();
    if (gridOn) {
      const g = env.getGridSize();
      sx = Math.round(sx / g) * g;
      sy = Math.round(sy / g) * g;
      for (let i = 0; i < guides.length; i++) {
        const gi = guides[i];
        const qp = Math.round(gi.pos / g) * g;
        guides[i] = { kind: gi.kind, pos: qp };
      }
    }
  } catch {}
  return { x: sx, y: sy, guides };
}

/**
 * Compute snapping for a drag-move based on the selection bounds rather than the mouse point.
 * Returns adjusted dx/dy and any guide lines used for snapping.
 */
export function computeMoveSnapForSelection(
  rawDx: number,
  rawDy: number,
  env: EditorEnv,
  showAlignmentGuides: boolean,
  selectedObjects: SelectableObject[],
  persistentGuides: Array<{ kind: 'x' | 'y'; pos: number }>,
  objectSnapToGrid: boolean,
  showGrid: boolean,
  getObjectBounds: (obj: SelectableObject) => { x: number; y: number; w: number; h: number },
  getSelectionBounds: () => { x: number; y: number; w: number; h: number }
): { dx: number; dy: number; guides: Array<{ kind: 'x' | 'y'; pos: number }> } {
  const guides: Array<{ kind: 'x' | 'y'; pos: number }> = [];
  if (!showAlignmentGuides || selectedObjects.length === 0) return { dx: rawDx, dy: rawDy, guides };
  const threshold = 6;
  const gs = env.getGlobalState();
  const { x: fairX, y: fairY, w: fairW, h: fairH } = env.fairwayRect();
  const candX: number[] = [fairX, fairX + Math.floor(fairW / 2), fairX + fairW];
  const candY: number[] = [fairY, fairY + Math.floor(fairH / 2), fairY + fairH];
  for (const g of persistentGuides) { if (g.kind === 'x') candX.push(g.pos); else candY.push(g.pos); }
  const arrays: Array<{ arr: any[]; type: SelectableObject['type'] }> = [
    { arr: gs.walls || [], type: 'wall' as any },
    { arr: gs.polyWalls || [], type: 'wallsPoly' as any },
    { arr: gs.waters || [], type: 'water' as any },
    { arr: gs.watersPoly || [], type: 'waterPoly' as any },
    { arr: gs.sands || [], type: 'sand' as any },
    { arr: gs.sandsPoly || [], type: 'sandPoly' as any },
    { arr: gs.bridges || [], type: 'bridge' as any },
    { arr: gs.hills || [], type: 'hill' as any },
    { arr: gs.posts || [], type: 'post' as any },
    { arr: gs.decorations || [], type: 'decoration' as any },
  ];
  for (const { arr, type } of arrays) {
    const a = arr as any[];
    for (let i = 0; i < a.length; i++) {
      const obj: SelectableObject = { type: type, object: a[i], index: i } as any;
      if (selectedObjects.some(o => o.type === obj.type && (o as any).index === (obj as any).index)) continue;
      const b = getObjectBounds(obj);
      if (b.w > 0 && b.h > 0) {
        candX.push(b.x, b.x + Math.floor(b.w / 2), b.x + b.w);
        candY.push(b.y, b.y + Math.floor(b.h / 2), b.y + b.h);
      }
    }
  }
  const sel = getSelectionBounds();
  const moved = { x: sel.x + rawDx, y: sel.y + rawDy, w: sel.w, h: sel.h };
  const testXs = [moved.x, moved.x + Math.floor(moved.w / 2), moved.x + moved.w];
  const testYs = [moved.y, moved.y + Math.floor(moved.h / 2), moved.y + moved.h];
  let bestXAdjust = 0; let bestXDist = Number.POSITIVE_INFINITY; let bestXGuide: number | null = null;
  for (const tx of testXs) {
    for (const cx of candX) {
      const d = Math.abs(tx - cx);
      if (d < bestXDist) { bestXDist = d; bestXAdjust = cx - tx; bestXGuide = cx; }
    }
  }
  let bestYAdjust = 0; let bestYDist = Number.POSITIVE_INFINITY; let bestYGuide: number | null = null;
  for (const ty of testYs) {
    for (const cy of candY) {
      const d = Math.abs(ty - cy);
      if (d < bestYDist) { bestYDist = d; bestYAdjust = cy - ty; bestYGuide = cy; }
    }
  }
  let dx = rawDx, dy = rawDy;
  if (bestXGuide !== null && bestXDist <= threshold) { dx = rawDx + bestXAdjust; guides.push({ kind: 'x', pos: bestXGuide }); }
  if (bestYGuide !== null && bestYDist <= threshold) { dy = rawDy + bestYAdjust; guides.push({ kind: 'y', pos: bestYGuide }); }
  try {
    const gridOn = objectSnapToGrid && showGrid && env.getShowGrid();
    if (gridOn) {
      const g = env.getGridSize();
      dx = Math.round(dx / g) * g;
      dy = Math.round(dy / g) * g;
      for (let i = 0; i < guides.length; i++) { guides[i] = { kind: guides[i].kind, pos: Math.round(guides[i].pos / g) * g }; }
    }
  } catch {}
  return { dx, dy, guides };
}
