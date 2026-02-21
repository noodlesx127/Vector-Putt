/**
 * editorHitTest.ts — Editor hit-testing helpers.
 *
 * Pure functions extracted from LevelEditorImpl (levelEditor.ts) as part of
 * the Phase 2 modular refactor (task P5).  All three functions were previously
 * private methods; they are now standalone exports so they can be unit-tested
 * and reused without dragging in the full editor class.
 *
 * Design decisions
 * ----------------
 * • findPolygonVertexAtPoint / findPolygonEdgeNearPoint: these only need the
 *   current selection array and the EditorEnv (for global state).  Both are
 *   accepted as explicit parameters.
 *
 * • findObjectAtPoint: the original method also called this.isPointInOverlay
 *   (which uses overlayCanvas, overlayNatural, overlayTransform, overlayVisible,
 *   overlayLocked) and this.isPointInObject (a pure computation).  Rather than
 *   passing five individual overlay fields we bundle them into OverlayHitContext,
 *   and inline the isPointInObject logic here (it has no class-state dependencies
 *   beyond the overlay check, which is delegated back to isPointInOverlay from
 *   editorOverlay).
 */

import type { EditorEnv } from './levelEditor';
import {
  isPointInOverlay as _isPointInOverlay,
  type OverlayTransform,
} from './editorOverlay';

// ---- Local type mirrors (same definitions as levelEditor.ts) ----------------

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

// ---- Overlay context bundle -------------------------------------------------

/**
 * Overlay state needed by findObjectAtPoint to perform overlay hit-testing.
 * These fields mirror the private overlay fields of LevelEditorImpl.
 */
export interface OverlayHitContext {
  visible: boolean;
  canvas: HTMLCanvasElement | null;
  natural: { width: number; height: number };
  locked: boolean;
  transform: OverlayTransform;
}

// ---- Internal helper --------------------------------------------------------

/**
 * Inlined copy of LevelEditorImpl.isPointInObject.
 * Pure computation: no class-state required beyond the overlay context
 * (handled via the overlayCtx parameter).
 */
function isPointInObject(
  px: number,
  py: number,
  obj: SelectableObject,
  overlayCtx: OverlayHitContext,
): boolean {
  const type = obj.type as SelectableObject['type'];
  const o: any = obj.object as any;
  if (type === 'overlay') {
    return _isPointInOverlay(px, py, overlayCtx.canvas, overlayCtx.natural, overlayCtx.transform);
  }
  if (type === 'tee' || type === 'cup' || type === 'post') {
    const r = o.r || 8;
    const dx = px - o.x; const dy = py - o.y;
    return (dx * dx + dy * dy) <= r * r;
  }
  if (type === 'wallsPoly' || type === 'waterPoly' || type === 'sandPoly') {
    const pts: number[] = Array.isArray(o.points) ? o.points : [];
    if (pts.length < 6) return false;
    // ray cast
    let inside = false;
    for (let i = 0, j = (pts.length / 2 - 1); i < pts.length / 2; j = i++) {
      const xi = pts[i * 2], yi = pts[i * 2 + 1];
      const xj = pts[j * 2], yj = pts[j * 2 + 1];
      const intersect = ((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / ((yj - yi) || 1e-6) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }
  // Rect-like with optional rotation
  const rx = o.x || 0, ry = o.y || 0, rw = o.w || 0, rh = o.h || 0;
  const cx = rx + rw / 2, cy = ry + rh / 2;
  const rot = typeof o.rot === 'number' ? o.rot : 0;
  const s = Math.sin(-rot), c = Math.cos(-rot);
  const lx = c * (px - cx) - s * (py - cy) + cx;
  const ly = s * (px - cx) + c * (py - cy) + cy;
  return (lx >= rx && lx <= rx + rw && ly >= ry && ly <= ry + rh);
}

// ---- Exported hit-test functions --------------------------------------------

/**
 * Find a polygon vertex within `threshold` pixels of (px, py).
 * Prefers vertices belonging to currently-selected polygons, then closest by distance.
 *
 * Extracted from LevelEditorImpl.findPolygonVertexAtPoint (lines 4880–4927).
 *
 * @param px         World-space X coordinate to test.
 * @param py         World-space Y coordinate to test.
 * @param selectedObjects  The editor's current selection array (this.selectedObjects).
 * @param env        Editor environment (used to obtain global state arrays).
 */
export function findPolygonVertexAtPoint(
  px: number,
  py: number,
  selectedObjects: SelectableObject[],
  env: EditorEnv,
): { obj: SelectableObject; vertexIndex: number } | null {
  const gs = env.getGlobalState();
  const threshold = 8; // pixels
  type Hit = { obj: SelectableObject; vertexIndex: number; dist: number; selected: boolean };
  const hits: Hit[] = [];

  const pushHits = (arr: any[] | undefined, type: SelectableObject['type']) => {
    if (!arr) return;
    for (let idx = 0; idx < arr.length; idx++) {
      const poly: any = arr[idx];
      const pts: number[] = Array.isArray(poly.points) ? poly.points : [];
      for (let i = 0, vi = 0; i + 1 < pts.length; i += 2, vi++) {
        const vx = pts[i];
        const vy = pts[i + 1];
        const d = Math.hypot(px - vx, py - vy);
        if (d <= threshold) {
          const obj: SelectableObject = { type: type as any, object: poly, index: idx } as any;
          const selected = selectedObjects.some(o => o.type === obj.type && (o as any).index === (obj as any).index);
          hits.push({ obj, vertexIndex: vi, dist: d, selected });
        }
      }
    }
  };

  // Prefer currently selected polygon(s) first
  const selPolys = selectedObjects.filter(o => o.type === 'wallsPoly' || o.type === 'waterPoly' || o.type === 'sandPoly');
  if (selPolys.length) {
    for (const so of selPolys) {
      const poly: any = (so as any).object;
      const pts: number[] = Array.isArray(poly.points) ? poly.points : [];
      for (let i = 0, vi = 0; i + 1 < pts.length; i += 2, vi++) {
        const vx = pts[i];
        const vy = pts[i + 1];
        const d = Math.hypot(px - vx, py - vy);
        if (d <= threshold) hits.push({ obj: so, vertexIndex: vi, dist: d, selected: true });
      }
    }
  }

  pushHits(gs.polyWalls as any[], 'wallsPoly');
  pushHits(gs.watersPoly as any[], 'waterPoly');
  pushHits(gs.sandsPoly as any[], 'sandPoly');

  if (!hits.length) return null;
  // Sort by: selected first, then distance ascending
  hits.sort((a, b) => (Number(b.selected) - Number(a.selected)) || (a.dist - b.dist));
  return { obj: hits[0].obj, vertexIndex: hits[0].vertexIndex };
}

/**
 * Compute the closest point and edge index if within threshold of any polygon edge.
 * Prefers selected polygons; also checks the closing edge for polygons with ≥ 3 vertices.
 *
 * Extracted from LevelEditorImpl.findPolygonEdgeNearPoint (lines 4929–4985).
 *
 * @param px         World-space X coordinate to test.
 * @param py         World-space Y coordinate to test.
 * @param selectedObjects  The editor's current selection array (this.selectedObjects).
 * @param env        Editor environment (used to obtain global state arrays).
 */
export function findPolygonEdgeNearPoint(
  px: number,
  py: number,
  selectedObjects: SelectableObject[],
  env: EditorEnv,
): { obj: SelectableObject; edgeIndex: number; point: { x: number; y: number } } | null {
  const gs = env.getGlobalState();
  const threshold = 8; // pixels

  const project = (ax: number, ay: number, bx: number, by: number, qx: number, qy: number) => {
    const abx = bx - ax, aby = by - ay;
    const apx = qx - ax, apy = qy - ay;
    const ab2 = abx * abx + aby * aby || 1e-6;
    let t = (apx * abx + apy * aby) / ab2; t = Math.max(0, Math.min(1, t));
    return { x: ax + abx * t, y: ay + aby * t };
  };

  type EdgeHit = { obj: SelectableObject; edgeIndex: number; point: { x: number; y: number }; dist: number; selected: boolean };
  const collect = (arr: any[] | undefined, type: SelectableObject['type'], into: EdgeHit[]) => {
    if (!arr) return;
    for (let idx = 0; idx < arr.length; idx++) {
      const poly: any = arr[idx];
      const pts: number[] = Array.isArray(poly.points) ? poly.points : [];
      const n = Math.floor(pts.length / 2);
      if (n < 2) continue;
      const obj: SelectableObject = { type: type as any, object: poly, index: idx } as any;
      const isSel = selectedObjects.some(o => o.type === obj.type && (o as any).index === (obj as any).index);
      for (let vi = 0; vi < n - 1; vi++) {
        const ax = pts[vi * 2], ay = pts[vi * 2 + 1];
        const bx = pts[(vi + 1) * 2], by = pts[(vi + 1) * 2 + 1];
        const q = project(ax, ay, bx, by, px, py);
        const d = Math.hypot(px - q.x, py - q.y);
        if (d <= threshold) into.push({ obj, edgeIndex: vi, point: q, dist: d, selected: isSel });
      }
      // Closing edge for closed polygons: assume polygon tools close shapes; if needed, also check last->first
      if (n >= 3) {
        const ax = pts[(n - 1) * 2], ay = pts[(n - 1) * 2 + 1];
        const bx = pts[0], by = pts[1];
        const q = project(ax, ay, bx, by, px, py);
        const d = Math.hypot(px - q.x, py - q.y);
        if (d <= threshold) into.push({ obj, edgeIndex: n - 1, point: q, dist: d, selected: isSel });
      }
    }
  };

  const hits: EdgeHit[] = [];
  const selPolys = selectedObjects.filter(o => o.type === 'wallsPoly' || o.type === 'waterPoly' || o.type === 'sandPoly');
  if (selPolys.length) {
    for (const so of selPolys) {
      collect([ (so as any).object ], so.type as any, hits);
    }
  }
  collect(gs.polyWalls as any[], 'wallsPoly', hits);
  collect(gs.watersPoly as any[], 'waterPoly', hits);
  collect(gs.sandsPoly as any[], 'sandPoly', hits);

  if (!hits.length) return null;
  hits.sort((a, b) => (Number(b.selected) - Number(a.selected)) || (a.dist - b.dist));
  const h = hits[0];
  return { obj: h.obj, edgeIndex: h.edgeIndex, point: h.point };
}

/**
 * General object hit-test used by selection and clicking.
 * Hit-test order mirrors the reverse of render order (top-most first):
 * overlay, tee, cup, posts, polyWalls, oneWayWalls, walls, decorations,
 * hills, bridges, sandPoly, sand, waterPoly, water.
 *
 * Extracted from LevelEditorImpl.findObjectAtPoint (lines 4987–5099).
 *
 * @param px           World-space X coordinate to test.
 * @param py           World-space Y coordinate to test.
 * @param _objects     Unused — kept for API symmetry with the other two
 *                     functions; hit-testing uses gs arrays for object lists.
 * @param env          Editor environment (used to obtain global state arrays).
 * @param overlayCtx   Overlay state fields needed for overlay hit-testing.
 */
export function findObjectAtPoint(
  px: number,
  py: number,
  _objects: SelectableObject[],
  env: EditorEnv,
  overlayCtx: OverlayHitContext,
): SelectableObject | null {
  const gs = env.getGlobalState();

  // Overlay (session-only): allow selection/move/resize/rotate via Select Tool when visible and not locked
  if (overlayCtx.visible && overlayCtx.canvas && !overlayCtx.locked) {
    if (_isPointInOverlay(px, py, overlayCtx.canvas, overlayCtx.natural, overlayCtx.transform)) {
      return { type: 'overlay', object: overlayCtx.transform } as any;
    }
  }

  // Tee (drawn last)
  {
    const teeObj: SelectableObject = { type: 'tee', object: { x: gs.ball.x, y: gs.ball.y, r: (gs.ball as any).r || 8 } } as any;
    if (isPointInObject(px, py, teeObj, overlayCtx)) return teeObj;
  }
  // Cup (drawn last)
  {
    const cupObj: SelectableObject = { type: 'cup', object: { x: gs.hole.x, y: gs.hole.y, r: (gs.hole as any).r || 8 } } as any;
    if (isPointInObject(px, py, cupObj, overlayCtx)) return cupObj;
  }
  // Posts
  {
    const arr = (gs.posts as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'post', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Polygon walls (rendered above walls)
  {
    const arr = (gs.polyWalls as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'wallsPoly', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // One-way walls (rendered above walls in canvas)
  {
    const arr = (gs.oneWayWalls as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'oneWayWall', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Walls
  {
    const arr = (gs.walls as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'wall', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Decorations
  {
    const arr = (gs.decorations as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'decoration', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Hills
  {
    const arr = (gs.hills as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'hill', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Bridges
  {
    const arr = (gs.bridges as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'bridge', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Sand polys
  {
    const arr = (gs.sandsPoly as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'sandPoly', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Sand rects
  {
    const arr = (gs.sands as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'sand', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Water polys
  {
    const arr = (gs.watersPoly as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'waterPoly', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  // Water rects
  {
    const arr = (gs.waters as any[]) || [];
    for (let i = arr.length - 1; i >= 0; i--) {
      const obj: SelectableObject = { type: 'water', object: arr[i], index: i } as any;
      if (isPointInObject(px, py, obj, overlayCtx)) return obj;
    }
  }
  return null;
}
