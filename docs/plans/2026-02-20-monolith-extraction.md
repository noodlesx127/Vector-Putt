# Monolith Extraction Plan — main.ts & levelEditor.ts

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Reduce `src/main.ts` from 11,004 → ≤7,700 lines (30%) and `src/editor/levelEditor.ts` from 7,598 → ≤5,700 lines (25%) by extracting cohesive modules.

**Architecture:** Extract self-contained subsystems into dedicated files under `src/` and `src/editor/`. Each extraction replaces moved code with `import` statements. No behavioral changes — strict refactor. Each module gets its own file, exports a clean public API, and the call-sites in the monolith are updated to import from the new module.

**Tech Stack:** TypeScript (strict mode), ES modules, Vitest for testing.

**Test Baseline:** 196 passing tests across 17 test files. All must pass after every extraction.

**Safety Protocol:** After every extraction → `npm run test` → `npm run build` → commit.

---

## Current State

| File | Lines | Target | Must Remove |
|---|---|---|---|
| `src/main.ts` | 11,004 | ≤ 7,700 | ≥ 3,304 lines |
| `src/editor/levelEditor.ts` | 7,598 | ≤ 5,700 | ≥ 1,898 lines |
| **Total** | **18,602** | **≤ 13,400** | **≥ 5,202 lines** |

---

## Extraction Modules — Summary

### From `src/main.ts` (7 modules, ~3,800 lines)

| # | Module | New File | Lines | Key Contents |
|---|---|---|---|---|
| M1 | Overlay Manager | `src/OverlayManager.ts` | ~1,700 | UiOverlayState, all show* functions, overlay mouse/key handlers, hotspot types, overlay rendering |
| M2 | Leaderboards Admin | `src/LeaderboardsAdmin.ts` | ~480 | Leaderboard admin panel state, hotspots, toggle/adjust functions, openLeaderboardsAdminPanel |
| M3 | Level Adapter & Validation | `src/LevelAdapter.ts` | ~400 | adaptFirebaseLevelToMain, adaptMainLevelToFirebase, validateLevelSchema, level type definitions |
| M4 | User Identity | `src/UserIdentity.ts` | ~200 | UserProfile type, getUserId, loadUserProfile, saveUserProfile, loadUserScores, saveUserScores, recordScore, getBestScore, isNameDisabled, isStartEnabled |
| M5 | Summary Screen | `src/SummaryScreen.ts` | ~450 | renderSummaryScreen, renderSummaryButtons, handleSummaryAction, restartFromSummary, goToMainMenuFromSummary, summary hotspot types, layout |
| M6 | Game Settings Panel | `src/GameSettingsPanel.ts` | ~180 | GameSettingsField, GameSettingsHotspot, state, defaults, BALL_RADIUS constants |
| M7 | Level Thumbnail | `src/LevelThumbnail.ts` | ~250 | generateLevelThumbnail, getLevelThumbnail, thumbnail caches |

### From `src/editor/levelEditor.ts` (4 modules, ~2,100 lines)

| # | Module | New File | Lines | Key Contents |
|---|---|---|---|---|
| E1 | Editor Geometry | `src/editor/editorGeometry.ts` | ~500 | Snap helpers, alignment snap, polygon snap, findNearestPolySnap, computeMoveSnapForSelection, distanceToPolyline |
| E2 | Editor Clipboard & Transforms | `src/editor/editorClipboard.ts` | ~500 | copy, cut, paste, duplicate, convertRectanglesToPolygons, chamferBevelSelected, alignSelectedObjects, distributeSelectedObjects, translateObject |
| E3 | Editor Undo/Redo | `src/editor/editorUndoRedo.ts` | ~250 | EditorSnapshot, createSnapshot, applySnapshot, pushUndoSnapshot, performUndo, performRedo, canUndo, canRedo |
| E4 | Editor Save/Load | `src/editor/editorSaveLoad.ts` | ~500 | save, saveAs, newLevel, openLoadPicker, openDeletePicker, testLevel, openCourseCreator, resetEditorSession |
| E5 | Editor Overlay Image | `src/editor/editorOverlay.ts` | ~300 | openOverlayImage, renderOverlay, renderOverlayHandles, isPointInOverlay, worldToOverlayLocal, getOverlayHandlePositions, resetOverlayTransform, fitOverlayToFairway, fitOverlayToCanvas, loadImageFromFile |

---

## Detailed Extraction Specifications

---

### M1: Overlay Manager (`src/OverlayManager.ts`)

**Estimated lines to extract:** ~1,700
**Source lines in main.ts:** 109–1,396 (types, state, show functions, handlers, rendering)

#### What moves:

**Types (lines 109–208):**
- `UiOverlayKind` (L109)
- `UiToast` (L110)
- `UiListItem` (L111)
- `UiOverlayState` (L112–208)
- `OverlayHotspot` (L778)
- `CourseSelectHotspot` (L782)

**State variables (lines 209–211, 779, 783):**
- `uiOverlay` (L209)
- `uiToasts` (L210)
- `toastCounter` (L211)
- `overlayHotspots` (L779)
- `courseSelectHotspots` (L783)

**Functions:**
- `isOverlayActive()` (L213)
- `showUiToast()` (L215–218)
- `showUiConfirm()` (L220–224)
- `formatLeaderboardTime()` (L226–232)
- `drawLeaderboardPanel()` (L234–416)
- `showUiPrompt()` (L418–422)
- `showUiMetadataForm()` (L425–440)
- `showUiList()` (L442–447)
- `showUiDnDList()` (L450–456)
- `showUiCourseEditor()` (L458–473)
- `showUiCourseCreator()` (L475–487)
- `handleOverlayKey()` (L490–762)
- `swallowOverlayKey()` (L766–771)
- `handleOverlayMouseDown()` (L785–1,239)
- `handleOverlayMouseMove()` (L1,244–1,345)
- `handleOverlayMouseUp()` (L1,348–1,395)
- `showUiLoadLevels()` (L1,799–1,816)
- `renderGlobalOverlays()` (L8,889–10,472) — partial: the overlay rendering portion

**Dependencies the new module needs:**
- Canvas context (`ctx`, `canvas`, `WIDTH`, `HEIGHT`) — pass via init or function params
- Firebase types (`LeaderboardEntry`, `LeaderboardSettings`, `LeaderboardBoard`)
- `firebaseManager`, `firebaseLeaderboardStore` (for leaderboard rendering)
- `computePolysFromThresholds`, `buildDefaultThresholds`, `importLevelFromAnnotations`, `AnnotationData` (for import review overlay)

**Public API:**
```typescript
export type { UiOverlayKind, UiToast, UiListItem, UiOverlayState, OverlayHotspot, CourseSelectHotspot };
export function isOverlayActive(): boolean;
export function showUiToast(message: string, durationMs?: number): void;
export function showUiConfirm(message: string, title?: string): Promise<boolean>;
export function showUiPrompt(message: string, def?: string, title?: string): Promise<string | null>;
export function showUiMetadataForm(...): Promise<...>;
export function showUiList(...): Promise<UiListItem | null>;
export function showUiDnDList(...): Promise<UiListItem[] | null>;
export function showUiCourseEditor(...): Promise<...>;
export function showUiCourseCreator(...): Promise<...>;
export function showUiLoadLevels(...): Promise<any>;
export function handleOverlayKey(e: KeyboardEvent): void;
export function handleOverlayMouseDown(e: MouseEvent): void;
export function handleOverlayMouseMove(e: MouseEvent): void;
export function handleOverlayMouseUp(e: MouseEvent): void;
export function getOverlayHotspots(): OverlayHotspot[];
export function getUiOverlay(): UiOverlayState;
export function setUiOverlay(state: UiOverlayState): void;
export function getUiToasts(): UiToast[];
```

**Circular dependency risk:** MEDIUM — `renderGlobalOverlays` calls `draw` functions that are in the game render. May need to pass a render callback or split rendering from state management.

**Mitigation:** Extract only the state + show* functions + input handlers first. Leave `renderGlobalOverlays` in main.ts but have it call into the overlay state. This gives ~1,200 lines safely with a later phase for the rendering portion.

**Call-sites requiring updates:** 
- All `showUi*()` calls in main.ts (dozens)
- `handleGlobalKeyDown` dispatcher (L10,964)
- Canvas event listeners (L1,241, L1,242, L1,396)
- Level editor env bridge (`showToast`, `showConfirm`, `showPrompt`, `showList`)

---

### M2: Leaderboards Admin (`src/LeaderboardsAdmin.ts`)

**Estimated lines to extract:** ~480
**Source lines in main.ts:** 1,845–2,213

#### What moves:

**Types:**
- `LeaderboardTab` (L1,845)
- `LeaderboardsAdminHotspot` (L1,846–1,868)
- `LeaderboardKind` (L1,947)

**State variables:**
- `leaderboardsAdminHotspots` (L1,869)
- `leaderboardsAdminState` (L1,870–1,888)
- `leaderboardsSettingsDraft` (L1,889–1,896)
- `leaderboardsAdminBoardsToken` (L1,897)
- `leaderboardsAdminSettingsToken` (L1,898)
- `leaderboardsAdminHoverIndex` (L1,944)
- `leaderboardsAdminHoverAction` (L1,945)
- Constants: `LEADERBOARD_ITEM_HEIGHT`, `LEADERBOARD_ITEM_GAP`, `LEADERBOARD_RETENTION_STEP`, `LEADERBOARD_MAX_STEP` (L1,949–1,952)

**Functions:**
- `getLeaderboardsVisibleCount()` (L1,954)
- `clampLeaderboardsScroll()` (L1,958)
- `leaderboardKindForTab()` (L1,964)
- `getSelectedLeaderboardBoard()` (L1,968)
- `markLeaderboardsSettingsDirty()` (L1,974)
- `switchLeaderboardsTab()` (L1,978)
- `setLeaderboardsSelectedIndex()` (L1,988)
- `toggleLeaderboardsResets()` (L1,996)
- `toggleLeaderboardsAllowTies()` (L2,001)
- `cycleLeaderboardsVisibility()` (L2,006)
- `adjustLeaderboardsRetentionDays()` (L2,014)
- `adjustLeaderboardsMaxEntries()` (L2,023)
- `ensureLeaderboardSelectionVisible()` (L2,032)
- `refreshLeaderboardsAdminBoards()` (L2,045)
- `refreshLeaderboardsAdminSettings()` (L2,087)
- `openLeaderboardsAdminPanel()` (L2,109)
- `saveLeaderboardsSettings()` (L2,139)
- `reloadLeaderboardsSettings()` (L2,157)
- `resetLeaderboardBoard()` (L2,163)
- `pruneLeaderboardBoard()` (L2,180)
- `applyRetentionToLeaderboard()` (L2,195)

**Dependencies the new module needs:**
- `firebaseLeaderboardStore` — for board and settings CRUD
- `showUiToast`, `showUiConfirm` — from Overlay Manager (M1 or main.ts)
- `firebaseReady` — boolean flag from main.ts
- `gameState` — set to `'leaderboardsAdmin'` by `openLeaderboardsAdminPanel()`
- Firebase types: `LeaderboardBoard`, `LeaderboardSettings`

**Public API:**
```typescript
export type { LeaderboardTab, LeaderboardsAdminHotspot, LeaderboardKind };
export function initLeaderboardsAdmin(deps: {
  getFirebaseReady: () => boolean;
  getFirebaseLeaderboardStore: () => FirebaseLeaderboardStore;
  showUiToast: (msg: string) => void;
  showUiConfirm: (msg: string, title?: string) => Promise<boolean>;
  setGameState: (state: string) => void;
}): void;
export function getLeaderboardsAdminState(): typeof leaderboardsAdminState;
export function getLeaderboardsSettingsDraft(): LeaderboardSettings;
export function getLeaderboardsAdminHotspots(): LeaderboardsAdminHotspot[];
export function openLeaderboardsAdminPanel(): void;
export function switchLeaderboardsTab(tab: LeaderboardTab): void;
export function setLeaderboardsSelectedIndex(index: number): void;
export function toggleLeaderboardsResets(): void;
export function toggleLeaderboardsAllowTies(): void;
export function cycleLeaderboardsVisibility(): void;
export function adjustLeaderboardsRetentionDays(delta: number): void;
export function adjustLeaderboardsMaxEntries(delta: number): void;
export function saveLeaderboardsSettings(): Promise<void>;
export function reloadLeaderboardsSettings(): Promise<void>;
export function resetLeaderboardBoard(board: LeaderboardBoard): Promise<void>;
export function pruneLeaderboardBoard(board: LeaderboardBoard): Promise<void>;
export function applyRetentionToLeaderboard(board: LeaderboardBoard): Promise<void>;
export function refreshLeaderboardsAdminBoards(tab?: LeaderboardTab): Promise<void>;
```

**Circular dependency risk:** LOW — only uses overlay show functions (toast/confirm) and firebase stores. No rendering code, no canvas access.

**Mitigation:** Use an `initLeaderboardsAdmin()` function to inject `showUiToast`, `showUiConfirm`, `firebaseReady`, and `firebaseLeaderboardStore` references.

**Call-sites requiring updates:**
- Admin menu hotspot handler (L4,779 area — `hs.kind === 'leaderboardsAdmin'`)
- `handleGlobalKeyDown` dispatcher for leaderboardsAdmin state
- Mouse handlers for leaderboardsAdmin state
- Render function for leaderboardsAdmin screen (stays in main.ts, reads exported state)

---

### M3: Level Adapter & Validation (`src/LevelAdapter.ts`)

**Estimated lines to extract:** ~400
**Source lines in main.ts:** 1,399–1,797

#### What moves:

**Types (shared with main.ts via re-export):**
- `LevelsDocV1`, `SavedLevelV1` (used by `readLevelsDoc`/`writeLevelsDoc`)
- `LevelEntry` (used by `scanFilesystemLevels`)

**Functions:**
- `adaptFirebaseLevelToMain()` (L1,399–1,429)
- `adaptMainLevelToFirebase()` (L1,431–1,469)
- `readLevelsDoc()` (L1,472–1,487)
- `writeLevelsDoc()` (L1,489–1,502)
- `scanFilesystemLevels()` (L1,505–1,578)
- `loadFilesystemLevel()` (L1,580–1,598)
- `saveFilesystemLevel()` (L1,601+)
- `validateLevelSchema()` (L1,686–1,768)
- `loadLevelsFromFirebase()` (L1,771–1,796)

**Dependencies the new module needs:**
- `Level` type (defined in main.ts at L2,521) — should be extracted to a shared types file or re-exported
- `firebaseManager` — for `readLevelsDoc`, `writeLevelsDoc`, `loadLevelsFromFirebase`
- `firebaseReady` — boolean flag
- `getUserId()` — from User Identity (M4)
- `userProfile` — for role check in `readLevelsDoc`

**Public API:**
```typescript
export function adaptFirebaseLevelToMain(firebaseLevel: any): Level;
export function adaptMainLevelToFirebase(mainLevel: Level): any;
export function validateLevelSchema(data: any): { valid: boolean; errors: string[] };
export function readLevelsDoc(): Promise<LevelsDocV1>;
export function writeLevelsDoc(doc: LevelsDocV1): Promise<void>;
export function scanFilesystemLevels(): Promise<LevelEntry[]>;
export function loadFilesystemLevel(filename: string): Promise<Level | null>;
export function loadLevelsFromFirebase(): Promise<Array<{...}>>;
```

**Circular dependency risk:** LOW — pure data transformation and I/O. No rendering, no canvas.

**Mitigation:** Accept `firebaseManager`, `firebaseReady`, `getUserId`, and `userProfile` via init function or direct params.

**Call-sites requiring updates:**
- `loadFilesystemLevel` callers in level scanning
- `adaptFirebaseLevelToMain` in level loading paths
- `adaptMainLevelToFirebase` in level saving paths
- `validateLevelSchema` in filesystem level loading
- `readLevelsDoc` / `writeLevelsDoc` in level management

---

### M4: User Identity (`src/UserIdentity.ts`)

**Estimated lines to extract:** ~200
**Source lines in main.ts:** 2,346–2,511

#### What moves:

**Types:**
- `UserRole` (L2,347)
- `UserProfile` (L2,348)
- `UserScores` (L2,353–2,361)

**State variables:**
- `userProfile` (L2,349)
- `isEditingUserName` (L2,350)
- `userScores` (L2,362)

**Functions:**
- `getUserId()` (L2,364–2,372)
- `loadUserProfile()` (L2,374–2,387)
- `saveUserProfile()` (L2,389–2,400)
- `loadUserScores()` (L2,402–2,404)
- `saveUserScores()` (L2,406–2,408)
- `recordScore()` (L2,410–2,425)
- `getBestScore()` (L2,427–2,437)
- `isNameDisabled()` (L2,485–2,503)
- `isStartEnabled()` (L2,506–2,511)

**Dependencies the new module needs:**
- `getCurrentUserId` from `./firebase` (for `getUserId` fallback)
- `firebaseManager` — for `recordScore`, `getBestScore`, `isNameDisabled`
- `firebaseReady` — boolean flag
- Game state variables: `singleLevelMode`, `currentLevelPath`, `bestScoreForCurrentLevel` (used in `recordScore`)

**Public API:**
```typescript
export type { UserRole, UserProfile, UserScores };
export function initUserIdentity(deps: {
  getCurrentUserId: () => string;
  getFirebaseReady: () => boolean;
  getFirebaseManager: () => typeof firebaseManager;
}): void;
export function getUserProfile(): UserProfile;
export function setUserProfile(profile: Partial<UserProfile>): void;
export function getUserId(): string;
export function loadUserProfile(): void;
export function saveUserProfile(): void;
export function loadUserScores(): void;
export function saveUserScores(): void;
export function recordScore(levelPath: string, score: number): Promise<void>;
export function getBestScore(levelPath: string): Promise<number | null>;
export function isNameDisabled(name: string): boolean;
export function isStartEnabled(): boolean;
export function getIsEditingUserName(): boolean;
export function setIsEditingUserName(value: boolean): void;
```

**Circular dependency risk:** LOW — mostly self-contained with localStorage and Firebase score APIs.

**Mitigation:** Use init function to inject `getCurrentUserId`, `firebaseManager`, and `firebaseReady`. Pass game state callbacks for `recordScore`'s side effect on `bestScoreForCurrentLevel`.

**Call-sites requiring updates:**
- `userProfile` direct access throughout main.ts (dozens of reads)
- `getUserId()` calls (8+)
- `loadUserProfile()` / `saveUserProfile()` in init and profile editing
- `recordScore()` / `getBestScore()` in game play logic
- `isNameDisabled()` / `isStartEnabled()` in menu rendering
