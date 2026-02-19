# Code Audit — Vector Putt (MiniGolf)

**Date:** 2026-02-18
**Scope:** Full codebase — `src/`, `src/editor/`, `src/firebase/`, docs, and tracking files
**Method:** Automated static analysis + documentation cross-reference via sub-agents
**Status:** All 5 audit phases complete — 109 total findings across `docs/BUG_SWEEP.md`

---

## Executive Summary

The codebase is a functional mini-golf game carrying substantial technical debt concentrated in two
monolith files (`src/main.ts` at ~11K lines and `src/editor/levelEditor.ts` at ~7.5K lines). The
five-phase bug sweep documented **109 distinct findings**: 3 critical security vulnerabilities, 37
high-severity bugs, 43 medium-severity issues, and 26 low-severity items. There are also 30+
unimplemented planned features, 202 `as any` type bypasses, ~145 empty catch blocks, and a
significant backlog of missing tests.

---

## Table of Contents

1. [Critical Security Vulnerabilities](#1-critical-security-vulnerabilities)
2. [Unimplemented Features](#2-unimplemented-features)
3. [Stub & Placeholder Code](#3-stub--placeholder-code)
4. [Phase 1 — Type Safety Findings](#4-phase-1--type-safety-findings)
5. [Phase 2 — Error Handling Findings](#5-phase-2--error-handling-findings)
6. [Phase 3 — Firebase & Async Findings](#6-phase-3--firebase--async-findings)
7. [Phase 4 — Core Game Logic Findings](#7-phase-4--core-game-logic-findings)
8. [Phase 5 — Editor Logic Findings](#8-phase-5--editor-logic-findings)
9. [Debug Artifacts](#9-debug-artifacts)
10. [Incomplete Switch Statements](#10-incomplete-switch-statements)
11. [Incomplete Tests](#11-incomplete-tests)
12. [Open Design Questions](#12-open-design-questions)
13. [Documentation Gaps](#13-documentation-gaps)
14. [Summary Table](#14-summary-table)

---

## 1. Critical Security Vulnerabilities

These issues exist in the client-side code and rely entirely on Firebase Security Rules (not in
this repo) as the only barrier.

---

### F3-06 — `adminCleanup` Exposed Unconditionally on `window`

| Field | Detail |
|---|---|
| **Severity** | Critical |
| **File:Line** | `src/firebase/AdminCleanup.ts:312–314` |

```ts
if (typeof window !== 'undefined') {
  (window as any).adminCleanup = adminCleanup;
}
```

**Problem:** `adminCleanup` is attached to `window` at module-load time, before any user
authenticates. Any visitor who opens the browser console can call `adminCleanup.quickCleanup()` or
`adminCleanup.removeTestDataOnly()` to execute **destructive, non-dry-run database operations**
with no role check, no confirmation, and no undo.

---

### F3-07 — `DatabaseCleanup` Performs Destructive Writes Without Role Verification

| Field | Detail |
|---|---|
| **Severity** | Critical |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:43–90` |

```ts
async cleanup(options: CleanupOptions = {}): Promise<CleanupReport> {
  // No check for current user, no role assertion, no admin gate
  await this.cleanupUsers(opts);
  await this.cleanupLevels(opts);
  await this.removeTestData(opts);
```

**Problem:** `DatabaseCleanup.cleanup()` calls `deleteUser`, `deleteLevel`, `updateUser`, and
`updateLevel` directly with no authentication check in client code. Access control is entirely
delegated to Firebase Security Rules.

---

### F3-08 — Any User Named "admin" Is Auto-Promoted to Admin Role

| Field | Detail |
|---|---|
| **Severity** | Critical |
| **File:Line** | `src/main.ts:63–65` |

```ts
if (name.toLowerCase() === 'admin' && match.role !== 'admin') {
  try { await firebaseManager.users.toggleRole(match.id); match.role = 'admin'; } catch {}
}
```

**Problem:** Any user who sets their display name to `"admin"` (case-insensitive) is automatically
promoted to admin role in Firebase the next time they start the game. No password, token, or second
factor is required. The promotion failure is also silently swallowed (`catch {}`).

---

### F3-09 — User Identity Is Client-Generated and Forgeable

| Field | Detail |
|---|---|
| **Severity** | High |
| **File:Line** | `src/main.ts:2395–2400` |

```ts
function getUserId(): string {
  if (!userProfile.id) {
    userProfile.id = 'user_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    saveUserProfile();
  }
  return userProfile.id;
}
```

**Problem:** All score saves, leaderboard entries, and level authorship use a random string stored
in `localStorage`. Any user can fabricate or replay any `userId` by editing
`localStorage['userProfile']` in DevTools.

---

## 2. Unimplemented Features

Features that are planned and tracked in `PROGRESS.md` / `TODO.md` but have no implementation code.

### 2.1 Physics / Interaction Features (Phase 2)

| Feature | Tracking Reference | Notes |
|---|---|---|
| Boosters / Accelerators (impulse) | `PROGRESS.md:396`, `TODO.md:70` | Listed as "phase 2"; no source code |
| Tunnels / Teleporters (enter/exit mapping) | `PROGRESS.md:397`, `TODO.md:71` | Schema designed (`firebase.md`); not implemented |
| Breakable Walls (red fence, HP system) | `PROGRESS.md:411` | Schema designed; no runtime or editor code |
| Fast Turf / Ice (low-friction strip) | `PROGRESS.md:413` | Schema designed; no runtime or editor code |
| Flowerbed / Garden (no-play zone) | `PROGRESS.md:415` | Behavior not even decided (OOB vs. friction) |
| Hills as Polygons (`hillsPoly`) | `TODO.md:274` | Only rectangle hills exist |
| Chevron / Arrow Bumpers | `TODO.md:277` | Noted from reference screenshots; no code |
| Moving Obstacles | `TODO.md:69` | "Phase 2"; no code |

---

### 2.2 Leaderboards (Partially Implemented)

`FirebaseLeaderboardStore` exists and `FirebaseDatabase` has leaderboard CRUD, but integration is
missing:

| Task | Tracking Reference |
|---|---|
| Hook updates after hole/course completion in `main.ts` | `TODO.md:248` |
| Create board on new level save in editor | `TODO.md:249` |
| Post-Hole UI: show top-N leaderboard with rank | `TODO.md:237` |
| Level Browser / Course Select: "View Leaderboard" action | `TODO.md:238` |
| Admin Menu overlay for leaderboard settings and resets | `TODO.md:239` |
| Unit tests for `FirebaseLeaderboardStore` | `TODO.md:253` |
| Security rules for leaderboard entries | `TODO.md:225` |

---

### 2.3 Course Creator (Partially Implemented)

| Task | Tracking Reference |
|---|---|
| Tests for `FirebaseCourseStore` and overlay logic | `PROGRESS.md:401`, `TODO.md:122` |
| Drag-and-drop reordering in Course Creator overlay (optional) | `PROGRESS.md:402` |
| Course Select: load/play courses from Firebase | `PROGRESS.md:403`, `TODO.md:123` |
| Save flow prompts for Course Name on create | `TODO.md:127` |
| Persistence: course definition format consumed by runtime | `TODO.md:130` |

---

### 2.4 Quick Play (Main Menu)

| Task | Tracking Reference |
|---|---|
| Main Menu "Quick Play" button | `PROGRESS.md:45`, `TODO.md:316` |
| Route to `showUiLoadLevels()` in non-editor browsing mode | `TODO.md:317` |
| "Level of the Day" daily competition button | `PROGRESS.md:404` |

---

### 2.5 Level Editor — Incomplete Tools

| Feature | Status | Tracking Reference |
|---|---|---|
| Chamfer/Bevel rectangle action | Not started | `TODO.md:188` |
| Angled Corridor stamp | Placeholder comment only | `TODO.md:199` |
| Snapping & UX polish for diagonal tools | Not started | `TODO.md:192` |
| Overlay Screenshot tests | Not started | `TODO.md:65`, `PROGRESS.md:325` |
| Tool Info Bar QA (no menu overlap, small screens) | Not started | `PROGRESS.md:371` |
| `Preset: Thin Deflector Board` in Objects menu | Not started | `PROGRESS.md:419` |
| Octagonal presets / Post arrays / Sawtooth edge generators | Not started | `TODO.md:278–284` |

---

### 2.6 Audio

| Feature | Tracking Reference |
|---|---|
| Sand roll SFX (`grit`) | `TODO.md:333` |
| Background music (light, loopable) | `TODO.md:336` |

---

### 2.7 Visual / Acceptance Criteria Not Yet QA'd

| Item | Tracking Reference |
|---|---|
| No-seam terrains: no regression tests written | `TODO.md:387–396` |
| Visual snapshot tests (adjacent terrain seams, long wall chains, hills) | `PROGRESS.md:122` |
| Before/after screenshots for level5.json | `PROGRESS.md:124` |
| FPS check after render updates | `PROGRESS.md:104` |

---

## 3. Stub & Placeholder Code

### 3.1 Empty Function Stubs — `src/main.ts`

| File:Line | Code | Category |
|---|---|---|
| `src/main.ts:4453` | `setGridSize: () => {},` | Stub |
| `src/main.ts:4455` | `setShowGrid: () => {},` | Stub |
| `src/main.ts:4684` | `setGridSize: () => {},` | Stub |
| `src/main.ts:4686` | `setShowGrid: () => {},` | Stub |
| `src/main.ts:5202` | `setGridSize: () => {},` | Stub |
| `src/main.ts:5204` | `setShowGrid: () => {},` | Stub |

Grid size and grid visibility changes silently do nothing in these code paths.

---

### 3.2 Placeholder Comments

| File:Line | Comment | Description |
|---|---|---|
| `src/main.ts:7596` | `// Search text (placeholder parity)` | Placeholder noting work not yet aligned |
| `src/main.ts:10314` | `// Placeholder` | Bare placeholder with no further context |
| `src/editor/levelEditor.ts:6182` | `// Placeholder for Angled Corridor stamp placement` | Angled Corridor tool is unimplemented (see §2.5) |
| `src/editor/levelEditor.ts:6535` | `// Fill missing or placeholder authorName with display name` | Author name backfill — may be incomplete logic |

---

### 3.3 Hardcoded Test/Marker Values

| File:Line | Code | Risk |
|---|---|---|
| `src/main.ts:63` | `name.toLowerCase() === 'admin'` | Open privilege escalation (see §1 — F3-08) |
| `src/main.ts:4120` | `authorId === 'system'` / `author === 'Game Developer'` | Hardcoded system identity check; brittle |
| `src/main.ts:2397` | `'user_' + Date.now() + '_' + Math.random()...` | Client-generated ID (see §1 — F3-09) |

---

## 4. Phase 1 — Type Safety Findings

**21 findings total.** Full detail in `docs/BUG_SWEEP.md` Phase 1.

| ID | Severity | File:Line | Summary |
|---|---|---|---|
| P1-01 | High | `main.ts:830` | `uiOverlay as any` bypasses discriminated union narrowing |
| P1-02 | High | `main.ts:9181` | Same pattern in render path; corrupt canvas draw on wrong kind |
| P1-03 | High | `main.ts:2592` | `OneWayWall.orientation` triple-cast hides NaN collision bug |
| P1-04 | High | `main.ts:1469` | Polygon format conversion via `as any` hides point-format mismatch |
| P1-05 | Medium | `main.ts:303` | Exported function returns `Promise<any>` instead of concrete type |
| P1-06 | High | `FirebaseLevelStore.ts:203` | Non-null assertion on `Map.get()` in cache |
| P1-07 | Medium | `DatabaseCleanup.ts:106,189` | Non-null assertions on uncertain Map results in cleanup |
| P1-08 | High | `FirebaseLeaderboardStore.ts:203` | Non-null assertion on `existing` entry that may be `undefined` |
| P1-09 | Medium | `FirebaseLevelStore.ts:76,79` | Optional method probed via `as any` — typo silently evaluates `false` |
| P1-10 | Medium | `FirebaseUsersStore.ts:156` | `createUser` cast to `any` to bypass declared signature |
| P1-11 | Medium | `FirebaseUsersStore.ts:292,304` | Typed `UsersDoc` re-cast to `any` for field access |
| P1-12 | Medium | `FirebaseCourseStore.ts:30` | Typed `FirebaseCourse` fields accessed via `as any` |
| P1-13 | Medium | `FirebaseCourseStore.ts:48` | `Omit<FirebaseCourse,'id'>` object widened via `as any` |
| P1-14 | Medium | `FirebaseCourseStore.ts:55` | `updates as any` and fallback cache object as `any` in `updateCourse` |
| P1-15 | Medium | `main.ts` (migration) | Unvalidated localStorage data cast to `any` for score migration |
| P1-16 | Medium | `main.ts` | `level.data` typed `any`; consumed by renderer without validation |
| P1-17 | Low | `main.ts` | `gameState` typed as plain `string` — invalid states pass the compiler |
| P1-18 | High | `database.ts:33` | `FirebaseLevel.data` typed `any`; malformed level JSON reaches renderer |
| P1-19 | Medium | `database.ts:64` | `FirebaseSettings` open `[key: string]: any` index |
| P1-20 | Low | Multiple | Several exported functions missing explicit return types |
| P1-21 | Low | `main.ts` | Loose equality (`==`) and falsy checks on values that could be `0` |

---

## 5. Phase 2 — Error Handling Findings

**12 dangerous findings.** Full detail in `docs/BUG_SWEEP.md` Phase 2.

| ID | Severity | Category | File:Line | Summary |
|---|---|---|---|---|
| E2-01 | High | Fire-and-Forget | `levelEditor.ts:4557–4628` | 12 unchecked `void async` calls in toolbar menu |
| E2-02 | High | Missing Error Handling | `levelEditor.ts:6769` | `getUserLevels()` unchecked in `openDeletePicker` |
| E2-03 | High | Bad Error Typing | `levelEditor.ts:6544,6594,6623,6792,6936` | `catch (e)` — `e` typed `unknown`; future `.message` access crashes |
| E2-04 | Medium | Missing Error Handling | `levelEditor.ts:1354,1370,1378,1440` | Firebase calls unguarded in `openCourseCreator` |
| E2-05 | Medium | Missing Error Handling | `levelEditor.ts:1334` | `getAllLevels()` inside `Promise.all` without guard |
| E2-11 | High | Silent Return | `filesystem.ts:102–105` | `saveLevelToFilesystem()` returns `false`; caller may discard |
| E2-12 | High | Silent Return | `filesystem.ts:121–124` | `saveLevelAsDownload()` returns `false`; same risk |
| E2-17 | High | Missing Error Propagation | `importScreenshot.ts:182–356` | Entire screenshot pipeline under one catch; OOM indistinguishable from "no fairway" |
| E2-18 | Medium | Non-null Assertion | `importScreenshot.ts:396` | `getContext('2d')!` — null context silently swallowed |
| E2-21 | High | Empty Catch | `FirebaseUsersStore.ts` (migration) | All migration failures silently lost |
| E2-22 | High | Empty Catch | `FirebaseUsersStore.ts:156–160` | Firebase `createUser` errors silently swallowed |
| E2-23 | High | Fire-and-Forget | `main.ts` (admin panel) | Role toggle / user-enable handlers fire-and-forget; UI/DB state diverges |

**Safe patterns noted** (~30 `try { env.showToast(…) } catch {}` and similar intentional defensive
wraps are not individually catalogued).

---

## 6. Phase 3 — Firebase & Async Findings

**19 findings total.** Full detail in `docs/BUG_SWEEP.md` Phase 3.

| ID | Severity | Category | File:Line | Summary |
|---|---|---|---|---|
| F3-01 | High | Race Condition | `database.ts:388` | Non-atomic `ensureLeaderboard` → `upsertLeaderboardEntry`; concurrent completions overwrite |
| F3-02 | High | Race Condition | `FirebaseLeaderboardStore.ts:184` | Non-atomic read-then-write in `updateBoard`; concurrent writes drop attempts |
| F3-03 | Medium | TOCTOU | `database.ts:214` | `updateLevel` path resolves across two `get` calls; delete creates ghost node |
| F3-04 | Medium | TOCTOU | `database.ts:246` | `deleteLevel` checks existence then removes; orphan possible |
| F3-05 | High | Race / Cleanup | `DatabaseCleanup.ts:96` | Snapshot-then-delete loop unaware of records inserted during loop |
| F3-06 | Critical | Security | `AdminCleanup.ts:312` | `adminCleanup` exposed on `window` without auth (see §1) |
| F3-07 | Critical | Security | `DatabaseCleanup.ts:43` | Destructive writes without role verification (see §1) |
| F3-08 | Critical | Security | `main.ts:63` | Auto-promote any user named "admin" (see §1) |
| F3-09 | High | Security | `main.ts:2395` | Client-generated forgeable user identity (see §1) |
| F3-10 | Medium | State Sync | `FirebaseUsersStore.ts:165` | Optimistic cache pushes local ID before Firebase resolves push-key |
| F3-11 | Medium | State Sync | `FirebaseScoreStore.ts:88` | Score cache not invalidated on multi-tab save |
| F3-12 | Medium | State Sync | `FirebaseLeaderboardStore.ts:63` | `boardCache` no real-time listener; stale rankings |
| F3-13 | High | Data Validation | `database.ts:33` | `FirebaseLevel.data` typed `any`; malformed JSON reaches renderer unchecked |
| F3-14 | Low | Data Validation | `database.ts:64` | `FirebaseSettings` open index propagates arbitrary Firebase keys |
| F3-15 | High | Cleanup Safety | `DatabaseCleanup.ts:384` | `/dev/i` pattern matches legitimate names like "David", permanently deletes records |
| F3-16 | Medium | Cleanup Safety | `DatabaseCleanup.ts:176` | Orphan detection uses stale snapshot; new users have levels deleted |
| F3-17 | Medium | Async Pattern | `main.ts:3499` | `recordLevelResult` failure silently drops score; leaderboard shown as if succeeded |
| F3-18 | Medium | Async Pattern | `FirebaseUsersStore.ts:73` | `ensureAdminInvariant` called without `await`; unhandled rejections |
| F3-19 | Medium | Async Pattern | `FirebaseUsersStore.ts:296` | Import creates new users before deleting old; duplicate records trigger `onUsersChange` |

---

## 7. Phase 4 — Core Game Logic Findings

**17 findings total.** Full detail in `docs/BUG_SWEEP.md` Phase 4.

| ID | Severity | Category | File:Line | Summary |
|---|---|---|---|---|
| G4-01 | High | State Machine | `main.ts:10601` | `gameState='play'` set before level data is written |
| G4-02 | Medium | State Machine | `main.ts:10928` | sunk→play transition races async `loadLevel` |
| G4-03 | Low | State Machine | `main.ts:10893` | Duplicate `userLevels` keydown block; Escape handler unreachable |
| G4-04 | Medium | State Machine | `main.ts:10618` | `courseScores` wiped on every retry, not just fresh start |
| G4-05 | Low | State Machine | `main.ts:10747` | `boot()` score reset outside any conditional |
| G4-06 | High | Rendering / Memory | `main.ts:10532` | `rAF` handle never stored; game loop cannot be cancelled |
| G4-07 | Medium | Rendering / Physics | `main.ts:10528` | `dt` clamp of 1s enables ball tunnelling on tab resume |
| G4-08 | Medium | Input Handling | `main.ts:10469` | Three competing `wheel` listeners on the same canvas element |
| G4-09 | Medium | Input Handling | `main.ts:10507,10758` | Two anonymous `keydown` listeners on `window` — no deduplication |
| G4-10 | Low | Input Handling | `main.ts:10405` | `dndList` scroll hard-codes 8 visible rows |
| G4-11 | Medium | Memory Leak | `main.ts:10539` | `levelCache` unbounded with no eviction policy |
| G4-12 | Low | Memory / State | `main.ts:10720` | `dev:` preload silently skipped with no feedback |
| G4-13 | Low | UI Overlays | `main.ts:10491` | `testOverlay` + Shift+T shipped without DEV guard |
| G4-14 | Medium | UI Overlays | `main.ts:10819` | `uiOverlay` not cleared on Escape from `'course'` state |
| G4-15 | Low | State Machine | `UsersStore.ts:138` | Dead self-demotion guard in `toggleRole` |
| G4-16 | Low | State Machine | `UsersStore.ts:75` | `saveToLocal` silently swallows `localStorage` errors |
| G4-17 | Low | State Machine | `UsersStore.ts:98` | `getAll()` sort non-stable on equal `createdAt` values |

---

## 8. Phase 5 — Editor Logic Findings

**30 findings total.** Full detail in `docs/BUG_SWEEP.md` Phase 5.

| ID | Severity | Category | File:Line | Summary |
|---|---|---|---|---|
| L5-01 | High | State Consistency | `levelEditor.ts:1556` | `pasteObjects` undo snapshot wipes redo chain on every paste |
| L5-02 | High | State Consistency | `levelEditor.ts:1966` | `finishPolygon` snapshot before `setGlobalState`; phantom undo entry on error |
| L5-03 | Medium | State Consistency | `levelEditor.ts:5011` | Undo snapshot pushed on mousedown, not on actual displacement |
| L5-04 | High | State Machine | `levelEditor.ts:4137` | `pendingTeeConfirm`/`pendingCupConfirm` never cleared on tool switch |
| L5-05 | Medium | State Machine | `levelEditor.ts:6476` | Pending confirm flags survive new/load operations |
| L5-06 | Medium | Geometry | `levelEditor.ts:149–184` | `rectLikeToPolygonPoints` emits clockwise winding in screen space |
| L5-07 | Medium | Geometry | `importScreenshot.ts:68` | `polygonArea` shoelace off-by-one with closed flat arrays |
| L5-08 | Low | Geometry | `importScreenshot.ts:848` | `isPerimeterPoly` duplicates same shoelace off-by-one |
| L5-09 | High | Image Processing | `importScreenshot.ts:396` | `getContext('2d')!` non-null assertion hides null context crash |
| L5-10 | Medium | Image Processing | `importScreenshot.ts:181` | No `file.size` or `naturalWidth` guard before pipeline |
| L5-11 | Medium | Image Processing | `importScreenshot.ts:533` | No-green image silently falls back to full canvas with success toast |
| L5-12 | Medium | File I/O | `filesystem.ts:102` | `saveLevelToFilesystem` collapses all errors (including `AbortError`) to `false` |
| L5-13 | Low | File I/O | `filesystem.ts:171` | `loadBundledLevels` empty catch violates project error-handling policy |
| L5-14 | High | File I/O | `filesystem.ts:33` | OPFS root used instead of user-chosen directory on page reload |
| L5-15 | Low | State Consistency | `filesystem.ts:315` | `validateLevelData` allows collocated tee/cup (instant hole-in-one) |
| L5-16 | Low | State Consistency | `filesystem.ts:363` | `oneWayWalls` not validated for positive `w`/`h` unlike regular walls |
| L5-17 | Low | State Consistency | `filesystem.ts:549` | Tee/cup clamped to canvas edge, not inset by ball/cup radius |
| L5-18 | Medium | Image Processing | `importScreenshot.ts:660` | Contour safety counter allows millions of points; blocks main thread |
| L5-19 | Medium | Image Processing | `importScreenshot.ts:533` | `expandOrFallback` can produce negative-width fairway box |
| L5-20 | High | State Consistency | `levelEditor.ts:4862` | Operator precedence bug zeroes `rotationStartAngle` for objects without `rot` |
| L5-21 | Medium | State Consistency | `levelEditor.ts:6536` | `authorName` compared to userId (display-name vs. ID mismatch) |
| L5-22 | Medium | State Consistency | `levelEditor.ts:6617` | Non-admin path calls `getAllLevels` instead of public-only API |
| L5-23 | Low | State Consistency | `levelEditor.ts:6668` | Level ownership filter mixes display name with user ID |
| L5-24 | Low | State Consistency | `levelEditor.ts:6877` | Three rapid toasts — only the last is visible |
| L5-25 | Low | File I/O | `levelEditor.ts:6948` | Non-ASCII titles silently produce `level.json` filename |
| L5-26 | Low | State Consistency | `levelEditor.ts:7010` | `par` assigned twice in `editMetadata` legacy path |
| L5-27 | Medium | Heuristics | `levelEditor.ts:7079` | Par path preview ignores terrain; `sandAt`/`hillAt` always `false` |
| L5-28 | Low | Geometry | `levelEditor.ts:7297` | Context menu bullet uses fragile magic-pixel offset |
| L5-29 | Low | State Consistency | `levelEditor.ts:7327` | `convertToPolygon` silently operates on selection for `oneWayWall` hit |
| L5-30 | Low | Geometry | `levelEditor.ts:7500` | Near-zero edge guard `|| 1e-6` misses non-zero near-zero values |

---

## 9. Debug Artifacts

### 9.1 Console Statements — 342 instances

**342 `console.log/warn/error` calls** in production code. Examples:

| File:Line | Code | Category |
|---|---|---|
| `src/main.ts:443` | `console.log('showUiList called with title:', title, ...)` | Debug trace — remove |
| `src/main.ts:2265` | `console.log('[DEV] App boot...')` | Dev-only — should be gated |
| `src/main.ts:3473` | `console.error('Failed to test level:', error)` | Useful error log — keep |
| `src/editor/levelEditor.ts:5641` | `console.log('[DEV] Bank-shot preview: ...')` | Dev-only debug |

`TODO.md:433–435` calls out the need to decide whether to keep/remove the "DEV" watermark and
verbose dev key-event logs.

---

## 10. Incomplete Switch Statements

| File:Line | Context |
|---|---|
| `src/main.ts:3847` | Action switch — no `default` |
| `src/editor/levelEditor.ts:7307` | Editor action switch — no `default` |
| `src/editor/importScreenshot.ts:418` | Image channel max switch — no `default` |

---

## 11. Incomplete Tests

~12 significant modules are untested. Missing test coverage includes:

| Missing Test | Tracking Reference |
|---|---|
| Physics integration/energy loss | `TODO.md:461` |
| Deterministic collision tests (angle in/out) | `TODO.md:462` |
| Terrain friction table tests | `TODO.md:463` |
| Water penalty/reset tests | `TODO.md:464` |
| Level loader validation tests (schema) | `TODO.md:466` |
| Automated playthrough smoke test in CI | `TODO.md:467` |
| Unit tests for `FirebaseLeaderboardStore` | `TODO.md:253` |
| Admin settings/reset flows (role-gated) | `TODO.md:254` |
| Overlay Screenshot: transform math and hit-testing | `PROGRESS.md:325`, `TODO.md:65` |
| Course Creator: `FirebaseCourseStore` and overlay logic | `PROGRESS.md:401` |

---

## 12. Open Design Questions

| Question | Tracking Reference |
|---|---|
| Do flower borders act as solid walls, decoration on a wall, or decoration only? | `TODO.md:287` |
| Yellow trapezoid "bowls" — sand (friction) or bumpers/ramps? | `TODO.md:288` |
| Green rectangular band bridging water — slope/accelerator or moving platform? | `TODO.md:289` |
| Confirm hole capture radius vs. exact entry (needs video measurement) | `PROGRESS.md:431` |
| Decide Tiled (TMX/JSON) vs. simple custom level JSON for MVP | `PROGRESS.md:432` |
| Decide whether to keep/remove "DEV" watermark | `TODO.md:433` |
| Confirm aiming drag threshold (2px vs 4px) | `TODO.md:435` |
| Overlay dialog — remaining button borders: semantic vs. standard colors | `PROGRESS.md:178` |
| Thumbnail placeholder frames still use `#666` | `PROGRESS.md:180` |

---

## 13. Documentation Gaps

| Missing Document | Tracking Reference |
|---|---|
| `docs/VIDEO_NOTES.md` — canonical observations from reference videos | `TODO.md:409` |
| `docs/TECH_DESIGN.md` — architecture and data formats | `TODO.md:476` |
| `docs/LEVEL_GUIDE.md` — level creator documentation | `TODO.md:477` |
| `docs/STYLE_GUIDE.md` | `TODO.md:446` |
| `docs/ARCHETYPES.md` — observed level archetypes | `TODO.md:446` |
| `CHANGELOG.md` screenshots of Tool Info Bar in use | `PROGRESS.md:372` |
| LICENSE and CONTRIBUTING files | `TODO.md:29` |
| Code style/linting config (no ESLint/Prettier in repo) | `TODO.md:32`, `AGENTS.md` |
| `assets/` directory — art and audio assets not yet scaffolded | `TODO.md:24` |
| `tools/` directory — level pipeline scripts not yet created | `TODO.md:26` |

---

## 14. Summary Table

| Category | Count | Severity |
|---|---|---|
| Critical security vulnerabilities | 3 (+ 1 High) | Critical |
| Phase 1 — Type safety findings | 21 | High–Low |
| Phase 2 — Error handling findings | 12 dangerous | High–Medium |
| Phase 3 — Firebase & async findings | 19 total (3 Critical, 4 High, 9 Medium, 1 Low) | Critical–Low |
| Phase 4 — Core game logic findings | 17 total (2 High, 8 Medium, 7 Low) | High–Low |
| Phase 5 — Editor logic findings | 30 total (6 High, 12 Medium, 12 Low) | High–Low |
| **Total documented findings** | **109** | |
| Unimplemented planned features | 30+ items across 8 feature areas | High–Medium |
| `as any` type casts | 202 | Medium |
| Empty catch blocks | ~145 | Medium |
| Console debug statements | 342 | Low–Medium |
| Stub / no-op functions | 6 (`setGridSize`/`setShowGrid`) | Low |
| Placeholder comments | 4 | Low |
| Hardcoded identity checks | 3 | High |
| Missing switch defaults | 3 | Low |
| Untested significant modules | ~12 | High |
| Missing documentation files | 10 | Low |

---

*Cross-reference `docs/BUG_SWEEP.md` for full findings with reproduction evidence and code snippets.*
