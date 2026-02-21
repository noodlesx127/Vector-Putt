
---

### M5: Summary Screen (`src/SummaryScreen.ts`)

**Estimated lines to extract:** ~450
**Source lines in main.ts:** 3,586-3,886

#### What moves:

**Types:**
- `SummaryMode` (L3,588)
- `SummaryHotspot` (L3,591)

**State variables:**
- `summaryMode` (L3,589)
- `summaryOrigin` (L3,590)
- `summaryHotspots` (L3,592)
- `summaryFocusIndex` (L3,593)
- `summaryScrollOffset` (L3,594)
- Constants: `SUMMARY_ROW_HEIGHT`, `SUMMARY_ROWS_PADDING_TOP`, `SUMMARY_TOTAL_BLOCK_HEIGHT` (L3,595-3,597)

**Functions:**
- `resetSummaryHotspots()` (L3,599)
- `getSummaryLayout()` (L3,605-3,624)
- `getCourseSummaryScrollMetrics()` (L3,626-3,631)
- `renderSummaryScreen()` (L3,633-3,776)
- `renderSummaryButtons()` (L3,778-3,819)
- `handleSummaryAction()` (L3,821-3,849)
- `restartFromSummary()` (L3,852-3,871)
- `goToMainMenuFromSummary()` (L3,873-3,886)

**Dependencies the new module needs:**
- Canvas context (`ctx`), `WIDTH`, `HEIGHT`
- Game state: `userProfile`, `courseInfo`, `courseScores`, `coursePars`, `courseTimes`, `levelPaths`, `strokes`, `currentLevelIndex`, `currentLevelPath`, `singleLevelMode`, `activeCourseId`, `courseStartMs`, `freshStart`, `paused`, `isAiming`, `ball`, `holeRecorded`, `summaryTimer`, `transitioning`, `gameState`
- Leaderboard display: `drawLeaderboardPanel`, `courseLeaderboardRows`, `courseLeaderboardLoading`, `courseLeaderboardCourseId`, `levelLeaderboardRows`, `levelLeaderboardLoading`, `levelLeaderboardBoardId`, `levelBoardIds`
- Level loading: `preloadLevelByIndex`, `loadLevelByIndex`, `loadLevel`

**Circular dependency risk:** MEDIUM

**Mitigation:** Pass all game state and callbacks through an init function. Rendering reads use getter callbacks. `drawLeaderboardPanel` passed as a render callback.

**Call-sites requiring updates:**
- `renderSummaryScreen()` call in main render loop
- `handleSummaryAction()` in mouse/key handlers
- Summary state reads in mouse/scroll handlers
- `restartFromSummary()` / `goToMainMenuFromSummary()` (internal to module)

---

### M6: Game Settings Panel (`src/GameSettingsPanel.ts`)

**Estimated lines to extract:** ~180
**Source lines in main.ts:** 1,900-1,930 (types, state, constants)

#### What moves:

**Types:**
- `GameSettingsField` (L1,901)
- `GameSettingsHotspot` (L1,902)

**State variables:**
- `gameSettingsHotspots` (L1,903)
- `gameSettingsState` (L1,904-1,913)
- `GAME_SETTINGS_DEFAULTS` (L1,916-1,925)
- `gameSettingsPrev` (L1,926)
- `BALL_RADIUS_MIN` (L1,927)
- `BALL_RADIUS_MAX` (L1,928)
- `ballRadiusSetting` (L1,929)

**Circular dependency risk:** LOW -- pure data definitions with no external dependencies.

**Call-sites requiring updates:**
- `gameSettingsState` reads/writes (L1,904, L4,779-4,958, L6,974-7,090)
- `GAME_SETTINGS_DEFAULTS` reads (L1,916, L2,340, L2,469)
- `BALL_RADIUS_MIN`/`BALL_RADIUS_MAX` (L1,927-1,928, L2,464, L2,469, L2,476, L4,794)
- `ballRadiusSetting` reads/writes (L1,929, L2,466-2,478, L4,796)

---

### M7: Level Thumbnail (`src/LevelThumbnail.ts`)

**Estimated lines to extract:** ~250
**Source lines in main.ts:** 18-43 (course thumbnails), 2,975-3,138 (level thumbnails)

#### What moves:

**Functions:**
- `getCourseThumbnail()` (L22-43)
- `generateLevelThumbnail()` (L2,976-3,114)
- `getLevelThumbnail()` (L3,123-3,138)

**State variables (caches):**
- `courseThumbnailCache` (L19)
- `courseImageCache` (L20)
- `levelThumbnailCache` (L3,117)
- `loadLevelThumbCache` (L3,119)
- `loadLevelImageCache` (L3,120)

**Dependencies the new module needs:**
- `COLORS` -- uses `table`, `fairway`, `fairwayLine`, `wallFill`, `waterFill`, `sandFill`, `holeFill`, `holeRim`. Pass via init function.
- `firebaseManager` -- used by `getCourseThumbnail` to load level data
- `firebaseReady` -- boolean gate in `getCourseThumbnail`

**Circular dependency risk:** LOW -- pure rendering utility with no canvas context dependency (creates its own off-screen canvas). Firebase access is read-only.

**Call-sites requiring updates:**
- `courseThumbnailCache.get()` / `getCourseThumbnail()` at L7,515
- `courseImageCache.get()` / `.set()` at L7,517-7,518
- `getLevelThumbnail()` at L7,811
- `loadLevelThumbCache.get()` / `.set()` at L9,495-9,498
- `generateLevelThumbnail()` at L9,497
- `loadLevelImageCache.get()` / `.set()` at L9,501-9,502

---

### E1: Editor Geometry (`src/editor/editorGeometry.ts`)

**Estimated lines to extract:** ~500
**Source lines in levelEditor.ts:** 805-1,254

#### What moves:

Snap and geometry helper functions including grid snap, angle snap, alignment snap, polygon snap, nearest poly snap, move snap computation, distance to polyline, point-in-polygon tests, and line intersection utilities.

**Circular dependency risk:** LOW -- pure math/geometry functions with no side effects.

---

### E2: Editor Clipboard and Transforms (`src/editor/editorClipboard.ts`)

**Estimated lines to extract:** ~500
**Source lines in levelEditor.ts:** 1,554-1,970

#### What moves:

Copy, cut, paste, duplicate, rectangle-to-polygon conversion, chamfer/bevel, align objects, distribute objects, translate object.

**Circular dependency risk:** MEDIUM -- depends on E3 (undo) and reads/writes editor state.

**Mitigation:** Extract E3 first. Use init function to inject undo and state accessors.

---

### E3: Editor Undo/Redo (`src/editor/editorUndoRedo.ts`)

**Estimated lines to extract:** ~250
**Source lines in levelEditor.ts:** 1,257-1,305, 1,513-1,552

#### What moves:

`EditorSnapshot` type, undo/redo stacks, `createSnapshot`, `applySnapshot`, `pushUndoSnapshot`, `performUndo`, `performRedo`, `canUndo`, `canRedo`, `clearUndoHistory`.

**Circular dependency risk:** LOW -- self-contained history stack.

---

### E4: Editor Save/Load (`src/editor/editorSaveLoad.ts`)

**Estimated lines to extract:** ~500
**Source lines in levelEditor.ts:** 6,488-7,200

#### What moves:

Save, saveAs, newLevel, openLoadPicker, openDeletePicker, testLevel, openCourseCreator, resetEditorSession.

**Circular dependency risk:** HIGH -- deeply coupled with Firebase stores, main.ts overlay bridge, undo system, and game state for testLevel.

**Mitigation:** Extract E3 first. Use comprehensive init function. Extract last among editor modules.

---

### E5: Editor Overlay Image (`src/editor/editorOverlay.ts`)

**Estimated lines to extract:** ~300
**Source lines in levelEditor.ts:** 760-1,000

#### What moves:

Overlay image state, `openOverlayImage`, `renderOverlay`, `renderOverlayHandles`, `isPointInOverlay`, coordinate transforms, handle positions, reset/fit transforms, `loadImageFromFile`.

**Circular dependency risk:** LOW -- self-contained overlay image subsystem.

---

## Extraction Order

Ordered by risk level (lowest first) and dependency graph:

| Phase | Module | Risk | Lines | Rationale |
|---|---|---|---|---|
| 1 | **M7** Level Thumbnail | LOW | ~250 | Self-contained, creates own off-screen canvas |
| 2 | **M4** User Identity | LOW | ~200 | Self-contained localStorage + Firebase scores |
| 3 | **M6** Game Settings | LOW | ~180 | Pure data definitions, no dependencies |
| 4 | **M3** Level Adapter | LOW | ~400 | Pure data transformation, depends on M4 (already extracted) |
| 5 | **M2** Leaderboards Admin | LOW | ~480 | Depends on overlay show functions (pass via init) |
| 6 | **E3** Editor Undo/Redo | LOW | ~250 | Self-contained history stack |
| 7 | **E1** Editor Geometry | LOW | ~500 | Pure math functions |
| 8 | **E5** Editor Overlay Image | LOW | ~300 | Self-contained subsystem |
| 9 | **M5** Summary Screen | MEDIUM | ~450 | Reads lots of game state, needs callbacks |
| 10 | **E2** Editor Clipboard | MEDIUM | ~500 | Depends on E3 + E1 (already extracted) |
| 11 | **M1** Overlay Manager | MEDIUM | ~1,700 | Largest extraction, most call-sites |
| 12 | **E4** Editor Save/Load | HIGH | ~500 | Most dependencies, extract last |

---

## Progress Tracking

| # | Module | File | Status | Lines | Date |
|---|---|---|---|---|---|
| M7 | Level Thumbnail | `src/LevelThumbnail.ts` | **done** | 257 | 2026-02-21 |
| M4 | User Identity | `src/UserIdentity.ts` | **done** | 182 | 2026-02-21 |
| M6 | Game Settings | `src/GameSettingsPanel.ts` | **done** | 74 | 2026-02-21 |
| M3 | Level Adapter | `src/LevelAdapter.ts` | **done** | 435 | 2026-02-21 |
| M2 | Leaderboards Admin | `src/LeaderboardsAdmin.ts` | **done** | 385 | 2026-02-21 |
| M5 | Summary Screen | `src/SummaryScreen.ts` | **done** | 413 | 2026-02-21 |
| M1 | Overlay Manager | `src/OverlayManager.ts` | **done** | ~1700 | 2026-02-21 |
| E3 | Editor Undo/Redo | `src/editor/editorUndoRedo.ts` | **done** | 153 | 2026-02-21 |
| E1 | Editor Geometry | `src/editor/editorGeometry.ts` | **done** | 379 | 2026-02-21 |
| E5 | Editor Overlay Image | `src/editor/editorOverlay.ts` | **done** | 349 | 2026-02-21 |
| E2 | Editor Clipboard | `src/editor/editorClipboard.ts` | **done** | 651 | 2026-02-21 |
| E4 | Editor Save/Load | `src/editor/editorSaveLoad.ts` | **done** | 557 | 2026-02-21 |

**All 12 planned extractions are complete.** Both monoliths (`main.ts` at ~6,800 lines and `levelEditor.ts` at ~5,700 lines) have had all planned logic extracted into focused modules. All 196 tests pass and the production build is clean.
