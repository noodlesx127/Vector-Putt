# Remediation Plan — Vector Putt (MiniGolf)

**Date:** 2026-02-18  
**Based on:** `CODE_AUDIT.md` (109 technical findings) + `docs/UI_AUDIT.md` (9 UI findings)  
**Total findings:** ~121  
**Strategy:** Fix in severity-first waves; no source code changes without sign-off on this plan.

---

## Guiding Principles

1. **Security first.** The three Critical vulnerabilities (F3-06, F3-07, F3-08) are the only changes
   that must ship before any other work continues.
2. **No regressions.** Every code change must keep `npm run test` and `npm run build` green.
3. **Test as you fix.** Each High-severity logic fix should add or update a test.
4. **No premature refactoring.** Module decomposition (Wave 5) only begins after Waves 1–4 pass
   tests and the build. Extracting modules from a 11k-line file while bugs are active multiplies
   risk.
5. **One concern per PR.** Each wave becomes one focused pull request with a description matching
   the wave title below.

---

## Wave 0 — Critical Security Fixes (ship immediately)

**Goal:** Eliminate the three vulnerabilities any authenticated or unauthenticated user can exploit
right now from the browser console or by choosing a display name.

### W0-1 · F3-06 — Remove `adminCleanup` from `window`

**File:** `src/firebase/AdminCleanup.ts:312–314`

Remove the unconditional `window.adminCleanup = adminCleanup` assignment entirely. The cleanup
tools are only needed in authorized admin sessions; expose them instead through the admin UI that
already role-gates its actions.

```ts
// DELETE this block:
if (typeof window !== 'undefined') {
  (window as any).adminCleanup = adminCleanup;
}
```

If a developer console shortcut is genuinely needed, gate it behind `isDevBuild()` AND an
authenticated admin role check.

---

### W0-2 · F3-07 — Add Role Check to `DatabaseCleanup.cleanup()`

**File:** `src/firebase/DatabaseCleanup.ts:43–50`

Add an upfront admin assertion before any destructive path executes:

```ts
async cleanup(options: CleanupOptions = {}): Promise<CleanupReport> {
  const currentUser = firebaseManager.users.getCurrentUser();
  if (!currentUser || currentUser.role !== 'admin') {
    throw new Error('DatabaseCleanup: admin role required');
  }
  // ... existing logic
}
```

This is a defence-in-depth check. Firebase Security Rules remain the authoritative gate, but
this prevents accidental invocation from non-admin code paths.

---

### W0-3 · F3-08 — Remove Name-Based Admin Auto-Promotion

**File:** `src/main.ts:63–65`

Delete the block that promotes any user whose display name is `"admin"`:

```ts
// DELETE:
if (name.toLowerCase() === 'admin' && match.role !== 'admin') {
  try { await firebaseManager.users.toggleRole(match.id); match.role = 'admin'; } catch {}
}
```

Admin promotion must only happen via an explicit admin UI action performed by an existing admin.
If there is no other way to bootstrap the first admin, document a one-time script in
`scripts/` that requires direct Firebase console access, not client-side code.

---

**Tests for Wave 0:**
- `DatabaseCleanup.cleanup()` throws when called without admin role.
- `AdminCleanup` module no longer exports `window.adminCleanup`.
- A user named `"admin"` does not gain admin role on login.

---

## Wave 1 — High-Severity Logic Bugs

**Goal:** Fix bugs that cause silent data loss, crashes, or incorrect game behavior.

### W1-A · Firebase Race Conditions (F3-01, F3-02)

| ID | File:Line | Fix |
|----|-----------|-----|
| F3-01 | `database.ts:388` | Wrap `ensureLeaderboard` + `upsertLeaderboardEntry` in a Firebase transaction or use `runTransaction`. |
| F3-02 | `FirebaseLeaderboardStore.ts:184` | Replace read-then-write in `updateBoard` with `runTransaction`; abort if concurrent write detected. |

---

### W1-B · Game Loop Cannot Be Cancelled (G4-06)

**File:** `src/main.ts:10532`

Store the `requestAnimationFrame` handle and cancel it on state transitions that exit gameplay:

```ts
let rafHandle: number | null = null;

function startGameLoop() {
  if (rafHandle !== null) cancelAnimationFrame(rafHandle);
  rafHandle = requestAnimationFrame(gameLoop);
}
```

---

### W1-C · `gameState='play'` Set Before Level Data Ready (G4-01)

**File:** `src/main.ts:10601`

Move the `gameState = 'play'` assignment to after the level data has been fully written to the
game objects, not before the async load begins.

---

### W1-D · Type Safety — High-Impact `as any` Bypasses (P1-01 to P1-04, P1-06, P1-08, P1-18)

Replace the seven High-severity `as any` casts that hide active bugs:

| ID | Fix Summary |
|----|-------------|
| P1-01/P1-02 | Narrow `uiOverlay` with a discriminated union type guard instead of `as any`. |
| P1-03 | Fix `OneWayWall.orientation` casting; add a runtime validation that rejects non-enum values. |
| P1-04 | Fix polygon format conversion to use a proper mapping function. |
| P1-06 | Replace `Map.get()!` with a null-safe check and throw if missing. |
| P1-08 | Guard `existing` before access in `FirebaseLeaderboardStore`. |
| P1-18 | Add a Zod (or equivalent) schema validation for `FirebaseLevel.data` before it reaches the renderer. |

---

### W1-E · Error Handling — Fire-and-Forget High-Severity (E2-01, E2-23)

| ID | File:Line | Fix |
|----|-----------|-----|
| E2-01 | `levelEditor.ts:4557–4628` | Await all 12 async toolbar calls; show error toasts on failure. |
| E2-23 | `main.ts` (admin panel) | Await role toggle / user-enable handlers; revert UI on failure. |

---

### W1-F · Editor State Machine — Pending Confirm Flags Never Cleared (L5-04)

**File:** `src/editor/levelEditor.ts:4137`

`pendingTeeConfirm` and `pendingCupConfirm` must be cleared on every tool switch, `newLevel()`,
and `loadLevel()` call. Add a helper `clearPendingConfirms()` and call it in all three paths.

---

### W1-G · Undo Chain Corruption (L5-01, L5-02, L5-20)

| ID | File:Line | Fix |
|----|-----------|-----|
| L5-01 | `levelEditor.ts:1556` | Only push undo snapshot after verifying paste succeeds; do not wipe redo chain on no-op. |
| L5-02 | `levelEditor.ts:1966` | Move undo snapshot to after `setGlobalState` succeeds. |
| L5-20 | `levelEditor.ts:4862` | Fix operator precedence: `rot ?? 0` not `rot \|\| 0` (or use parentheses). |

---

### W1-H · `filesystem.ts` OPFS Root on Reload (L5-14)

**File:** `src/editor/filesystem.ts:33`

On page reload, fall back to prompting the user to re-select their directory rather than silently
using OPFS root, which points to a different storage origin than the user-chosen directory.

---

**Tests for Wave 1:**
- Leaderboard concurrent save test (two simultaneous saves → both persisted).
- Game loop: RAF handle is cancelled when leaving play state.
- Admin panel: UI reverts if role toggle throws.
- `DatabaseCleanup`: malformed `FirebaseLevel.data` is rejected before reaching renderer.

---

## Wave 2 — Medium-Severity Fixes

**Goal:** Fix state sync issues, error propagation gaps, and geometry bugs that degrade
correctness without immediate crashes.

### W2-A · Input Event Listener Leaks (G4-08, G4-09)

Replace anonymous event listeners with named references so they can be removed:

```ts
function handleKeydown(e: KeyboardEvent) { /* ... */ }
window.addEventListener('keydown', handleKeydown);
// On teardown:
window.removeEventListener('keydown', handleKeydown);
```

Audit all 38 event listeners in `main.ts` for removal paths.

---

### W2-B · `levelCache` Unbounded Growth (G4-11)

**File:** `src/main.ts:10539`

Implement an LRU cache with a cap (suggested: 20 levels). Use a `Map` and delete the oldest
entry on insertion when over the limit.

---

### W2-C · `dt` Clamp Enables Ball Tunnelling (G4-07)

**File:** `src/main.ts:10528`

Reduce the `dt` clamp from 1 second to ~100ms. On tab resume, skip physics for the first frame
after a large gap rather than advancing by 1 second.

---

### W2-D · Firebase State Sync (F3-10, F3-11, F3-12)

| ID | Fix |
|----|-----|
| F3-10 | Use the Firebase push key as the user ID after `set()` resolves; do not optimistically assign a local ID. |
| F3-11 | Invalidate score cache on `visibilitychange` (tab focus) to avoid stale multi-tab scores. |
| F3-12 | Add a real-time listener for `boardCache` or add a TTL-based invalidation. |

---

### W2-E · Cleanup Safety (F3-15, F3-16)

| ID | Fix |
|----|-----|
| F3-15 | Replace `/dev/i` regex with an explicit list of allowed test-account name patterns; require dry-run confirmation. |
| F3-16 | Re-fetch users snapshot before orphan deletion, not from the stale outer snapshot. |

---

### W2-F · Error Handling — Medium-Severity (E2-02 through E2-05, E2-11, E2-12)

| ID | Fix |
|----|-----|
| E2-02 | Await `getUserLevels()` in `openDeletePicker`; show error toast on failure. |
| E2-03 | Replace bare `catch (e)` with `catch (e: unknown)` and use `e instanceof Error ? e.message : String(e)`. |
| E2-04/05 | Guard Firebase calls in `openCourseCreator` with try/catch; surface errors to the user. |
| E2-11/12 | `saveLevelToFilesystem` / `saveLevelAsDownload` — callers must check the return value; add `@throws` JSDoc. |

---

### W2-G · Image Processing Safety (L5-09 through L5-12, L5-18, L5-19)

| ID | Fix |
|----|-----|
| L5-09 | Replace `getContext('2d')!` with a null check that throws a descriptive error. |
| L5-10 | Add `file.size > 0` and `naturalWidth > 0` guard before the screenshot pipeline. |
| L5-11 | Distinguish "no green detected" from "fallback succeeded" — show a warning toast for the former. |
| L5-18 | Cap the contour safety counter at a small value (e.g., 10,000 points) to prevent main-thread blocking. |
| L5-19 | Validate `expandOrFallback` output has positive width before use. |

---

### W2-H · UI Audit — Medium-Severity (A-01, A-02, A-03, A-09)

| ID | Fix |
|----|-----|
| A-01 | Migrate all standard modals (confirm, prompt, list, loadLevels, metadata) to the gray-border panel style. |
| A-02 | Define `disabledBorder` / `disabledFill` tokens in `COLORS`; replace all 6 hardcoded `#666666` usages. |
| A-03 | Update `PALETTE.md` and `COLORS.hudText` to `#ffffff`. |
| A-09 | Load Levels overlay inherits fix from A-01. |

---

**Tests for Wave 2:**
- `levelCache`: inserting 21 levels evicts the oldest.
- Input: removing all event listeners on state teardown leaves zero dangling listeners.
- `DatabaseCleanup`: `/dev/i` pattern no longer matches "David".

---

## Wave 3 — Low-Severity & Polish

**Goal:** Address debug artifacts, minor state machine gaps, and documentation.

### W3-A · Debug Artifacts

- Remove or gate all 342 `console.log` calls behind `isDevBuild()`.
- Specifically, all `[DEV]`-prefixed logs must be gated.
- Add switch-case `default` handlers in `main.ts:3847`, `levelEditor.ts:7307`,
  `importScreenshot.ts:418` (log or throw on unexpected values).

---

### W3-B · UI Audit — Low-Severity (A-04, A-05, A-06, A-07, A-08)

| ID | Fix |
|----|-----|
| A-04 | Gate `testOverlay()` / `Shift+T` handler behind `isDevBuild()`. |
| A-05 | Verify `isDevBuild()` returns `false` in CI; move badge to non-overlapping position. |
| A-06 | Add `maxVisible` cap to toast stacking. |
| A-07 | Normalize Admin Menu title to `24px` or document `28px` in `UI_Design.md`. |
| A-08 | Add ellipsis truncation for long course names in the summary screen. |

---

### W3-C · Stub Functions (Section 3.1)

Implement or intentionally remove the six `setGridSize: () => {}` / `setShowGrid: () => {}`
no-ops. If grid size/visibility is a future feature, replace with a `// TODO:` comment and a
`console.warn('setGridSize: not yet implemented')` in dev mode.

---

### W3-D · Documentation

Create or update:
- `docs/PALETTE.md` — reflect `hudText: '#ffffff'` correction (A-03).
- `docs/UI_Design.md` — resolve 28px typography ambiguity (A-07).
- `CHANGELOG.md` — entry for Waves 0–3.

---

### W3-E · Low-Severity Logic (G4-03, G4-04, G4-05, G4-10, G4-12 through G4-17, L5-03, L5-05 through L5-08, L5-13, L5-15 through L5-17, L5-21 through L5-30)

These 25 low-severity items are addressed in a single batch. Key items:

| ID | Fix |
|----|-----|
| G4-03 | Remove duplicate `userLevels` keydown block; ensure Escape handler is reachable. |
| G4-14 | Clear `uiOverlay` on Escape from `'course'` state. |
| L5-06 | Fix `rectLikeToPolygonPoints` winding order to counter-clockwise. |
| L5-07/08 | Fix shoelace off-by-one in `polygonArea` and `isPerimeterPoly`. |
| L5-21/23 | Normalize author identity: always compare user IDs, never display names. |
| L5-25 | Sanitize non-ASCII level titles to valid filenames before generating download. |

---

## Wave 4 — Test Coverage

**Goal:** Add the missing tests identified in Section 11 of `CODE_AUDIT.md`, prioritized by
regression risk from Waves 0–3.

| Test Suite | Priority |
|------------|----------|
| `DatabaseCleanup` — role assertion, regex safety | High (blocks Wave 0 ship) |
| `FirebaseLeaderboardStore` — concurrent save transaction | High (blocks Wave 1 ship) |
| Physics — energy loss, deterministic collision, terrain friction | Medium |
| Level loader — schema validation rejects malformed `data` | High |
| `levelCache` LRU eviction | Medium |
| `FirebaseCourseStore` and Course Creator overlay | Medium |
| Admin role-gated flows | Medium |
| Overlay screenshot: transform math and hit-testing | Low |
| Automated smoke test for one full hole in CI | Low |

---

## Wave 5 — Module Decomposition (Post-Stabilization)

> **Do not start this wave until Waves 0–4 are complete and all tests pass.**

The goal is to make `src/main.ts` (~11k lines) and `src/editor/levelEditor.ts` (~7.5k lines)
maintainable without breaking behavior.

### Proposed Module Boundaries — `src/main.ts`

| New Module | Extracted Responsibility | Estimated Lines |
|------------|--------------------------|-----------------|
| `src/physics/PhysicsEngine.ts` | Ball physics, collision detection, terrain interaction | ~1,500 |
| `src/rendering/Renderer.ts` | All `ctx.` draw calls, COLORS, PALETTE | ~2,500 |
| `src/input/InputManager.ts` | Mouse, keyboard, wheel event handling; aiming logic | ~800 |
| `src/game/LevelLoader.ts` | Level fetch, cache, schema validation, migration | ~600 |
| `src/game/GameStateMachine.ts` | `gameState`, transitions, score recording | ~700 |
| `src/ui/OverlaySystem.ts` | `uiOverlay`, `uiToasts`, overlay rendering | ~1,500 |
| `src/ui/HUD.ts` | HUD rendering, aiming arrow, shot counter | ~600 |
| `src/main.ts` (residual) | Boot, wiring, event registration | ~800 |

**Decomposition Strategy:**

1. **Identify seams** — find the top-level function boundaries in `main.ts` that correspond
   to each module's responsibility. Use `// ===` section comments already in the file as guides.
2. **Extract leaf modules first** — start with modules that have no circular dependencies
   (e.g., `PhysicsEngine` depends on types only; `HUD` depends on `COLORS`).
3. **Move one module at a time** — move the functions, run `npm run test && npm run build` after
   each extraction before proceeding.
4. **Use barrel re-exports** temporarily to avoid changing call sites in `main.ts` until all
   modules are extracted.
5. **Delete the barrel** after all call sites are updated to import from their canonical module.

### Proposed Module Boundaries — `src/editor/levelEditor.ts`

| New Module | Extracted Responsibility |
|------------|--------------------------|
| `src/editor/tools/ToolManager.ts` | Tool state machine, tool config, pending confirm flags |
| `src/editor/tools/PolygonTool.ts` | Polygon drawing, `finishPolygon`, winding fix |
| `src/editor/history/UndoStack.ts` | Undo/redo snapshot management |
| `src/editor/overlays/CourseCreator.ts` | Course Creator overlay |
| `src/editor/overlays/DeletePicker.ts` | Level picker and delete flow |
| `src/editor/levelEditor.ts` (residual) | Top-level wiring, canvas event registration |

---

## Issue Tracker Mapping

| Wave | Finding IDs | Approx. Effort |
|------|-------------|----------------|
| Wave 0 | F3-06, F3-07, F3-08 | 1–2 hours |
| Wave 1 | F3-01/02, G4-06, G4-01, P1-01–04/06/08/18, E2-01/23, L5-01/02/04/14/20 | 1–2 days |
| Wave 2 | G4-07/08/09/11, F3-10/11/12/15/16, E2-02–05/11/12, L5-09–12/18/19, A-01/02/03/09 | 2–3 days |
| Wave 3 | All Low-severity + debug artifacts + docs | 1 day |
| Wave 4 | Test suite gaps | 1–2 days |
| Wave 5 | Module decomposition | 3–5 days |

**Total estimated remediation effort: ~10–14 engineering days** (excluding unimplemented features
in Section 2 of `CODE_AUDIT.md`, which are tracked separately in `docs/TODO.md`).

---

## Out of Scope (This Plan)

The following items from Section 2 of `CODE_AUDIT.md` are **new feature work**, not remediation.
They remain tracked in `docs/TODO.md` and are not addressed here:

- Boosters, Tunnels, Breakable Walls, Moving Obstacles
- Leaderboard UI integration
- Quick Play / Level of the Day
- Course Creator persistence and runtime integration
- Audio (sand roll SFX, background music)

---

*Once this plan is approved, work begins with Wave 0. Each wave gets its own PR with a
CHANGELOG.md entry.*
