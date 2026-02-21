# Monolith Extraction Plan — Phase 2

> **Phase 1 status:** 12 modules extracted (M1–M7 from main.ts, E1–E5 from levelEditor.ts). Tests: 196/196. Build: clean.

**Goal:** Close the remaining gap to reach the original line-count targets:

| File | Original | Current | Target | Status |
|---|---|---|---|---|
| `src/main.ts` | 8,654 | 6,752 | ≤ 7,700 | ✅ **TARGET MET** |
| `src/editor/levelEditor.ts` | 6,416 | 5,686 | ≤ 5,700 | ✅ **TARGET MET** |

**Architecture:** Same as Phase 1 — pure refactor, no behavioral changes, ES modules, strict TypeScript.

**Safety Protocol:** After every extraction → `npm run test` → `npm run build` → commit.

---

## Extraction Modules — Summary

### From `src/main.ts` (2 modules, ~1,600 lines)

| # | Module | New File | Est. Lines | Key Contents |
|---|---|---|---|---|
| P1 | Physics Engine | `src/PhysicsEngine.ts` | ~380 | circleRectResolve, pointInRect, pointInPolygon, circleCircleResolve, circleSegmentResolve, update() |
| P2 | Render Overlays | Extend `src/OverlayManager.ts` | ~1,615 | renderGlobalOverlays() at L6535–8150 |

### From `src/editor/levelEditor.ts` (3 modules, ~750 lines)

| # | Module | New File | Est. Lines | Key Contents |
|---|---|---|---|---|
| P3 | Editor Context Menu | `src/editor/editorContextMenu.ts` | ~370 | buildContextMenuItems, renderContextMenu, handleContextMenuAction, isPointWithinRect (L6044–6412) |
| P4 | Editor Tool Info Bar | `src/editor/editorToolInfoBar.ts` | ~236 | renderToolInfoBar (L2887–3122) |
| P5 | Editor Hit Testing | `src/editor/editorHitTest.ts` | ~172 | findPolygonEdgeNearPoint, findObjectAtPoint, findPolygonVertexAtPoint (L4880–5099) |

---

## Detailed Extraction Specifications

---

### P1: Physics Engine (`src/PhysicsEngine.ts`)

**Estimated lines to extract:** ~380
**Source lines in main.ts:** 3,583–3,979 (physics helpers) + 3,666–4,266 (update function)

> Note: `update()` ends where `draw()` begins at L4267. The physics helpers start at L3583.

#### What moves:

**Functions (lines 3583–4266):**
- `circleRectResolve(bx, by, br, rect)` (L3583)
- `pointInRect(px, py, r)` (L3604)
- `pointInPolygon(px, py, pts)` (L3608)
- `circleCircleResolve(bx, by, br, cx, cy, cr)` (L3622)
- `circleSegmentResolve(...)` (L3635)
- `update(dt)` (L3666) — game tick: ball movement, collision resolution, hole detection, OOB

#### Dependencies the new module needs:
- `ball`, `walls`, `polygons`, `waterPolys`, `sandPolys`, `holes` — game state passed via init or params
- `WIDTH`, `HEIGHT` — canvas dimensions
- `paused`, `gameState` — game state flags
- `showUiToast` (from OverlayManager) — for OOB notifications
- `onBallSunk` callback — when ball falls in hole (sets game state)

#### Public API:
```typescript
export interface PhysicsState {
  ball: Ball;
  walls: Wall[];
  polygons: Polygon[];
  holes: Hole[];
  // ...
}
export function initPhysics(deps: {
  getState: () => PhysicsState;
  isPaused: () => boolean;
  getGameState: () => string;
  onBallSunk: (holeIndex: number) => void;
  onOutOfBounds: () => void;
}): void;
export function update(dt: number): void;
export function pointInPolygon(px: number, py: number, pts: number[]): boolean;
export function pointInRect(px: number, py: number, r: Rect): boolean;
export function circleRectResolve(bx: number, by: number, br: number, rect: Wall): { x: number; y: number; vx: number; vy: number } | null;
export function circleCircleResolve(bx: number, by: number, br: number, cx: number, cy: number, cr: number): { x: number; y: number; vx: number; vy: number } | null;
export function circleSegmentResolve(...): { x: number; y: number; vx: number; vy: number } | null;
```

**Circular dependency risk:** MEDIUM — `update()` reads many global game state variables and sets `gameState`. Use an `initPhysics(deps)` function to inject getters/setters for mutable state.

**Mitigation:** Pass all mutable state via getter/setter callbacks in `initPhysics`. Keep `update()` stateless relative to module-level globals.

**Call-sites requiring updates:**
- The game loop `loop()` function calls `update(dt)` — update import
- Collision checks in `draw()` that call `pointInPolygon` / `pointInRect`

---

### P2: Render Global Overlays (extend `src/OverlayManager.ts`)

**Estimated lines to extract:** ~1,615
**Source lines in main.ts:** 6,535–8,150

#### What moves:
- `renderGlobalOverlays()` (L6535) — the entire function (~1,615 lines)

This function already reads all its state from the OverlayManager module via exported getters (`getUiOverlay()`, `getUiToasts()`, etc.) established in Phase 1. It is a pure rendering function with no side effects on game state.

#### Migration strategy:
1. Add `renderGlobalOverlays` as an **exported function** in `src/OverlayManager.ts`
2. The function needs `ctx`, `canvas`, `WIDTH`, `HEIGHT` — pass via init (already have `getWIDTH`, `getHEIGHT`, `getCanvas` in `OverlayManagerDeps`)
3. Add `getCtx: () => CanvasRenderingContext2D` to `OverlayManagerDeps`
4. In `main.ts`, replace the function body with `import { renderGlobalOverlays } from './OverlayManager.js'`

#### Dependencies needed:
- `ctx` (canvas 2D context) — add `getCtx` to `OverlayManagerDeps`
- `WIDTH`, `HEIGHT` — already in deps
- `canvas` — already in deps
- Firebase leaderboard store types (already imported in OverlayManager.ts)
- `drawLeaderboardPanel` — already in OverlayManager.ts

**Circular dependency risk:** LOW — OverlayManager already has all the overlay state. renderGlobalOverlays only reads that state + draws to canvas.

**Mitigation:** Add `getCtx` to the existing `OverlayManagerDeps` interface. Update `initOverlayManager` call in `main.ts` to pass `getCtx: () => ctx`.

**Call-sites requiring updates:**
- The `draw()` function at the bottom calls `renderGlobalOverlays()` — will now use the imported version
- The existing call to `renderGlobalOverlays` in the draw state machine (L2062, L2293, L2804, L3071, L3379)

---

### P3: Editor Context Menu (`src/editor/editorContextMenu.ts`)

**Estimated lines to extract:** ~370
**Source lines in levelEditor.ts:** 6,044–6,412

#### What moves:

**Types:**
- `ContextMenuAction` (search for its definition near L6044)
- `EditorContextMenuItem` (search near L6044)
- `ContextMenuHotspot` (if defined near this block)

**Functions (all private methods of LevelEditorImpl):**
- `buildContextMenuItems(env)` (L6044–6129)
- `renderContextMenu(ctx)` (L6130–6191)
- `handleContextMenuAction(action, env)` (L6192–6409)
- `isPointWithinRect(px, py, x, y, w, h)` (L6410–6412)

**State:**
- `contextMenuVisible`, `contextMenuPosition`, `contextMenuHotspots`, `contextMenuHit` — class fields

#### Migration strategy:
Since these are private class methods, use the **delegation pattern**:
1. Create module-level functions in `editorContextMenu.ts` that take a `ctx` object (a subset of the class state)
2. In `LevelEditorImpl`, replace method bodies with one-liner delegators
3. Export a `ContextMenuContext` interface that captures the needed state fields

#### Dependencies needed:
- `CanvasRenderingContext2D` — passed as param to `renderContextMenu`
- `EditorEnv` — passed as param to `buildContextMenuItems` and `handleContextMenuAction`
- Editor state: `selectedObjects`, `clipboard`, `contextMenuHit`, `selectedTool`, `polygonInProgress` — pass via context object
- `showUiToast`, `showUiConfirm` — if used in handleContextMenuAction

**Public API:**
```typescript
export interface ContextMenuContext {
  selectedObjects: SelectableObject[];
  clipboard: SelectableObject[];
  contextMenuHit: HitResult;
  selectedTool: EditorTool;
  polygonInProgress: boolean;
  contextMenuVisible: boolean;
  contextMenuPosition: { x: number; y: number };
  contextMenuHotspots: ContextMenuHotspot[];
}
export type { ContextMenuAction, EditorContextMenuItem };
export function buildContextMenuItems(ctx: ContextMenuContext, env: EditorEnv): EditorContextMenuItem[];
export function renderContextMenu(canvas2d: CanvasRenderingContext2D, ctx: ContextMenuContext): void;
export function handleContextMenuAction(action: ContextMenuAction, ctx: ContextMenuContext, env: EditorEnv): void;
export function isPointWithinRect(px: number, py: number, x: number, y: number, w: number, h: number): boolean;
```

**Circular dependency risk:** LOW — pure UI rendering + action dispatch. No canvas state, no Firebase.

**Call-sites requiring updates:**
- `handleMouseDown` (L3127–3140): calls `isPointWithinRect` + `handleContextMenuAction`
- `handleMouseUp`: may open context menu
- `render()` (L1348): calls `renderContextMenu`
- `handleKeyDown` (L5102): may close context menu on Escape

---

### P4: Editor Tool Info Bar (`src/editor/editorToolInfoBar.ts`)

**Estimated lines to extract:** ~236
**Source lines in levelEditor.ts:** 2,887–3,122

#### What moves:
- `renderToolInfoBar(env)` (L2887–3122) — single private method, ~236 lines

This is pure rendering code: draws the toolbar info bar at the bottom of the editor canvas. It reads editor state (selectedTool, selectedObjects, etc.) but makes no mutations.

#### Migration strategy:
Extract as a standalone function taking a `ToolInfoBarContext` interface + `CanvasRenderingContext2D`.

#### Dependencies needed:
- `CanvasRenderingContext2D` + canvas dimensions
- `EditorEnv`
- Editor display state: `selectedTool`, `selectedObjects`, `polygonInProgress`, `snapEnabled`, `gridSize`, etc.

**Public API:**
```typescript
export interface ToolInfoBarContext {
  selectedTool: EditorTool;
  selectedObjects: SelectableObject[];
  polygonInProgress: boolean;
  snapEnabled: boolean;
  gridSize: number;
  // ...other display-only fields
}
export function renderToolInfoBar(
  ctx: CanvasRenderingContext2D,
  context: ToolInfoBarContext,
  env: EditorEnv
): void;
```

**Circular dependency risk:** LOW — pure rendering, no side effects, no Firebase.

**Call-sites requiring updates:**
- `render(env)` (L1348) calls `this.renderToolInfoBar(env)` — replace with module call

---

### P5: Editor Hit Testing (`src/editor/editorHitTest.ts`)

**Estimated lines to extract:** ~220
**Source lines in levelEditor.ts:** 4,880–5,099

#### What moves:
- `findPolygonVertexAtPoint(px, py, env)` (L4880–4929) — ~50 lines
- `findPolygonEdgeNearPoint(px, py, env)` (L4930–4986) — ~57 lines
- `findObjectAtPoint(px, py, env)` (L4987–5099) — ~113 lines

These are pure spatial query functions — given a point, find what editor object is under it.

#### Migration strategy:
Extract as standalone functions taking the objects array + EditorEnv. No class state needed.

#### Dependencies needed:
- `SelectableObject[]` (the list of level objects) — pass as param
- `EditorEnv` — for world transform
- `pointInPolygon` — could import from `editorGeometry.ts` (E1, already extracted)

**Public API:**
```typescript
export function findPolygonVertexAtPoint(
  px: number, py: number,
  objects: SelectableObject[],
  env: EditorEnv
): { obj: SelectableObject; vertexIndex: number } | null;

export function findPolygonEdgeNearPoint(
  px: number, py: number,
  objects: SelectableObject[],
  env: EditorEnv
): { obj: SelectableObject; edgeIndex: number; point: { x: number; y: number } } | null;

export function findObjectAtPoint(
  px: number, py: number,
  objects: SelectableObject[],
  env: EditorEnv
): SelectableObject | null;
```

**Circular dependency risk:** LOW — pure query functions with no side effects.

**Call-sites requiring updates:**
- `handleMouseDown` (L3123): calls all three find functions
- `handleMouseMove` (L4225): calls `findObjectAtPoint` for hover state
- Context menu logic: calls `findPolygonEdgeNearPoint`

---

## Execution Order

Execute in this order (lowest risk → highest):

1. **P5** (editorHitTest) — pure functions, zero risk
2. **P4** (editorToolInfoBar) — pure rendering, zero risk
3. **P3** (editorContextMenu) — delegation pattern, low risk
4. **P1** (PhysicsEngine) — medium risk due to game state coupling
5. **P2** (renderGlobalOverlays → OverlayManager) — largest win, low risk since OverlayManager already owns the state

## Line Reduction Projection

| Module | Est. Lines Removed from Monolith |
|---|---|
| P1 (PhysicsEngine) | ~380 |
| P2 (renderGlobalOverlays) | ~1,615 |
| **main.ts total** | **~1,995** (target: 954) ✅ |
| P3 (editorContextMenu) | ~370 |
| P4 (editorToolInfoBar) | ~236 |
| P5 (editorHitTest) | ~220 |
| **levelEditor.ts total** | **~826** (target: 716) ✅ |
