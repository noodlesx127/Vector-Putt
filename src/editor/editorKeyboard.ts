/**
 * editorKeyboard.ts — Keyboard shortcut handling for the Level Editor.
 *
 * Extracted from levelEditor.ts as part of the monolith-extraction refactor.
 * All functions receive a KeyboardContext that provides read/write access to
 * LevelEditorImpl state via getters/setters, so mutations propagate back
 * to the owning instance.
 */

import type { EditorEnv } from './levelEditor';
import { computePathDebug } from './levelHeuristics';

// ---- Types mirrors from levelEditor.ts (local to this module) ---------------

type OneWayOrientation = 'N' | 'E' | 'S' | 'W';

// ---- Helpers ----------------------------------------------------------------

/** Cycle through the one-way orientation order by `step`. */
export function cycleOneWayOrientation(
  current: OneWayOrientation,
  order: OneWayOrientation[],
  step: number,
): OneWayOrientation {
  const len = order.length;
  const idx = order.indexOf(current);
  const next = (idx + step) % len;
  return order[(next + len) % len];
}

// ---- Context interface ------------------------------------------------------

/**
 * A proxy object that exposes LevelEditorImpl state to the extracted keyboard
 * handlers via getters/setters.  All mutations are immediately reflected on the
 * backing `LevelEditorImpl` instance.
 */
export interface KeyboardContext {
  // --- readable/writable state ---
  showParCandidates: boolean;
  parCandidates: Array<{ candidate: any; color: string }> | null;
  polygonInProgress: { tool: string; points: number[] } | null;
  selectedTool: string;
  measureStart: { x: number; y: number } | null;
  measureEnd: { x: number; y: number } | null;
  pinnedMeasures: Array<{ a: { x: number; y: number }; b: { x: number; y: number } }>;
  isEditorDragging: boolean;
  isSelectionDragging: boolean;
  isDragMoving: boolean;
  isResizing: boolean;
  isGroupResizing: boolean;
  isRotating: boolean;
  isVertexDragging: boolean;
  openEditorMenu: any;
  pendingTeeConfirm: boolean;
  pendingCupConfirm: boolean;
  postRadiusPicker: any;
  hillDirectionPicker: any;
  oneWayDirectionPicker: any;
  suggestedCupCandidates: any;
  showPathPreview: boolean;
  resizeHandleIndex: number | null;
  resizeStartBounds: { x: number; y: number; w: number; h: number } | null;
  resizeStartMouse: { x: number; y: number } | null;
  dragMoveStart: { x: number; y: number } | null;
  dragMoveOffset: { x: number; y: number };
  overlayVisible: boolean;
  overlayCanvas: HTMLCanvasElement | null;
  overlayOpacity: number;
  overlayTransform: { scaleX: number; scaleY: number; rotation: number };
  overlayLocked: boolean;
  selectedObjects: any[];
  currentOneWayOrientation: OneWayOrientation;
  readonly oneWayOrientationOrder: OneWayOrientation[];
  lastMousePosition: { x: number; y: number };
  readonly clipboard: any[];
  editorLevelData: any;
  pathPreview: any;
  showGrid: boolean;
  // --- callbacks into LevelEditorImpl methods ---
  finishPolygon(env: EditorEnv): void;
  pushUndoSnapshot(desc: string): void;
  canRedo(): boolean;
  canUndo(): boolean;
  performRedo(): void;
  performUndo(): void;
  copySelectedObjects(): void;
  cutSelectedObjects(): void;
  pasteObjects(x: number, y: number): void;
  duplicateSelectedObjects(): void;
  nudgeSelectedObjects(dir: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown', bigStep: boolean, env: EditorEnv): void;
  deleteSelectedObjects(): void;
  syncEditorDataFromGlobals(env: EditorEnv): void;
  applyOneWayOrientation(env: EditorEnv, idx: number, ori: OneWayOrientation): void;
}

// ---- Exported keyboard handler functions ------------------------------------

/**
 * Handle a keydown event for the level editor canvas.
 * Mirrors the original `LevelEditorImpl.handleKeyDown` body.
 */
export function handleKeyDown(e: KeyboardEvent, env: EditorEnv, ctx: KeyboardContext): void {
  if (env.isOverlayActive?.()) return;

  const key = e.key;
  const ctrl = e.ctrlKey || e.metaKey;

  // Route selection hotkeys when Suggest Par candidates overlay is visible
  if (ctx.showParCandidates && ctx.parCandidates && ctx.parCandidates.length > 0) {
    // Allow pressing 1..9 to select a route directly
    if (/^[0-9]$/.test(key)) {
      const n = parseInt(key, 10);
      if (n >= 1 && n <= ctx.parCandidates.length) {
        e.preventDefault();
        const idx = n - 1;
        const chosen = ctx.parCandidates[idx].candidate;
        (async () => {
          const ok = await env.showConfirm(`Use Route #${idx + 1} — set Par to ${chosen.par}?`, 'Suggest Par');
          if (ok) {
            ctx.pushUndoSnapshot('Set par');
            ctx.editorLevelData.par = chosen.par;
            env.showToast(`Par set to ${chosen.par}`);
          }
          // Hide overlay either way
          ctx.showParCandidates = false;
          ctx.parCandidates = null;
        })();
        return;
      }
    }
  }

  // Polygon finalize/cancel
  if (key === 'Enter') {
    if (ctx.polygonInProgress) {
      e.preventDefault();
      ctx.finishPolygon(env);
      return;
    }
    // Pin current measurement
    if (ctx.selectedTool === 'measure' && ctx.measureStart && ctx.measureEnd) {
      e.preventDefault();
      ctx.pinnedMeasures.push({ a: { ...ctx.measureStart }, b: { ...ctx.measureEnd } });
      ctx.measureStart = null;
      ctx.measureEnd = null;
      try { env.showToast('Pinned measurement'); } catch {}
      return;
    }
  }

  if (key === 'Escape') {
    e.preventDefault();
    ctx.polygonInProgress = null;
    ctx.measureStart = null;
    ctx.measureEnd = null;
    ctx.isEditorDragging = false;
    ctx.isSelectionDragging = false;
    ctx.isDragMoving = false;
    ctx.isResizing = false;
    ctx.isGroupResizing = false;
    ctx.isRotating = false;
    ctx.isVertexDragging = false;
    ctx.openEditorMenu = null;
    ctx.postRadiusPicker = null;
    ctx.hillDirectionPicker = null;
    ctx.oneWayDirectionPicker = null;
    ctx.suggestedCupCandidates = null;
    ctx.showParCandidates = false;
    ctx.parCandidates = null;
    ctx.showPathPreview = false;
    ctx.resizeHandleIndex = null;
    ctx.resizeStartBounds = null;
    ctx.resizeStartMouse = null;
    ctx.dragMoveStart = null;
    ctx.dragMoveOffset = { x: 0, y: 0 };
    ctx.pendingTeeConfirm = false;
    ctx.pendingCupConfirm = false;
    return;
  }

  // Overlay quick controls (handled before selection so it takes precedence when active)
  if (ctx.overlayVisible && ctx.overlayCanvas) {
    // Opacity adjustments
    if (key === '[') {
      e.preventDefault();
      ctx.overlayOpacity = Math.max(0, Math.min(1, ctx.overlayOpacity - (e.shiftKey ? 0.10 : 0.05)));
      return;
    }
    if (key === ']') {
      e.preventDefault();
      ctx.overlayOpacity = Math.max(0, Math.min(1, ctx.overlayOpacity + (e.shiftKey ? 0.10 : 0.05)));
      return;
    }
    // Quick scale/rotate when overlay is selected and unlocked
    const overlaySelected = (
      ctx.selectedTool === 'select' &&
      ctx.selectedObjects.length === 1 &&
      (ctx.selectedObjects[0] as any).type === 'overlay' &&
      !ctx.overlayLocked
    );
    if (overlaySelected) {
      if (key === '=' || key === '+') {
        e.preventDefault();
        ctx.overlayTransform.scaleX *= 1.02;
        ctx.overlayTransform.scaleY *= 1.02;
        return;
      }
      if (key === '-') {
        e.preventDefault();
        ctx.overlayTransform.scaleX *= 0.98;
        ctx.overlayTransform.scaleY *= 0.98;
        return;
      }
      if (key === ',') {
        e.preventDefault();
        ctx.overlayTransform.rotation -= (e.shiftKey ? Math.PI / 12 : Math.PI / 180);
        return;
      }
      if (key === '.') {
        e.preventDefault();
        ctx.overlayTransform.rotation += (e.shiftKey ? Math.PI / 12 : Math.PI / 180);
        return;
      }
    }
  }

  // One-way wall quick orientation: R to cycle (Shift+R to reverse)
  if (ctx.selectedTool === 'oneWayWall' && key.toLowerCase() === 'r') {
    e.preventDefault();
    const step = e.shiftKey ? -1 : 1;
    const newOri = cycleOneWayOrientation(ctx.currentOneWayOrientation, ctx.oneWayOrientationOrder, step);
    ctx.currentOneWayOrientation = newOri;
    if (ctx.oneWayDirectionPicker && ctx.oneWayDirectionPicker.visible) {
      const idx = ctx.oneWayDirectionPicker.gateIndex;
      ctx.applyOneWayOrientation(env, idx, newOri);
      ctx.oneWayDirectionPicker = null;
    }
    return;
  }

  // Arrow keys: nudge selection (Shift => larger step)
  if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
    if (ctx.selectedObjects.length > 0) {
      e.preventDefault();
      ctx.nudgeSelectedObjects(key as 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown', e.shiftKey, env);
    }
    return;
  }

  if (ctrl) {
    switch (key.toLowerCase()) {
      case 'z':
        e.preventDefault();
        if (e.shiftKey) { if (ctx.canRedo()) ctx.performRedo(); }
        else { if (ctx.canUndo()) ctx.performUndo(); }
        return;
      case 'y':
        e.preventDefault();
        if (ctx.canRedo()) ctx.performRedo();
        return;
      case 'c':
        e.preventDefault();
        if (ctx.selectedObjects.length > 0) ctx.copySelectedObjects();
        return;
      case 'x':
        e.preventDefault();
        if (ctx.selectedObjects.length > 0) ctx.cutSelectedObjects();
        return;
      case 'v':
        e.preventDefault();
        if (ctx.clipboard.length > 0) ctx.pasteObjects(ctx.lastMousePosition.x, ctx.lastMousePosition.y);
        return;
      case 'd':
        e.preventDefault();
        if (ctx.selectedObjects.length > 0) ctx.duplicateSelectedObjects();
        return;
      case 'g':
        e.preventDefault();
        try {
          const newShow = !env.getShowGrid();
          env.setShowGrid?.(newShow);
          ctx.showGrid = newShow;
        } catch {}
        return;
    }
  }

  // Toggle Path Preview overlay (debug): P
  if (key.toLowerCase() === 'p') {
    if (ctx.pathPreview && ctx.pathPreview.found) {
      e.preventDefault();
      ctx.showPathPreview = !ctx.showPathPreview;
      env.showToast(`Path Preview ${ctx.showPathPreview ? 'ON' : 'OFF'}`);
    } else {
      // If no preview yet, compute one quickly with current grid size
      const fair = env.fairwayRect();
      let cellSize = 20;
      try { const g = env.getGridSize(); if (typeof g === 'number' && g > 0) cellSize = Math.max(10, Math.min(40, g)); } catch {}
      ctx.syncEditorDataFromGlobals(env);
      ctx.pathPreview = computePathDebug(ctx.editorLevelData, fair, cellSize);
      ctx.showPathPreview = !!ctx.pathPreview?.found;
      env.showToast(`Path Preview ${ctx.showPathPreview ? 'ON' : 'OFF'} (cell=${cellSize})`);
    }
    return;
  }

  // Delete selection
  if (key === 'Delete' || key === 'Backspace') {
    if (ctx.selectedObjects.length > 0) {
      e.preventDefault();
      ctx.pushUndoSnapshot(`Delete ${ctx.selectedObjects.length} object(s)`);
      ctx.deleteSelectedObjects();
    }
    return;
  }
}

/**
 * Delete currently selected objects from the level.
 * Mirrors the original `LevelEditorImpl.deleteSelectedObjects` body.
 */
export function deleteSelectedObjects(env: EditorEnv, ctx: KeyboardContext): void {
  if (ctx.selectedObjects.length === 0) return;

  const gs = env.getGlobalState();
  let blocked = false;

  // Collect indices to delete per array type
  const del: Record<string, number[]> = {
    wall: [], oneWayWall: [], water: [], sand: [], bridge: [], hill: [], decoration: [], post: [],
    wallsPoly: [], waterPoly: [], sandPoly: [],
  } as any;

  for (const so of ctx.selectedObjects) {
    const t = so.type as string;
    if (t === 'tee' || t === 'cup') { blocked = true; continue; }
    if ('index' in (so as any) && typeof (so as any).index === 'number') {
      del[t]?.push((so as any).index);
    }
  }

  const removeFrom = (arr: any[], indices: number[]) => {
    indices.sort((a, b) => b - a);
    for (const i of indices) { if (i >= 0 && i < arr.length) arr.splice(i, 1); }
  };

  removeFrom(gs.walls as any[], del.wall);
  removeFrom(gs.oneWayWalls as any[], del.oneWayWall ?? []);
  removeFrom(gs.polyWalls as any[], del.wallsPoly);
  removeFrom(gs.waters as any[], del.water);
  removeFrom(gs.watersPoly as any[], del.waterPoly);
  removeFrom(gs.sands as any[], del.sand);
  removeFrom(gs.sandsPoly as any[], del.sandPoly);
  removeFrom(gs.bridges as any[], del.bridge);
  removeFrom(gs.hills as any[], del.hill);
  removeFrom(gs.decorations as any[], del.decoration);
  removeFrom(gs.posts as any[], del.post);

  env.setGlobalState(gs);
  ctx.syncEditorDataFromGlobals(env);
  ctx.selectedObjects = [];
  if (blocked) try { env.showToast('Tee/Cup cannot be deleted'); } catch {}
}

/**
 * Nudge selected objects by arrow keys; bigStep uses grid size.
 * Mirrors the original `LevelEditorImpl.nudgeSelectedObjects` body.
 */
export function nudgeSelectedObjects(
  direction: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown',
  bigStep: boolean,
  env: EditorEnv,
  ctx: KeyboardContext,
): void {
  if (ctx.selectedObjects.length === 0) return;
  const gs = env.getGlobalState();
  const { x: fairX, y: fairY, w: fairW, h: fairH } = env.fairwayRect();
  const clampX = (x: number) => Math.max(fairX, Math.min(fairX + fairW, x));
  const clampY = (y: number) => Math.max(fairY, Math.min(fairY + fairH, y));
  let step = 1;
  try {
    const g = env.getGridSize();
    if (bigStep && typeof g === 'number' && g > 0) step = Math.max(2, Math.min(40, g));
    else if (bigStep) step = 10;
  } catch { if (bigStep) step = 10; }
  let dx = 0, dy = 0;
  if (direction === 'ArrowLeft') dx = -step;
  else if (direction === 'ArrowRight') dx = step;
  else if (direction === 'ArrowUp') dy = -step;
  else if (direction === 'ArrowDown') dy = step;

  for (const so of ctx.selectedObjects) {
    const t = so.type as string;
    const o: any = so.object as any;
    if (t === 'wallsPoly' || t === 'waterPoly' || t === 'sandPoly') {
      const pts: number[] = Array.isArray(o.points) ? o.points : [];
      for (let i = 0; i + 1 < pts.length; i += 2) {
        pts[i] = clampX(pts[i] + dx);
        pts[i + 1] = clampY(pts[i + 1] + dy);
      }
    } else if (t === 'tee') {
      const nx = clampX(o.x + dx), ny = clampY(o.y + dy);
      o.x = nx; o.y = ny; gs.ball.x = nx; gs.ball.y = ny;
    } else if (t === 'cup') {
      const nx = clampX(o.x + dx), ny = clampY(o.y + dy);
      o.x = nx; o.y = ny; gs.hole.x = nx; gs.hole.y = ny;
    } else if (t === 'post') {
      const nx = clampX(o.x + dx), ny = clampY(o.y + dy);
      o.x = nx; o.y = ny;
    } else if (t === 'wall' || t === 'oneWayWall' || t === 'water' || t === 'sand' ||
               t === 'bridge' || t === 'hill' || t === 'decoration') {
      if (typeof o.x === 'number') o.x = clampX(o.x + dx);
      if (typeof o.y === 'number') o.y = clampY(o.y + dy);
    }
  }
  env.setGlobalState(gs);
  ctx.syncEditorDataFromGlobals(env);
}
