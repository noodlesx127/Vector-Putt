/**
 * editorToolInfoBar.ts — Bottom tool information bar renderer.
 *
 * Pure rendering function extracted from LevelEditorImpl (levelEditor.ts) as
 * part of the Phase 2 modular refactor (task P4).  The private method
 * `renderToolInfoBar` was previously inlined in the editor class; it is now a
 * standalone export so it can be tested and reasoned about in isolation.
 *
 * Design decisions
 * ----------------
 * • All display-only state that the original method read from `this.*` is
 *   collected into the `ToolInfoBarContext` interface and passed explicitly.
 * • Method calls that were delegated to `LevelEditorImpl` helpers
 *   (computePolygonSnap, getSelectionBounds) are surfaced as typed function
 *   fields in `ToolInfoBarContext` so the caller can bind them.
 * • `env` (EditorEnv) is kept as a separate parameter because it is a
 *   first-class collaborator that provides canvas dimensions and grid helpers.
 * • Zero behaviour changes — this is a pure refactor extraction.
 */

import type { EditorTool, EditorEnv } from './levelEditor';
import type { CandidatePath } from './levelHeuristics';

// ---- Local type mirrors (same definitions as levelEditor.ts) ----------------

type OneWayOrientation = 'N' | 'E' | 'S' | 'W';

type Rect = { x: number; y: number; w: number; h: number; rot?: number };
type Circle = { x: number; y: number; r: number };
type Poly = { points: number[] };
type Decoration = { x: number; y: number; w: number; h: number; kind: string };
type Wall = Rect;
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

// ---- Helper (module-local) --------------------------------------------------

function describeOneWayOrientation(orientation: OneWayOrientation): string {
  switch (orientation) {
    case 'N': return 'Blocks southbound (arrow ↑)';
    case 'E': return 'Blocks westbound (arrow →)';
    case 'S': return 'Blocks northbound (arrow ↓)';
    case 'W':
    default: return 'Blocks eastbound (arrow ←)';
  }
}

// ---- Public interface -------------------------------------------------------

/**
 * All display-only state that `renderToolInfoBar` reads from the editor class.
 * Fields mirror the private members of `LevelEditorImpl` with identical names
 * so the delegator in `levelEditor.ts` can pass them with minimal boilerplate.
 */
export interface ToolInfoBarContext {
  /** Currently active editor tool. */
  selectedTool: EditorTool;
  /** Name of the selected decoration stamp. */
  selectedDecoration: string;
  /** Whether the Suggest-Par candidates overlay is currently shown. */
  showParCandidates: boolean;
  /** Suggest-Par route candidates with their display colours. */
  parCandidates: Array<{ candidate: CandidatePath; color: string }> | null;
  /** Polygon currently being drawn (null when no polygon tool is active). */
  polygonInProgress: { tool: EditorTool; points: number[] } | null;
  /** Most recent mouse position in world coordinates. */
  lastMousePosition: { x: number; y: number };
  /** Most recently observed keyboard modifier state. */
  lastModifiers: { shift: boolean; ctrl: boolean; alt: boolean };
  /** Measure-tool anchor point (null if not set). */
  measureStart: { x: number; y: number } | null;
  /** Measure-tool end point (null if not dragged yet). */
  measureEnd: { x: number; y: number } | null;
  /** Currently selected objects. */
  selectedObjects: SelectableObject[];
  /** Whether object-snap-to-grid is enabled. */
  objectSnapToGrid: boolean;
  /** Whether the grid is visible. */
  showGrid: boolean;
  /** Grid cell size in pixels. */
  gridSize: number;
  /** Whether alignment guides are shown. */
  showAlignmentGuides: boolean;
  /** Whether a rectangle-drag placement is in progress. */
  isEditorDragging: boolean;
  /** Which tool started the current drag (null when not dragging). */
  editorDragTool: EditorTool | null;
  /** Drag start position in world coordinates. */
  editorDragStart: { x: number; y: number } | null;
  /** Current drag position in world coordinates. */
  editorDragCurrent: { x: number; y: number } | null;
  /** Current one-way wall placement orientation. */
  currentOneWayOrientation: OneWayOrientation;
  /** Hill direction picker popup state (null when hidden). */
  hillDirectionPicker: { x: number; y: number; visible: boolean; selectedDir: string } | null;
  /** One-way wall direction picker popup state (null when hidden). */
  oneWayDirectionPicker: { x: number; y: number; visible: boolean; selectedDir: OneWayOrientation; gateIndex: number } | null;
  /**
   * Delegate to compute a polygon snap result.
   * Matches the signature of `LevelEditorImpl.computePolygonSnap`.
   */
  computePolygonSnap: (
    prev: { x: number; y: number } | null,
    desired: { x: number; y: number },
    tool: EditorTool,
    modifiers: { ctrl: boolean; shift: boolean },
    env: EditorEnv,
  ) => { x: number; y: number; guide?: { kind: 'vertex' | 'edge'; x: number; y: number; x1?: number; y1?: number; x2?: number; y2?: number } };
  /**
   * Delegate to compute the bounding box of the current selection.
   * Matches the signature of `LevelEditorImpl.getSelectionBounds`.
   */
  getSelectionBounds: () => { x: number; y: number; w: number; h: number };
  /**
   * Reference to the live EditorEnv (used for `getGlobalState` when counting
   * one-way wall gates).  May be null before the editor is initialised.
   */
  editorEnv: EditorEnv | null;
}

// ---- Exported render function -----------------------------------------------

/**
 * Renders the bottom information toolbar that shows tool hints and live
 * metrics for the active editor tool.
 *
 * @param ctx     Canvas 2D rendering context.
 * @param context Display-only state bundle from the editor class.
 * @param env     Live editor environment (canvas size, grid helpers, etc.).
 */
export function renderToolInfoBar(
  ctx: CanvasRenderingContext2D,
  context: ToolInfoBarContext,
  env: EditorEnv,
): void {
  const { width: WIDTH, height: HEIGHT } = env;
  const barH = 36;
  const x = 0, y = HEIGHT - barH;
  const pad = 10;
  ctx.save();
  // Background and border per UI_Design.md
  ctx.fillStyle = 'rgba(0,0,0,0.85)';
  ctx.fillRect(x, y, WIDTH, barH);
  ctx.strokeStyle = '#cfd2cf';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 0.5, y + 0.5, WIDTH - 1, barH - 1);

  ctx.fillStyle = '#ffffff';
  ctx.font = '12px system-ui, sans-serif';
  ctx.textBaseline = 'middle';

  const titleize = (s: string) => s.replace(/([A-Z])/g, ' $1').replace(/^./, c => c.toUpperCase()).trim();
  const toolLabel = titleize(context.selectedTool);
  const showingParOverlay = !!(context.showParCandidates && context.parCandidates && context.parCandidates.length > 0);

  let leftText = '';
  let rightText = '';

  const fitText = (text: string, maxW: number) => {
    if (maxW <= 0) return '';
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    const ell = '…';
    while (t.length > 0 && ctx.measureText(t + ell).width > maxW) {
      t = t.slice(0, -1);
    }
    return t + ell;
  };

  const gridOn = (() => { try { return context.objectSnapToGrid && context.showGrid && env.getShowGrid(); } catch { return false; } })();
  const guidesOn = context.showAlignmentGuides;

  // Populate content by tool
  const polyTools: EditorTool[] = ['wallsPoly', 'waterPoly', 'sandPoly'];
  if (showingParOverlay) {
    const total = context.parCandidates!.length;
    const best = context.parCandidates![0]?.candidate;
    const bestPar = best ? `Par ${best.par} (${best.strokes.toFixed(1)} strokes)` : '';
    let extras: string[] = [];
    if (best && best.autoAssistSegments >= 2) extras.push('auto-assist lanes');
    if (best && best.downhillMomentum - best.uphillResistance > 1) extras.push('hill boost');
    const extrasText = extras.length > 0 ? ` • ${extras.join(', ')}` : '';
    leftText = `Suggest Par — ${total} routes • ${bestPar}${extrasText}`;
    const k = Math.min(9, total);
    rightText = `Click or press 1..${k} to choose • Esc: Dismiss`;
  } else if (polyTools.includes(context.selectedTool)) {
    const pts = context.polygonInProgress?.points || [];
    let metrics = '';
    if (pts.length >= 2) {
      const lastX = pts[pts.length - 2];
      const lastY = pts[pts.length - 1];
      const desired = { x: context.lastMousePosition.x, y: context.lastMousePosition.y };
      const res = context.computePolygonSnap({ x: lastX, y: lastY }, desired, context.selectedTool, { ctrl: context.lastModifiers.ctrl, shift: context.lastModifiers.shift }, env);
      const dx = res.x - lastX, dy = res.y - lastY;
      const len = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx) * 180 / Math.PI;
      const n = Math.floor(pts.length / 2);
      metrics = `L=${len.toFixed(1)} px  θ=${ang.toFixed(1)}°  •  Vertices: ${n}`;
    }
    leftText = `${toolLabel}${metrics ? ' — ' + metrics : ''}`;
    rightText = `Enter: Close  •  Esc: Cancel  •  Backspace: Undo  •  Shift: Angle Snap  •  Ctrl: Grid-only  •  Alt: Disable Guides  •  Alt+Click Vertex: Remove  •  Double‑click Edge: Insert  •  Toggle Join Bevel  •  Snap: Grid ${gridOn ? 'On' : 'Off'}, Guides ${guidesOn ? 'On' : 'Off'}`;
  } else if (context.selectedTool === 'measure') {
    if (context.measureStart && context.measureEnd) {
      const a = context.measureStart, b = context.measureEnd;
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx) * 180 / Math.PI;
      leftText = `${toolLabel} — L=${len.toFixed(1)} px  θ=${ang.toFixed(1)}°  Δ=(${dx.toFixed(1)}, ${dy.toFixed(1)})`;
    } else {
      leftText = `${toolLabel} — Click to start, move to measure`;
    }
    rightText = `Enter: Pin  •  Esc: Cancel  •  Right-click: Clear  •  Double‑click: Clear Pinned`;
  } else if (context.selectedTool === 'select') {
    const n = context.selectedObjects.length;
    if (n > 0) {
      const b = context.getSelectionBounds();
      leftText = `${toolLabel} — ${n} selected  •  ${b.w}×${b.h}`;
    } else {
      leftText = `${toolLabel} — Click or drag to select (Contain; Alt=Intersect)`;
    }
    const hasPolySel = context.selectedObjects.some(o => o.type === 'wallsPoly' || o.type === 'waterPoly' || o.type === 'sandPoly');
    const overlaySel = (context.selectedObjects.length === 1 && (context.selectedObjects[0] as any).type === 'overlay');
    const postSel = (context.selectedObjects.length === 1 && (context.selectedObjects[0] as any).type === 'post');
    const oneWaySel = context.selectedObjects.some(o => o.type === 'oneWayWall');
    const hints: string[] = [
      'Arrows: Nudge',
      'Shift: Axis Lock',
      'Ctrl: Grid-only',
      'Alt: Disable Guides'
    ];
    if (hasPolySel) {
      hints.push('Alt+Click Vertex: Remove', 'Double‑click Edge: Insert Vertex');
    } else if (overlaySel) {
      hints.push('=/−: Scale', ',/.: Rotate');
    } else if (postSel) {
      hints.push('Double‑click: Change Radius');
    } else if (oneWaySel) {
      hints.push('R: Cycle Gate Direction', 'Shift+R: Reverse Gate Direction');
    }
    rightText = hints.join('  •  ');
  } else if (context.selectedTool === 'post') {
    // Preview post center at snapped mouse with default radius until placed
    const gOn = (() => { try { return context.objectSnapToGrid && context.showGrid && env.getShowGrid(); } catch { return false; } })();
    const g = (() => { try { return env.getGridSize(); } catch { return context.gridSize; } })();
    const defR = 12;
    let px = context.lastMousePosition.x, py = context.lastMousePosition.y;
    if (gOn) { px = Math.round(px / g) * g; py = Math.round(py / g) * g; }
    leftText = `${toolLabel} — Center=(${Math.round(px)}, ${Math.round(py)})  •  r=${defR}`;
    rightText = `Click: Place  •  Double‑click Post (Select): Change Radius  •  Ctrl: Grid‑only  •  Alt: Disable Guides`;
  } else if (context.selectedTool === 'tee' || context.selectedTool === 'cup') {
    const gOn = (() => { try { return context.objectSnapToGrid && context.showGrid && env.getShowGrid(); } catch { return false; } })();
    const g = (() => { try { return env.getGridSize(); } catch { return context.gridSize; } })();
    let px = context.lastMousePosition.x, py = context.lastMousePosition.y;
    if (gOn) { px = Math.round(px / g) * g; py = Math.round(py / g) * g; }
    const radius = context.selectedTool === 'tee' ? 8 : 12;
    leftText = `${toolLabel} — Center=(${Math.round(px)}, ${Math.round(py)})  •  r=${radius}`;
    rightText = `Click: Place  •  Ctrl: Grid-only  •  Alt: Disable Guides`;
  } else if (context.selectedTool === 'wall' || context.selectedTool === 'oneWayWall' || context.selectedTool === 'water' || context.selectedTool === 'sand' || context.selectedTool === 'bridge' || context.selectedTool === 'hill') {
    // Rectangle drag tools
    if (context.isEditorDragging && context.editorDragTool === context.selectedTool && context.editorDragStart && context.editorDragCurrent) {
      const w = Math.abs(context.editorDragCurrent.x - context.editorDragStart.x);
      const h = Math.abs(context.editorDragCurrent.y - context.editorDragStart.y);
      leftText = `${toolLabel} — ${Math.round(w)}×${Math.round(h)}`;
    } else {
      leftText = `${toolLabel} — Click-drag to place`;
      if (context.selectedTool === 'oneWayWall') {
        const desc = describeOneWayOrientation(context.currentOneWayOrientation);
        leftText += `  •  ${desc}`;
        try {
          const gsAny = context.editorEnv?.getGlobalState?.() as any;
          const count = Array.isArray(gsAny?.oneWayWalls) ? gsAny.oneWayWalls.length : 0;
          leftText += `  •  Gates: ${count}`;
        } catch {}
      }
    }
    if (context.selectedTool === 'hill' && context.hillDirectionPicker && context.hillDirectionPicker.visible) {
      leftText += '  •  Pick Direction…';
    }
    if (context.selectedTool === 'oneWayWall' && context.oneWayDirectionPicker && context.oneWayDirectionPicker.visible) {
      leftText += '  •  Pick Direction…';
    }
    if (context.selectedTool === 'oneWayWall') {
      rightText = `Shift: Axis Lock  •  Ctrl: Grid-only  •  Alt: Disable Guides  •  R: Cycle Direction  •  Shift+R: Reverse`;
    } else {
      rightText = `Shift: Axis Lock  •  Ctrl: Grid-only  •  Alt: Disable Guides`;
    }
  } else if (context.selectedTool === 'decoration') {
    leftText = `${toolLabel} — 32×32  •  ${context.selectedDecoration}`;
    rightText = `Click: Place  •  Ctrl: Grid-only`;
  } else {
    leftText = `${toolLabel}`;
    rightText = `Ctrl: Grid-only  •  Alt: Disable Guides  •  Snap: Grid ${gridOn ? 'On' : 'Off'}`;
  }

  // If Suggest Par routes overlay is visible, surface a picking hint on the right side
  if (context.showParCandidates && context.parCandidates && context.parCandidates.length > 0) {
    const k = Math.min(9, context.parCandidates.length);
    const hint = `Pick Route: Click or press 1..${k}  •  Esc: Dismiss`;
    // Prepend or append based on available space; we will elide later anyway
    rightText = rightText ? `${hint}  •  ${rightText}` : hint;
  }

  // Layout left and right with elision to avoid overlap
  const gap = 12;
  const maxLeft = Math.max(0, WIDTH - 2 * pad - gap - Math.ceil(ctx.measureText(rightText).width));
  const leftFitted = fitText(leftText, maxLeft);
  const rightFitted = fitText(rightText, Math.max(0, WIDTH - 2 * pad - gap - Math.ceil(ctx.measureText(leftFitted).width)));

  ctx.textAlign = 'left';
  ctx.fillText(leftFitted, x + pad, y + barH / 2);
  ctx.textAlign = 'right';
  ctx.fillText(rightFitted, x + WIDTH - pad, y + barH / 2);

  // Route color legend (when Suggest Par candidates overlay is visible)
  if (showingParOverlay && context.parCandidates) {
    const items = Math.min(5, context.parCandidates.length);
    // Measure legend total width (swatch + label per item + gaps)
    const labelFor = (i: number) => `#${i + 1}`;
    const sw = 12; // swatch size
    const gapItem = 10;
    const gapSwText = 6;
    let legendW = 0;
    for (let i = 0; i < items; i++) {
      legendW += sw + gapSwText + Math.ceil(ctx.measureText(labelFor(i)).width);
      if (i + 1 < items) legendW += gapItem;
    }
    // Compute available center span between left and right texts
    const leftW = Math.ceil(ctx.measureText(leftFitted).width);
    const rightW = Math.ceil(ctx.measureText(rightFitted).width);
    const gap = 12;
    const centerSpan = Math.max(0, WIDTH - 2 * pad - leftW - rightW - 2 * gap);
    // If space is tight, fall back to compact labels without text (swatches only)
    const useSwatchesOnly = legendW > centerSpan && centerSpan >= (items * (sw + gapItem) - gapItem);
    if (useSwatchesOnly) {
      legendW = items * (sw + gapItem) - gapItem;
    }
    const startX = x + pad + leftW + gap + Math.max(0, (centerSpan - legendW) / 2);
    const cy = y + barH / 2;
    // Draw legend centered between left and right text
    let lx = startX;
    ctx.textAlign = 'left';
    for (let i = 0; i < items; i++) {
      const { color } = context.parCandidates![i];
      // swatch (rounded rect)
      ctx.fillStyle = color;
      const r = 2;
      const sx = lx, sy = cy - sw / 2;
      ctx.beginPath();
      ctx.moveTo(sx + r, sy);
      ctx.lineTo(sx + sw - r, sy);
      ctx.quadraticCurveTo(sx + sw, sy, sx + sw, sy + r);
      ctx.lineTo(sx + sw, sy + sw - r);
      ctx.quadraticCurveTo(sx + sw, sy + sw, sx + sw - r, sy + sw);
      ctx.lineTo(sx + r, sy + sw);
      ctx.quadraticCurveTo(sx, sy + sw, sx, sy + sw - r);
      ctx.lineTo(sx, sy + r);
      ctx.quadraticCurveTo(sx, sy, sx + r, sy);
      ctx.fill();
      lx += sw + (useSwatchesOnly ? gapItem : gapSwText);
      if (!useSwatchesOnly) {
        ctx.fillStyle = '#ffffff';
        const label = labelFor(i);
        ctx.fillText(label, lx, cy);
        lx += Math.ceil(ctx.measureText(label).width) + gapItem;
      }
    }
  }
  ctx.restore();
}
