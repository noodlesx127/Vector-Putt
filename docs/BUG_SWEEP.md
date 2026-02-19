# Bug Sweep Plan — MiniGolf (vector-putt)

**Mode:** Identify only (no fixes)
**Output:** Findings appended to this file after each phase
**Pacing:** One phase at a time — review findings before proceeding

---

## Codebase Profile

| Metric | Value |
|---|---|
| Source files (non-test) | ~20 `.ts` files |
| Test files | 8 |
| Largest file | `src/main.ts` — 10,986 lines |
| Second largest | `src/editor/levelEditor.ts` — 7,526 lines |
| `any` type usages | 202 |
| Empty `catch {}` blocks | 145 |
| Untested modules | ~12 significant files |

---

## Phase 1 — Type Safety & Static Analysis

**Files in scope:** All 20 source files in `src/`

**What we're looking for:**

| Category | Description |
|---|---|
| `any` annotations | All 202 usages — classify as **benign** (interop boundary) vs **risky** (data flows, function params) |
| Unsafe casts | `as any`, `as unknown as X`, non-null assertions (`!`) used to bypass real nullability |
| Missing return types | Exported functions/methods without explicit return types |
| Implicit type coercion | Loose equality (`==`), string-number coercion, falsy checks on values that could be `0` or `""` |
| Unreachable code | Dead branches in state machines, unused variables/imports |

**Priority targets:** `main.ts`, `levelEditor.ts`, `database.ts`

### Agent Assignments

| Role | Agent | Skill | Why |
|---|---|---|---|
| **Lead** | `typescript-pro` | `find-bugs` | Deep TS type system expertise + structured bug-finding workflow |
| **Support** | `find-bugs` | `find-bugs` | Broader static patterns — unreachable code, unused variables, dead branches |
| **Verify** | `code-reviewer` | `code-review` | Systematic completeness audit — ensures nothing was missed or miscategorized |

### Findings

---

#### P1-01 — Unsafe Cast: `uiOverlay as any` Bypasses Discriminated Union Narrowing

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Unsafe Cast |
| **File:Line** | `src/main.ts:830` |

```ts
const o: any = uiOverlay as any;
```

**Why it's a bug:** `uiOverlay` is a discriminated union (e.g. `{ kind: 'confirm' } | { kind: 'prompt' } | ...`). Widening it to `any` before accessing kind-specific properties (`.thresholds`, `.hoverBtn`, `.canvasInfo`, etc.) fully bypasses narrowing. A wrong `kind` reaches property accesses that don't exist, producing `undefined` silently or crashing at runtime.

---

#### P1-02 — Unsafe Cast: `uiOverlay as any` in Render Path

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Unsafe Cast |
| **File:Line** | `src/main.ts:9181` |

```ts
const o: any = uiOverlay as any;
// o.imageCanvas, o.imageData, o.thresholds all accessed dynamically
```

**Why it's a bug:** Same pattern as P1-01, repeated in the render path. Any misidentified overlay `kind` will silently read `undefined` properties and corrupt canvas draw commands for that frame, with no compiler warning.

---

#### P1-03 — Unsafe Cast: `OneWayWall.orientation` Triple-Cast Hides NaN Collision Bug

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Unsafe Cast |
| **File:Line** | `src/main.ts:2592` and `2618` |

```ts
const ori = (wall && typeof (wall as any).orientation === 'string'
  && (ONE_WAY_VECTORS as any)[(wall as any).orientation])
  ? (wall as any).orientation as OneWayOrientation : 'N';
```

**Why it's a bug:** `OneWayWall` already has an `orientation` field typed as `OneWayOrientation`. The triple cast via `as any` suggests the type was added later but the runtime guard was never updated. If `orientation` holds an invalid string at runtime, the cast to `OneWayOrientation` silently accepts it; `ONE_WAY_VECTORS[ori]` will be `undefined`, and the dot-product check immediately below produces `NaN` — meaning the one-way gate never blocks correctly.

---

#### P1-04 — Unsafe Cast: Polygon Format Conversion Hides Point-Format Mismatch

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Unsafe Cast |
| **File:Line** | `src/main.ts:1469–1492` |

```ts
(level as any).wallsPoly = level.wallsPoly.map((poly: any) => { … });
(level as any).waterPoly = …
(level as any).sandPoly  = …
```

**Why it's a bug:** The polygon-point format conversion (flat `number[]` → `{x,y}[]`) mutates a copy of `level` through `as any`. The compiler cannot catch a point-format regression if the `Level` type is ever updated to describe one format but the conversion code assumes the other.

---

#### P1-05 — Missing Return Type: Only Exported Function Returns `Promise<any>`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Missing Return Type |
| **File:Line** | `src/main.ts:303` |

```ts
export async function showAnnotateScreenshot(
  file: File, opts: AnnotationOptions
): Promise<any | null>
```

**Why it's a bug:** `Promise<any | null>` simplifies to `Promise<any>`. All callers lose type information on the resolved value. Should be typed as `Promise<AnnotationResult | null>` (or a similarly concrete type).

---

#### P1-06 — Non-null Assertion on `Map.get()` in Cache

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Non-null Assertion |
| **File:Line** | `src/firebase/FirebaseLevelStore.ts:203` |

```ts
return this.cachedLevels.get(levelId)!.data;
```

**Why it's a bug:** The `!` asserts the `Map.get` result is non-null based on a `has()` guard two lines above. Any refactor that removes or reorders that guard will cause a crash. The assertion also hides the `FirebaseLevel.data` field being typed as `any` (see `database.ts:33`, finding P1-18), so the return type of `loadLevel` is implicitly `any`.

---

#### P1-07 — Non-null Assertion on Uncertain Map Results in Cleanup

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Non-null Assertion |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:106` and `189` |

```ts
usersByName.get(name)!.push(user);
levelsByKey.get(key)!.push(level);
```

**Why it's a bug:** Both patterns call `set()` just before `get()!`, so this is safe today. However, if the iteration order is disrupted by concurrent mutation or a future refactor, the `!` will silently drop the null check and throw a `TypeError` mid-cleanup — potentially leaving the database in a partially-cleaned state.

---

#### P1-08 — Non-null Assertion on `existing` Entry That May Be `undefined`

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Non-null Assertion |
| **File:Line** | `src/firebase/FirebaseLeaderboardStore.ts:203` |

```ts
entryToStore = {
  ...existing!,
  attempts: existing!.attempts + 1,
  lastUpdated: now
};
```

**Why it's a bug:** `existing` is `entries[userId]`, which may be `undefined` if `shouldReplaceEntry` returned false for a reason other than `existing` being present. The `!` bypasses the undefined check; if `shouldReplaceEntry` logic is ever changed to return `false` for new entries, this will throw.

---

#### P1-09 — Undeclared Optional Method Probed via `as any`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Unsafe Cast |
| **File:Line** | `src/firebase/FirebaseLevelStore.ts:76` and `79` |

```ts
const hasAllUserLevels = typeof (FirebaseDatabase as any).getAllUserLevels === 'function';
if (hasAllUserLevels) {
  userLevelsCombined = await (FirebaseDatabase as any).getAllUserLevels();
}
```

**Why it's a bug:** `getAllUserLevels` is an optional/experimental method that exists at runtime but is not declared in the static type. The entire class is cast to `any`, meaning a typo in the method name silently evaluates to `false` at runtime with no compiler feedback. The method should be declared optional in the interface or accessed via a typed helper.

---

#### P1-10 — `createUser` Cast to `any` to Bypass Declared Signature

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Unsafe Cast |
| **File:Line** | `src/firebase/FirebaseUsersStore.ts:156` |

```ts
userId = await (FirebaseDatabase.createUser as any)(newUser);
```

**Why it's a bug:** `FirebaseDatabase.createUser` is declared to return `Promise<string>`. Casting it to `any` before calling means: (1) if the signature changes, the caller silently breaks; (2) the `any` cast widens `userId` to `any`, defeating the `string | undefined` narrowing used immediately below. The cast comment says "tests may not mock createUser" — the proper fix is a typed optional/mock interface, not an `any` cast in production code.

---

#### P1-11 — Typed `UsersDoc` Re-cast to `any` for Field Access

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Unsafe Cast |
| **File:Line** | `src/firebase/FirebaseUsersStore.ts:292` and `304` |

```ts
if (!doc || (doc as any).version !== 1 || !Array.isArray((doc as any).users)) {
  throw new Error('Unsupported users document');
}
for (const raw of (doc as any).users) { … }
```

**Why it's a bug:** After `JSON.parse(json)` the value is narrowed to `UsersDoc` (a typed union) but then accessed via `as any` for both the invariant check and the iteration. The `UsersDoc` type already has a `version` field, so `doc.version !== 1` could be written without casting. The `as any` on `.users` items means `raw` is `any` throughout the loop, hiding any missing-field bugs.

---

#### P1-12 — Typed `FirebaseCourse` Fields Accessed via `as any`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Unsafe Cast |
| **File:Line** | `src/firebase/FirebaseCourseStore.ts:30–32` |

```ts
levelIds: Array.isArray((c as any).levelIds) ? (c as any).levelIds : [],
isPublic: (c as any).isPublic,
lastModified: (c as any).lastModified,
```

**Why it's a bug:** `FirebaseCourse` already declares `levelIds: string[]`, `isPublic?: boolean`, and `lastModified: number`. Accessing them via `as any` defeats exhaustiveness checking and hides potential `undefined` for optional fields.

---

#### P1-13 — `Omit<FirebaseCourse,'id'>` Object Widened via `as any`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Unsafe Cast |
| **File:Line** | `src/firebase/FirebaseCourseStore.ts:48` |

```ts
const course: Omit<FirebaseCourse, 'id'> = {
  title: …, levelIds: …, createdAt: …, lastModified: …, isPublic,
} as any;
```

**Why it's a bug:** The object literal is structurally compatible with `Omit<FirebaseCourse,'id'>` yet still requires `as any`. This signals a hidden mismatch (likely `isPublic` being required in the type but optional at the call site). The cast hides whether the resulting object satisfies the type contract.

---

#### P1-14 — `updates as any` and Fallback Cache Object as `any` in `updateCourse`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Unsafe Cast |
| **File:Line** | `src/firebase/FirebaseCourseStore.ts:55–56` |

```ts
await FirebaseDatabase.updateCourse(courseId, updates as any);
const existing = this.cachedCourses.get(courseId) || ({ id: courseId } as any);
```

**Why it's a bug:** Two `as any` casts in a single method — the first discards the `Partial<FirebaseCourse>` shape for the DB call; the second widens a fallback `{ id }` object to bypass the `FirebaseCourse` type for the cache merge. Together they hide whether the cache ever holds a structurally invalid object.

---

#### P1-15 — Unvalidated localStorage Data Cast to `any` for Score Migration

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Unsafe Cast |
| **File:Line** | `src/firebase/FirebaseScoreStore.ts:166` |

```ts
const scores = scoreData as any;
if (scores && Array.isArray(scores.allScores)) { … }
```

**Why it's a bug:** `scoreData` comes from `Object.entries(userScores)` where `userScores` is parsed from `localStorage`. Typing it as `any` suppresses the fact that `.allScores` is unverified user/storage data. A malformed entry (e.g. `allScores` containing non-numbers) will silently be passed to `saveScore(userId, levelPath, strokes)` without validation.

---

#### P1-16 — Redundant `as any` on Already-Typed Leaderboard Board

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Redundant Cast |
| **File:Line** | `src/firebase/database.ts:381–382` |

```ts
createdAt: (board as any).createdAt ?? 0,
lastUpdated: (board as any).lastUpdated ?? 0
```

**Why it's a bug:** `board` is typed as `FirebaseLeaderboardBoard` which already declares both fields. The redundant `as any` cast signals that either the type declaration or the Firebase snapshot shape is stale. If `FirebaseLeaderboardBoard` is updated but this cast remains, silent misreads of the field will persist.

---

#### P1-17 — `FirebaseSettings` Index Signature Defeats All Type Checking

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Type Design |
| **File:Line** | `src/firebase/database.ts:64` |

```ts
export interface FirebaseSettings {
  userId: string;
  volume: number;
  muted: boolean;
  lastUsername?: string;
  [key: string]: any;   // ← catch-all
}
```

**Why it's a bug:** The `[key: string]: any` index signature defeats all property type checking for `FirebaseSettings`. Any consumer can write `settings.typo = 'bad'` or read `settings.vol` (one letter off) without a compile error. The known fields are sufficient; the index signature should be removed or replaced with a `Record<string, unknown>` escape hatch. *(Also documented as F3-14 in Phase 3 from a data-validation perspective.)*

---

#### P1-18 — `FirebaseLevel.data: any` Propagates `any` Through Entire Level Pipeline

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Type Design |
| **File:Line** | `src/firebase/database.ts:33` |

```ts
data: any; // Level JSON data
```

**Why it's a bug:** Every use of `FirebaseLevel` — loading, saving, returning from `loadLevel` — propagates `any` through the `data` field. The game-logic code receives `any` from Firebase and must re-validate or cast again. A shared `LevelData` interface (or at least `unknown` + a runtime guard) would allow the compiler to enforce correctness from the storage layer upward. *(Also documented as F3-13 in Phase 3 from a data-validation perspective.)*

---

#### P1-19 — Standard DOM Props and Window Globals Accessed via `as any`

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Unsafe Cast |
| **File:Line** | `src/main.ts:2275` and `3214–3215` |

```ts
(canvas as any).tabIndex = 0;
(canvas as any).focus({ preventScroll: true });
(window as any).pendingEditLevelId = level.id;
(window as any).pendingEditLevelData = level.data || level;
```

**Why it's a bug:** `tabIndex` is a valid DOM property on `HTMLElement` (no cast needed). `pendingEditLevelId/Data` are app globals stored on `window` without a declaration — callers must also use `(window as any).pendingEditLevelId` to read them, spreading the anti-pattern. These should use module-level variables or a typed `Window` augmentation.

---

#### P1-20 — Exported Functions with Non-trivial Inferred Return Types

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Missing Return Type |
| **File:Line** | `src/editor/importScreenshot.ts:437` and `533` |

```ts
export function buildDefaultThresholds() { … }
export function expandOrFallback(…) { … return { x, y, w, h }; }
```

**Why it's a bug:** Both are exported functions with non-trivial inferred return types. Without explicit return type annotations, the public API shape is implicit — a refactor changing the returned object shape will not be caught until call-sites fail. `expandOrFallback` returns slightly different shapes depending on the `bb` argument.

---

#### P1-21 — Five Exported `filesystem.ts` Functions Use `any` in Signatures

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | `any` Parameters |
| **File:Line** | `src/editor/filesystem.ts:109`, `215`, `253`, `306`, `459` |

```ts
export function saveLevelAsDownload(levelData: any, …): boolean
export async function importLevelFromFile(): Promise<any | null>
export async function importMultipleLevelsFromFiles(): Promise<Array<{…; data: any; …}> | null>
export function validateLevelData(data: any): { valid: boolean; errors: string[] }
export function applyLevelDataFixups(data: any): any
```

**Why it's a bug:** `validateLevelData` especially defeats its own purpose — if `data` is `any`, the validator can never enforce that the caller passed the right type before calling it. All should accept `unknown` and narrow internally, or use the shared `LevelData` interface.

---

#### Phase 1 Summary Table

| ID | Severity | Category | File |
|---|---|---|---|
| P1-01 | High | Unsafe Cast | `src/main.ts:830` |
| P1-02 | High | Unsafe Cast | `src/main.ts:9181` |
| P1-03 | High | Unsafe Cast | `src/main.ts:2592,2618` |
| P1-04 | High | Unsafe Cast | `src/main.ts:1469–1492` |
| P1-05 | Medium | Missing Return Type | `src/main.ts:303` |
| P1-06 | High | Non-null Assertion | `src/firebase/FirebaseLevelStore.ts:203` |
| P1-07 | Medium | Non-null Assertion | `src/firebase/DatabaseCleanup.ts:106,189` |
| P1-08 | High | Non-null Assertion | `src/firebase/FirebaseLeaderboardStore.ts:203` |
| P1-09 | Medium | Unsafe Cast | `src/firebase/FirebaseLevelStore.ts:76,79` |
| P1-10 | Medium | Unsafe Cast | `src/firebase/FirebaseUsersStore.ts:156` |
| P1-11 | Medium | Unsafe Cast | `src/firebase/FirebaseUsersStore.ts:292,304` |
| P1-12 | Medium | Unsafe Cast | `src/firebase/FirebaseCourseStore.ts:30–32` |
| P1-13 | Medium | Unsafe Cast | `src/firebase/FirebaseCourseStore.ts:48` |
| P1-14 | Medium | Unsafe Cast | `src/firebase/FirebaseCourseStore.ts:55–56` |
| P1-15 | Medium | Unsafe Cast | `src/firebase/FirebaseScoreStore.ts:166` |
| P1-16 | Low | Redundant Cast | `src/firebase/database.ts:381–382` |
| P1-17 | Medium | Type Design | `src/firebase/database.ts:64` |
| P1-18 | Medium | Type Design | `src/firebase/database.ts:33` |
| P1-19 | Low | Unsafe Cast | `src/main.ts:2275,3214–3215` |
| P1-20 | Low | Missing Return Type | `src/editor/importScreenshot.ts:437,533` |
| P1-21 | Low | `any` Parameters | `src/editor/filesystem.ts:109,215,253,306,459` |

**Files reviewed:**
- [x] `src/main.ts`
- [x] `src/firebase/database.ts`
- [x] `src/firebase/FirebaseLevelStore.ts`
- [x] `src/firebase/FirebaseLeaderboardStore.ts`
- [x] `src/firebase/FirebaseUsersStore.ts`
- [x] `src/firebase/FirebaseCourseStore.ts`
- [x] `src/firebase/FirebaseScoreStore.ts`
- [x] `src/firebase/DatabaseCleanup.ts`
- [x] `src/firebase/AdminCleanup.ts`
- [x] `src/editor/importScreenshot.ts`
- [x] `src/editor/filesystem.ts`
- [x] `src/editor/levelEditor.ts`

---

## Phase 2 — Error Handling Audit

**Files in scope:** All `src/` files (145 empty catch blocks to triage)

**What we're looking for:**

| Category | Description |
|---|---|
| Empty `catch {}` | Classify each: **safe** (DOM ops like `preventDefault`) vs **dangerous** (Firebase, async, data ops) |
| Missing error propagation | `async` functions that catch but don't rethrow or log |
| Uncaught promise rejections | Fire-and-forget async calls without `.catch()` or `try/catch` |
| Error type narrowing | Catch blocks that assume error shape without checking |

**Priority targets:** Firebase calls in `main.ts`, store methods in `src/firebase/`

### Agent Assignments

| Role | Agent | Skill | Why |
|---|---|---|---|
| **Lead** | `find-bugs` | `find-bugs` | Core competency — empty catches, missing propagation, swallowed exceptions |
| **Support** | `debugger` | `systematic-debugging` | Hypothesis-driven tracing of error flow through call chains |
| **Edge cases** | `code-reviewer` | `code-review` | Reviews error handling quality, identifies unexercised error paths |

### Findings

---

#### E2-01 — Fire-and-Forget: Toolbar Menu Handler Calls `void this.save()` and 11 Other Unchecked Async Calls

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Fire-and-Forget |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/levelEditor.ts:4557–4628` |

```ts
void this.save();
void this.saveAs();
void this.openLoadPicker();
// … 9 more void async calls
```

**Why it's a problem:** Save, SaveAs, Load, Delete, and Import all fire-and-forget from the menubar. If an underlying method rejects (network error, quota exceeded), the unhandled rejection propagates silently in environments where the method itself has no outer try-catch.

---

#### E2-02 — Missing try-catch: `openDeletePicker` Calls `getUserLevels()` Unchecked

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Missing Error Handling |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/levelEditor.ts:6769` |

```ts
const levels = await this.getUserLevels(username); // no try-catch
```

**Why it's a problem:** If Firebase is offline, this throws an uncaught rejection. The user sees a crash/blank instead of a toast.

---

#### E2-03 — Error Type Not Checked in Multiple Catch Blocks

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Bad Error Typing |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/levelEditor.ts:6544`, `6594`, `6623`, `6792`, `6936` |

```ts
} catch (e) {
  console.error(e); // e is typed unknown — ok now, but .message access later would crash
}
```

**Why it's a problem:** TypeScript `strict` types `e` as `unknown`. `console.error(e)` is safe today, but any future code branching on `e.message` will silently fail at runtime.

---

#### E2-04 — Missing try-catch: `openCourseCreator` Firebase Calls Unguarded

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Missing Error Handling |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/levelEditor.ts:1354`, `1370`, `1378`, `1440` |

```ts
const courses = await getCourses();   // no try-catch
await createCourse(…);                // no try-catch
await deleteCourse(courseId);         // no try-catch
```

**Why it's a problem:** An offline Firebase error in any of these calls will propagate uncaught through the entire admin-only `openCourseCreator` method and crash the UI with no toast or fallback.

---

#### E2-05 — Missing try-catch: `getAllLevels()` Called Inside `Promise.all` Without Guard

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Missing Error Handling |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/levelEditor.ts:1334` |

```ts
const label = await getAllLevels(); // inside Promise.all — rejection aborts all
```

**Why it's a problem:** A single rejection aborts the entire course list build. No toast or fallback is shown.

---

#### E2-11 — Silent `return false`: `saveLevelToFilesystem()` Hides Save Failures

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Silent Return |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/filesystem.ts:102–105` |

```ts
} catch (error) {
  console.error('Failed to save level:', error);
  return false;
}
```

**Why it's a problem:** Callers that discard the `boolean` return value will silently lose a save without any user feedback. There is no `throw` and no toast inside this function.

---

#### E2-12 — Silent `return false`: `saveLevelAsDownload()` Hides Export Failures

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Silent Return |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/filesystem.ts:121–124` |

```ts
} catch (error) {
  console.error('saveLevelAsDownload failed:', error);
  return false;
}
```

**Why it's a problem:** Used directly in `exportLevel()` at `levelEditor.ts:6951`. The result is checked there, but any future caller that ignores it will produce silent data loss.

---

#### E2-17 — Entire Screenshot Import Pipeline Wrapped in One Catch

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Missing Error Propagation |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/importScreenshot.ts:182–356` |

```ts
try {
  // 174 lines: image decode, canvas draw, threshold scan, polygon build…
} catch (e) {
  console.error('importLevelFromScreenshot: failed', e);
  return null;
}
```

**Why it's a problem:** A JS heap OOM or canvas API failure produces the same `null` return as "no fairway found". The caller only sees `null` and shows a generic "Import failed" toast. Specific error categories cannot be surfaced to the user.

---

#### E2-18 — Non-null Assertion on `getContext('2d')` in `drawToOffscreen()`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Non-null Assertion / Bad Error Handling |
| **Classification** | Dangerous |
| **File:Line** | `src/editor/importScreenshot.ts:396` |

```ts
const ctx = canvas.getContext('2d')!;
```

**Why it's a problem:** On some platforms (too many canvas contexts), `getContext('2d')` can return `null`. The `!` assertion causes a downstream `null` dereference TypeError that surfaces as an uncaught exception inside the outer catch of `importLevelFromScreenshot`.

---

#### E2-21 — `migrateFromLocalStorage` Swallows All Errors Silently

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Empty Catch |
| **Classification** | Dangerous |
| **File:Line** | `src/firebase/FirebaseUsersStore.ts` (migration method) |

**Why it's a problem:** The catch block is intentional ("never throw") but hides all migration failures — including connectivity errors or corrupted data — with no log or indicator to the user or developer.

---

#### E2-22 — `addUser` Swallows Firebase `createUser` Errors

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Empty Catch |
| **Classification** | Dangerous |
| **File:Line** | `src/firebase/FirebaseUsersStore.ts:156–160` |

**Why it's a problem:** If `createUser` fails (Firebase offline, quota), the method silently falls back to a locally-generated ID. The caller has no indication the Firebase write failed; the user is created locally but not persisted.

---

#### E2-23 — Admin Role Toggle and User-Enable Event Handlers Are Async IIFEs with No `.catch()`

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Fire-and-Forget |
| **Classification** | Dangerous |
| **File:Line** | `src/main.ts` (admin panel event handlers) |

**Why it's a problem:** If the Firebase role write fails, the role toggle silently succeeds in the UI but not in the database — leaving the UI in an inconsistent state with no error shown to the admin.

---

#### Phase 2 Summary Table

| ID | Severity | Category | Classification | File |
|---|---|---|---|---|
| E2-01 | High | Fire-and-Forget | Dangerous | `src/editor/levelEditor.ts:4557–4628` |
| E2-02 | High | Missing Error Handling | Dangerous | `src/editor/levelEditor.ts:6769` |
| E2-03 | High | Bad Error Typing | Dangerous | `src/editor/levelEditor.ts:6544,6594,6623,6792,6936` |
| E2-04 | Medium | Missing Error Handling | Dangerous | `src/editor/levelEditor.ts:1354,1370,1378,1440` |
| E2-05 | Medium | Missing Error Handling | Dangerous | `src/editor/levelEditor.ts:1334` |
| E2-11 | High | Silent Return | Dangerous | `src/editor/filesystem.ts:102–105` |
| E2-12 | High | Silent Return | Dangerous | `src/editor/filesystem.ts:121–124` |
| E2-17 | High | Missing Error Propagation | Dangerous | `src/editor/importScreenshot.ts:182–356` |
| E2-18 | Medium | Non-null Assertion | Dangerous | `src/editor/importScreenshot.ts:396` |
| E2-21 | High | Empty Catch | Dangerous | `src/firebase/FirebaseUsersStore.ts` (migration) |
| E2-22 | High | Empty Catch | Dangerous | `src/firebase/FirebaseUsersStore.ts:156–160` |
| E2-23 | High | Fire-and-Forget | Dangerous | `src/main.ts` (admin panel handlers) |

**Safe patterns noted (not individually catalogued):**
- ~30 `try { env.showToast(…) } catch {}` — intentional, correct
- `try { env.getGridSize() } catch { return default; }` — defensive env access, correct
- `loadBundledLevels()` per-file catch — expected missing files in dev, correct
- `readImageFile` `onerror` reject — functionally correct, log quality only

**Files reviewed:**
- [x] `src/main.ts`
- [x] `src/firebase/FirebaseUsersStore.ts`
- [x] `src/firebase/DatabaseCleanup.ts`
- [x] `src/firebase/AdminCleanup.ts`
- [x] `src/firebase/FirebaseLevelStore.ts`
- [x] `src/firebase/FirebaseLeaderboardStore.ts`
- [x] `src/firebase/database.ts`
- [x] `src/editor/levelEditor.ts`
- [x] `src/editor/filesystem.ts`
- [x] `src/editor/importScreenshot.ts`

---

## Phase 3 — Firebase & Async Logic

**Files in scope:** `src/firebase/` (11 files), `src/UsersStore.ts`, async sections of `main.ts`

**What we're looking for:**

| Category | Description |
|---|---|
| Race conditions | Concurrent reads/writes without coordination, stale closures |
| Data integrity | Missing validation on data from Firebase (user-controlled data treated as trusted) |
| Auth/permission gaps | Operations that should check user role but don't |
| Cleanup safety | `DatabaseCleanup.ts` and `AdminCleanup.ts` — destructive operations without guards |
| State sync issues | Local state vs Firebase state getting out of sync |

### Agent Assignments

| Role | Agent | Skill | Why |
|---|---|---|---|
| **Lead** | `debugger` | `systematic-debugging` | Race conditions, stale closures, async timing — systematic diagnosis |
| **Support** | `find-bugs` | `find-bugs` | Security focus — data validation gaps, auth issues, injection risks |
| **Patterns** | `javascript-pro` | `find-bugs` | Deep async/await expertise — promise chain anti-patterns |

### Findings

---

#### F3-01 — Race Condition: Non-Atomic `ensureLeaderboard` → `upsertLeaderboardEntry`

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Race Condition |
| **File:Line** | `src/firebase/database.ts:388–404` |

```ts
// database.ts:388-399 — ensureLeaderboard
const snapshot = await get(boardRef);
if (snapshot.exists()) return;           // ← read
await set(boardRef, { entries: {}, … }); // ← write — NOT atomic with read above

// database.ts:403-404 — upsertLeaderboardEntry (called immediately after)
await set(entryRef, { ...entry, lastUpdated: Date.now() });
await update(ref(…leaderboardPath), { lastUpdated: Date.now() }); // second write
```

**Why it's a bug:** `ensureLeaderboard` is a non-atomic check-then-create. Two players
finishing the same level simultaneously will both pass the `!snapshot.exists()` guard and
both call `set(boardRef, …)`, overwriting one another's board (including clearing the
`entries` key the other player just wrote). Additionally, `upsertLeaderboardEntry` makes two
sequential writes to the same board node; a network failure between the two leaves the
entry written but `lastUpdated` stale, breaking leaderboard sort order.

---

#### F3-02 — Race Condition: Non-Atomic `updateBoard` Read-Then-Write

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Race Condition |
| **File:Line** | `src/firebase/FirebaseLeaderboardStore.ts:184–208` |

```ts
const entries = await FirebaseDatabase.getLeaderboardEntries(kind, boardId); // read
const existing = entries[userId];
// … comparison logic …
await FirebaseDatabase.upsertLeaderboardEntry(kind, boardId, userId, entryToStore); // write
```

**Why it's a bug:** The read (`getLeaderboardEntries`) and the write (`upsertLeaderboardEntry`)
are two separate round-trips with no transaction. Two concurrent `recordLevelResult` calls
for the same `(userId, boardId)` can both read the same `existing` entry, both decide to
replace/update it, and both increment `attempts` from the same base — dropping one attempt
from the count. The only safe solution is a Firebase `runTransaction`.

---

#### F3-03 — Race Condition: TOCTOU in `updateLevel` Path Resolution

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Race Condition (TOCTOU) |
| **File:Line** | `src/firebase/database.ts:214–241` |

```ts
const publicSnapshot = await get(ref(database, `${PATHS.levels}/${levelId}`)); // read
if (publicSnapshot.exists()) {
  path = `${PATHS.levels}/${levelId}`;
} else if (userId) {
  const userSnapshot = await get(ref(…`/${userId}/${levelId}`)); // second read
  …
}
await update(ref(database, path), { …updates }); // write
```

**Why it's a bug:** Between the two `get` calls and the final `update`, another client (or
admin cleanup) could move or delete the level. The write then targets the wrong path
(silently creating a ghost node in public levels) or throws while the level was already
deleted. No transaction guards this sequence.

---

#### F3-04 — Race Condition: TOCTOU in `deleteLevel` Path Selection

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Race Condition (TOCTOU) |
| **File:Line** | `src/firebase/database.ts:246–269` |

```ts
const publicSnapshot = await get(publicRef); // read
if (publicSnapshot.exists()) {
  await remove(publicRef);   // write — but publicRef may have changed
  return;
}
if (userId) {
  await remove(ref(database, userPath)); // or here
}
```

**Why it's a bug:** Between the existence check and `remove`, another operation can move or
delete the level. More critically, if a level exists in **both** paths (which the dual-path
save/update design allows), only the public path is removed, leaving orphaned user-level data.

---

#### F3-05 — Race Condition: `DatabaseCleanup` Snapshot-Then-Delete Loop

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Race Condition / Cleanup Safety |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:96–124` and `169–208` |

```ts
const users = await FirebaseDatabase.getUsers();   // snapshot at T0
// … loop decides which to delete …
for (let i = 1; i < duplicateUsers.length; i++) {
  await FirebaseDatabase.deleteUser(userToRemove.id); // runs at T1…Tn
}
```

**Why it's a bug:** The snapshot of all users (and levels) is taken once at the start of
cleanup. By the time the loop executes deletions, new records may have been inserted
(appearing as duplicates of the now-kept record) or the "keeper" record may have been
deleted by a concurrent operation. The cleanup loop has no awareness of changes made after
the initial read, and no atomic rollback if a partial deletion fails mid-loop.

---

#### F3-06 — Missing Auth Check: `adminCleanup` Exposed on `window`

| Field | Value |
|---|---|
| **Severity** | Critical |
| **Category** | Missing Auth Check |
| **File:Line** | `src/firebase/AdminCleanup.ts:312–314` |

```ts
// AdminCleanup.ts:312-314
if (typeof window !== 'undefined') {
  (window as any).adminCleanup = adminCleanup;
}
```

**Why it's a bug:** `adminCleanup` is a module-level singleton attached unconditionally to
`window` at module load time — before any user has authenticated. Any user who opens the
browser console and calls `adminCleanup.quickCleanup()` or `adminCleanup.removeTestDataOnly()`
will execute **destructive, non-dry-run database operations** against the live Firebase database
with no role check, no confirmation, and no undo. Firebase Security Rules are the only barrier,
and those are not visible in this codebase. The HTML `onclick` handlers in `renderCleanupPanel()`
point directly to this global object.

---

#### F3-07 — Missing Auth Check: `DatabaseCleanup` Performs Destructive Writes Without Role Verification

| Field | Value |
|---|---|
| **Severity** | Critical |
| **Category** | Missing Auth Check |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:43–90` |

```ts
async cleanup(options: CleanupOptions = {}): Promise<CleanupReport> {
  // No check for current user, no role assertion, no admin gate
  await this.cleanupUsers(opts);
  await this.cleanupLevels(opts);
  await this.removeTestData(opts);
```

**Why it's a bug:** `DatabaseCleanup.cleanup()` and its static helpers (`quickCleanup`,
`removeTestDataOnly`) call `FirebaseDatabase.deleteUser`, `deleteLevel`, `updateUser`, and
`updateLevel` directly, with **no authentication check or role assertion** in the client
code. The entire access control surface is delegated to Firebase Security Rules (which are
not in this repo), making it trivially exploitable if those rules allow any authenticated
user to write.

---

#### F3-08 — Missing Auth Check: `ensureUserSyncedWithFirebase` Elevates Any User Named "admin" to Admin Role

| Field | Value |
|---|---|
| **Severity** | Critical |
| **Category** | Missing Auth Check |
| **File:Line** | `src/main.ts:63–65` |

```ts
if (name.toLowerCase() === 'admin' && match.role !== 'admin') {
  try { await firebaseManager.users.toggleRole(match.id); match.role = 'admin'; } catch {}
}
```

**Why it's a bug:** Any user who sets their display name to `"admin"` (case-insensitive) will
be automatically promoted to the admin role in Firebase the next time they start the game and
`ensureUserSyncedWithFirebase` runs. No password, token, or second factor is required. This is
an open privilege-escalation path. The promotion is also silently swallowed on failure
(`catch {}`), masking the error if the write fails.

---

#### F3-09 — Missing Auth Check: `getUserId()` Generates a Self-Assigned ID

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Missing Auth Check / Data Integrity |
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

**Why it's a bug:** The identity used for all score saves, leaderboard entries, and level
authorship is a client-generated random string stored in `localStorage`. Any user can
fabricate or replay any `userId` by editing `localStorage['userProfile']` in DevTools, then
submit scores or author levels under that identity. Firebase Security Rules are the only
mitigation — there is no server-side user token or JWT involved.

---

#### F3-10 — State Sync Issue: Optimistic Cache Update in `addUser` May Diverge from Listener

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Sync Issue |
| **File:Line** | `src/firebase/FirebaseUsersStore.ts:165–174` |

```ts
const userRecord: UserRecord = {
  id: userId,
  name: n,
  …
};
// Update local cache (will be updated by listener too)
this.users.push(userRecord);
```

**Why it's a bug:** The user is pushed into `this.users` with a locally generated `id`
(fallback `newId()`) before the Firebase `createUser` call resolves its real push-key ID (or
even if `createUser` fails, per the explicit swallow at line 156–160). The `onUsersChange`
listener will later fire and overwrite `this.users` with the server-authoritative list, at
which point the locally-pushed record either duplicates the real record (briefly) or the real
record has a different ID than what was cached — breaking any in-flight operation that captured
the optimistic ID.

---

#### F3-11 — State Sync Issue: `FirebaseScoreStore` Cache Not Invalidated After `saveScore`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Sync Issue |
| **File:Line** | `src/firebase/FirebaseScoreStore.ts:88–106` |

```ts
await FirebaseDatabase.saveScore(score);
// Update cache
const userScores = this.cachedScores.get(userId) || {};
// … mutates and re-sets cachedScores …
this.cachedScores.set(userId, userScores);
```

**Why it's a bug:** `loadUserScores` checks the cache **first** (line 32–34) and returns it
without re-fetching. After `saveScore`, the cache is updated by mutating the existing
object, but a concurrent `loadUserScores` in-flight on another call stack has already taken
a reference to the old cache object and will see stale data. There is also no real-time
listener on scores, so if another device/tab saves a score for the same user, this device's
cache will never be invalidated until a full page reload.

---

#### F3-12 — State Sync Issue: `FirebaseLeaderboardStore.boardCache` Not Updated by Any Listener

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Sync Issue |
| **File:Line** | `src/firebase/FirebaseLeaderboardStore.ts:63–104` |

```ts
private boardCache: Map<string, LeaderboardBoard> = new Map();

async getBoard(kind, id, useCache = true): Promise<LeaderboardBoard | null> {
  if (useCache && this.boardCache.has(cacheKey)) {
    return this.boardCache.get(cacheKey)!; // ← stale if another user wrote
  }
```

**Why it's a bug:** The board cache is only populated on read and invalidated on local writes
(`boardCache.delete` after `updateBoard`, `pruneBoard`, `resetBoard`). There is no real-time
listener on leaderboard nodes. Once two players are on the same leaderboard, each player's
session holds a stale cached copy of the board and will display outdated rankings until they
perform a write themselves. The `getTopEntries` function calls `getBoard(…, useCache = false)`
which bypasses the cache, but `getBoard` with default `useCache = true` (used in the "self
rank" path at `main.ts:3521`) will return stale data after another player writes.

---

#### F3-13 — Data Validation Gap: `FirebaseLevel.data` Typed as `any`

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Data Validation Gap |
| **File:Line** | `src/firebase/database.ts:33` |

```ts
export interface FirebaseLevel {
  …
  data: any; // Level JSON data
  …
}
```

**Why it's a bug:** The entire game-level blob is stored and retrieved as `any`. When this
data is loaded in `FirebaseLevelStore.loadLevel` and passed back to the game engine, no
structural validation is performed. A malformed or malicious level (e.g., `null` tee/cup,
missing `canvas`, or injected `__proto__` keys) will reach the renderer and physics engine
unchecked, causing crashes or prototype-pollution scenarios.

---

#### F3-14 — Data Validation Gap: `FirebaseSettings` Uses `[key: string]: any` Index Signature

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Data Validation Gap |
| **File:Line** | `src/firebase/database.ts:64` |

```ts
export interface FirebaseSettings {
  userId: string;
  volume: number;
  muted: boolean;
  lastUsername?: string;
  [key: string]: any; // ← open index signature
}
```

**Why it's a bug:** The open `[key: string]: any` index signature means arbitrary keys from
Firebase are silently accepted as valid settings. If a Firebase record is corrupted or
manually edited to include unexpected keys (e.g., a settings key that shadows a built-in
property), those values propagate into the application without any runtime check.

---

#### F3-15 — Cleanup Safety: `removeTestData` Matches on `/dev/i` — Will Delete Legitimate Records

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Cleanup Safety |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:384–404` |

```ts
const testPatterns = [
  /test/i, /integration/i, /mock/i, /dummy/i, /sample/i,
  /temp/i, /temporary/i, /debug/i,
  /dev/i,       // ← matches "development", "developer", "David", "Devlin", etc.
  /development/i,
  …
];
return testPatterns.some(pattern => pattern.test(value));
```

**Why it's a bug:** The `/dev/i` pattern is a substring match applied to user names, level
titles, author names, and Firebase push-key IDs. It will match legitimate names like
`"David"`, `"Devlin"`, `"level7.devbranch"`, or any level whose Firebase push key happens to
contain `"dev"`. When `removeTestData` runs in non-dry-run mode (as `quickCleanup` does by
default, and as any console user can trigger via F3-06), these records are permanently deleted
with no confirmation.

---

#### F3-16 — Cleanup Safety: Orphan Detection Uses Stale User Snapshot

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Cleanup Safety / Race Condition |
| **File:Line** | `src/firebase/DatabaseCleanup.ts:176–222` |

```ts
const users = await FirebaseDatabase.getUsers();      // snapshot at T0
const validUserIds = new Set(users.map(u => u.id));

for (const level of levels) {
  if (level.authorId && !validUserIds.has(level.authorId)) {
    // deletes level as orphaned
    await FirebaseDatabase.deleteLevel(level.id);
```

**Why it's a bug:** The `validUserIds` set is constructed from a snapshot taken at the start
of cleanup. If a new user is created between that snapshot and the deletion loop, any levels
they created while cleanup was running will have an `authorId` not in `validUserIds` and will
be permanently deleted as "orphaned". The window is small but non-zero in a multi-user system.

---

#### F3-17 — Async Pattern: Fire-and-Forget `recordLevelResult` Silently Drops Errors

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Async Pattern |
| **File:Line** | `src/main.ts:3499–3506` |

```ts
firebaseLeaderboardStore.recordLevelResult({
  levelId: boardId,
  …
}).catch((err: unknown) => {
  console.warn(`Failed to record leaderboard entry…`, err);
}).finally(async () => {
  // renders leaderboard from potentially stale state
```

**Why it's a bug:** `recordLevelResult` failure is caught and logged but not surfaced to the
user and not retried. If the write fails (network outage, Firebase quota, transient error), the
player's score silently disappears from the leaderboard. The `.finally` block then proceeds to
fetch and display the leaderboard as if the write succeeded, which is misleading. The error is
downgraded from a `console.error` in the store itself to a `console.warn` here, reducing
observability.

---

#### F3-18 — Async Pattern: `ensureAdminInvariant` Is `async` but Called Without `await` from Listener

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Async Pattern / Race Condition |
| **File:Line** | `src/firebase/FirebaseUsersStore.ts:73–75` |

```ts
this.unsubscribe = FirebaseDatabase.onUsersChange((fbUsers) => {
  this.users = fbUsers.map(fromFirebaseUser);
  this.ensureAdminInvariant(); // ← async, not awaited
});
```

**Why it's a bug:** `ensureAdminInvariant` is declared `async` and calls
`FirebaseDatabase.updateUser` when no admin is present. Because it is not awaited inside the
`onValue` callback, any `updateUser` error is an unhandled promise rejection. More importantly,
`this.users` may be re-set by a second listener invocation before the first
`ensureAdminInvariant` call completes, causing two concurrent promotions. The second promotion
will call `updateUser` on a user that was already promoted by the first call.

---

#### F3-19 — Async Pattern: `importFromJsonString` Imports New Users Before Deleting Old Ones — No Atomicity

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Async Pattern / Data Integrity |
| **File:Line** | `src/firebase/FirebaseUsersStore.ts:296–336` |

```ts
const currentUsers = await FirebaseDatabase.getUsers();
// … parallel createUser calls …
await Promise.all(importPromises);       // new users created

// Remove old users only after creation succeeds
if (admins.length > 1) {
  await Promise.all(deletePromises);     // old users deleted
}
```

**Why it's a bug:** There is a window between `Promise.all(importPromises)` resolving and
`Promise.all(deletePromises)` completing in which **both** old and new user sets exist
simultaneously in Firebase. The `onUsersChange` listener will fire in this window, setting
`this.users` to the combined list. Any reads during this window see duplicates. If the
deletion step throws, old users are left alongside the newly-created duplicates permanently.

---

#### Summary Table

| ID | Severity | Category | File |
|---|---|---|---|
| F3-01 | High | Race Condition | `database.ts:388` |
| F3-02 | High | Race Condition | `FirebaseLeaderboardStore.ts:184` |
| F3-03 | Medium | Race Condition (TOCTOU) | `database.ts:214` |
| F3-04 | Medium | Race Condition (TOCTOU) | `database.ts:246` |
| F3-05 | High | Race Condition / Cleanup Safety | `DatabaseCleanup.ts:96` |
| F3-06 | **Critical** | Missing Auth Check | `AdminCleanup.ts:312` |
| F3-07 | **Critical** | Missing Auth Check | `DatabaseCleanup.ts:43` |
| F3-08 | **Critical** | Missing Auth Check | `main.ts:63` |
| F3-09 | High | Missing Auth Check | `main.ts:2395` |
| F3-10 | Medium | State Sync Issue | `FirebaseUsersStore.ts:165` |
| F3-11 | Medium | State Sync Issue | `FirebaseScoreStore.ts:88` |
| F3-12 | Medium | State Sync Issue | `FirebaseLeaderboardStore.ts:63` |
| F3-13 | High | Data Validation Gap | `database.ts:33` |
| F3-14 | Low | Data Validation Gap | `database.ts:64` |
| F3-15 | High | Cleanup Safety | `DatabaseCleanup.ts:384` |
| F3-16 | Medium | Cleanup Safety / Race Condition | `DatabaseCleanup.ts:176` |
| F3-17 | Medium | Async Pattern | `main.ts:3499` |
| F3-18 | Medium | Async Pattern / Race Condition | `FirebaseUsersStore.ts:73` |
| F3-19 | Medium | Async Pattern / Data Integrity | `FirebaseUsersStore.ts:296` |

**Files confirmed reviewed:**
- [x] `src/firebase/database.ts`
- [x] `src/firebase/AdminCleanup.ts`
- [x] `src/firebase/DatabaseCleanup.ts`
- [x] `src/firebase/FirebaseLeaderboardStore.ts`
- [x] `src/firebase/FirebaseLevelStore.ts`
- [x] `src/firebase/FirebaseScoreStore.ts`
- [x] `src/firebase/FirebaseUsersStore.ts`
- [x] `src/firebase/FirebaseCourseStore.ts` *(no unique issues beyond patterns already covered)*
- [x] `src/firebase/FirebaseSettingsStore.ts` *(no unique issues beyond patterns already covered)*
- [x] `src/firebase/index.ts`
- [x] `src/firebase/config.ts`
- [x] `src/UsersStore.ts`
- [x] `src/main.ts` (async/Firebase sections)

---

## Phase 4 — Core Game Logic

**Files in scope:** `src/main.ts` (10,986 lines)

**What we're looking for:**

| Category | Description |
|---|---|
| State machine bugs | Invalid transitions, missing states in the `gameState` machine |
| Rendering issues | Off-by-one in canvas ops, missing `save()`/`restore()` pairs, z-order problems |
| Input handling | Event listeners that don't clean up, touch/mouse conflicts, keyboard shortcuts that collide |
| Memory leaks | Event listeners never removed, growing arrays, canvas contexts not released |
| UI overlay bugs | Modal/Toast/Prompt lifecycle issues — double-showing, not dismissing, wrong stacking |

### Agent Assignments

| Role | Agent | Skill | Why |
|---|---|---|---|
| **Lead** | `debugger` | `systematic-debugging` | State machine diagnosis, memory leak detection, event lifecycle tracing |
| **Support** | `code-reviewer` | `code-review` | Structural review of 11K-line monolith — design issues that cause bugs |
| **Verify** | `find-bugs` | `find-bugs` | Second-pass sweep catching patterns the other lenses missed |

### Findings

---

#### G4-01 — `gameState = 'play'` Set Before Level Data Is Ready

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | State Machine |
| **File:Line** | `src/main.ts:10601` |

```ts
gameState = 'play';   // set too early
// ...
ball.x = lvl.tee.x;  // data still being written below
```

**Why it's a bug:** `loadLevel()` sets `gameState = 'play'` synchronously before walls, balls, and collision data are fully written. If `requestAnimationFrame` fires between the state flip and the remaining assignments, the game loop will render and simulate with stale or partially-initialized level data.

---

#### G4-02 — `'sunk'` → `'play'` Transition Before Async `loadLevel` Resolves

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Machine |
| **File:Line** | `src/main.ts:10928–10929` |

```ts
gameState = 'play';                              // set synchronously
loadLevel(currentLevelPath).catch(…);            // resolves later
```

**Why it's a bug:** When Space is pressed in `'sunk'` state, `gameState` is set to `'play'` immediately before `loadLevel()` resolves. The render loop runs in `'play'` for one or more frames with the old (sunk) ball position and score, causing a visible flash of stale state.

---

#### G4-03 — Duplicate `'userLevels'` Keydown Block Creates Dead Code

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Machine |
| **File:Line** | `src/main.ts:10825–10884` and `10893–10922` |

```ts
if (gameState === 'userLevels') { … return; }   // block 1 — always returns on Escape
if (gameState === 'userLevels') { … }           // block 2 — Escape handler unreachable
```

**Why it's a bug:** Two separate `if (gameState === 'userLevels')` blocks exist in the same `keydown` listener. The first block always `return`s on Escape, making the second block's Escape handler (line 10917) unreachable dead code.

---

#### G4-04 — `courseScores` / `courseTimes` Wiped on Every `loadLevel` Retry

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Machine |
| **File:Line** | `src/main.ts:10618–10624` |

```ts
if (singleLevelMode) {
  courseScores = [];   // clears prior scores each retry
  courseTimes  = [];
  courseStartMs = null;
}
```

**Why it's a bug:** In `singleLevelMode`, these arrays are reset on **every** call to `loadLevel`, including retries (Space key). A retry wipes the score history for the session rather than only resetting the current hole's stroke count.

---

#### G4-05 — `boot()` Resets Scores Outside Any Conditional

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Machine |
| **File:Line** | `src/main.ts:10747–10749` |

```ts
} catch {}
courseScores = [];    // outside try/if, always runs
  courseTimes = [];   // inconsistent indentation suggests copy-paste error
  courseStartMs = null;
```

**Why it's a bug:** These resets run unconditionally at the top level of `boot()`. If `boot()` were ever called more than once (hot-reload, re-init), mid-session scores would be silently erased.

---

#### G4-06 — `requestAnimationFrame` Handle Never Stored — Loop Cannot Be Cancelled

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Rendering / Memory Leak |
| **File:Line** | `src/main.ts:10532` |

```ts
function loop(t: number) {
  …
  requestAnimationFrame(loop);  // handle not stored
}
requestAnimationFrame(loop);
```

**Why it's a bug:** The returned handle is never saved, so the loop can never be cancelled (e.g., on fatal error, during testing, or if `boot()` needs to restart). Multiple concurrent loop instances could accumulate in error recovery scenarios.

---

#### G4-07 — `dt` Clamped to 1 Second Enables Ball Tunnelling on Tab Resume

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Rendering / Physics |
| **File:Line** | `src/main.ts:10528` |

```ts
const dt = Math.min(1, (t - lastTime) / 1000);
```

**Why it's a bug:** After a tab becomes visible again from background, a single frame with `dt = 1.0` advances the physics simulation by one full second, which can move the ball through thin walls (tunnelling) or launch it off-screen. The clamp should be ~16ms (one frame), not 1 second.

---

#### G4-08 — Three Competing `wheel` Listeners on the Same Canvas Element

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Input Handling |
| **File:Line** | `src/main.ts:10469–10488` |

```ts
canvas.addEventListener('wheel', handleOverlayWheel as any,        { capture: true, passive: false });
canvas.addEventListener('wheel', handleCourseSelectWheel as any,   { capture: true, passive: false });
canvas.addEventListener('wheel', handleUserLevelsWheel as any,     { capture: true, passive: false });
```

**Why it's a bug:** All three are capture-phase listeners that fire on every wheel event regardless of current state. `e.preventDefault()` is called up to three times per event, and all three scroll-delta calculations run wastefully even when only one is active.

---

#### G4-09 — Two Anonymous `keydown` Listeners Registered on `window`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Input Handling |
| **File:Line** | `src/main.ts:10507` and `10758` |

**Why it's a bug:** Two separate anonymous `keydown` listeners are permanently registered on `window`. Because they are anonymous there is no deduplication or removal path. A future third listener for the same keys will silently fire three times per event.

---

#### G4-10 — `dndList` Scroll Hard-Codes `8` Visible Rows

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Input Handling |
| **File:Line** | `src/main.ts:10405` |

```ts
const maxScroll = Math.max(0, items.length - 8); // Assume 8 visible items
```

**Why it's a bug:** If the panel height or row height ever changes, the scroll limit will be wrong — the user could scroll past the end or not reach the last items.

---

#### G4-11 — `levelCache` Is Unbounded with No Eviction Policy

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Memory Leak |
| **File:Line** | `src/main.ts:10539`, `10549`, `10553` |

```ts
levelCache.set(path, lvl);  // set in three locations, never deleted
```

**Why it's a bug:** `levelCache` accumulates parsed `Level` objects for every loaded or preloaded level and is never pruned. For a long session in a large course library this grows unboundedly, retaining all level JSON data in memory.

---

#### G4-12 — `dev:` Preload Silently Skipped with No Feedback

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Memory Leak / State Machine |
| **File:Line** | `src/main.ts:10720` |

**Why it's a bug:** `preloadLevelByIndex` returns early for `dev:` paths without caching anything. If the first two levels are `dev:` paths, neither is warmed and the first transition blocks on a Firebase fetch — but the caller has no indication this happened.

---

#### G4-13 — `testOverlay` and Shift+T Shortcut Shipped to Production Without DEV Guard

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | UI Overlays |
| **File:Line** | `src/main.ts:10491–10525` |

```ts
function testOverlay() { … }    // no if (import.meta.env.DEV) guard
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyT' && e.shiftKey && !isOverlayActive() && !isTyping) {
    testOverlay();
  }
});
```

**Why it's a bug:** Any user who discovers Shift+T can trigger a `'confirm'` overlay mid-game, potentially interrupting game state.

---

#### G4-14 — `uiOverlay` Not Cleared When Escaping From `'course'` State

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | UI Overlays |
| **File:Line** | `src/main.ts:10819–10823` |

```ts
if (e.code === 'Escape') {
  gameState = 'menu';   // uiOverlay not cleared
  e.preventDefault();
  return;
}
```

**Why it's a bug:** If the user had opened the "Load Course" confirm dialog and then pressed Escape to dismiss the course screen, the `uiOverlay` remains set to `'confirm'` and the dialog renders over the main menu until the user interacts with it.

---

#### G4-15 — Dead Self-Demotion Guard in `toggleRole`

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Machine |
| **File:Line** | `src/UsersStore.ts:138` |

```ts
if (this.countEnabledAdmins() <= 1) throw new Error('Cannot demote the last enabled admin');
// ↓ unreachable — already thrown above if count <= 1
if (currentActiveId && u.id === currentActiveId && this.countEnabledAdmins() <= 1) {
  throw new Error('Cannot self-demote when you are the last enabled admin');
}
```

**Why it's a bug:** The second guard is dead code — the first guard already throws for the same condition.

---

#### G4-16 — `saveToLocal` Silently Swallows `localStorage` Errors

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Machine |
| **File:Line** | `src/UsersStore.ts:75–80` |

```ts
private saveToLocal(): void {
  try {
    localStorage.setItem(LS_KEY, …);
  } catch {}  // silent failure, no user feedback
}
```

**Why it's a bug:** If `localStorage.setItem` fails (quota exceeded, private-browsing restrictions), the failure is silently ignored. The in-memory state will diverge from storage and the user's changes are lost on next page load with no warning.

---

#### G4-17 — `getAll()` Sort Is Non-Stable on Equal `createdAt` Values

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Machine |
| **File:Line** | `src/UsersStore.ts:98` |

```ts
return deepClone(this.users).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
```

**Why it's a bug:** If two users are created within the same millisecond (e.g., bulk import), their relative sort order is non-deterministic across JS engines, causing the user list to flicker between renders.

---

#### Phase 4 Summary Table

| ID | Severity | Category | File:Line | Summary |
|---|---|---|---|---|
| G4-01 | High | State Machine | `src/main.ts:10601` | `gameState='play'` set before level data is written |
| G4-02 | Medium | State Machine | `src/main.ts:10928` | sunk→play transition races async loadLevel |
| G4-03 | Low | State Machine | `src/main.ts:10893` | Duplicate userLevels keydown block; Escape handler unreachable |
| G4-04 | Medium | State Machine | `src/main.ts:10618` | courseScores wiped on every retry not just fresh start |
| G4-05 | Low | State Machine | `src/main.ts:10747` | boot() score reset outside any conditional |
| G4-06 | High | Rendering / Memory Leak | `src/main.ts:10532` | rAF handle never stored; loop cannot be cancelled |
| G4-07 | Medium | Rendering / Physics | `src/main.ts:10528` | dt clamp of 1s enables tunnelling on tab resume |
| G4-08 | Medium | Input Handling | `src/main.ts:10469` | Three competing wheel listeners on canvas |
| G4-09 | Medium | Input Handling | `src/main.ts:10507,10758` | Two anonymous keydown listeners on window |
| G4-10 | Low | Input Handling | `src/main.ts:10405` | dndList scroll hard-codes 8 visible rows |
| G4-11 | Medium | Memory Leak | `src/main.ts:10539` | levelCache unbounded, never evicted |
| G4-12 | Low | Memory Leak | `src/main.ts:10720` | dev: preload silently skipped |
| G4-13 | Low | UI Overlays | `src/main.ts:10491` | testOverlay + Shift+T shipped without DEV guard |
| G4-14 | Medium | UI Overlays | `src/main.ts:10819` | uiOverlay not cleared on Escape from course state |
| G4-15 | Low | State Machine | `src/UsersStore.ts:138` | Dead self-demotion guard in toggleRole |
| G4-16 | Low | State Machine | `src/UsersStore.ts:75` | saveToLocal silently swallows localStorage errors |
| G4-17 | Low | State Machine | `src/UsersStore.ts:98` | getAll() sort non-stable on equal createdAt values |

**Files reviewed:**
- [x] `src/main.ts` (all 10,987 lines)
- [x] `src/UsersStore.ts`

---

## Phase 5 — Editor Logic

**Files in scope:** `src/editor/` (4 files, ~10,500 lines total)

**What we're looking for:**

| Category | Description |
|---|---|
| Geometry bugs | Polygon winding, intersection calculations, snapping logic |
| File I/O | File System Access API error handling, data format validation on import |
| Image processing | Edge cases in screenshot import thresholding (empty images, large images, corrupt data) |
| Heuristics | False positives/negatives in level validation |
| State consistency | Editor tool state machine — invalid transitions, orphaned state |

### Agent Assignments

| Role | Agent | Skill | Why |
|---|---|---|---|
| **Lead** | `find-bugs` | `find-bugs` | Geometry boundary bugs, off-by-one, calculation edge cases |
| **Support** | `debugger` | `systematic-debugging` | State machine tracing for editor tool transitions |
| **Edge cases** | `code-reviewer` | `code-review` | Quality review of geometry logic, import pipeline, file I/O patterns |

### Findings

---

#### L5-01 — Undo Snapshot in `pasteObjects` Wipes Redo Chain on Every Paste

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:1556` |

```ts
this.pushUndoSnapshot(`Paste ${this.clipboard.length} object(s)`);
```

**Why it's a bug:** `pushUndoSnapshot` clears the redo stack (line 1300) on every paste. If a user performs Undo then Paste, their redo chain is wiped. Combined with cut/copy sharing a separate snapshot, chained cut→paste operations leave inconsistent undo history.

---

#### L5-02 — `finishPolygon` Snapshot Committed Before `setGlobalState` — Phantom Undo Entry on Error

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:1966–1971` |

```ts
this.pushUndoSnapshot(`Place ${this.polygonInProgress.tool}`);   // snapshot here
const gs = env.getGlobalState();
gs.polyWalls.push(poly);                                          // mutation here
// ...
env.setGlobalState(gs);                                           // committed here
```

**Why it's a bug:** The snapshot is pushed before `setGlobalState` is called. If an error interrupts lines 1971–1980, the snapshot is in the undo stack but the global state was never mutated — creating a phantom undo entry that undoes nothing.

---

#### L5-03 — Undo Snapshot Pushed on Every Mousedown, Not Just Actual Moves

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:5011` |

```ts
this.pushUndoSnapshot('Move selection');  // pushed on mousedown
this.isDragMoving = true;
```

**Why it's a bug:** The snapshot fires on every mousedown over a selected object, even if the user releases without displacing (zero-displacement click). This pollutes the 50-slot undo stack with `'Move selection'` entries that represent no change.

---

#### L5-04 — `pendingTeeConfirm` / `pendingCupConfirm` Not Cleared on Tool Switch

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | State Machine |
| **File:Line** | `src/editor/levelEditor.ts:4137` |

```ts
if (this.pendingTeeConfirm || this.pendingCupConfirm) {
  // intercepts ALL canvas clicks regardless of selectedTool
```

**Why it's a bug:** After a screenshot import sets these flags, every subsequent canvas click is intercepted — including tool switches, context menu clicks, and hotspot clicks — until the user places tee and cup. There is no path in tool-switch or action dispatch that clears these flags. Pressing Escape or switching tools leaves the flags set.

---

#### L5-05 — Pending Confirm Flags Survive `new` / `load` Operations

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Machine |
| **File:Line** | `src/editor/levelEditor.ts:6475–6478` |

```ts
this.undoStack = [];
this.redoStack = [];
this.applyLevelToEnv(newLevel, env);   // pendingTeeConfirm/pendingCupConfirm NOT reset
```

**Why it's a bug:** `createNewLevel()` and `openLoadPicker()` clear undo/redo stacks but never reset `pendingTeeConfirm` or `pendingCupConfirm`. If a user imports a screenshot then opens a new level without confirming, the first click in the new level silently moves the tee.

---

#### L5-06 — `rectLikeToPolygonPoints` Emits Clockwise Winding in Screen Space

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Geometry |
| **File:Line** | `src/editor/levelEditor.ts:149–184` |

```ts
const corners = [
  { x: rx,      y: ry      },   // TL
  { x: rx + rw, y: ry      },   // TR
  { x: rx + rw, y: ry + rh },   // BR
  { x: rx,      y: ry + rh }    // BL
];
```

**Why it's a bug:** In screen-space (y increases downward) this ordering is clockwise. If the physics engine or any polygon consumer expects counter-clockwise winding for exterior contours, normals will point inward and inside/outside tests will return inverted results.

---

#### L5-07 — `polygonArea` Shoelace Loop Has Off-by-One with Closed Flat Arrays

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Geometry |
| **File:Line** | `src/editor/importScreenshot.ts:68–76` |

```ts
for (let i = 0; i + 3 < flat.length; i += 2) {
  const x2 = flat[(i + 2) % flat.length], y2 = flat[(i + 3) % flat.length];
```

**Why it's a bug:** For closed flat arrays (first vertex repeated at end, as produced by `flattenPoints`), the modulo wraps to index 2 instead of 0 for the last closing edge, computing the wrong edge and yielding a slightly incorrect area. The 0.5% area threshold used to filter tiny polygons is therefore unreliable for contours produced by `flattenPoints`.

---

#### L5-08 — `isPerimeterPoly` Duplicates Same Shoelace Off-by-One

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Geometry |
| **File:Line** | `src/editor/importScreenshot.ts:848–853` |

**Why it's a bug:** Same loop copied from `polygonArea`. An underestimated area could cause a genuine perimeter polygon to pass the filter and flood-fill the level canvas with a wall polygon.

---

#### L5-09 — Non-null Assertion on `getContext('2d')` Hides Null Context Crash

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | Image Processing |
| **File:Line** | `src/editor/importScreenshot.ts:396` |

```ts
const ctx = canvas.getContext('2d')!;
```

**Why it's a bug:** `getContext('2d')` can return `null` when the browser exceeds its canvas context limit (common on Safari or low-memory devices). The `!` assertion converts `null` to a typed context; all subsequent calls on `ctx` throw `TypeError` that is silently swallowed by the outer `catch (e)`, returning `null` with no specific diagnostic. *(Also documented as E2-18 in Phase 2.)*

---

#### L5-10 — No `file.size` or `naturalWidth` Guard Before Screenshot Pipeline Runs

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Image Processing |
| **File:Line** | `src/editor/importScreenshot.ts:181–193` |

**Why it's a bug:** A malformed 1×1 pixel image or a zero-byte file that fires `onload` with `naturalWidth === 0` in some browsers will pass through the pipeline and produce a blank-geometry draft level with a success toast. A 200 MB file is clamped to 2048×1536 pixels but still allocates a large `ImageData` buffer on the main thread with no progress indicator.

---

#### L5-11 — No-Green Image Silently Falls Back to Full-Canvas; No User Warning

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Image Processing |
| **File:Line** | `src/editor/importScreenshot.ts:533–543` |

```ts
if (!bb) {
  return { x: m, y: m, w: Math.max(1, W - 2 * m), h: Math.max(1, H - 2 * m) };
  // ← silently processes full canvas
}
```

**Why it's a bug:** When a screenshot contains no green pixels (greyscale diagram, wrong file), `findGreenBoundingBox` returns `null` and `expandOrFallback` silently substitutes the full canvas. The import completes producing garbage geometry with a success toast — no feedback that fairway detection failed.

---

#### L5-12 — `saveLevelToFilesystem` Collapses All Errors to `false`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | File I/O |
| **File:Line** | `src/editor/filesystem.ts:102–104` |

```ts
} catch (error) {
  console.error('Failed to save to filesystem:', error);
  return false;
}
```

**Why it's a bug:** User cancellation (`AbortError`), permission denied (`NotAllowedError`), and disk full (`QuotaExceededError`) all return the same `false`. The caller shows a generic "Save failed" toast for cancellations, misleading the user into thinking the save failed when they deliberately clicked Cancel. *(Also documented as E2-11 in Phase 2.)*

---

#### L5-13 — `loadBundledLevels` Empty Catch Violates Project Error-Handling Policy

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | File I/O |
| **File:Line** | `src/editor/filesystem.ts:171–173` |

```ts
} catch (error) {
  // File doesn't exist or can't be loaded, skip
}
```

**Why it's a bug:** Corrupted level JSON, missing files, and 500 responses all silently disappear from the level list with no log or aggregated count. AGENTS.md policy prohibits empty catch blocks without a comment explaining why ignoring is safe. *(Also documented as E2-13 in Phase 2.)*

---

#### L5-14 — `getUserLevelsDirectory` Uses OPFS Root Instead of User-Chosen Directory

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | File I/O |
| **File:Line** | `src/editor/filesystem.ts:33–37` |

```ts
userLevelsDirectoryHandle = await (navigator.storage as any).getDirectory?.();
```

**Why it's a bug:** `navigator.storage.getDirectory()` returns the OPFS (Origin Private File System) root — not the user-chosen directory from `showDirectoryPicker`. On page reload, saves silently go to an invisible OPFS location while the user believes they are saving to their chosen folder. No data loss occurs from the browser's perspective, but files are invisible to the user in their filesystem.

---

#### L5-15 — `validateLevelData` Allows Tee and Cup to Be Collocated

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Consistency |
| **File:Line** | `src/editor/filesystem.ts:315–340` |

**Why it's a bug:** A level where `tee.x === cup.x && tee.y === cup.y` passes validation. At runtime the ball spawns inside the cup and immediately triggers a hole-in-one on the first frame. No minimum-separation check exists in validation or fixup code.

---

#### L5-16 — `oneWayWalls` Not Validated for Positive `w`/`h`

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Consistency |
| **File:Line** | `src/editor/filesystem.ts:363` |

**Why it's a bug:** `oneWayWalls` entries are validated for type but not positivity. A zero-size gate (`w: 0`) passes validation while regular `walls` have an `ensurePositive` check. A zero-size gate causes undefined physics behaviour (division by zero computing the gate normal, or no collision at all). `applyLevelDataFixups` uses `Math.abs` but does not guard against zero dimensions.

---

#### L5-17 — `applyLevelDataFixups` Clamps Tee/Cup to Canvas Edge, Not Inset by Radius

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Consistency |
| **File:Line** | `src/editor/filesystem.ts:549–550` |

**Why it's a bug:** `clampPoint` allows tee/cup coordinates at the exact canvas boundary (x=0, y=0). A tee at (0,0) spawns the ball half off-screen. Neither `validateLevelData` nor `applyLevelDataFixups` enforces a minimum inset equal to the ball or cup radius.

---

#### L5-18 — Contour Tracing Safety Counter Allows Millions of Points; Blocks Main Thread

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Image Processing |
| **File:Line** | `src/editor/importScreenshot.ts:660` |

```ts
let safety = width * height; // prevent infinite loops
while (safety-- > 0) { contour.push({ x: cx, y: cy }); … }
```

**Why it's a bug:** For a 2048×1536 canvas, `safety = 3,145,728`. A wall spanning most of the image produces a contour with millions of points. The subsequent `simplifyPolygon` (Ramer-Douglas-Peucker, implemented synchronously) on this input blocks the main thread for several seconds.

---

#### L5-19 — `expandOrFallback` Can Produce a Negative-Width Fairway Box

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Image Processing |
| **File:Line** | `src/editor/importScreenshot.ts:533–543` |

```ts
const w = Math.min(W - x - margin, bb.w);   // can be ≤ 0
const h = Math.min(H - y - margin, bb.h);   // can be ≤ 0
```

**Why it's a bug:** If the detected bounding box is close to the right edge, `W - x - margin` is negative, producing `w < 0`. `cropImageData` clamps to `Math.max(1, ...)` but the `x/y` offset passed to `offsetPolygon` is still wrong, placing all extracted polygons outside canvas bounds. `clampPolygon` then collapses all vertices to the boundary, producing degenerate zero-area polygons.

---

#### L5-20 — Operator Precedence Bug Zeroes `rotationStartAngle` for Objects Without `rot` Field

| Field | Value |
|---|---|
| **Severity** | High |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:4862` |

```ts
this.rotationStartAngle = Math.atan2(py - this.rotationCenter.y, px - this.rotationCenter.x)
  - (obj as any).object.rot || 0;
```

**Why it's a bug:** JavaScript evaluates this as `(Math.atan2(...) - rot) || 0`. When `rot` is `undefined`, `Math.atan2(...) - undefined = NaN`, and `NaN || 0 = 0`. So `rotationStartAngle` is always 0 for freshly placed objects with no `rot` property — causing the rotation handle to snap objects to angle 0 on the first drag frame.

---

#### L5-21 — `authorName === username` Mixes Display Name with User ID

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:6536` |

```ts
if (!level.meta.authorName || level.meta.authorName === 'Unknown'
  || level.meta.authorName === username) {
  level.meta.authorName = displayName;
}
```

**Why it's a bug:** `authorName` is a display name; `username` is a userId. These will almost never match, making the third condition dead code. The intent was presumably `level.meta.authorId === username` to detect stale names and update them.

---

#### L5-22 — Non-admin Path Calls `getAllLevels` Instead of a Public-Only API

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:6617` |

```ts
const publicLevels = await firebaseLevelStore.getAllLevels(username);
```

**Why it's a bug:** `getAllLevels` returns all levels including private ones. Non-admin users should call a public-only API. As written, any user can browse all levels in the database. This is an access-scope bug.

---

#### L5-23 — Level Ownership Filter Mixes Display Name with User ID

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:6668–6675` |

```ts
const myLevels = allEntries.filter(e =>
  e.author === username || e.data?.meta?.authorName === username);
```

**Why it's a bug:** `authorName` is a display name; `username` is a userId. Items authored by "Joe Smith" with userId "joe123" will be mis-classified into `otherUserLevels` rather than `myLevels`.

---

#### L5-24 — Three Rapid Toast Calls — Only the Last Is Visible

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:6877–6885` |

```ts
env.showToast('Imported from screenshot');  // immediately replaced
env.showToast('Click to set Tee');          // immediately replaced
if (this.pendingCupConfirm) env.showToast('Then click to set Cup');  // only this survives
```

**Why it's a bug:** Three toasts fire in rapid succession. The first two are immediately replaced and never seen by the user. The "Imported from screenshot" confirmation is always lost.

---

#### L5-25 — Non-ASCII Level Titles Silently Produce `level.json` Filename

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | File I/O |
| **File:Line** | `src/editor/levelEditor.ts:6948–6949` |

```ts
const base = (level.course?.title || 'level')
  .toString().trim().replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_\-]/g, '') || 'level';
```

**Why it's a bug:** If the title consists entirely of non-ASCII characters (e.g., `"山岳コース"`), `base` becomes an empty string and silently falls back to `'level'`. The user receives no warning their filename was changed.

---

#### L5-26 — `par` Assigned Twice in `editMetadata` Legacy Path

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:7010` and `7016` |

**Why it's a bug:** `this.editorLevelData.par = par` is set twice in the legacy fallback path. Harmless today, but misleads maintainers into thinking the second assignment has different semantics (e.g., post-clamping).

---

#### L5-27 — Par Path Preview Ignores Terrain — `sandAt`/`hillAt` Always `false`

| Field | Value |
|---|---|
| **Severity** | Medium |
| **Category** | Heuristics |
| **File:Line** | `src/editor/levelEditor.ts:7079–7080` |

```ts
sandAt: candidates[bestIndex].path.map(p => false),
hillAt: candidates[bestIndex].path.map(p => false)
```

**Why it's a bug:** Both arrays always hardcode `false`, ignoring sand and hill cell data that `suggestParK` already computed per-cell for the stroke estimate. The visual path preview never shades terrain cells, misleading the user about why a particular par value was suggested.

---

#### L5-28 — Context Menu Checkmark Bullet Uses Fragile Magic-Pixel Offset

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Geometry |
| **File:Line** | `src/editor/levelEditor.ts:7297` |

```ts
ctx.arc(bgX + paddingX - 8, cy + itemHeight / 2, 4, 0, Math.PI * 2);
```

**Why it's a bug:** A fixed `paddingX - 8 = 6` px offset anchors the bullet. If padding or font metrics change, the bullet will overlap label text or be clipped outside the menu rectangle.

---

#### L5-29 — `convertToPolygon` Context Action Silently Operates on Selection Instead of Right-Clicked `oneWayWall`

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | State Consistency |
| **File:Line** | `src/editor/levelEditor.ts:7327–7329` |

```ts
const target = (this.contextMenuHit.kind === 'object' && this.contextMenuHit.object &&
  (this.contextMenuHit.object.type === 'wall' || … 'water' || … 'sand'))
  ? this.contextMenuHit.object : null;
```

**Why it's a bug:** `buildContextMenuItems` enables the "Convert to Polygon" menu item for `'oneWayWall'` hits, but this condition only handles `'wall' | 'water' | 'sand'`. For a `oneWayWall` hit, `target` is `null` and the action silently falls through to convert the current selection instead.

---

#### L5-30 — Near-Zero Edge Guard Uses `|| 1e-6` (Logical-OR Misses Non-Zero Near-Zero Values)

| Field | Value |
|---|---|
| **Severity** | Low |
| **Category** | Geometry |
| **File:Line** | `src/editor/levelEditor.ts:7500` |

```ts
const ab2 = abx * abx + aby * aby || 1e-6;
```

**Why it's a bug:** `|| 1e-6` only substitutes when `ab2 === 0` exactly. A near-zero value like `1e-7` is truthy so the guard doesn't fire, and the subsequent division still produces an extremely large `t`. The correct guard is `Math.max(ab2, 1e-12)`.

---

#### Phase 5 Summary Table

| ID | Severity | Category | File:Line | Summary |
|---|---|---|---|---|
| L5-01 | High | State Consistency | `levelEditor.ts:1556` | pasteObjects undo snapshot wipes redo chain on every paste |
| L5-02 | High | State Consistency | `levelEditor.ts:1966` | finishPolygon snapshot before setGlobalState; phantom undo entry on error |
| L5-03 | Medium | State Consistency | `levelEditor.ts:5011` | Undo snapshot pushed on mousedown not on actual displacement |
| L5-04 | High | State Machine | `levelEditor.ts:4137` | pendingTeeConfirm/pendingCupConfirm never cleared on tool switch |
| L5-05 | Medium | State Machine | `levelEditor.ts:6476` | Pending confirm flags survive new/load operations |
| L5-06 | Medium | Geometry | `levelEditor.ts:149–184` | rectLikeToPolygonPoints emits clockwise winding in screen space |
| L5-07 | Medium | Geometry | `importScreenshot.ts:68` | polygonArea shoelace off-by-one with closed flat arrays |
| L5-08 | Low | Geometry | `importScreenshot.ts:848` | isPerimeterPoly duplicates same shoelace off-by-one |
| L5-09 | High | Image Processing | `importScreenshot.ts:396` | getContext('2d')! non-null assertion hides null context crash |
| L5-10 | Medium | Image Processing | `importScreenshot.ts:181` | No file.size or naturalWidth guard before pipeline runs |
| L5-11 | Medium | Image Processing | `importScreenshot.ts:533` | No-green image silently falls back to full canvas with success toast |
| L5-12 | Medium | File I/O | `filesystem.ts:102` | saveLevelToFilesystem collapses all errors (including AbortError) to false |
| L5-13 | Low | File I/O | `filesystem.ts:171` | loadBundledLevels empty catch violates project error-handling policy |
| L5-14 | High | File I/O | `filesystem.ts:33` | OPFS root used instead of user-chosen directory on page reload |
| L5-15 | Low | State Consistency | `filesystem.ts:315` | validateLevelData allows collocated tee/cup (instant hole-in-one) |
| L5-16 | Low | State Consistency | `filesystem.ts:363` | oneWayWalls not validated for positive w/h unlike regular walls |
| L5-17 | Low | State Consistency | `filesystem.ts:549` | Tee/cup clamped to canvas edge not inset by ball/cup radius |
| L5-18 | Medium | Image Processing | `importScreenshot.ts:660` | Contour safety counter allows millions of points; blocks main thread |
| L5-19 | Medium | Image Processing | `importScreenshot.ts:533` | expandOrFallback can produce negative-width fairway box |
| L5-20 | High | State Consistency | `levelEditor.ts:4862` | Operator precedence bug zeroes rotationStartAngle for objects without rot field |
| L5-21 | Medium | State Consistency | `levelEditor.ts:6536` | authorName compared to userId (display-name vs. ID mismatch) |
| L5-22 | Medium | State Consistency | `levelEditor.ts:6617` | Non-admin path calls getAllLevels instead of public-only API |
| L5-23 | Low | State Consistency | `levelEditor.ts:6668` | Level ownership filter mixes display name with user ID |
| L5-24 | Low | State Consistency | `levelEditor.ts:6877` | Three rapid toasts — only the last is visible |
| L5-25 | Low | File I/O | `levelEditor.ts:6948` | Non-ASCII titles silently produce level.json filename |
| L5-26 | Low | State Consistency | `levelEditor.ts:7010` | par assigned twice in editMetadata legacy path |
| L5-27 | Medium | Heuristics | `levelEditor.ts:7079` | Par path preview ignores terrain; sandAt/hillAt always false |
| L5-28 | Low | Geometry | `levelEditor.ts:7297` | Context menu bullet uses fragile magic-pixel offset |
| L5-29 | Low | State Consistency | `levelEditor.ts:7327` | convertToPolygon silently operates on selection for oneWayWall hit |
| L5-30 | Low | Geometry | `levelEditor.ts:7500` | Near-zero edge guard || 1e-6 misses non-zero near-zero values |

**Files reviewed:**
- [x] `src/editor/levelEditor.ts` (all 7,527 lines)
- [x] `src/editor/filesystem.ts`
- [x] `src/editor/importScreenshot.ts`

---

## Cross-Phase Support

| Agent | Skill | Role |
|---|---|---|
| `explore` | *(built-in)* | Context gathering: file contents, dependency tracing, pattern searches |

## End-of-Phase Verification

| Step | Skill | Purpose |
|---|---|---|
| Final check | `verification-before-completion` | Ensures all findings are evidence-backed with `file:line` references before claiming the phase is complete |

---

## Skill Summary

| Skill | Used By | Purpose |
|---|---|---|
| `find-bugs` | `typescript-pro`, `find-bugs`, `javascript-pro` | Structured workflow for identifying bugs, vulnerabilities, and quality issues |
| `systematic-debugging` | `debugger` | Scientific debugging with hypothesis testing and evidence-based conclusions |
| `code-review` | `code-reviewer` | Systematic code review covering security, performance, testing, and design |
| `verification-before-completion` | *(end of each phase)* | Evidence gate — no findings claimed without proof |

---

## Execution Model Per Phase

```
1. Load skill(s)          → load phase-relevant skills into context
2. explore agent          → gathers file contents for the phase's scope
3. Lead agent + skill     → primary sweep, produces initial findings
4. Support agent + skill  → parallel sweep, different lens
5. Verify agent + skill   → audits combined findings for gaps
6. verification skill     → evidence check on all findings
7. Findings merged        → appended to this file under the phase's Findings section
8. PAUSE                  → user reviews before next phase
```

---

## Cross-Phase Checks (applied during every phase)

- **Boundary conditions:** Off-by-one errors, empty arrays, null/undefined at boundaries
- **Concurrency:** Shared mutable state accessed from event handlers
- **Browser compatibility:** APIs used without feature detection

---

## Agent Summary Across All Phases

| Agent | Phases Active | Roles |
|---|---|---|
| `typescript-pro` | 1 | Lead |
| `find-bugs` | 1, 2, 3, 4, 5 | Support → Lead → Support → Verify → Lead |
| `code-reviewer` | 1, 2, 4, 5 | Verify → Edge cases → Support → Edge cases |
| `debugger` | 2, 3, 4, 5 | Support → Lead → Lead → Support |
| `javascript-pro` | 3 | Patterns |
| `explore` | All | Context gathering |
