/**
 * editorContextMenu.ts
 * --------------------
 * Context menu logic extracted from levelEditor.ts (P3 refactor).
 *
 * Provides four pure/side-effect-free functions that were previously private
 * methods of LevelEditorImpl:
 *   - buildContextMenuItems  — constructs the item list from current editor state
 *   - renderContextMenu      — draws the menu on the canvas and returns updated hotspots
 *   - handleContextMenuAction — dispatches an action; mutations happen via callbacks
 *   - isPointWithinRect      — tiny geometric helper
 *
 * None of these functions import from levelEditor.ts, avoiding circular dependencies.
 */

import type { EditorEnv } from './levelEditor.js';

// ---------------------------------------------------------------------------
// Types re-exported from this module so callers do not need to reach into
// levelEditor.ts for context-menu-specific types.
// ---------------------------------------------------------------------------

export type ContextMenuAction =
  | 'copy'
  | 'cut'
  | 'paste'
  | 'delete'
  | 'duplicate'
  | 'convertToPolygon'
  | 'polygonAddVertex'
  | 'polygonRemoveVertex'
  | 'postRadius'
  | 'hillDirection'
  | 'oneWayDirection'
  | 'toggleGrid'
  | 'toggleAlignmentGuides'
  | 'toggleGuideDetails'
  | 'toggleRulers'
  | 'toggleSlopeArrows'
  | 'toggleToolInfoBar'
  | 'togglePreviewFill'
  | 'togglePreviewDashed';

export type EditorContextMenuItem =
  | { kind: 'item'; action: ContextMenuAction; label: string; enabled?: boolean; checked?: boolean }
  | { kind: 'separator' };

/** A single hit-testable region emitted by renderContextMenu. */
export type ContextMenuHotspot = {
  action: ContextMenuAction;
  x: number;
  y: number;
  w: number;
  h: number;
  enabled: boolean;
};

// ---------------------------------------------------------------------------
// Minimal shape aliases mirrored from levelEditor.ts (kept local to this
// module — they only appear in SelectableObject union members used here).
// ---------------------------------------------------------------------------
type Poly = { points: number[] };
type OneWayOrientation = 'N' | 'E' | 'S' | 'W';
type OneWayWall = { x: number; y: number; w: number; h: number; orientation: OneWayOrientation };
type Slope = { x: number; y: number; w: number; h: number; dir: string; strength?: number; falloff?: number; rot?: number };
type Rect = { x: number; y: number; w: number; h: number; rot?: number };
type Circle = { x: number; y: number; r: number };
type Decoration = { x: number; y: number; w: number; h: number; kind: string };

type SelectableObject =
  | { type: 'tee'; object: { x: number; y: number } }
  | { type: 'cup'; object: { x: number; y: number; r: number } }
  | { type: 'wall'; object: Rect; index: number }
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

type EditorTool =
  | 'select' | 'tee' | 'cup' | 'wall' | 'oneWayWall' | 'wallsPoly' | 'post'
  | 'bridge' | 'water' | 'waterPoly' | 'sand' | 'sandPoly' | 'hill' | 'decoration'
  | 'measure';

// ---------------------------------------------------------------------------
// ContextMenuContext
// ---------------------------------------------------------------------------

/**
 * All state that the context-menu functions read or write, collected in one
 * interface so LevelEditorImpl can assemble it without passing `this`.
 *
 * Read-only fields are plain values; mutable state is exposed through
 * callbacks so this module never directly writes into LevelEditorImpl.
 */
export interface ContextMenuContext {
  // ---- display state (read-only inside the functions) ----
  readonly contextMenuPosition: { x: number; y: number };
  readonly contextMenuItems: EditorContextMenuItem[];
  readonly lastMousePosition: { x: number; y: number };
  readonly selectedObjects: SelectableObject[];
  readonly clipboard: SelectableObject[];
  readonly contextMenuHit: {
    kind: 'object' | 'vertex' | 'edge' | 'empty';
    object?: SelectableObject | null;
    vertexIndex?: number;
    edgeIndex?: number;
    point?: { x: number; y: number };
  };
  readonly selectedTool: EditorTool;
  readonly polygonInProgress: boolean;
  readonly showGrid: boolean;
  readonly showAlignmentGuides: boolean;
  readonly showGuideDetails: boolean;
  readonly showRulers: boolean;
  readonly showSlopeArrows: boolean;
  readonly showToolInfoBar: boolean;
  readonly previewFillOnClose: boolean;
  readonly previewDashedNextSegment: boolean;

  // ---- callbacks for actions that mutate LevelEditorImpl state ----
  onCopy(): void;
  onCut(): void;
  onPaste(mouseX: number, mouseY: number): void;
  onPushUndoSnapshot(description: string): void;
  onDelete(): void;
  onDuplicate(): void;
  onConvertRectanglesToPolygons(env: EditorEnv, target?: SelectableObject | null): void;
  onAddPolygonVertexFromContext(env: EditorEnv): void;
  onRemovePolygonVertexFromContext(env: EditorEnv): void;
  onOpenPostRadiusFromContext(env: EditorEnv): void;
  onOpenHillDirectionFromContext(env: EditorEnv): void;
  onOpenOneWayDirectionFromContext(env: EditorEnv): void;

  // ---- toggle state callbacks (each toggles and notifies) ----
  onToggleGrid(env: EditorEnv): void;
  onToggleAlignmentGuides(env: EditorEnv): void;
  onToggleGuideDetails(env: EditorEnv): void;
  onToggleRulers(env: EditorEnv): void;
  onToggleSlopeArrows(env: EditorEnv): void;
  onToggleToolInfoBar(env: EditorEnv): void;
  onTogglePreviewFill(env: EditorEnv): void;
  onTogglePreviewDashed(env: EditorEnv): void;

  /** Called after any action completes to reset menu visibility + lists. */
  onDismiss(): void;
}

// ---------------------------------------------------------------------------
// Helpers (internal to this module)
// ---------------------------------------------------------------------------

function canRemoveVertex(obj: SelectableObject | null | undefined): boolean {
  if (!obj) return false;
  if (obj.type !== 'wallsPoly' && obj.type !== 'waterPoly' && obj.type !== 'sandPoly') return false;
  const poly: any = obj.object as any;
  if (!poly || !Array.isArray(poly.points)) return false;
  return poly.points.length / 2 > 3;
}

// ---------------------------------------------------------------------------
// Exported functions
// ---------------------------------------------------------------------------

/**
 * Builds the ordered list of context menu items from current editor state.
 * Pure — does not mutate anything.
 */
export function buildContextMenuItems(ctx: ContextMenuContext, env: EditorEnv): EditorContextMenuItem[] {
  const items: EditorContextMenuItem[] = [];
  const hasSelection = ctx.selectedObjects.length > 0;
  const clipboardHasData = ctx.clipboard.length > 0;
  const hit = ctx.contextMenuHit;
  const tool = ctx.selectedTool;
  const polygonHit = (hit.object && (hit.object.type === 'wallsPoly' || hit.object.type === 'waterPoly' || hit.object.type === 'sandPoly')) ? hit.object : undefined;
  const primaryPolySelection = ctx.selectedObjects.find(o => o.type === 'wallsPoly' || o.type === 'waterPoly' || o.type === 'sandPoly');
  const polygonToolActive = tool === 'wallsPoly' || tool === 'waterPoly' || tool === 'sandPoly';
  const polygonInProgress = ctx.polygonInProgress;

  const addItem = (action: ContextMenuAction, label: string, enabled = true, checked = false) => {
    items.push({ kind: 'item', action, label, enabled, checked });
  };
  const addSeparator = () => {
    if (items.length && items[items.length - 1].kind !== 'separator') {
      items.push({ kind: 'separator' });
    }
  };

  addItem('copy', 'Copy', hasSelection);
  addItem('cut', 'Cut', hasSelection);
  addItem('paste', 'Paste', clipboardHasData);
  addItem('delete', 'Delete', hasSelection);
  addItem('duplicate', 'Duplicate', hasSelection);

  const rectSelection = ctx.selectedObjects.filter(o => o.type === 'wall' || o.type === 'oneWayWall' || o.type === 'water' || o.type === 'sand');
  const rectFromHit = hit.kind === 'object' && hit.object && (hit.object.type === 'wall' || hit.object.type === 'oneWayWall' || hit.object.type === 'water' || hit.object.type === 'sand') ? hit.object : null;
  if (rectFromHit || rectSelection.length > 0) {
    addSeparator();
    const count = rectSelection.length > 0 ? rectSelection.length : (rectFromHit ? 1 : 0);
    const label = count <= 1 ? 'Convert to Polygon' : `Convert ${count} Rectangles to Polygons`;
    addItem('convertToPolygon', label, true);
  }

  const showPolygonSection = !!polygonHit || !!primaryPolySelection || hit.kind === 'vertex' || hit.kind === 'edge';
  if (showPolygonSection) {
    addSeparator();
    const canAddVertex = !!polygonHit || !!primaryPolySelection;
    const canRemove = hit.kind === 'vertex' && canRemoveVertex(hit.object as any);
    addItem('polygonAddVertex', 'Add Vertex Here', canAddVertex);
    addItem('polygonRemoveVertex', 'Remove Vertex', canRemove);
  }

  if (hit.kind === 'object' && hit.object && hit.object.type === 'post') {
    addSeparator();
    addItem('postRadius', 'Adjust Post Radius…', true);
  }

  if (hit.kind === 'object' && hit.object && hit.object.type === 'hill') {
    addSeparator();
    addItem('hillDirection', 'Adjust Hill Direction…', true);
  }

  if (hit.kind === 'object' && hit.object && hit.object.type === 'oneWayWall') {
    addSeparator();
    addItem('oneWayDirection', 'Adjust Gate Direction…', true);
  }

  addSeparator();
  addItem('toggleGrid', `Grid ${ctx.showGrid ? 'On' : 'Off'}`, true, ctx.showGrid);
  addItem('toggleAlignmentGuides', `Alignment Guides ${ctx.showAlignmentGuides ? 'On' : 'Off'}`, true, ctx.showAlignmentGuides);
  addItem('toggleGuideDetails', `Guide Details ${ctx.showGuideDetails ? 'On' : 'Off'}`, ctx.showAlignmentGuides, ctx.showGuideDetails);
  addItem('toggleRulers', `Rulers ${ctx.showRulers ? 'On' : 'Off'}`, true, ctx.showRulers);
  addItem('toggleSlopeArrows', `Slope Arrows ${ctx.showSlopeArrows ? 'On' : 'Off'}`, true, ctx.showSlopeArrows);
  addItem('toggleToolInfoBar', `Tool Info Bar ${ctx.showToolInfoBar ? 'On' : 'Off'}`, true, ctx.showToolInfoBar);
  addItem('togglePreviewFill', `Preview Fill On Close ${ctx.previewFillOnClose ? 'On' : 'Off'}`, true, ctx.previewFillOnClose);
  addItem(
    'togglePreviewDashed',
    `Dashed Next Segment ${ctx.previewDashedNextSegment ? 'On' : 'Off'}`,
    polygonToolActive || polygonInProgress || !!primaryPolySelection,
    ctx.previewDashedNextSegment
  );

  if (items.length && items[0].kind === 'separator') items.shift();
  return items;
}

/**
 * Draws the context menu on the canvas.
 * Returns the updated hotspot list so the caller can store it.
 * (renderContextMenu previously mutated this.contextMenuHotspots directly.)
 */
export function renderContextMenu(
  canvas2d: CanvasRenderingContext2D,
  ctx: ContextMenuContext,
): ContextMenuHotspot[] {
  const menuX = ctx.contextMenuPosition.x;
  const menuY = ctx.contextMenuPosition.y;
  const paddingX = 14;
  const itemHeight = 22;
  const separatorHeight = 8;
  const maxLabelWidth = ctx.contextMenuItems.reduce((w, item) => {
    if (item.kind === 'item') {
      canvas2d.font = '14px system-ui, sans-serif';
      const width = canvas2d.measureText(item.label).width;
      return Math.max(w, width);
    }
    return w;
  }, 0);
  const menuWidth = Math.max(180, maxLabelWidth + paddingX * 2);
  let menuHeight = 0;
  for (const item of ctx.contextMenuItems) {
    menuHeight += item.kind === 'separator' ? separatorHeight : itemHeight;
  }

  canvas2d.save();
  const bgX = Math.min(menuX, canvas2d.canvas.width - menuWidth - 4);
  const bgY = Math.min(menuY, canvas2d.canvas.height - menuHeight - 4);
  canvas2d.fillStyle = 'rgba(0,0,0,0.85)';
  canvas2d.fillRect(bgX, bgY, menuWidth, menuHeight);
  canvas2d.strokeStyle = '#cfd2cf';
  canvas2d.lineWidth = 1.5;
  canvas2d.strokeRect(bgX + 0.5, bgY + 0.5, menuWidth - 1, menuHeight - 1);

  const hotspots: ContextMenuHotspot[] = [];
  let cy = bgY;
  for (const item of ctx.contextMenuItems) {
    if (item.kind === 'separator') {
      cy += separatorHeight;
      canvas2d.strokeStyle = 'rgba(255,255,255,0.15)';
      canvas2d.beginPath();
      canvas2d.moveTo(bgX + paddingX * 0.5, cy - separatorHeight / 2);
      canvas2d.lineTo(bgX + menuWidth - paddingX * 0.5, cy - separatorHeight / 2);
      canvas2d.stroke();
      continue;
    }
    const enabled = item.enabled !== false;
    const hover = enabled && isPointWithinRect(ctx.lastMousePosition.x, ctx.lastMousePosition.y, bgX, cy, menuWidth, itemHeight);
    canvas2d.fillStyle = hover ? 'rgba(100,150,200,0.35)' : 'rgba(255,255,255,0.03)';
    canvas2d.fillRect(bgX + 1, cy, menuWidth - 2, itemHeight);
    canvas2d.font = '14px system-ui, sans-serif';
    canvas2d.textAlign = 'left';
    canvas2d.textBaseline = 'middle';
    canvas2d.fillStyle = enabled ? '#ffffff' : 'rgba(255,255,255,0.45)';
    canvas2d.fillText(item.label, bgX + paddingX, cy + itemHeight / 2);
    if (item.checked) {
      canvas2d.fillStyle = enabled ? '#64b5f6' : 'rgba(100,150,200,0.4)';
      canvas2d.beginPath();
      canvas2d.arc(bgX + paddingX - 8, cy + itemHeight / 2, 4, 0, Math.PI * 2);
      canvas2d.fill();
    }
    hotspots.push({ action: item.action, x: bgX, y: cy, w: menuWidth, h: itemHeight, enabled });
    cy += itemHeight;
  }
  canvas2d.restore();

  return hotspots;
}

/**
 * Dispatches a context menu action.
 * All mutations happen through callbacks on `ctx` — this function is
 * side-effect-free with respect to LevelEditorImpl internals.
 */
export function handleContextMenuAction(
  action: ContextMenuAction,
  ctx: ContextMenuContext,
  env: EditorEnv,
): void {
  switch (action) {
    case 'copy':
      if (ctx.selectedObjects.length > 0) ctx.onCopy();
      break;
    case 'cut':
      if (ctx.selectedObjects.length > 0) ctx.onCut();
      break;
    case 'paste':
      if (ctx.clipboard.length > 0) ctx.onPaste(ctx.lastMousePosition.x, ctx.lastMousePosition.y);
      break;
    case 'delete':
      if (ctx.selectedObjects.length > 0) {
        ctx.onPushUndoSnapshot(`Delete ${ctx.selectedObjects.length} object(s)`);
        ctx.onDelete();
      }
      break;
    case 'duplicate':
      if (ctx.selectedObjects.length > 0) ctx.onDuplicate();
      break;
    case 'convertToPolygon': {
      const hit = ctx.contextMenuHit;
      const target = (hit.kind === 'object' && hit.object &&
        (hit.object.type === 'wall' || hit.object.type === 'oneWayWall' || hit.object.type === 'water' || hit.object.type === 'sand'))
        ? hit.object
        : null;
      ctx.onConvertRectanglesToPolygons(env, target);
      break;
    }
    case 'polygonAddVertex':
      ctx.onAddPolygonVertexFromContext(env);
      break;
    case 'polygonRemoveVertex':
      ctx.onRemovePolygonVertexFromContext(env);
      break;
    case 'postRadius':
      ctx.onOpenPostRadiusFromContext(env);
      break;
    case 'hillDirection':
      ctx.onOpenHillDirectionFromContext(env);
      break;
    case 'oneWayDirection':
      ctx.onOpenOneWayDirectionFromContext(env);
      break;
    case 'toggleGrid':
      ctx.onToggleGrid(env);
      break;
    case 'toggleAlignmentGuides':
      ctx.onToggleAlignmentGuides(env);
      break;
    case 'toggleGuideDetails':
      ctx.onToggleGuideDetails(env);
      break;
    case 'toggleRulers':
      ctx.onToggleRulers(env);
      break;
    case 'toggleSlopeArrows':
      ctx.onToggleSlopeArrows(env);
      break;
    case 'toggleToolInfoBar':
      ctx.onToggleToolInfoBar(env);
      break;
    case 'togglePreviewFill':
      ctx.onTogglePreviewFill(env);
      break;
    case 'togglePreviewDashed':
      ctx.onTogglePreviewDashed(env);
      break;
    default: {
      const _exhaustive: never = action;
      throw new Error(`Unhandled case: ${String(_exhaustive)}`);
    }
  }
  ctx.onDismiss();
}

/**
 * Returns true when the point (px, py) falls within the rectangle defined by
 * (x, y, w, h) using inclusive bounds.
 */
export function isPointWithinRect(
  px: number,
  py: number,
  x: number,
  y: number,
  w: number,
  h: number,
): boolean {
  return px >= x && px <= x + w && py >= y && py <= y + h;
}
