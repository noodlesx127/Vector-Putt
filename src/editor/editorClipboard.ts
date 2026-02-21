/**
 * Editor Clipboard & Transforms — copy, cut, paste, duplicate, convert, chamfer,
 * align, distribute, and translate helpers.
 * Extracted from levelEditor.ts as part of Wave 6 monolith refactor.
 *
 * All functions are pure (accepting state/callbacks as params) so that
 * LevelEditorImpl can delegate without circular imports.
 */

import type { EditorEnv } from './levelEditor';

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

// ---- Clipboard state -------------------------------------------------------

export type ClipboardState = {
  clipboard: SelectableObject[];
  clipboardOffset: { x: number; y: number };
};

// ---- Callback bags ---------------------------------------------------------

export type ClipboardCallbacks = {
  getSelectionBounds: () => { x: number; y: number; w: number; h: number };
  getObjectBounds: (obj: SelectableObject) => { x: number; y: number; w: number; h: number };
  pushUndoSnapshot: (desc: string, clearRedo?: boolean) => void;
  deleteSelectedObjects: () => void;
  syncEditorDataFromGlobals: (env: EditorEnv) => void;
  snapPostPosition: (x: number, y: number, r: number, env: EditorEnv) => { x: number; y: number };
};

// ---- Local helper ----------------------------------------------------------

/**
 * Convert a rect-like object to an array of polygon points (flat x,y pairs).
 * Mirrors the exported rectLikeToPolygonPoints in levelEditor.ts.
 */
function rectLikeToPolygonPoints(rect: { x: number; y: number; w: number; h: number; rot?: number }): number[] {
  const rx = typeof rect.x === 'number' ? rect.x : 0;
  const ry = typeof rect.y === 'number' ? rect.y : 0;
  const rw = typeof rect.w === 'number' ? rect.w : 0;
  const rh = typeof rect.h === 'number' ? rect.h : 0;
  const rot = typeof rect.rot === 'number' ? rect.rot : 0;

  const cx = rx + rw / 2;
  const cy = ry + rh / 2;
  const corners = [
    { x: rx,      y: ry      },
    { x: rx + rw, y: ry      },
    { x: rx + rw, y: ry + rh },
    { x: rx,      y: ry + rh },
  ];

  if (!rot) {
    const pts: number[] = [];
    for (const c of corners) pts.push(c.x, c.y);
    return pts;
  }

  const s = Math.sin(rot);
  const c = Math.cos(rot);
  const pts: number[] = [];
  for (const corner of corners) {
    const dx = corner.x - cx;
    const dy = corner.y - cy;
    pts.push(cx + dx * c - dy * s, cy + dx * s + dy * c);
  }
  return pts;
}

// ---- Clipboard operations --------------------------------------------------

/**
 * Copy the current selection into clipState.clipboard.
 * Mutates clipState in place.
 */
export function copySelectedObjects(
  selectedObjects: SelectableObject[],
  clipState: ClipboardState,
  getSelectionBounds: () => { x: number; y: number; w: number; h: number },
  env: EditorEnv,
): void {
  if (selectedObjects.length === 0) return;

  // Deep copy selected objects
  clipState.clipboard = selectedObjects.map(obj => ({
    ...obj,
    object: JSON.parse(JSON.stringify(obj.object)),
  }));

  // Calculate clipboard offset (center of selection bounds)
  const bounds = getSelectionBounds();
  clipState.clipboardOffset = {
    x: bounds.x + bounds.w / 2,
    y: bounds.y + bounds.h / 2,
  };

  env.showToast(`Copied ${clipState.clipboard.length} object(s)`);
}

/**
 * Cut: push undo snapshot, copy selection, then delete it.
 */
export function cutSelectedObjects(
  selectedObjects: SelectableObject[],
  clipState: ClipboardState,
  callbacks: ClipboardCallbacks,
  env: EditorEnv,
): void {
  if (selectedObjects.length === 0) return;

  callbacks.pushUndoSnapshot(`Cut ${selectedObjects.length} object(s)`);
  copySelectedObjects(selectedObjects, clipState, callbacks.getSelectionBounds, env);
  callbacks.deleteSelectedObjects();
}

/**
 * Paste clipboard objects at (mouseX, mouseY), applying grid-snap and fairway clamping.
 * Returns the new selection array.
 */
export function pasteObjects(
  mouseX: number,
  mouseY: number,
  clipState: ClipboardState,
  showGrid: boolean,
  editorLevelData: any,
  overlayTransform: { x: number; y: number },
  callbacks: ClipboardCallbacks,
  env: EditorEnv,
): SelectableObject[] {
  if (clipState.clipboard.length === 0) return [];

  // L5-01: Preserve redo chain — paste only appends a new undo entry without wiping redo
  callbacks.pushUndoSnapshot(`Paste ${clipState.clipboard.length} object(s)`, false);

  const gs = env.getGlobalState();
  const { x: fairX, y: fairY, w: fairW, h: fairH } = env.fairwayRect();
  const clampX = (x: number) => Math.max(fairX, Math.min(fairX + fairW, x));
  const clampY = (y: number) => Math.max(fairY, Math.min(fairY + fairH, y));
  const snap = (n: number) => {
    try {
      if (showGrid && env.getShowGrid()) {
        const g = env.getGridSize();
        return Math.round(n / g) * g;
      }
    } catch {}
    return n;
  };

  // Calculate paste offset from clipboard center to mouse position
  const pasteOffsetX = snap(clampX(mouseX)) - clipState.clipboardOffset.x;
  const pasteOffsetY = snap(clampY(mouseY)) - clipState.clipboardOffset.y;

  const newSelection: SelectableObject[] = [];

  for (const clipObj of clipState.clipboard) {
    const newObj = JSON.parse(JSON.stringify(clipObj.object));

    // Apply paste offset
    if ('x' in newObj && 'y' in newObj) {
      newObj.x = clampX(newObj.x + pasteOffsetX);
      newObj.y = clampY(newObj.y + pasteOffsetY);
      // Per-type final snap to ensure alignment despite center-based offset
      if (clipObj.type === 'post') {
        const r = (newObj.r ?? 12) as number;
        const snapped = callbacks.snapPostPosition(newObj.x, newObj.y, r, env);
        newObj.x = snapped.x; newObj.y = snapped.y;
      } else if (
        clipObj.type === 'wall' || clipObj.type === 'oneWayWall' ||
        clipObj.type === 'water' || clipObj.type === 'sand' ||
        clipObj.type === 'bridge' || clipObj.type === 'hill' || clipObj.type === 'decoration'
      ) {
        newObj.x = snap(clampX(newObj.x));
        newObj.y = snap(clampY(newObj.y));
      }
    }

    // Handle polygon points
    if (clipObj.type === 'wallsPoly' || clipObj.type === 'waterPoly' || clipObj.type === 'sandPoly') {
      const points: number[] = newObj.points || [];
      for (let i = 0; i < points.length; i += 2) {
        points[i]     = snap(clampX(points[i]     + pasteOffsetX));
        points[i + 1] = snap(clampY(points[i + 1] + pasteOffsetY));
      }
    }

    // Add to appropriate global arrays and create selection object
    if (clipObj.type === 'wall') {
      gs.walls.push(newObj);
      newSelection.push({ type: 'wall', object: newObj, index: gs.walls.length - 1 });
    } else if (clipObj.type === 'post') {
      gs.posts.push(newObj);
      newSelection.push({ type: 'post', object: newObj, index: gs.posts.length - 1 });
    } else if (clipObj.type === 'oneWayWall') {
      if (!Array.isArray(gs.oneWayWalls)) gs.oneWayWalls = [];
      gs.oneWayWalls.push(newObj);
      newSelection.push({ type: 'oneWayWall', object: newObj, index: gs.oneWayWalls.length - 1 } as any);
    } else if (clipObj.type === 'water') {
      gs.waters.push(newObj);
      newSelection.push({ type: 'water', object: newObj, index: gs.waters.length - 1 });
    } else if (clipObj.type === 'sand') {
      gs.sands.push(newObj);
      newSelection.push({ type: 'sand', object: newObj, index: gs.sands.length - 1 });
    } else if (clipObj.type === 'bridge') {
      gs.bridges.push(newObj);
      newSelection.push({ type: 'bridge', object: newObj, index: gs.bridges.length - 1 });
    } else if (clipObj.type === 'hill') {
      gs.hills.push(newObj);
      newSelection.push({ type: 'hill', object: newObj, index: gs.hills.length - 1 });
    } else if (clipObj.type === 'decoration') {
      gs.decorations.push(newObj);
      newSelection.push({ type: 'decoration', object: newObj, index: gs.decorations.length - 1 });
    } else if (clipObj.type === 'wallsPoly') {
      gs.polyWalls.push(newObj);
      newSelection.push({ type: 'wallsPoly', object: newObj, index: gs.polyWalls.length - 1 });
    } else if (clipObj.type === 'waterPoly') {
      gs.watersPoly.push(newObj);
      newSelection.push({ type: 'waterPoly', object: newObj, index: gs.watersPoly.length - 1 });
    } else if (clipObj.type === 'sandPoly') {
      gs.sandsPoly.push(newObj);
      newSelection.push({ type: 'sandPoly', object: newObj, index: gs.sandsPoly.length - 1 });
    }
    // Note: Tee and Cup are unique objects, so we don't paste them
  }

  env.setGlobalState(gs);
  callbacks.syncEditorDataFromGlobals(env);

  env.showToast(`Pasted ${newSelection.length} object(s)`);
  return newSelection;
}

/**
 * Duplicate: copy selection then paste at lastMousePosition.
 * Returns the new selection array.
 */
export function duplicateSelectedObjects(
  selectedObjects: SelectableObject[],
  lastMousePosition: { x: number; y: number },
  clipState: ClipboardState,
  showGrid: boolean,
  editorLevelData: any,
  overlayTransform: { x: number; y: number },
  callbacks: ClipboardCallbacks,
  env: EditorEnv,
): SelectableObject[] {
  if (selectedObjects.length === 0) return selectedObjects;
  copySelectedObjects(selectedObjects, clipState, callbacks.getSelectionBounds, env);
  return pasteObjects(
    lastMousePosition.x, lastMousePosition.y,
    clipState, showGrid, editorLevelData, overlayTransform, callbacks, env,
  );
}

// ---- Transform operations --------------------------------------------------

/**
 * Convert selected rect-like objects (wall/water/sand) into polygon equivalents.
 * Returns the new selection (only changed if conversion happened).
 */
export function convertRectanglesToPolygons(
  selectedObjects: SelectableObject[],
  target: SelectableObject | null | undefined,
  editorLevelData: any,
  callbacks: Pick<ClipboardCallbacks, 'pushUndoSnapshot' | 'syncEditorDataFromGlobals'>,
  env: EditorEnv,
): SelectableObject[] {
  const selectionHasRect = selectedObjects.some(
    o => o && (o.type === 'wall' || o.type === 'water' || o.type === 'sand'),
  );
  const source = selectionHasRect ? selectedObjects : (target ? [target] : selectedObjects);
  const seen = new Set<string>();
  const eligible: Array<SelectableObject & { index: number }> = source.filter(
    (obj): obj is SelectableObject & { index: number } => {
      if (!obj) return false;
      if (obj.type !== 'wall' && obj.type !== 'water' && obj.type !== 'sand') return false;
      if (typeof (obj as any).index !== 'number') return false;
      const key = `${obj.type}:${(obj as any).index}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    },
  );

  if (eligible.length === 0) {
    try {
      if (target && target.type !== 'wall' && target.type !== 'water' && target.type !== 'sand') {
        env.showToast('Only wall, water, or sand rectangles can be converted');
      } else {
        env.showToast('Select a wall, water, or sand rectangle to convert');
      }
    } catch {}
    return selectedObjects;
  }

  const conversions = eligible.map(sel => {
    const rect: any = sel.object;
    const points = rectLikeToPolygonPoints(rect ?? {});
    const targetType: 'wallsPoly' | 'waterPoly' | 'sandPoly' =
      sel.type === 'wall' ? 'wallsPoly' : sel.type === 'water' ? 'waterPoly' : 'sandPoly';
    const removalType: 'wall' | 'water' | 'sand' = sel.type as any;
    return { sel, points, targetType, removalType };
  }).filter(c => c.points.length >= 8);

  if (conversions.length === 0) {
    try { env.showToast('Nothing to convert'); } catch {}
    return selectedObjects;
  }

  callbacks.pushUndoSnapshot(
    `Convert ${conversions.length} rectangle${conversions.length === 1 ? '' : 's'} to polygon${conversions.length === 1 ? '' : 's'}`,
  );

  const gs = env.getGlobalState();
  if (!Array.isArray(gs.walls))     gs.walls     = [];
  if (!Array.isArray(gs.waters))    gs.waters    = [];
  if (!Array.isArray(gs.sands))     gs.sands     = [];
  if (!Array.isArray(gs.polyWalls)) gs.polyWalls = [];
  if (!Array.isArray(gs.watersPoly)) gs.watersPoly = [];
  if (!Array.isArray(gs.sandsPoly)) gs.sandsPoly = [];

  const created: SelectableObject[] = [];
  const editorData = editorLevelData;
  if (editorData) {
    if (!Array.isArray(editorData.wallsPoly)) editorData.wallsPoly = [];
    if (!Array.isArray(editorData.waterPoly)) editorData.waterPoly = [];
    if (!Array.isArray(editorData.sandPoly))  editorData.sandPoly  = [];
    if (!Array.isArray(editorData.walls))     editorData.walls     = [];
    if (!Array.isArray(editorData.water))     editorData.water     = [];
    if (!Array.isArray(editorData.sand))      editorData.sand      = [];
  }
  const removals: Record<'wall' | 'water' | 'sand', number[]> = { wall: [], water: [], sand: [] };

  for (const conv of conversions) {
    if (conv.targetType === 'wallsPoly') {
      const poly = { points: [...conv.points] };
      (gs.polyWalls as any[]).push(poly);
      const idx = (gs.polyWalls as any[]).length - 1;
      created.push({ type: 'wallsPoly', object: (gs.polyWalls as any[])[idx], index: idx } as any);
      if (editorData) editorData.wallsPoly!.push(JSON.parse(JSON.stringify(poly)));
    } else if (conv.targetType === 'waterPoly') {
      const poly = { points: [...conv.points] };
      (gs.watersPoly as any[]).push(poly);
      const idx = (gs.watersPoly as any[]).length - 1;
      created.push({ type: 'waterPoly', object: (gs.watersPoly as any[])[idx], index: idx } as any);
      if (editorData) editorData.waterPoly!.push(JSON.parse(JSON.stringify(poly)));
    } else {
      const poly = { points: [...conv.points] };
      (gs.sandsPoly as any[]).push(poly);
      const idx = (gs.sandsPoly as any[]).length - 1;
      created.push({ type: 'sandPoly', object: (gs.sandsPoly as any[])[idx], index: idx } as any);
      if (editorData) editorData.sandPoly!.push(JSON.parse(JSON.stringify(poly)));
    }
    removals[conv.removalType].push(conv.sel.index);
  }

  for (const key of Object.keys(removals) as Array<'wall' | 'water' | 'sand'>) {
    const indices = removals[key];
    if (!indices.length) continue;
    const arr =
      key === 'wall'  ? (gs.walls  as any[]) :
      key === 'water' ? (gs.waters as any[]) :
                        (gs.sands  as any[]);
    const editorArr = (() => {
      if (!editorData) return null;
      if (key === 'wall')  return editorData.walls  ?? null;
      if (key === 'water') return editorData.water  ?? null;
      return editorData.sand ?? null;
    })();
    indices.sort((a, b) => b - a);
    for (const idx of indices) {
      if (idx >= 0 && idx < arr.length) arr.splice(idx, 1);
      if (editorArr && idx >= 0 && idx < editorArr.length) editorArr.splice(idx, 1);
    }
  }

  env.setGlobalState(gs);
  callbacks.syncEditorDataFromGlobals(env);
  try {
    env.showToast(
      `Converted ${conversions.length} rectangle${conversions.length === 1 ? '' : 's'} to polygon${conversions.length === 1 ? '' : 's'}`,
    );
  } catch {}
  return created;
}

/**
 * Convert selected rect-like objects into beveled octagon polygons.
 * Returns the new selection array (or original selection if nothing done).
 */
export async function chamferBevelSelected(
  selectedObjects: SelectableObject[],
  showGrid: boolean,
  callbacks: Pick<ClipboardCallbacks, 'pushUndoSnapshot' | 'syncEditorDataFromGlobals'>,
  env: EditorEnv,
): Promise<SelectableObject[]> {
  if (selectedObjects.length === 0) { env.showToast('No selection'); return selectedObjects; }

  // Filter eligible rect-like objects
  const eligible = selectedObjects.filter(
    o => (o.type === 'wall' || o.type === 'water' || o.type === 'sand'),
  ) as Array<SelectableObject & { index: number }>;
  if (eligible.length === 0) {
    env.showToast('Select wall/water/sand rectangles to chamfer');
    return selectedObjects;
  }

  // Prompt for bevel amount in pixels
  const defPx = 10;
  let bevelPx = defPx;
  try {
    const s = await env.showPrompt('Bevel amount (pixels):', String(defPx), 'Chamfer/Bevel');
    if (s === null) return selectedObjects;
    const v = Math.max(1, Math.floor(Number(s)));
    if (Number.isFinite(v)) bevelPx = v;
  } catch {}

  callbacks.pushUndoSnapshot(`Chamfer ${eligible.length} rectangle(s)`);

  const gs = env.getGlobalState();
  const createdPolys: SelectableObject[] = [];

  // Helper to rotate a point about center
  const rotP = (x: number, y: number, cx: number, cy: number, rot: number) => {
    if (!rot) return { x, y };
    const s = Math.sin(rot), c = Math.cos(rot);
    const dx = x - cx, dy = y - cy;
    return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
  };

  // Build conversions first
  type Removal = { type: 'wall' | 'water' | 'sand'; index: number };
  const removals: Removal[] = [];

  for (const sel of eligible) {
    const o: any = sel.object as any;
    const rx = o?.x ?? 0, ry = o?.y ?? 0, rw = o?.w ?? 0, rh = o?.h ?? 0;
    if (rw <= 0 || rh <= 0) continue;
    const rot = typeof o?.rot === 'number' ? o.rot : 0;
    const cx = rx + rw / 2, cy = ry + rh / 2;

    const maxBevel = Math.floor(Math.max(1, Math.min(rw, rh) / 2 - 1));
    const b = Math.max(1, Math.min(bevelPx, maxBevel));

    // Axis-aligned octagon points before rotation
    const ptsAx = [
      { x: rx + b,      y: ry          },
      { x: rx + rw - b, y: ry          },
      { x: rx + rw,     y: ry + b      },
      { x: rx + rw,     y: ry + rh - b },
      { x: rx + rw - b, y: ry + rh     },
      { x: rx + b,      y: ry + rh     },
      { x: rx,          y: ry + rh - b },
      { x: rx,          y: ry + b      },
    ];

    // Apply rotation
    const pts = ptsAx.map(p => rotP(p.x, p.y, cx, cy, rot));

    // Optional grid snapping for nicer alignment
    let gridOn = false, g = 20;
    try { gridOn = showGrid && env.getShowGrid(); g = env.getGridSize(); } catch {}
    const snap = (n: number) => gridOn ? Math.round(n / g) * g : Math.round(n);

    const flat: number[] = [];
    for (const p of pts) { flat.push(snap(p.x), snap(p.y)); }

    if (sel.type === 'wall') {
      (gs.polyWalls as any[]).push({ points: flat });
      createdPolys.push({
        type: 'wallsPoly',
        object: (gs.polyWalls as any[])[(gs.polyWalls as any[]).length - 1],
        index: (gs.polyWalls as any[]).length - 1,
      } as any);
      removals.push({ type: 'wall', index: sel.index });
    } else if (sel.type === 'water') {
      (gs.watersPoly as any[]).push({ points: flat });
      createdPolys.push({
        type: 'waterPoly',
        object: (gs.watersPoly as any[])[(gs.watersPoly as any[]).length - 1],
        index: (gs.watersPoly as any[]).length - 1,
      } as any);
      removals.push({ type: 'water', index: sel.index });
    } else if (sel.type === 'sand') {
      (gs.sandsPoly as any[]).push({ points: flat });
      createdPolys.push({
        type: 'sandPoly',
        object: (gs.sandsPoly as any[])[(gs.sandsPoly as any[]).length - 1],
        index: (gs.sandsPoly as any[]).length - 1,
      } as any);
      removals.push({ type: 'sand', index: sel.index });
    }
  }

  // Apply removals (descending indices within each type)
  const byType: Record<string, number[]> = { wall: [], water: [], sand: [] } as any;
  for (const r of removals) byType[r.type].push(r.index);
  for (const key of Object.keys(byType)) {
    const arr = byType[key];
    arr.sort((a: number, b: number) => b - a);
    for (const idx of arr) {
      if (key === 'wall')  { if (idx >= 0 && idx < (gs.walls  as any[]).length) (gs.walls  as any[]).splice(idx, 1); }
      if (key === 'water') { if (idx >= 0 && idx < (gs.waters as any[]).length) (gs.waters as any[]).splice(idx, 1); }
      if (key === 'sand')  { if (idx >= 0 && idx < (gs.sands  as any[]).length) (gs.sands  as any[]).splice(idx, 1); }
    }
  }

  // Select newly created polygons to give feedback
  env.setGlobalState(gs);
  callbacks.syncEditorDataFromGlobals(env);
  env.showToast(`Chamfered ${eligible.length} rectangle(s) into polygons`);
  return createdPolys;
}

/**
 * Align selected objects to edges or centers depending on direction.
 */
export function alignSelectedObjects(
  direction: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'centerH' | 'centerV',
  selectedObjects: SelectableObject[],
  overlayTransform: { x: number; y: number },
  getObjectBounds: (obj: SelectableObject) => { x: number; y: number; w: number; h: number },
  callbacks: Pick<ClipboardCallbacks, 'pushUndoSnapshot' | 'syncEditorDataFromGlobals'>,
  env: EditorEnv,
): void {
  if (selectedObjects.length < 2) return;

  callbacks.pushUndoSnapshot(`Align ${selectedObjects.length} object(s)`);
  const bounds = selectedObjects.map(obj => getObjectBounds(obj));
  let targetValue = 0; let isHorizontal = true;
  switch (direction) {
    case 'ArrowLeft':  targetValue = Math.min(...bounds.map(b => b.x));           isHorizontal = true;  break;
    case 'ArrowRight': targetValue = Math.max(...bounds.map(b => b.x + b.w));     isHorizontal = true;  break;
    case 'ArrowUp':    targetValue = Math.min(...bounds.map(b => b.y));           isHorizontal = false; break;
    case 'ArrowDown':  targetValue = Math.max(...bounds.map(b => b.y + b.h));     isHorizontal = false; break;
    case 'centerH':    targetValue = (Math.min(...bounds.map(b => b.x)) + Math.max(...bounds.map(b => b.x + b.w))) / 2; isHorizontal = true; break;
    case 'centerV':    targetValue = (Math.min(...bounds.map(b => b.y)) + Math.max(...bounds.map(b => b.y + b.h))) / 2; isHorizontal = false; break;
  }
  const gs = env.getGlobalState();
  for (let i = 0; i < selectedObjects.length; i++) {
    const obj = selectedObjects[i];
    const b = bounds[i];
    let dx = 0, dy = 0;
    if (isHorizontal) {
      if (direction === 'ArrowLeft')  dx = targetValue - b.x;
      else if (direction === 'ArrowRight') dx = targetValue - (b.x + b.w);
      else if (direction === 'centerH')    dx = targetValue - (b.x + b.w / 2);
    } else {
      if (direction === 'ArrowUp')    dy = targetValue - b.y;
      else if (direction === 'ArrowDown') dy = targetValue - (b.y + b.h);
      else if (direction === 'centerV')   dy = targetValue - (b.y + b.h / 2);
    }
    translateObject(obj, dx, dy, gs, overlayTransform);
  }
  env.setGlobalState(gs);
  callbacks.syncEditorDataFromGlobals(env);
  env.showToast(`Aligned ${selectedObjects.length} object(s)`);
}

/**
 * Distribute selected objects evenly along H/V axis.
 */
export function distributeSelectedObjects(
  orientation: 'H' | 'V',
  selectedObjects: SelectableObject[],
  overlayTransform: { x: number; y: number },
  getObjectBounds: (obj: SelectableObject) => { x: number; y: number; w: number; h: number },
  callbacks: Pick<ClipboardCallbacks, 'pushUndoSnapshot' | 'syncEditorDataFromGlobals'>,
  env: EditorEnv,
): void {
  if (selectedObjects.length < 3) return;
  callbacks.pushUndoSnapshot(
    `Distribute ${selectedObjects.length} object(s) ${orientation === 'H' ? 'horizontally' : 'vertically'}`,
  );
  const items = selectedObjects.map(obj => ({ obj, b: getObjectBounds(obj) }));
  if (orientation === 'H') items.sort((a, b) => (a.b.x + a.b.w / 2) - (b.b.x + b.b.w / 2));
  else items.sort((a, b) => (a.b.y + a.b.h / 2) - (b.b.y + b.b.h / 2));
  const first = items[0].b; const last = items[items.length - 1].b;
  const span = orientation === 'H' ? (last.x + last.w - first.x) : (last.y + last.h - first.y);
  const totalSize = items.reduce((acc, it) => acc + (orientation === 'H' ? it.b.w : it.b.h), 0);
  const gaps = items.length - 1; const gapSize = (span - totalSize) / gaps;
  const gs = env.getGlobalState();
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1]; const cur = items[i];
    if (orientation === 'H') {
      const target = prev.b.x + prev.b.w + gapSize;
      const dx = target - cur.b.x; translateObject(cur.obj, dx, 0, gs, overlayTransform); cur.b.x += dx;
    } else {
      const target = prev.b.y + prev.b.h + gapSize;
      const dy = target - cur.b.y; translateObject(cur.obj, 0, dy, gs, overlayTransform); cur.b.y += dy;
    }
  }
  env.setGlobalState(gs);
  callbacks.syncEditorDataFromGlobals(env);
}

/**
 * Translate a selectable object by (dx, dy) within the global state.
 * For overlay objects, mutates overlayTransform in-place.
 */
export function translateObject(
  obj: SelectableObject,
  dx: number,
  dy: number,
  gs: any,
  overlayTransform: { x: number; y: number },
): void {
  const t = obj.type as SelectableObject['type'];
  const o: any = obj.object as any;
  if (t === 'overlay') {
    overlayTransform.x += dx;
    overlayTransform.y += dy;
    return;
  }
  if (t === 'wallsPoly' || t === 'waterPoly' || t === 'sandPoly') {
    const pts: number[] = Array.isArray(o.points) ? o.points : [];
    for (let i = 0; i + 1 < pts.length; i += 2) { pts[i] += dx; pts[i + 1] += dy; }
  } else if (t === 'tee') {
    o.x += dx; o.y += dy; gs.ball.x = o.x; gs.ball.y = o.y;
  } else if (t === 'cup') {
    o.x += dx; o.y += dy; gs.hole.x = o.x; gs.hole.y = o.y;
  } else {
    if (typeof o.x === 'number') o.x += dx;
    if (typeof o.y === 'number') o.y += dy;
  }
}
