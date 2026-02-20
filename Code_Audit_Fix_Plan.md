# Vector Putt — Code Audit Remediation Plan

> **Status:** Ready for execution
> **Scope:** 109 documented findings across `docs/BUG_SWEEP.md` + Firebase Auth migration + test coverage + monolith refactor
> **Source audit:** `CODE_AUDIT.md` (2026-02-18)
> **Execution model:** Sequential waves with mandatory code-review gate between each wave. A wave may not begin until the previous wave's code review passes with zero blocking issues.

---

## Code Review Gate Protocol

**Every wave ends with the following mandatory loop before the next wave may begin:**

1. The implementing sub-agent commits all changes to a branch named `fix/wave-N`.
2. A **`code-reviewer`** sub-agent is dispatched with the diff and the wave's acceptance criteria.
3. The reviewer must explicitly output one of:
   - `WAVE PASSED` — zero blocking issues; proceed to next wave.
   - `WAVE BLOCKED — N issues` — list of blocking issues with file:line references.
4. If `WAVE BLOCKED`, the implementing sub-agent receives the reviewer's issue list and produces a fix commit. The review loop repeats until `WAVE PASSED`.
5. Only after `WAVE PASSED` is recorded does the orchestrator dispatch the next wave's agent(s).

**Reviewer instructions for every wave:**
- Run `npm run test` — all tests must pass (no regressions).
- Run `npm run build` — production bundle must succeed.
- Verify all acceptance criteria listed in the wave section are met.
- Flag any new `as any`, empty `catch {}`, or fire-and-forget async calls introduced by the wave.
- Flag any console.log statements added (excluding `console.error` for genuine errors).
- Check that no hardcoded secrets, test credentials, or `window.*` admin exposure was added.

---

## Wave Dependency Graph

```
Wave 1 (Security + Firebase Auth)
    │
    ├──▶ Wave 2A (Firebase Stores)  ──┐
    └──▶ Wave 2B (Editor Bugs)      ──┤ both finish
                                      │
                                  Wave 3 (Core Game Logic — main.ts)
                                      │
                              ┌───────┴───────┐
                         Wave 4 (Tests)   Wave 5 (Cleanup)
                              └───────┬───────┘
                                      │
                                  Wave 6 (Monolith Refactor)
```

Waves 2A and 2B run **in parallel** (different file trees).
Waves 4 and 5 run **in parallel** (Wave 4 adds new files; Wave 5 edits existing).

---

## Wave 1 — Critical Security + Firebase Auth Foundation

**Sub-agent:** `typescript-pro`
**Branch:** `fix/wave-1`
**Must complete before:** everything else
**Parallel:** No — sequential foundation

### Context

Three critical CVEs and one high-severity identity forgery are live in production.
Additionally, the forgeable `localStorage`-based `userId` (F3-09) fundamentally requires
Firebase Anonymous Authentication to close properly, and that identity layer is used as
a pre-condition for the Wave 2A admin-gate fixes.

### Tasks

#### 1.1 — Remove "admin" name auto-promotion (F3-08)

**File:** `src/main.ts:63–65` and `src/main.ts:73`

Remove both branches that check `name.toLowerCase() === 'admin'` and silently promote
the user to admin role. Admin role must only be set by an existing admin via the admin
panel. The silent `catch {}` on the promotion must also be removed.

```ts
// DELETE these lines entirely:
if (name.toLowerCase() === 'admin' && match.role !== 'admin') {
  try { await firebaseManager.users.toggleRole(match.id); match.role = 'admin'; } catch {}
}

// AND this fallback:
const defaultRole = (name.toLowerCase() === 'admin') ? 'admin' : 'user';
// Replace with:
const defaultRole = 'user';
```

#### 1.2 — Gate `adminCleanup` window exposure behind auth (F3-06)

**File:** `src/firebase/AdminCleanup.ts:312–315`

Remove the unconditional `window.adminCleanup` assignment at module-load time.
Add a new exported function `exposeAdminCleanupIfAuthorized(role: string): void`
that only attaches the object when `role === 'admin'`.

```ts
// REMOVE:
if (typeof window !== 'undefined') {
  (window as any).adminCleanup = adminCleanup;
}

// ADD:
export function exposeAdminCleanupIfAuthorized(role: string): void {
  if (typeof window !== 'undefined' && role === 'admin') {
    (window as any).adminCleanup = adminCleanup;
  }
}
```

Update the call-site in `src/main.ts` to call `exposeAdminCleanupIfAuthorized(currentUserRole)`
after the user's role is confirmed from Firebase (post-auth).

#### 1.3 — Add admin role guard to `DatabaseCleanup.cleanup()` (F3-07)

**File:** `src/firebase/DatabaseCleanup.ts:43`

Add a role assertion at the very top of `cleanup()` before any writes occur.
Thread `currentUserRole` through `AdminCleanup` → `DatabaseCleanup`.

```ts
async cleanup(options: CleanupOptions = {}): Promise<CleanupReport> {
  if (this.currentUserRole !== 'admin') {
    throw new Error('DatabaseCleanup.cleanup() requires admin role');
  }
  // ... existing body
}
```

Add `currentUserRole: string` as a constructor parameter or method parameter on `AdminCleanup`
and `DatabaseCleanup`. Update the `AdminCleanup` constructor to accept and store it, and pass
it down to `DatabaseCleanup` on each invocation.

#### 1.4 — Migrate to Firebase Anonymous Authentication (F3-09)

**Files:** `src/main.ts:2395–2400`, `src/firebase/index.ts` (or new `src/auth/UserIdentity.ts`),
`src/firebase/config.ts`

Replace the client-generated `localStorage` identity with Firebase Anonymous Auth UID.

Steps:
1. In `src/firebase/config.ts` (or `index.ts`), call `signInAnonymously(auth)` on app init.
   Export `getCurrentUserId(): string` that returns `getAuth().currentUser!.uid`.
2. Replace `getUserId()` in `src/main.ts` with `getCurrentUserId()`.
3. `saveUserProfile()` may still persist the UID to `localStorage` as a cache for offline
   display, but must never generate a new random id — it must always source from Firebase Auth.
4. Existing records in Firebase keyed by old `user_*` IDs are a data migration concern
   (out of scope for this wave — document as a known migration note in `docs/MIGRATION_NOTES.md`).

```ts
// src/firebase/index.ts (add):
import { getAuth, signInAnonymously } from 'firebase/auth';

export async function initAuth(): Promise<string> {
  const auth = getAuth();
  const result = await signInAnonymously(auth);
  return result.user.uid;
}

export function getCurrentUserId(): string {
  const auth = getAuth();
  if (!auth.currentUser) throw new Error('Auth not initialized');
  return auth.currentUser.uid;
}
```

### Acceptance Criteria — Wave 1

- [ ] `window.adminCleanup` is `undefined` in browser console before any user logs in.
- [ ] `window.adminCleanup` is defined in browser console only after a user with role `'admin'` authenticates.
- [ ] Setting display name to `"admin"` (any case) does NOT promote the user to admin.
- [ ] `DatabaseCleanup.cleanup()` throws if called without an admin role argument.
- [ ] `getUserId()` no longer exists; all call-sites use `getCurrentUserId()` or equivalent.
- [ ] The generated `userId` is a Firebase UID (starts with no `user_` prefix and is not random-seeded).
- [ ] `npm run test` passes.
- [ ] `npm run build` passes.

### Code Review Gate — Wave 1

Reviewer (`code-reviewer` sub-agent) checks:
- All four acceptance criteria above are met with evidence.
- No new `window.*` exposures introduced.
- `signInAnonymously` is awaited before any Firebase write in the boot flow.
- The `catch {}` removed from F3-08 is not re-introduced elsewhere.
- Diff shows no regression to the admin panel role-toggle flows.

---

## Wave 2A — Firebase Store Safety

**Sub-agent:** `typescript-pro`
**Branch:** `fix/wave-2a`
**Depends on:** Wave 1 `WAVE PASSED`
**Parallel with:** Wave 2B (different files — no conflicts)

### Context

Covers all Phase 1 type-safety findings in Firebase files, all Phase 3 Firebase/async findings
(excluding the security items already closed in Wave 1), and Phase 2 error-handling findings
specific to Firebase stores.

### Files

`src/firebase/database.ts`, `src/firebase/DatabaseCleanup.ts`,
`src/firebase/FirebaseLeaderboardStore.ts`, `src/firebase/FirebaseLevelStore.ts`,
`src/firebase/FirebaseUsersStore.ts`, `src/firebase/FirebaseScoreStore.ts`,
`src/firebase/FirebaseCourseStore.ts`

### Tasks

#### Type Safety (Phase 1)

| ID | File:Line | Fix |
|---|---|---|
| P1-06 | `FirebaseLevelStore.ts:203` | Replace `Map.get()!` non-null assertion with explicit `undefined` guard and early return |
| P1-07 | `DatabaseCleanup.ts:106,189` | Same pattern — guard before use, throw or log if missing |
| P1-08 | `FirebaseLeaderboardStore.ts:203` | Guard `existing` entry before access; return early if `undefined` |
| P1-09 | `FirebaseLevelStore.ts:76,79` | Replace `as any` optional method probe with `typeof obj.method === 'function'` check |
| P1-10 | `FirebaseUsersStore.ts:156` | Remove `createUser` cast to `any`; fix the signature mismatch properly |
| P1-11 | `FirebaseUsersStore.ts:292,304` | Remove `as any` re-cast of typed `UsersDoc`; access fields via typed properties |
| P1-12 | `FirebaseCourseStore.ts:30` | Remove `as any` on `FirebaseCourse` field access; use proper typed access |
| P1-13 | `FirebaseCourseStore.ts:48` | Remove widening via `as any` on `Omit<FirebaseCourse,'id'>` |
| P1-14 | `FirebaseCourseStore.ts:55` | Remove `updates as any` and typed fallback object widening |
| P1-18 | `database.ts:33` | Change `FirebaseLevel.data` type from `any` to `unknown`; add `validateLevelData(data: unknown)` parse guard that throws on malformed input |
| P1-19 | `database.ts:64` | Replace open `[key: string]: any` index on `FirebaseSettings` with all known fields; remove the index signature |

#### Firebase & Async Safety (Phase 3)

| ID | File:Line | Fix |
|---|---|---|
| F3-01 | `database.ts:388` | Wrap `ensureLeaderboard` + `upsertLeaderboardEntry` in a Firebase Transaction |
| F3-02 | `FirebaseLeaderboardStore.ts:184` | Wrap read-modify-write in `updateBoard` in a Firebase Transaction |
| F3-03 | `database.ts:214` | Merge the two separate `get` calls in `updateLevel` into a single atomic check |
| F3-04 | `database.ts:246` | Same for `deleteLevel` — one atomic existence check |
| F3-05 | `DatabaseCleanup.ts:96` | Capture snapshot once before the loop; only operate on those keys; ignore records inserted after snapshot |
| F3-10 | `FirebaseUsersStore.ts:165` | Remove optimistic cache push; only push to cache after Firebase returns the real push-key |
| F3-11 | `FirebaseScoreStore.ts:88` | Add `onValue` real-time listener to invalidate score cache on remote change |
| F3-12 | `FirebaseLeaderboardStore.ts:63` | Add `onValue` listener for `boardCache`; stop serving stale rankings |
| F3-13 | `database.ts:33` | Validate `FirebaseLevel.data` against schema at read-time (ties into P1-18 fix) |
| F3-15 | `DatabaseCleanup.ts:384` | Replace `/dev/i` regex with an explicit `isTestRecord(record)` predicate that checks test-specific fields (e.g. `isTest: true` flag), never user display names |
| F3-16 | `DatabaseCleanup.ts:176` | Re-fetch live user snapshot in orphan detection instead of reusing stale snapshot |
| F3-18 | `FirebaseUsersStore.ts:73` | Add `await` to `ensureAdminInvariant` call |
| F3-19 | `FirebaseUsersStore.ts:296` | Replace create-then-delete import flow with update-in-place or wrap in a transaction to prevent duplicate `onUsersChange` triggers |

#### Error Handling (Phase 2)

| ID | File:Line | Fix |
|---|---|---|
| E2-21 | `FirebaseUsersStore.ts` (migration) | Replace empty catch with `console.error(err)` + user-visible toast |
| E2-22 | `FirebaseUsersStore.ts:156–160` | Propagate `createUser` Firebase errors with message; do not swallow |

### Acceptance Criteria — Wave 2A

- [ ] Zero `as any` in `src/firebase/` (run: `grep -rn 'as any' src/firebase/` — should return 0).
- [ ] Zero non-null assertions (`!`) on `Map.get()` results.
- [ ] `FirebaseLevel.data` type is `unknown`; callers must validate before use.
- [ ] `/dev/i` regex removed from `DatabaseCleanup`; replaced by predicate.
- [ ] `npm run test` passes with no regressions.
- [ ] `npm run build` passes.

### Code Review Gate — Wave 2A

Reviewer checks:
- All `as any` removals in `src/firebase/` are confirmed.
- Transactions are used for all identified race conditions.
- No new fire-and-forget async calls introduced.
- Test file coverage updated where behaviour changed.

---

## Wave 2B — Editor Bug Fixes

**Sub-agent:** `typescript-pro`
**Branch:** `fix/wave-2b`
**Depends on:** Wave 1 `WAVE PASSED`
**Parallel with:** Wave 2A (different files — no conflicts)

### Context

Covers all Phase 5 editor findings (L5-01 through L5-30) and Phase 2 error-handling findings
specific to the editor (`levelEditor.ts`, `importScreenshot.ts`, `filesystem.ts`).

### Files

`src/editor/levelEditor.ts`, `src/editor/importScreenshot.ts`, `src/editor/filesystem.ts`

### Tasks

#### High-Severity Editor Fixes (Phase 5 High)

| ID | File:Line | Fix |
|---|---|---|
| L5-01 | `levelEditor.ts:1556` | Fix `pasteObjects` — only push snapshot; do not truncate the redo chain on paste |
| L5-02 | `levelEditor.ts:1966` | Move undo snapshot in `finishPolygon` to after `setGlobalState` succeeds; removes phantom undo entry on error path |
| L5-04 | `levelEditor.ts:4137` | Clear `pendingTeeConfirm` and `pendingCupConfirm` on every tool switch |
| L5-09 | `importScreenshot.ts:396` | Replace `getContext('2d')!` with null-check; show user-visible error toast on null context |
| L5-14 | `filesystem.ts:33` | Persist last-used directory handle in IndexedDB; on page reload restore from IndexedDB; only fall back to OPFS with a visible warning |
| L5-20 | `levelEditor.ts:4862` | Fix operator precedence: `rotationStartAngle = obj.rot ?? 0` (not `obj.rot || 0` which zeroes on `rot: 0`) |

#### Medium-Severity Editor Fixes (Phase 5 Medium)

| ID | File:Line | Fix |
|---|---|---|
| L5-03 | `levelEditor.ts:5011` | Move undo snapshot push to `mouseup` event (after actual displacement confirmed), not `mousedown` |
| L5-05 | `levelEditor.ts:6476` | Reset `pendingTeeConfirm`/`pendingCupConfirm` in the new-level and load-level flows |
| L5-06 | `levelEditor.ts:149–184` | Fix clockwise winding in `rectLikeToPolygonPoints` — reverse the emitted point order to counter-clockwise |
| L5-07 | `importScreenshot.ts:68` | Fix `polygonArea` shoelace off-by-one with closed flat arrays (last pair must wrap to first point) |
| L5-10 | `importScreenshot.ts:181` | Add `file.size > 0` and image `naturalWidth > 0` guard before starting the pipeline |
| L5-11 | `importScreenshot.ts:533` | Show a distinct warning toast (not success) when falling back to full-canvas fairway |
| L5-12 | `filesystem.ts:102` | Distinguish `AbortError` from real errors; rethrow `AbortError`; display actionable message for real errors |
| L5-18 | `importScreenshot.ts:660` | Cap contour iterator at `maxPoints = 50_000`; show error toast and abort instead of blocking main thread |
| L5-19 | `importScreenshot.ts:533` | Add `Math.max(0, width)` guard on fairway box width to prevent negative-width box |
| L5-21 | `levelEditor.ts:6536` | Compare `authorName` to `currentUser.displayName`, not `userId` |
| L5-22 | `levelEditor.ts:6617` | Use public-only API for non-admin path in level load |
| L5-27 | `levelEditor.ts:7079` | Compute par preview with terrain friction lookups from `levelHeuristics.ts` (`sandAt`, `hillAt`) |

#### Error Handling Fixes — Editor (Phase 2)

| ID | File:Line | Fix |
|---|---|---|
| E2-01 | `levelEditor.ts:4557–4628` | Add `.catch(err => env.showToast(String(err)))` to all 12 fire-and-forget void async calls in toolbar menu |
| E2-02 | `levelEditor.ts:6769` | Wrap `getUserLevels()` call in `openDeletePicker` with `try/catch` |
| E2-03 | `levelEditor.ts:6544,6594,6623,6792,6936` | Replace bare `catch (e)` with `catch (e: unknown)` + `e instanceof Error ? e.message : String(e)` in all 5 locations |
| E2-04 | `levelEditor.ts:1354,1370,1378,1440` | Wrap all Firebase calls in `openCourseCreator` with `try/catch`; show toast on failure |
| E2-05 | `levelEditor.ts:1334` | Wrap `getAllLevels()` inside `Promise.all` with a guard; do not let one rejection abort all |
| E2-11 | `filesystem.ts:102–105` | `saveLevelToFilesystem` must throw (or return a typed `Result`) instead of returning bare `false`; update all callers |
| E2-12 | `filesystem.ts:121–124` | Same for `saveLevelAsDownload`; update all callers |
| E2-17 | `importScreenshot.ts:182–356` | Split the monolithic try/catch into distinct labelled phases: file-read, decode, contour, classify — each with its own catch and specific user-visible message |
| E2-18 | `importScreenshot.ts:396` | Covered by L5-09 fix |

#### Low-Severity Editor Fixes (Phase 5 Low)

| ID | File:Line | Fix |
|---|---|---|
| L5-08 | `importScreenshot.ts:848` | Fix the duplicate shoelace off-by-one in `isPerimeterPoly` (same fix as L5-07) |
| L5-13 | `filesystem.ts:171` | Replace empty catch in `loadBundledLevels` with `console.error` log |
| L5-15 | `filesystem.ts:315` | Add validation in `validateLevelData` to reject tee/cup at identical coordinates |
| L5-16 | `filesystem.ts:363` | Validate `oneWayWalls` for positive `w`/`h` in `validateLevelData` |
| L5-17 | `filesystem.ts:549` | Clamp tee/cup inset by ball/cup radius, not to canvas edge |
| L5-23 | `levelEditor.ts:6668` | Fix ownership filter — compare using user ID only, not display name |
| L5-24 | `levelEditor.ts:6877` | Coalesce three rapid toasts into a single summary toast |
| L5-25 | `levelEditor.ts:6948` | Slugify non-ASCII titles before using as filename (fallback to `level.json` only if slug is empty) |
| L5-26 | `levelEditor.ts:7010` | Remove duplicate `par` assignment in `editMetadata` legacy path |
| L5-28 | `levelEditor.ts:7297` | Replace magic-pixel offset in context menu bullet with a layout constant |
| L5-29 | `levelEditor.ts:7327` | Guard `convertToPolygon` — check that the hit target is not a `oneWayWall` before operating |
| L5-30 | `levelEditor.ts:7500` | Replace `|| 1e-6` guard with `Math.abs(edge) < 1e-9` to catch non-zero near-zero values |

### Acceptance Criteria — Wave 2B

- [ ] `pasteObjects` does not wipe redo chain; undo/redo round-trips verified.
- [ ] `pendingTeeConfirm`/`pendingCupConfirm` are reset on tool switch.
- [ ] `getContext('2d')` null case handled; no unhandled exception on unsupported browsers.
- [ ] Contour pipeline capped at 50,000 points; main thread remains responsive.
- [ ] `saveLevelToFilesystem` and `saveLevelAsDownload` no longer return silent `false` on real errors.
- [ ] `npm run test` passes.
- [ ] `npm run build` passes.

### Code Review Gate — Wave 2B

Reviewer checks:
- All 12 fire-and-forget calls in the toolbar have `.catch` handlers.
- `catch (e)` replaced with `catch (e: unknown)` in all 5 locations.
- Winding fix in `rectLikeToPolygonPoints` confirmed counter-clockwise by unit test.
- No new empty `catch {}` blocks introduced.

---

## Wave 3 — Core Game Logic (`main.ts`)

**Sub-agents:** `typescript-pro` × 2 (Agent A: state/loop/rendering; Agent B: input/types/UI)
**Branch:** `fix/wave-3`
**Depends on:** Wave 2A `WAVE PASSED` AND Wave 2B `WAVE PASSED`
**Parallel:** Agent A and Agent B may work on non-overlapping line ranges simultaneously; coordinate via branch sub-commits

### Context

All Phase 4 core game logic findings, remaining Phase 1 type-safety issues in `main.ts`,
and the Phase 2/Phase 3 findings that live in `main.ts`. This is the largest wave by line-count
since `main.ts` is ~11K lines.

### Files

`src/main.ts`, `src/UsersStore.ts`

---

### Agent A — State Machine, Game Loop, Rendering, Memory

#### State Machine Fixes (Phase 4)

| ID | File:Line | Fix |
|---|---|---|
| G4-01 | `main.ts:10601` | Set `gameState='play'` only after level data is confirmed written to the game model, not before |
| G4-02 | `main.ts:10928` | `await loadLevel(...)` before executing the sunk→play transition |
| G4-03 | `main.ts:10893` | Remove duplicate `userLevels` keydown block; verify Escape handler is reachable |
| G4-04 | `main.ts:10618` | Only wipe `courseScores` on a fresh course start, not on retry; introduce a `freshStart` flag |
| G4-05 | `main.ts:10747` | Move `boot()` score reset inside the appropriate `if` conditional |

#### Rendering & Memory Fixes (Phase 4)

| ID | File:Line | Fix |
|---|---|---|
| G4-06 | `main.ts:10532` | Store the `requestAnimationFrame` handle in a module-level variable; expose `cancelGameLoop()` |
| G4-07 | `main.ts:10528` | Reduce `dt` clamp from `1000ms` to `100ms` to prevent ball tunnelling on tab resume |
| G4-11 | `main.ts:10539` | Implement LRU eviction on `levelCache` — cap at 20 entries; evict the least-recently-used on overflow |
| G4-14 | `main.ts:10819` | Clear `uiOverlay` on Escape key from `'course'` state |

#### Firebase & Async in main.ts (Phase 3)

| ID | File:Line | Fix |
|---|---|---|
| F3-17 | `main.ts:3499` | Handle `recordLevelResult` failure — show error toast; do not show leaderboard as if save succeeded |

---

### Agent B — Input, UI Overlays, Type Safety

#### Input Handling Fixes (Phase 4)

| ID | File:Line | Fix |
|---|---|---|
| G4-08 | `main.ts:10469` | Deduplicate three competing `wheel` listeners on the canvas into one |
| G4-09 | `main.ts:10507,10758` | Merge two anonymous `keydown` listeners on `window` into one dispatch table |
| G4-10 | `main.ts:10405` | Replace hardcoded `8` visible rows with a value calculated from container height |

#### UI Overlay & Debug Fixes (Phase 4)

| ID | File:Line | Fix |
|---|---|---|
| G4-12 | `main.ts:10720` | Log a visible `console.warn` (dev mode only) when `dev:` preload is silently skipped |
| G4-13 | `main.ts:10491` | Gate `testOverlay` and Shift+T debug shortcut behind `import.meta.env.DEV` |

#### Type Safety Fixes in main.ts (Phase 1)

| ID | File:Line | Fix |
|---|---|---|
| P1-01 | `main.ts:830` | Replace `uiOverlay as any` with proper narrowing using the discriminated union |
| P1-02 | `main.ts:9181` | Same fix in render path — use discriminated union narrowing |
| P1-03 | `main.ts:2592` | Remove triple-cast on `OneWayWall.orientation`; fix the underlying NaN path |
| P1-04 | `main.ts:1469` | Remove `as any` polygon conversion; fix the point-format mismatch at its source |
| P1-05 | `main.ts:303` | Change `Promise<any>` return type to concrete type |
| P1-15 | `main.ts` (migration) | Add validated parse for unvalidated `localStorage` migration data before use |
| P1-16 | `main.ts` | Type `level.data` as `unknown`; validate before passing to renderer |
| P1-17 | `main.ts` | Replace `gameState: string` with a discriminated union type `type GameState = 'boot' \| 'play' \| 'sunk' \| 'course' \| ...` |
| P1-21 | `main.ts` | Replace loose equality (`==`) and falsy checks on values that could legitimately be `0` with strict `=== 0` or `!= null` as appropriate |

#### Error Handling in main.ts (Phase 2)

| ID | File:Line | Fix |
|---|---|---|
| E2-23 | `main.ts` (admin panel) | Await role-toggle and user-enable handlers; show toast on failure; prevent UI/DB state divergence |

#### UsersStore Fixes (Phase 4)

| ID | File:Line | Fix |
|---|---|---|
| G4-15 | `UsersStore.ts:138` | Remove dead self-demotion guard in `toggleRole` |
| G4-16 | `UsersStore.ts:75` | Replace silent `saveToLocal` error swallow with `console.error` (and optionally bubble up) |
| G4-17 | `UsersStore.ts:98` | Add secondary sort key (e.g. `id`) to `getAll()` for stable ordering on equal `createdAt` |

### Acceptance Criteria — Wave 3

- [ ] `gameState` is a discriminated union type; invalid states cause a TypeScript compile error.
- [ ] The `rAF` loop handle is stored; `cancelGameLoop()` exists and works.
- [ ] `dt` clamp is `<= 100ms`; confirmed by unit test that exercises large `dt` values.
- [ ] Only one `keydown` listener on `window`; only one `wheel` listener on canvas.
- [ ] `testOverlay` is inaccessible in a production build (`import.meta.env.DEV` gate confirmed).
- [ ] `npm run test` passes.
- [ ] `npm run build` passes.

### Code Review Gate — Wave 3

Reviewer checks:
- `gameState` type is fully discriminated — no `string` widening escape hatch.
- `as any` count in `main.ts` is lower than before the wave (net reduction).
- No duplicate event listener registrations remain.
- Admin panel handlers are all awaited with catch.

---

## Wave 4 — Test Coverage

**Sub-agent:** `typescript-pro`
**Branch:** `fix/wave-4`
**Depends on:** Wave 3 `WAVE PASSED`
**Parallel with:** Wave 5

### Context

~12 significant modules are untested. This wave adds the missing test suites.
Tests use **Vitest** with `jsdom`. Mock all Firebase calls using `vi.mock`. No real network calls.

### New Test Files

| File | Coverage Target | Finding Refs |
|---|---|---|
| `src/__tests__/Physics.test.ts` | Ball energy loss per bounce; deterministic angle-in/angle-out for wall collisions; no tunnelling for `dt <= 100ms` | `TODO.md:461–462` |
| `src/__tests__/TerrainFriction.test.ts` | Sand friction, rough friction, grass normal friction table; `sandAt(x,y)` and `hillAt(x,y)` lookup correctness | `TODO.md:463` |
| `src/__tests__/WaterPenalty.test.ts` | Water detection at ball position; stroke penalty applied (+1); ball reset to last valid position | `TODO.md:464` |
| `src/__tests__/LevelLoader.test.ts` | Schema validation: required fields present; bad data shapes rejected; XSS/injected strings in `level.data` rejected; negative wall dimensions rejected; collocated tee/cup rejected | `TODO.md:466` |
| `src/__tests__/FirebaseLeaderboardStore.test.ts` | `updateBoard` with concurrent writes (transaction tested); `getTopN` ordering; `ensureLeaderboard` idempotency; board creation on new level save | `TODO.md:253` |
| `src/__tests__/AdminFlows.test.ts` | `DatabaseCleanup.cleanup()` throws without admin role; `AdminCleanup` window exposure absent before auth; role toggle awaited; user enable/disable state sync | `TODO.md:254` |
| `src/__tests__/FirebaseCourseStore.test.ts` | Expand existing stub — cover create, read, update, delete, list; overlay logic (mocked) | `PROGRESS.md:401` |
| `src/__tests__/ImportScreenshot.test.ts` | Expand existing — contour cap at 50K; null canvas context; fallback fairway box non-negative width; shoelace area for open vs. closed poly | `TODO.md:65` |
| `src/__tests__/GameStateMachine.test.ts` | Transitions: `boot→play`, `play→sunk`, `sunk→play`, retry (scores not wiped), fresh start (scores wiped), `course` Escape clears overlay | `TODO.md:467` |

### Test Authoring Guidelines

- Each `describe` block covers one module.
- Each `it` block tests exactly one behaviour.
- Mock Firebase using `vi.mock('firebase/database', ...)`.
- Mock `localStorage` in `beforeEach` using `vi.stubGlobal('localStorage', ...)`.
- Do not share mutable state between `it` blocks — reset in `beforeEach`.
- Assert on both the happy path and the failure/edge path for every test.

### Acceptance Criteria — Wave 4

- [ ] All 9 new test files exist and pass.
- [ ] Total test count increases by at least 60 new `it()` cases.
- [ ] Zero existing tests broken.
- [ ] `npm run coverage` shows >= 60% line coverage for the new modules (target; not a hard gate).
- [ ] `npm run test` passes.

### Code Review Gate — Wave 4

Reviewer checks:
- No real network calls in tests (all Firebase mocked).
- No test shares state with another test.
- Failure paths are tested, not just happy paths.
- Test names describe behaviour, not implementation details.

---

## Wave 5 — Cleanup & Polish

**Sub-agent:** `typescript-pro`
**Branch:** `fix/wave-5`
**Depends on:** Wave 3 `WAVE PASSED`
**Parallel with:** Wave 4

### Context

Mechanical cleanup of debug artifacts, stub functions, switch defaults, and placeholder comments.
Does NOT touch logic — pure cleanup only.

### Tasks

#### 5.1 — Console Statement Cleanup (342 instances)

**Strategy: selective**
- **Remove:** pure debug `console.log` traces (e.g. `console.log('showUiList called with...')`).
- **Gate with `import.meta.env.DEV`:** all `[DEV]`-prefixed logs (e.g. `console.log('[DEV] App boot...')`).
- **Keep as-is:** all `console.error` and `console.warn` that indicate genuine runtime errors.

Run `grep -n "console\.log" src/main.ts src/editor/levelEditor.ts` to enumerate targets.
Do not touch `console.log` statements in test files.

#### 5.2 — Stub Functions (6 instances)

**File:** `src/main.ts:4453,4455,4684,4686,5202,5204`

`setGridSize: () => {}` and `setShowGrid: () => {}` appear in three separate object literals.
Determine if the feature is intentionally deferred:
- If deferred: replace `() => {}` with `() => { /* TODO: grid resize not yet implemented — tracked in TODO.md:xxx */ }` and add a tracking comment.
- If the feature was removed: delete the key from the object literal entirely and update call-sites.

Do not silently leave a no-op with no comment.

#### 5.3 — Switch Statement Defaults (3 instances)

| File:Line | Action |
|---|---|
| `src/main.ts:3847` | Add `default: { const _exhaustive: never = action; throw new Error(\`Unhandled action: \${String(_exhaustive)}\`); }` |
| `src/editor/levelEditor.ts:7307` | Same pattern |
| `src/editor/importScreenshot.ts:418` | Same pattern |

#### 5.4 — Placeholder Comments (4 instances)

| File:Line | Action |
|---|---|
| `src/main.ts:7596` | Resolve or replace with a `// TODO(#issue): ...` comment referencing a tracking issue |
| `src/main.ts:10314` | Same |
| `src/editor/levelEditor.ts:6182` | Add `// TODO: Angled Corridor stamp — unimplemented. See TODO.md:199` |
| `src/editor/levelEditor.ts:6535` | Verify if the author name backfill logic is complete; document what remains |

#### 5.5 — Hardcoded Identity Constant

**File:** `src/main.ts:4120`

Replace `authorId === 'system'` and `author === 'Game Developer'` with a typed constant:

```ts
const SYSTEM_AUTHOR_ID = 'system' as const;
const SYSTEM_AUTHOR_NAME = 'Game Developer' as const;
```

Use the constants everywhere these strings appear.

#### 5.6 — Missing Explicit Return Types (P1-20)

Add explicit return types to all exported functions and public methods flagged in the audit
that are currently missing them. Run `npm run build` to confirm TypeScript is satisfied.

### Acceptance Criteria — Wave 5

- [ ] `grep -rn "console\.log\('\[DEV\]" src/` returns only lines wrapped in `import.meta.env.DEV`.
- [ ] All three switch statements have exhaustive `default` clauses.
- [ ] No `() => {}` stubs remain without a comment explaining the deferral.
- [ ] `SYSTEM_AUTHOR_ID` and `SYSTEM_AUTHOR_NAME` constants defined and used.
- [ ] `npm run test` passes.
- [ ] `npm run build` passes.

### Code Review Gate — Wave 5

Reviewer checks:
- No logic changed — only cosmetic/cleanup edits (diff review).
- No `console.error` or `console.warn` removed.
- Switch defaults use the `never` exhaustiveness pattern (not just `break` or `return`).
- No new empty `catch {}` introduced.

---

## Wave 6 — Monolith Refactoring

**Sub-agent Phase 1:** `refactor-planner` — analysis and extraction plan
**Sub-agent Phase 2:** `typescript-pro` — execution
**Branch:** `fix/wave-6`
**Depends on:** Wave 4 `WAVE PASSED` AND Wave 5 `WAVE PASSED`
**Parallel:** No — final wave; sequential

### Context

`src/main.ts` (~11K lines) and `src/editor/levelEditor.ts` (~7.5K lines) are root causes of
many of the bugs in this audit. The refactor wave extracts self-contained logical modules into
separate files to reduce future defect surface and enable focused testing.

**Constraint:** Each extraction must keep all existing tests green. Extract one module → run
tests → commit. Never extract multiple modules in a single commit.

### Phase 1 — `refactor-planner` Sub-Agent Deliverable

The planner sub-agent must produce a detailed extraction plan as
`docs/plans/2026-02-18-monolith-extraction.md` before Phase 2 begins.

The planner must:
1. Read `src/main.ts` in full and identify the exact line ranges for each proposed module.
2. Identify all cross-module dependencies (imports needed, shared state to expose).
3. Specify the exact public API (exported functions/types) for each new module.
4. Confirm that extracted modules do not create circular imports.
5. Sequence the extractions in dependency order (most leaf-like module first).

### Phase 2 — Proposed Extractions

#### From `src/main.ts`

| New Module | Contents to Extract | Key Exports |
|---|---|---|
| `src/auth/UserIdentity.ts` | Firebase Auth wrapper, `getCurrentUserId()`, `userProfile` persistence (builds on Wave 1 work) | `getCurrentUserId`, `getUserProfile`, `saveUserProfile` |
| `src/game/GameState.ts` | `GameState` discriminated union type, `gameState` variable, all state transition functions, `boot()` | `GameState`, `getGameState`, `transitionTo` |
| `src/game/PhysicsEngine.ts` | Ball physics loop, collision detection, terrain friction application | `stepPhysics`, `detectCollision`, `applyFriction` |
| `src/game/InputController.ts` | All `keydown`, `wheel`, `mousedown/up/move` listener setup and teardown | `initInput`, `destroyInput` |
| `src/game/Renderer.ts` | Canvas draw calls, `rAF` loop, `dt` clamping, `cancelGameLoop` | `startGameLoop`, `cancelGameLoop`, `renderFrame` |
| `src/game/LevelCache.ts` | `levelCache` Map + LRU eviction logic | `getLevelCached`, `evictLevel`, `clearLevelCache` |
| `src/ui/OverlayManager.ts` | `uiOverlay` discriminated union + all `showUi*()` functions | `showUiList`, `showUiLoadLevels`, `clearOverlay`, `UiOverlay` type |

#### From `src/editor/levelEditor.ts`

| New Module | Contents to Extract | Key Exports |
|---|---|---|
| `src/editor/UndoRedo.ts` | History stack, `pushSnapshot`, `undo`, `redo`, redo-chain management | `pushSnapshot`, `undo`, `redo`, `getHistoryDepth` |
| `src/editor/ToolController.ts` | Tool switching logic, `pendingTeeConfirm`/`pendingCupConfirm` flags, tool dispatch table | `switchTool`, `getCurrentTool`, `clearPendingConfirms` |
| `src/editor/GeometryHelpers.ts` | Winding utilities, polygon conversion, `rectLikeToPolygonPoints`, `polygonArea` | `rectLikeToPolygonPoints`, `polygonArea`, `isClockwise` |
| `src/editor/SaveLoadFlow.ts` | Save/load/delete/export orchestration functions (Firebase + filesystem) | `saveLevel`, `loadLevel`, `deleteLevel`, `exportLevel` |

### Acceptance Criteria — Wave 6

- [ ] `src/main.ts` line count reduced by at least 30% (target: ~7,700 lines or fewer).
- [ ] `src/editor/levelEditor.ts` line count reduced by at least 25% (target: ~5,600 lines or fewer).
- [ ] All existing tests pass after each individual extraction commit.
- [ ] No circular imports between new modules (verify with `npm run build` — bundler will catch cycles).
- [ ] Each new module has at least one unit test covering its exported API.
- [ ] `npm run test` passes.
- [ ] `npm run build` passes.

### Code Review Gate — Wave 6

Reviewer checks:
- Each module extraction was committed individually (not one giant commit).
- No behaviour changed — only file organisation (diff review per module).
- Public APIs of new modules are fully typed with no `any`.
- Tests pass at every intermediate commit (check git log).
- Line count reduction targets met.

---

## Summary Table

| Wave | Sub-Agent(s) | Findings Closed | Parallel? | Gate |
|---|---|---|---|---|
| **1 — Critical Security** | `typescript-pro` ×1 | F3-06, F3-07, F3-08, F3-09 (4) | Sequential (first) | `code-reviewer` |
| **2A — Firebase Stores** | `typescript-pro` ×1 | P1-06–P1-14, P1-18–P1-19, F3-01–F3-05, F3-10–F3-13, F3-15–F3-16, F3-18–F3-19, E2-21–E2-22 (~28) | Parallel with 2B | `code-reviewer` |
| **2B — Editor Bugs** | `typescript-pro` ×1 | L5-01–L5-30, E2-01–E2-05, E2-11–E2-12, E2-17–E2-18 (~32) | Parallel with 2A | `code-reviewer` |
| **3 — Core Game Logic** | `typescript-pro` ×2 (A+B) | G4-01–G4-17, P1-01–P1-05, P1-15–P1-17, P1-21, E2-23, F3-17 (~26) | Sequential after 2 | `code-reviewer` |
| **4 — Test Coverage** | `typescript-pro` ×1 | 9 new test suites, ~12 untested modules | Parallel with 5 | `code-reviewer` |
| **5 — Cleanup & Polish** | `typescript-pro` ×1 | 342 console logs, 6 stubs, 3 switch defaults, misc | Parallel with 4 | `code-reviewer` |
| **6 — Monolith Refactor** | `refactor-planner` + `typescript-pro` | Structural debt (root cause of ~40% of bugs) | Sequential (final) | `code-reviewer` |

**Total documented findings addressed:** 109
**Additional improvements:** Firebase Auth migration, 9 new test suites, selective console cleanup, monolith extraction

---

## Open Design Questions

These require a human decision before the relevant wave begins:

| Question | Blocks | Section |
|---|---|---|
| Should the "DEV" watermark be kept or removed entirely? | Wave 5 console cleanup scope | `TODO.md:433` |
| Tiled (TMX/JSON) vs. custom level JSON format for MVP? | Wave 4 `LevelLoader.test.ts` schema definition | `PROGRESS.md:432` |
| Hole capture radius: exact center entry or proximity threshold? | Wave 4 `Physics.test.ts`, `WaterPenalty.test.ts` | `PROGRESS.md:431` |

---

## References

- `CODE_AUDIT.md` — source audit with all 109 findings
- `docs/BUG_SWEEP.md` — full findings with code snippets
- `AGENTS.md` — project conventions and CI commands
- `TODO.md` / `PROGRESS.md` — tracking references cited per finding
