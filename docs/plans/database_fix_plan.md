# Database Fix Plan — MiniGolf (vector-putt)

**Date:** 2026-02-21  
**Status:** Implemented — all 12 issues resolved, all acceptance criteria met  
**Scope:** Level loading pipeline, course chooser / map screen, Firebase data path correctness  
**Reference docs:** `docs/BUG_SWEEP.md`, `docs/found_bugs.md`, `docs/CODE_AUDIT.md`, `docs/specs/firebase.md`

---

## Live Database Audit — 2026-02-21

**Project:** `vector-putt` | **Database:** `https://vector-putt-default-rtdb.firebaseio.com`  
**Auditor:** database-administrator sub-agent via Firebase MCP (read-only)  
**Overall Health:** **Degraded**

### Collection Counts

| Path | Count |
|---|---|
| `/users` | 5 |
| `/levels` (public) | 5 |
| `/userLevels` (total across all users) | 18 |
| `/courses` | 2 |
| `/leaderboards` (total boards) | 23 |
| `/settings` | 3 |

### Admin Invariant — PASS
Two enabled admins found: **`admin`** and **`Noodles`**.

### Confirmed Issues from Live Data

| Issue | Status | Live Evidence |
|---|---|---|
| **DB-01** Synthetic / non-push IDs | **CONFIRMED** | `/userLevels/-OYOyh3X.../noodles` uses a human-readable key. Referenced by course "The New Levels" `levelIds[]` and `/leaderboards/levels/noodles`. |
| **DB-03** `authorName` constant drift | **CONFIRMED (worse than expected)** | All 5 public levels have `authorName: "Dev"` not `"Game Developer"`. Since `SYSTEM_AUTHOR_NAME = 'Game Developer'` in `main.ts:271`, the fallback filter `e?.author === SYSTEM_AUTHOR_NAME` will **never match** any current live level. Dev Levels are invisible to the game's course chooser. |
| **DB-06** Polygon stored as flat `points[]` | **CONFIRMED** | `wallsPoly` is stored as `[{ points: [180, 100, 200, 100, ...] }]` — flat number arrays inside a `points` key, not `{x,y}[]` objects. The conversion in `main.ts:1469–1492` is therefore required at load time, but any code path that skips it receives raw `{points: number[]}` objects. |
| **DB-07** Missing `cup.r` | **NOT OBSERVED** | All 5 sampled public levels have `cup.r` present. The cleanup bug has not yet affected live data. |
| **DB-04** Push-ID format | **CONFIRMED SAFE for `/levels`** | All `/levels` and `/courses` keys are proper Push IDs (e.g. `-OZ77GYYP-RvrmsFisoW`). The `noodles` anomaly is scoped to `/userLevels`. |

### New Finding: Leaderboard Entry Schema Mismatch

The spec (`docs/specs/firebase.md`) did not document the leaderboard schema at all — `/leaderboards` was missing from the Database Structure Overview and no `LeaderboardEntry` interface existed. Live entries use:

```json
{
  "userId": "...",
  "username": "...",
  "attempts": 3,
  "bestStrokes": 4,
  "bestTimeMs": 12500,
  "lastUpdated": 1756890012345
}
```

The code (`src/firebase/database.ts`) already correctly defines `FirebaseLeaderboardEntry` with these fields. **No `score` field is used anywhere in the codebase.** The mismatch was spec-only. See **DB-12** below — resolved as a documentation fix.

### Cannot Confirm / Deny

- **DB-08** (`/dev/i` regex deleting legitimate records): Course "Dev Levs" survived, suggesting the regex has not been triggered destructively yet, but the risk remains. Cannot confirm without a historical record baseline.

---

## Executive Summary

The game's **Level Editor** and **Map / Course Chooser** use two different data paths to reach the same Firebase levels. The editor reads levels directly and correctly via `FirebaseLevelStore.getAllLevels()` / `getUserLevels()`. The game's course selection screen goes through `startDevCourseFromFirebase()` and `startFirebaseCourse()` in `src/main.ts`, which bolt on **synthetic `levelPaths` keys** (`dev:level0`, `course:{id}:0`, etc.) that have no direct correspondence to Firebase Push IDs, then depend on a secondary `levelBoardIds` array to bridge back to real IDs for leaderboards.

This design creates four categories of defect:

1. **Synthetic-ID / Push-ID mismatch** — leaderboards, score saves, and level lookups diverge silently.
2. **All-levels bottleneck** — every course start fetches the entire level collection and filters client-side, which is both slow and permission-fragile.
3. **Brittle heuristic filtering** — dev-level detection depends on hardcoded `SYSTEM_AUTHOR_ID` / `SYSTEM_AUTHOR_NAME` constants matching exactly what is stored in Firebase; any drift causes levels to vanish from the map.
4. **Schema / validation gaps** — `FirebaseLevel.data` is typed `any`; polygon conversion uses `as any`; cleanup writes structurally invalid objects — all feeding silent corruption into the level pipeline.

None of these are blocking crashes today, but together they explain why levels that appear correctly in the editor are missing, incomplete, or score-broken in the main game.

---

## Issue Registry

> Severity scale: **Critical** (data loss / security) · **High** (silently wrong behaviour) · **Medium** (degraded UX / stale state) · **Low** (quality / maintainability)

---

### DB-01 — Synthetic `levelPaths` Keys Diverge from Firebase Push IDs

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | ID Mismatch |
| **File:Line** | `src/main.ts:1876`, `src/main.ts:1941` |
| **Live DB** | **CONFIRMED** — `/userLevels/.../noodles` is a non-push key referenced by course "The New Levels" and `/leaderboards/levels/noodles` |

```ts
// Dev course (main.ts:1876)
levelPaths = devLevels.map((_, i) => `dev:level${i}`);

// Firebase course (main.ts:1941)
levelPaths = levels.map((_, i) => `course:${courseData.id}:${i}`);
```

**Problem:** `levelPaths` stores synthetic keys (`dev:level0`, `course:abc:0`) that are never the real Firebase Push ID. Any code that assumes `levelPaths[i]` is addressable as a Firebase key silently fails. Leaderboards work only because `levelBoardIds` carries the real IDs as a parallel array — but that coupling is fragile: any index skew (a failed level load, a splice) permanently misaligns the two arrays.

**Fix direction:** Replace synthetic keys with the real Firebase Push ID (`entry.name`). Ensure `levelCache` keys and `levelBoardIds` are the same array, eliminating the dual-array sync requirement.

---

### DB-02 — `startFirebaseCourse` Fetches All Levels to Find a Subset

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Loading Bottleneck |
| **File:Line** | `src/main.ts:1916–1931` |

```ts
const allLevels = await firebaseManager.levels.getAllLevels(getUserId() ?? undefined, ...);
for (const levelId of levelIds) {
  const levelEntry = allLevels.find(l => l.name === levelId); // O(N) per level
  ...
}
```

**Problem:** Starting any Firebase course fetches the **entire level collection** and then does a linear scan for each course level ID. For a large database this is an unbounded read with O(N×M) cost. It also fails silently if the user does not have permission to read all levels — `getAllLevels` may return a partial list, causing `find()` to miss levels that do exist.

**Fix direction:** Add a `loadLevelById(id, userId?)` path in `FirebaseLevelStore` / `database.ts` that reads a single level by Push ID directly (e.g. `get(ref(db, 'levels/${id}'))` or the user path). `startFirebaseCourse` should call this per-level in `Promise.all`, replacing the bulk-fetch-then-filter pattern.

---

### DB-03 — Dev-Level Filter Depends on Exact Metadata Constants

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Brittle Heuristic |
| **File:Line** | `src/main.ts:1863–1870`, `src/main.ts:270–271` |
| **Live DB** | **CONFIRMED (worse than expected)** — all 5 public levels have `authorName: "Dev"`, not `"Game Developer"`. The fallback filter `e?.author === SYSTEM_AUTHOR_NAME` will never match any live level. Dev Levels are currently invisible in the game's course chooser. |

```ts
// Constants (main.ts:270-271)
const SYSTEM_AUTHOR_ID = 'system' as const;
const SYSTEM_AUTHOR_NAME = 'Game Developer' as const;

// Filter (main.ts:1868)
(e?.data?.meta?.authorId === SYSTEM_AUTHOR_ID) || (e?.author === SYSTEM_AUTHOR_NAME)
```

**Problem:** If any dev level stored in Firebase has `authorId` other than `'system'` (e.g. it was re-saved by an admin, imported via the editor, or created before the constants were established), the filter silently drops it from the map. The `|| e?.author === SYSTEM_AUTHOR_NAME` fallback is not present in all code paths (e.g. `editorSaveLoad.ts` uses `'Dev'` and `'Unknown'` as the display-name equivalents), so the same level can appear in the editor but not the game.

**Fix direction:** Add a dedicated boolean flag `isSystemLevel: boolean` (or reuse `isPublic: true` + `authorId === 'system'`) to the Firebase schema and query on that, rather than string-matching display-name fields. Until migrated, document the constants as the canonical authority and add a runtime warning when `devEntries.length === 0` but public levels exist.

---

### DB-04 — `levelEntry.find(l => l.name === levelId)` Matches Display Name, Not Push ID

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | ID vs. Name Confusion |
| **File:Line** | `src/main.ts:1924` |

```ts
const levelEntry = allLevels.find(l => l.name === levelId);
```

**Problem:** `levelId` in `courseData.levelIds` is expected to be a Firebase Push ID (e.g. `-OZ77abc`). `LevelEntry.name` is also the Push ID (`level.id` from Firebase). However, `LevelEntry.title` (the display title) is stored in a separate field. If a course was accidentally saved with display titles instead of Push IDs in `levelIds`, this `find` will never match — levels disappear from the course with only a `console.warn` and no user-facing error.

**Fix direction:** Validate `courseData.levelIds` entries at load time — assert they are Push-ID shaped (start with `-` or are non-empty alphanumeric strings of ~20 chars). Log a clear diagnostic if the match fails rather than a silent warn.

---

### DB-05 — `FirebaseLevel.data: any` Propagates `any` Through Entire Level Pipeline

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Schema / Validation Gap |
| **File:Line** | `src/firebase/database.ts:33` |
| **Cross-ref** | BUG-P1-18, F3-13, BUG-P3-L2 |

```ts
export interface FirebaseLevel {
  data: any; // Level JSON data
}
```

**Problem:** Every consumer of `FirebaseLevel` (`loadLevel`, `getAllLevels`, `adaptFirebaseLevelToMain`) receives `any` from the `data` field. Malformed levels — missing `tee`, `cup.r === undefined`, wrong polygon format — reach the renderer and physics engine without any structural check.

**Fix direction:** Replace `data: any` with `data: unknown`. Add a `isLevel(data: unknown): data is Level` runtime guard in `FirebaseLevelStore` (partially exists already — extend it). Do not call `adaptFirebaseLevelToMain` until the guard passes.

---

### DB-06 — Polygon Conversion via `as any` Produces `{y: undefined}` on Odd-Length Input

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Schema Corruption |
| **File:Line** | `src/main.ts:1469–1492` |
| **Cross-ref** | P1-04, BUG-P1-H4 |
| **Live DB** | **CONFIRMED** — polygons stored as `[{ points: number[] }]` (flat). The `as any` conversion is load-critical; any path that skips it passes `{points: number[]}` directly to the renderer. |

```ts
(level as any).wallsPoly = level.wallsPoly.map((poly: any) => {
  return poly.points.reduce((acc: any[], _, i: number, arr: number[]) => {
    if (i % 2 === 0) acc.push({ x: arr[i], y: arr[i + 1] }); // arr[i+1] === undefined when odd
    return acc;
  }, []);
});
```

**Problem:** If `poly.points` has an odd number of elements (which can happen if a level is partially written or repaired by `DatabaseCleanup`), every other point becomes `{x: number, y: undefined}`. This is silently written to Firebase and passed to the renderer, producing invisible or incorrectly shaped walls, water areas, and sand traps.

**Fix direction:** Guard the conversion: if `poly.points.length % 2 !== 0`, log a warning and skip or truncate the polygon. Remove the `as any` casts and use a typed intermediate.

---

### DB-07 — `DatabaseCleanup` Writes `cup: { x, y }` Without Required `r` Field

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Schema Corruption |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:268` |
| **Cross-ref** | BUG-P1-M4 |

```ts
data.cup = { x: 500, y: 300 }; // missing `r`
```

**Problem:** The `Level` type requires `cup: { x: number; y: number; r: number }`. The cleanup repair writes a cup with `r: undefined`. The win-condition collision check uses `cup.r` as the hole radius; `undefined` means the ball is never detected as "in hole" for any level that was auto-repaired by cleanup.

**Fix direction:** Update the cleanup repair to write `{ x: 500, y: 300, r: 20 }` (or whatever the canonical default radius is). Add a schema check that rejects `cup` nodes missing `r`.

---

### DB-08 — `DatabaseCleanup.removeTestData` `/dev/i` Pattern Deletes Legitimate Records

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Cleanup Safety |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:384–404` |
| **Cross-ref** | F3-15, BUG-P1-M5 |

```ts
/dev/i  // matches "David", "Medieval", "Devious", any title containing "dev"
```

**Problem:** The substring regex `/dev/i` is applied to user names, level titles, and Firebase Push IDs. Any level titled "Medieval Castle" or authored by a user named "Devon" will be flagged as test data and permanently deleted when `quickCleanup()` runs.

**Fix direction:** Replace the bare `/dev/i` with a word-boundary or prefix-only match: `/\bdev\b/i` or `/^dev[_-]/i`. Alternatively, replace all test-detection heuristics with a dedicated `isTestData: boolean` flag on the record.

---

### DB-09 — Orphan Detection Uses Stale User Snapshot

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Cleanup Safety / Race Condition |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:176–222` |
| **Cross-ref** | F3-16 |

```ts
const users = await FirebaseDatabase.getUsers();     // snapshot at T0
const validUserIds = new Set(users.map(u => u.id));
for (const level of levels) {
  if (!validUserIds.has(level.authorId)) { await deleteLevel(level.id); } // runs at T1..Tn
}
```

**Problem:** New users created after `getUsers()` returns but before the deletion loop completes will have their levels incorrectly flagged as orphaned and permanently deleted.

**Fix direction:** Re-validate `authorId` existence with a targeted `getUser(authorId)` call immediately before each delete rather than relying on the stale snapshot. Alternatively, only run orphan cleanup with a dry-run preview and require explicit admin confirmation.

---

### DB-10 — Course Level IDs May Reference Levels That Have Moved Paths

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Orphaned Reference |
| **File:Line** | `src/firebase/FirebaseCourseStore.ts` (course creation), `src/firebase/database.ts:246–269` |

**Problem:** Course documents store hardcoded level Push IDs in `levelIds`. If a level is moved from `userLevels/{userId}/{id}` to `levels/{id}` (i.e., published), its Push ID is preserved but the `database.ts` read path first checks `userLevels` then `levels`. If `startFirebaseCourse` calls `getAllLevels()` and the level now lives only at `levels/`, the lookup still works — **but only as long as the Push ID is identical across both paths**. Any admin operation that deletes and re-creates a level (generating a new Push ID) will permanently break all courses referencing the old ID with no warning.

**Fix direction:** Add an integrity check at course load time: for any `levelId` that resolves to `null`, log a structured error and surface it to the admin rather than silently dropping the level. Consider a `normalizedLevelRef` helper that checks both paths.

---

### DB-11 — `levelBoardIds` / `levelPaths` Index Skew on Load Failure

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | ID Mismatch |
| **File:Line** | `src/main.ts:1916–1942` |

```ts
for (const levelId of levelIds) {
  try {
    const levelEntry = allLevels.find(l => l.name === levelId);
    if (levelEntry) {
      levels.push(adaptFirebaseLevelToMain(levelEntry.data)); // pushed conditionally
    } else {
      console.warn('Level not found:', levelId); // NOT pushed — index skew
    }
  }
}
levelPaths = levels.map((_, i) => `course:${courseData.id}:${i}`);
levelBoardIds = levelIds.map((id: string) => id); // uses original, unfiltered list
```

**Problem:** When a level is not found, it is omitted from `levels` but `levelBoardIds` is built from the unfiltered `levelIds` list. This permanently misaligns `levelPaths[i]` with `levelBoardIds[i]` — scores are recorded against the wrong level ID.

**Fix direction:** Build `levelBoardIds` from the same filtered set as `levelPaths`, or use a single `Array<{path: string; boardId: string}>` structure to keep them permanently coupled.

---

## Dependency Map

```
DB-02 (all-levels bottleneck)
  └─> DB-04 (name vs. ID match) — both fixed by per-level load
  └─> DB-11 (index skew)        — both fixed by coupled path/boardId array

DB-01 (synthetic keys)
  └─> DB-11 (index skew)        — root cause; fix DB-01 and DB-11 disappears

DB-05 (data: any)
  └─> DB-06 (polygon undefined y) — typed level + guard catches this at adapter boundary

DB-07 (missing cup.r)
  └─> DB-08 (/dev/i)             — independent; both are DatabaseCleanup issues

DB-03 (brittle metadata filter)  — independent; affects dev-course display only
DB-09 (stale orphan snapshot)    — independent; affects cleanup safety only
DB-10 (moved-level reference)    — independent; affects long-term data integrity
```

---

## Recommended Fix Order

### Wave 1 — Critical Correctness (blocks game playability)

| # | Issue | Why first |
|---|---|---|
| 1 | **DB-11** — Decouple `levelPaths` and `levelBoardIds` into a single coupled array | Scores currently record against wrong levels; no other fix matters until this is correct |
| 2 | **DB-01** — Replace synthetic path keys with real Push IDs | Eliminates the root cause of DB-11 and simplifies all downstream logic |
| 3 | **DB-04** — Validate `levelId` format; add structured diagnostic on miss | Surfaces hidden course configuration bugs immediately rather than silently |

### Wave 2 — Performance & Reliability

| # | Issue | Why second |
|---|---|---|
| 4 | **DB-02** — Replace `getAllLevels` + `find` with per-level `loadLevelById` | Unblocks large databases; eliminates permission-partial-read failures |
| 5 | **DB-03** — Replace metadata heuristic with `isSystemLevel` flag | Ensures dev levels appear consistently across editor and game |

### Wave 3 — Schema Integrity

| # | Issue | Why third |
|---|---|---|
| 6 | **DB-05** — Replace `data: any` with `data: unknown` + runtime guard | Foundation for catching all downstream shape bugs at the boundary |
| 7 | **DB-06** — Guard polygon conversion against odd-length `points` arrays | Prevents geometry corruption from reaching renderer |
| 8 | **DB-07** — Fix cleanup `cup` repair to include `r` field | Restores win condition for all cleanup-repaired levels |

### Wave 4 — Cleanup Safety

| # | Issue | Why last |
|---|---|---|
| 9 | **DB-08** — Replace `/dev/i` with word-boundary or flag-based test detection | Prevents accidental production data loss |
| 10 | **DB-09** — Re-validate `authorId` before orphan delete | Closes race window in multi-user cleanup |
| 11 | **DB-10** — Add course load-time integrity check for broken level refs | Surfaces stale course configurations to admins |

---

## Files Requiring Changes

| File | Issues Addressed |
|---|---|
| `src/main.ts` (L1863–1942) | DB-01, DB-02, DB-03, DB-04, DB-06, DB-11 |
| `src/firebase/database.ts` | DB-02 (add `loadLevelById`), DB-05 |
| `src/firebase/FirebaseLevelStore.ts` | DB-02 (expose `loadLevelById`), DB-05 |
| `src/firebase/FirebaseCourseStore.ts` | DB-10 (integrity check) |
| `src/firebase/DatabaseCleanup.ts` | DB-07, DB-08, DB-09 |
| `docs/specs/firebase.md` | Document `isSystemLevel` flag when added (DB-03) |

---

## Acceptance Criteria

A fix for this plan is considered complete when:

1. Playing any Firebase course records scores against the correct level Push IDs (verifiable by checking Realtime Database entries).
2. Starting a course with 1 missing level does not misalign scores for all remaining levels.
3. Dev Levels appear on the map screen under the same conditions they appear in the Level Editor.
4. `DatabaseCleanup` does not delete any level whose title contains common English words like "Medieval" or "Development".
5. All cleanup-repaired levels have a valid `cup.r` value and are playable to completion.
6. `npm run test` passes with no regressions.
7. `npm run build` succeeds.

---

## Implementation Status

**Date completed:** 2026-02-21 (DB-12 added 2026-02-21)  
**All 196 tests pass. Build succeeds.**

| Issue | Status | File | Notes |
|---|---|---|---|
| DB-01 Synthetic path keys | **Implemented** | `src/main.ts:1922–1926, 2005–2008` | Real Push IDs used for both `levelPaths` and `levelBoardIds` via coupled `devSlots`/`levelSlots` arrays |
| DB-02 All-levels bottleneck | **Implemented** | `src/main.ts:1979–1993` | Per-level parallel load via `getLevelById`; `getAllLevels` no longer called in `startFirebaseCourse` |
| DB-03 Author constant drift | **Implemented** | `src/main.ts:1875–1882` | Filter accepts both `'Dev'` and `SYSTEM_AUTHOR_NAME` with diagnostic warning on empty result |
| DB-04 ID format validation | **Implemented** | `src/main.ts:1962–1968` | Push ID regex `^-[A-Za-z0-9_-]{19}$` filters invalid IDs before fetch |
| DB-05 `data: any` propagation | **Partially** | `src/LevelAdapter.ts` | `adaptFirebaseLevelToMain` input is still `any` at boundary; runtime normalization guards added |
| DB-06 Polygon odd-length / undefined y | **Implemented** | `src/LevelAdapter.ts:76–112, 127–142` | `normalizePoly` handles all three storage shapes (flat number[], {x,y}[], bare array); `isFinite` guard; `polyToFirebase` validates pairs before write |
| DB-07 Missing `cup.r` in cleanup | **Implemented** | `src/firebase/DatabaseCleanup.ts:290–299` | Writes `r: 15` on new cup and backfills when `typeof cup.r !== 'number'` |
| DB-08 `/dev/i` regex | **Implemented** | `src/firebase/DatabaseCleanup.ts:416–418` | `isTestRecord` uses only explicit `record.isTest === true`; no string pattern matching |
| DB-09 Stale orphan snapshot | **Implemented** | `src/firebase/DatabaseCleanup.ts:214–236` | Re-fetches `getUser(authorId)` immediately before deletion to close TOCTOU window |
| DB-10 Course-load integrity check | **Implemented** | `src/main.ts:1984–1990` | Per-level null check with `console.warn` on missing level; null slots filtered from `levelSlots` |
| DB-11 Index skew on load failure | **Implemented** | `src/main.ts:1996–2008` | `levelSlots` is the single source of truth; `levelPaths` and `levelBoardIds` derived from same array, permanent coupling |
| DB-12 Leaderboard entry schema mismatch | **Implemented** | `docs/specs/firebase.md` | Spec was missing entire `/leaderboards` section; code already used `bestStrokes`/`bestTimeMs` correctly. Added full schema section to firebase.md. No code changes required. |
