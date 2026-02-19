# Found Bugs — MiniGolf (vector-putt)

**Mode:** Identification only — no fixes applied  
**Date:** 2026-02-17  
**Sweep covers:** All 5 phases from `docs/BUG_SWEEP.md`

---

## Summary Table

| Phase | Scope | Critical | High | Medium | Low | Total |
|-------|-------|----------|------|--------|-----|-------|
| 1 | Type Safety & Static Analysis | 2 | 5 | 6 | 2 | 15 |
| 2 | Error Handling Audit | 0 | 2 | 2 | 1 | 5 |
| 3 | Firebase & Async Logic | 3 | 4 | 5 | 5 | 17 |
| 4 | Core Game Logic (main.ts) | 0 | 2 | 3 | 2 | 7 |
| 5 | Editor Logic (src/editor/) | 0 | 1 | 2 | 1 | 4 |
| **Total** | | **5** | **14** | **18** | **11** | **48** |

---

## Phase 1 — Type Safety & Static Analysis

### Critical

---

**BUG-P1-C1**
- **Severity:** Critical
- **Category:** Unsafe Cast — Role Assignment Bypasses Auth
- **File:Line:** `src/main.ts:69,74,77,4410,4414`
- **Code:**
  ```ts
  userProfile.role = match.role as any;
  // ...
  if (name.toLowerCase() === 'admin') userProfile.role = 'admin' as any;
  ```
- **Reason:** `userProfile.role` is a typed union (`'admin' | 'user'`). Using `as any` defeats the type guard entirely. At lines 4410 and 4414, role is assigned to `'admin'` purely based on the username string being `"admin"` — with no Firebase authentication or permission check. Any user who types "admin" as their display name (before the user store initializes) gets the admin role written to their persistent profile, which controls access to admin UI and Firebase write operations. This is a security logic bug enabled by suppressing type safety.

---

**BUG-P1-C2**
- **Severity:** Critical
- **Category:** Non-null Assertion on Leaderboard Write Path
- **File:Line:** `src/firebase/FirebaseLeaderboardStore.ts:202-203`
- **Code:**
  ```ts
  entryToStore = { ...existing!, attempts: existing!.attempts + 1, lastUpdated: now };
  ```
- **Reason:** The `!` operator asserts `existing` is never null/undefined on this write path. While `shouldReplaceEntry` guards the branch, the non-null assertion means any future refactor of that guard silently causes a runtime crash on the leaderboard write path — a critical Firebase operation.

---

### High

---

**BUG-P1-H1**
- **Severity:** High
- **Category:** Non-null Assertion on Firebase `push()` Key
- **File:Line:** `src/firebase/database.ts:129,203,290`
- **Code:**
  ```ts
  const userId = userRef.key!;
  const levelId = levelRef.key!;
  const courseId = courseRef.key!;
  ```
- **Reason:** `DatabaseReference.key` is typed `string | null` in the Firebase SDK. The `!` operator asserts it is never null. If Firebase returns `null` (network partition, SDK bug, offline mode), the returned ID becomes `null` cast to string, corrupting all subsequent database paths (e.g., `userLevels/null/...`). Affects user creation, level saving, and course saving.

---

**BUG-P1-H2**
- **Severity:** High
- **Category:** Dead Code — Data Migration Never Executes (Data Loss)
- **File:Line:** `src/main.ts:68,76`
- **Code:**
  ```ts
  const oldUserId = userProfile.id; // declared but never used in either branch
  ```
- **Reason:** `oldUserId` is assigned in both branches of `ensureUserSyncedWithFirebase` but never referenced anywhere. The variable name implies intent to migrate data from the old ID to the new one (e.g., migrate leaderboard scores, settings, user levels). Its absence means when a user's Firebase ID changes on first sync, any data stored under the old ID is silently orphaned — scores, settings, and levels become unreachable. This is a data-loss bug masked as dead code.

---

**BUG-P1-H3**
- **Severity:** High
- **Category:** Unsafe Cast — Game State Comparison Against Non-Union Values
- **File:Line:** `src/main.ts:4539,5418,7880`
- **Code:**
  ```ts
  if ((gameState as any) === 'course') { ... }
  if ((gameState as any) === 'menu') { ... }
  ```
- **Reason:** `gameState` has a typed union. Casting to `any` before comparing means TypeScript cannot warn if `'course'` or `'menu'` are missing from the union or have been renamed. If these states were removed from the type definition but these runtime comparisons were not updated, the branches silently dead-code. The use of `as any` in three separate comparisons suggests the union type has drifted from actual runtime usage.

---

**BUG-P1-H4**
- **Severity:** High
- **Category:** Unsafe Cast — Level Polygon Serialization Produces `{y: undefined}`
- **File:Line:** `src/main.ts:1469,1478,1487`
- **Code:**
  ```ts
  (level as any).wallsPoly = level.wallsPoly.map((poly: any) => { ... })
  ```
- **Reason:** In `adaptMainLevelToFirebase`, the typed `level` is cast to `any` to reassign `wallsPoly`, `waterPoly`, and `sandPoly` with `{x,y}` objects. If `poly.points.length` is odd (an upstream bug), `points[i+1]` evaluates to `undefined`, and `{x: number, y: undefined}` objects are silently written to Firebase. This corrupts level geometry data with no error thrown.

---

**BUG-P1-H5**
- **Severity:** High
- **Category:** Unsafe Cast — Calls Typed Method via `as any`
- **File:Line:** `src/firebase/FirebaseLevelStore.ts:76-79`
- **Code:**
  ```ts
  const hasAllUserLevels = typeof (FirebaseDatabase as any).getAllUserLevels === 'function';
  userLevelsCombined = await (FirebaseDatabase as any).getAllUserLevels();
  ```
- **Reason:** `getAllUserLevels` is a fully-defined static method on `FirebaseDatabase`. Casting to `any` means TypeScript provides no argument/return-type checking at this call site. If the signature gains a required parameter, this call silently passes wrong data to Firebase at runtime. The `typeof` check provides false safety — it would pass even if the function's signature changed.

---

### Medium

---

**BUG-P1-M1**
- **Severity:** Medium
- **Category:** Unsafe Cast — `meta.par` Written to Wrong Schema Location
- **File:Line:** `src/main.ts:1497-1499`
- **Code:**
  ```ts
  if (!level.meta) level.meta = {} as any;
  (level.meta as any).title = level.course?.title;
  (level.meta as any).par = level.par;
  ```
- **Reason:** `par` is not part of the `FirebaseLevel` meta interface. Writing it via `as any` stores a field the typed reader never expects. Any validation layer that enforces the meta type would silently drop `par` on save, causing level data divergence.

---

**BUG-P1-M2**
- **Severity:** Medium
- **Category:** Unsafe Cast — Entire `uiOverlay` Accessed Without Type Safety
- **File:Line:** `src/main.ts:830,9181`
- **Code:**
  ```ts
  const o: any = uiOverlay as any;
  // ...uses o.thresholds, o.showWalls, o.hoverDnDIndex, o.canvasInfo...
  ```
- **Reason:** The `uiOverlay` discriminated union is fully typed, but entire handler blocks access it as `o: any`. A misspelled property name (e.g., `o.showwall` vs `o.showWalls`) silently produces `undefined` in the rendering pipeline, affecting visible game UI.

---

**BUG-P1-M3**
- **Severity:** Medium
- **Category:** Schema Corruption in Cleanup — `data.course.par` in Wrong Location
- **File:Line:** `src/firebase/DatabaseCleanup.ts:314-322`
- **Code:**
  ```ts
  data.course = { index: 1, total: 1, title: level.title || 'Untitled Level', par: 3 };
  ```
- **Reason:** The `FirebaseCourse` type does not include a `par` field (par lives at the top-level `level.par`). The cleanup tool writes `par: 3` into `data.course`, creating a structural mismatch that diverges from what the game engine expects when reading course objects from live data.

---

**BUG-P1-M4**
- **Severity:** Medium
- **Category:** Missing Required Field `r` in Cleanup-Repaired Levels
- **File:Line:** `src/firebase/DatabaseCleanup.ts:268`, `src/firebase/FirebaseLevelStore.ts:406`
- **Code:**
  ```ts
  data.cup = { x: 500, y: 300 }  // missing required `r` field
  ```
- **Reason:** The `Level` interface defines `cup: { x: number; y: number; r: number }` with `r` as required. The cleanup repair path sets `cup` without `r`. The game engine's hole-detection uses `cup.r` for collision radius; `r: undefined` breaks the win condition (ball never detected as "in hole") for any level repaired by the cleanup tool.

---

**BUG-P1-M5**
- **Severity:** Medium
- **Category:** Regex False Match — `/dev/i` Deletes Real Production Data
- **File:Line:** `src/firebase/DatabaseCleanup.ts:396`
- **Code:**
  ```ts
  /dev/i  // used in isTestData() to identify test records for deletion
  ```
- **Reason:** The regex `/dev/i` matches any string containing "dev" — including level titles like "Medieval Castle", "Devious Dogleg", usernames containing "dev", or auto-generated IDs with a `dev` prefix. This causes `removeTestData()` to delete legitimate production content when `removeTestData: true` (the default in `quickCleanup()`).

---

**BUG-P1-M6**
- **Severity:** Medium
- **Category:** Unsafe Cast — `FirebaseGameSettings` Index Signature Defeats Type Safety
- **File:Line:** `src/firebase/database.ts:64`
- **Code:**
  ```ts
  interface FirebaseSettings { [key: string]: any; ... }
  ```
- **Reason:** The index signature `[key: string]: any` defeats TypeScript's strict-mode type checking for all settings objects. Any property access on a `FirebaseSettings` object returns `any`, suppressing type errors for the entire settings subsystem.

---

### Low

---

**BUG-P1-L1**
- **Severity:** Low
- **Category:** `parseInt` Without `NaN` Guard on Color Parsing
- **File:Line:** `src/editor/importScreenshot.ts:432`
- **Code:**
  ```ts
  const n = parseInt(s.length === 3 ? s.split('').map(c => c+c).join('') : s, 16);
  ```
- **Reason:** If `s` contains unexpected whitespace or non-hex characters, `parseInt` returns `NaN` silently. The result feeds directly into color computation for screenshot import with no `isNaN(n)` guard.

---

**BUG-P1-L2**
- **Severity:** Low
- **Category:** Missing `noUnusedLocals`/`noUnusedParameters` in tsconfig
- **File:Line:** `tsconfig.json`
- **Code:**
  ```json
  "strict": true  // noUnusedLocals and noUnusedParameters are NOT enabled
  ```
- **Reason:** `strict: true` does not enable `noUnusedLocals` or `noUnusedParameters`. These are separate flags. Their absence makes dead variables (like the `oldUserId` instances above) invisible to the compiler, hiding an entire class of incomplete-feature and copy-paste bugs.

---

## Phase 2 — Error Handling Audit

### High

---

**BUG-P2-H1**
- **Severity:** High
- **Category:** Empty Catch — Auth Check Fails Open
- **File:Line:** `src/main.ts:2512-2527`
- **Code:**
  ```ts
  try {
    // checks firebase/users list, parses localStorage JSON for disabled names
  } catch {}
  return false;
  ```
- **Reason:** In `isNameDisabled`, any exception (Firebase access failure, localStorage JSON parse error) causes the function to return `false` — meaning the name is treated as **not** disabled. This can re-enable blocked usernames and allow play/editor access that should be blocked.

---

**BUG-P2-H2**
- **Severity:** High
- **Category:** Empty Catch — Privilege Assignment Fails Open to Admin
- **File:Line:** `src/main.ts:4396-4418`
- **Code:**
  ```ts
  try {
    const raw = localStorage.getItem('vp.users');
    // parse user store...
  } catch {}
  // fallback:
  if (name.toLowerCase() === 'admin') userProfile.role = 'admin';
  ```
- **Reason:** Any failure reading or parsing `vp.users` drops into a fallback path that assigns the `'admin'` role to anyone whose display name is literally `"admin"`. The empty catch hides when this failure occurs and the fail-open behavior is a security risk.

---

### Medium

---

**BUG-P2-M1**
- **Severity:** Medium
- **Category:** Empty Catch — Role Elevation Failure Silently Ignored
- **File:Line:** `src/main.ts:65`
- **Code:**
  ```ts
  try {
    await firebaseManager.users.toggleRole(match.id);
    match.role = 'admin';
  } catch {}
  ```
- **Reason:** If role elevation in Firebase fails, the error is silently ignored. The subsequent `userProfile.role = match.role` can remain non-admin without any user feedback, creating inconsistent local vs Firebase state with no indication of failure.

---

**BUG-P2-M2**
- **Severity:** Medium
- **Category:** Empty Catch — Ownership Check Fails Open in Editor
- **File:Line:** `src/editor/levelEditor.ts:6516-6531`
- **Code:**
  ```ts
  try {
    await firebaseLevelStore.loadLevel(...); // ownership check
  } catch {
    /* fall through */
  }
  ```
- **Reason:** When the "does this level belong to me?" check fails, the editor proceeds as if the ownership check passed. If Firebase security rules are misconfigured or permissive, this becomes an unintended overwrite path. Even with correct rules, the UX produces a confusing generic failure rather than a clear ownership error.

---

### Low

---

**BUG-P2-L1**
- **Severity:** Low
- **Category:** Silent Promise Rejection — Network/Data Issues Hidden
- **File:Line:** `src/main.ts:4083-4084`, `src/main.ts:10721-10724`
- **Code:**
  ```ts
  someAsyncPreload().catch(() => {});
  ```
- **Reason:** Silent `.catch(() => {})` on preload and warmup fetches hides 404s and JSON parse errors, making it difficult to diagnose missing or corrupt level assets during development and production debugging.

---

## Phase 3 — Firebase & Async Logic

### Critical

---

**BUG-P3-C1**
- **Severity:** Critical
- **Category:** Fire-and-Forget `async` — Admin Invariant Never Awaited
- **File:Line:** `src/firebase/FirebaseUsersStore.ts:70,75,199,219`
- **Code:**
  ```ts
  ensureAdminInvariant(); // called without await in removeUser, setEnabled, init
  ```
- **Reason:** `ensureAdminInvariant` is `async` but all callers invoke it fire-and-forget. If Firebase write fails, local cache shows no admin while the database is in an inconsistent state. There is no error path for this critical invariant.

---

**BUG-P3-C2**
- **Severity:** Critical
- **Category:** Non-atomic Import — Partial State on Interrupted Operation
- **File:Line:** `src/firebase/FirebaseUsersStore.ts:296-342`
- **Code:**
  ```ts
  // new users are created BEFORE old users are deleted
  for (const u of newUsers) { await createUser(u); }
  // ...then deletion...
  if (admins.length > 1) { await deleteUser(old); } // BUG: should be > 0
  ```
- **Reason:** The import creates all new users before deleting old ones. If the page closes mid-import, the database ends up with both old and new users simultaneously. The deletion guard `admins.length > 1` is also incorrect — it should be `> 0`, meaning it will never delete the last admin even when a replacement has been successfully created.

---

**BUG-P3-C3**
- **Severity:** Critical
- **Category:** Unguarded Destructive Operation Exposed on `window`
- **File:Line:** `src/firebase/AdminCleanup.ts:98-108`, `src/firebase/DatabaseCleanup.ts:467-501`
- **Code:**
  ```ts
  window.adminCleanup = new AdminCleanup(...);
  // AdminCleanup buttons: onclick="adminCleanup.quickCleanup()"
  ```
- **Reason:** `AdminCleanup` and `DatabaseCleanup.quickCleanup()` / `removeTestDataOnly()` are static and perform destructive database deletes with **no authentication check** in client code. Any code path (including the `AdminCleanup` HTML buttons) can trigger mass-delete operations. Anyone with browser console access can call `adminCleanup.quickCleanup()`.

---

### High

---

**BUG-P3-H1**
- **Severity:** High
- **Category:** Race Condition (TOCTOU) — Leaderboard Attempts Counter
- **File:Line:** `src/firebase/FirebaseLeaderboardStore.ts:184-208`
- **Code:**
  ```ts
  // reads all entries, computes new entry locally, then writes
  const existing = await getEntry(...);
  const entryToStore = { ...existing, attempts: existing.attempts + 1 };
  await setEntry(entryToStore);
  ```
- **Reason:** Two concurrent score submissions for the same user can both read the same stale `existing` entry. Both compute `attempts + 1` from the same base. The last write wins, causing the `attempts` counter to be permanently under-counted. This is a classic read-then-write race with no transaction or conditional write.

---

**BUG-P3-H2**
- **Severity:** High
- **Category:** Race Condition — Real-time Listener Overwrites In-flight Mutation
- **File:Line:** `src/firebase/FirebaseUsersStore.ts:73-76`
- **Code:**
  ```ts
  onUsersChange((users) => {
    this.users = users; // fully replaces local array
  });
  ```
- **Reason:** If a write is in-flight (e.g., inside `removeUser` after `deleteUser` but before the local splice), the real-time listener fires and restores the deleted user into local state. The deletion appears to succeed but the user reappears in local cache, defeating the guard logic.

---

**BUG-P3-H3**
- **Severity:** High
- **Category:** Swallowed Error — Phantom User in Local Cache
- **File:Line:** `src/firebase/FirebaseUsersStore.ts:155-163`
- **Code:**
  ```ts
  try {
    const id = await createUser(userData);
    // ...
  } catch {
    console.warn('createUser failed, using local id');
    // falls back to local ID
  }
  ```
- **Reason:** If `createUser` (the Firebase write) fails, the error is swallowed and a local-only fallback ID is used. The user record exists in local cache but **not** in Firebase, creating a phantom user. Any subsequent Firebase operation using this ID (leaderboard, settings, levels) will silently fail or write to a non-existent path.

---

**BUG-P3-H4**
- **Severity:** High
- **Category:** Unguarded Client-Side Role Check — Auth Bypass
- **File:Line:** `src/main.ts:63` (and `FirebaseUsersStore.ts:234-238`)
- **Code:**
  ```ts
  // client-side only: if username === 'admin', grant admin role
  // no server-side verification
  ```
- **Reason:** Admin role is determined entirely by a client-side string match. There are no Firebase Security Rules or server-side checks enforcing the role. A user who knows the admin username can impersonate it before the user store initializes. See also BUG-P1-C1.

---

### Medium

---

**BUG-P3-M1**
- **Severity:** Medium
- **Category:** Dead Code — Redundant Admin Count Check
- **File:Line:** `src/firebase/FirebaseUsersStore.ts:234-238`
- **Code:**
  ```ts
  // First check already throws before reaching:
  if (currentActiveId && u.id === currentActiveId && this.countEnabledAdmins() <= 1) { ... }
  ```
- **Reason:** `toggleRole` checks `countEnabledAdmins() <= 1` twice. The second check is dead code because the first check already throws before it is reached. The duplicated check suggests this logic was partially refactored and the dead branch may have been intended for a different scenario.

---

**BUG-P3-M2**
- **Severity:** Medium
- **Category:** Race Condition (TOCTOU) — Level Update Public Path
- **File:Line:** `src/firebase/database.ts:214-244`
- **Code:**
  ```ts
  const existing = await getLevel(id); // check if in public levels
  // ... time gap ...
  await updateLevel(id, data); // write
  ```
- **Reason:** Two concurrent editors can both pass the "does it exist in public levels?" check, then both write to the public path. The last write silently overwrites the first with no conflict detection.

---

**BUG-P3-M3**
- **Severity:** Medium
- **Category:** Unbounded Firebase Read — No Pagination on Score Fetches
- **File:Line:** `src/firebase/database.ts:321-340`
- **Code:**
  ```ts
  const allScores = await getAllScores(); // fetches ALL scores, filters client-side
  return allScores.filter(s => s.levelId === id);
  ```
- **Reason:** `getLevelScores` fetches all scores from Firebase and filters client-side. On a large database this is an unbounded read with O(N×M) cost. No pagination or Firebase query indexing is used, risking performance degradation and excessive read costs.

---

**BUG-P3-M4**
- **Severity:** Medium
- **Category:** Inefficient Batch — Individual Writes Per Pruned Entry
- **File:Line:** `src/firebase/database.ts:412-423`, `src/firebase/FirebaseLeaderboardStore.ts:213-229`
- **Code:**
  ```ts
  for (const entry of entriesToPrune) {
    await removeLeaderboardEntry(entry); // each triggers 2 Firebase writes
  }
  ```
- **Reason:** `pruneLeaderboard` and `pruneBoard` both issue individual per-entry Firebase operations. For 100 entries, this is 200 separate writes. This should be a single batched `update` with `null` values.

---

**BUG-P3-M5**
- **Severity:** Medium
- **Category:** Validation Findings Silently Discarded
- **File:Line:** `src/firebase/DatabaseCleanup.ts:407-440`
- **Code:**
  ```ts
  // Step 4: validateDataIntegrity — warns but never feeds back into fix steps 1-3
  ```
- **Reason:** Integrity issues detected in step 4 of `cleanup()` are logged as warnings but never fed back into the fix passes (steps 1–3). The findings are silently discarded unless a second cleanup run is triggered manually.

---

### Low

---

**BUG-P3-L1**
- **Severity:** Low
- **Category:** Non-UUID ID Generation — Collision Risk
- **File:Line:** `src/firebase/FirebaseUsersStore.ts:26`
- **Code:**
  ```ts
  const newId = () => `${Date.now()}-${Math.random()}`;
  ```
- **Reason:** `Date.now() + Math.random()` is not a UUID. Under high-frequency user creation, clock resolution and RNG range make collisions statistically possible. A proper UUID (e.g., `crypto.randomUUID()`) should be used.

---

**BUG-P3-L2**
- **Severity:** Low
- **Category:** Unsafe Any — `FirebaseLevel.data` Entirely Untyped
- **File:Line:** `src/firebase/database.ts:33`
- **Code:**
  ```ts
  interface FirebaseLevel {
    data: any; // entire level payload untyped
  }
  ```
- **Reason:** `FirebaseLevel.data` is typed `any`, meaning the entire level blob — polygon geometry, ball position, cup position, par — reaches the renderer and physics engine with zero type validation. Any structural change to the level format would go undetected by TypeScript.

---

**BUG-P3-L3**
- **Severity:** Low
- **Category:** XSS Risk — Firebase Error String Injected into HTML
- **File:Line:** `src/firebase/AdminCleanup.ts:93`
- **Code:**
  ```ts
  panel.innerHTML = `<p class="error">${state.error}</p>`;
  ```
- **Reason:** `state.error` may contain a Firebase exception message which could include user-controlled content. Injecting it directly into `innerHTML` is a potential XSS vector.

---

**BUG-P3-L4**
- **Severity:** Low
- **Category:** Silent No-op Delete — Data Loss Undetectable
- **File:Line:** `src/firebase/database.ts:267-269`
- **Code:**
  ```ts
  } else {
    console.warn('Level not found in public or user paths');
    // resolves with no error
  }
  ```
- **Reason:** The `deleteLevel` fallback path silently resolves with no error when the level is not found in either the public or user path. Callers receive a resolved promise and have no way to distinguish a successful delete from a silent no-op.

---

**BUG-P3-L5**
- **Severity:** Low
- **Category:** Forgeable User Identity — localStorage-Based ID
- **File:Line:** `src/main.ts` (getUserId implementation)
- **Code:**
  ```ts
  // userId generated from localStorage and never verified server-side
  ```
- **Reason:** `getUserId()` generates a self-assigned client ID stored only in `localStorage`. This ID is trivially spoofable — any user can set their `localStorage` to impersonate another user's ID, potentially overwriting their Firebase records (levels, scores, settings).

---

## Phase 4 — Core Game Logic (src/main.ts)

### High

---

**BUG-P4-H1**
- **Severity:** High
- **Category:** State Machine — `previousGameState` Union Type Drift
- **File:Line:** `src/main.ts:3611`, `src/main.ts:5789`
- **Code:**
  ```ts
  let previousGameState: 'menu' | 'course' | 'options' | 'users' | 'changelog' | 'loading' | 'play' | 'sunk' | 'summary' | 'levelEditor' | 'adminMenu' | 'levelManagement' = 'menu';
  previousGameState = gameState; // gameState includes values NOT in this union
  ```
- **Reason:** `gameState` includes values like `'userLevels'`, `'gameSettings'`, and `'leaderboardsAdmin'` that are absent from `previousGameState`'s union type. Assigning `gameState` to `previousGameState` when it holds one of those extra values stores an out-of-range value, which can break "Back" navigation logic that switches on `previousGameState`.

---

**BUG-P4-H2**
- **Severity:** High
- **Category:** Memory Leak / Input Handling — 38 Event Listeners, 0 Removals
- **File:Line:** `src/main.ts:779-792` (and 36 other registration sites)
- **Code:**
  ```ts
  window.addEventListener('keydown', handleOverlayKey, true);
  window.addEventListener('keyup', swallowOverlayKey, true);
  // ... 36 more addEventListener calls ...
  // grep found: addEventListener: 38 matches, removeEventListener: 0 matches
  ```
- **Reason:** There are 38 `addEventListener` calls in `main.ts` and zero corresponding `removeEventListener` calls. Under Vite HMR or any module reload scenario, handlers are registered repeatedly, causing duplicate input handling, sticky swallowed keys, and growing memory/CPU usage. Even in production, the complete absence of cleanup is a structural issue.

---

### Medium

---

**BUG-P4-M1**
- **Severity:** Medium
- **Category:** State Machine — `summaryTimer` Never Assigned, Only Cleared
- **File:Line:** `src/main.ts:2718`, `src/main.ts:4036-4046`
- **Code:**
  ```ts
  let summaryTimer: number | null = null;
  // ...
  if (summaryTimer !== null) { clearTimeout(summaryTimer); summaryTimer = null; }
  // No setTimeout(...) call that assigns summaryTimer exists anywhere in main.ts
  ```
- **Reason:** `summaryTimer` is declared and repeatedly cleared, but there is no `setTimeout(...)` call that ever assigns a value to it. If the UX design expects an auto-advance/auto-open summary after "sunk" on the final hole, it will never fire.

---

**BUG-P4-M2**
- **Severity:** Medium
- **Category:** Memory Leak — `levelCache` Grows Unboundedly
- **File:Line:** `src/main.ts:3396-3405`
- **Code:**
  ```ts
  const tempPath = `user-level-${Date.now()}`;
  levelCache.set(tempPath, tempLevel); // unique key every call, never evicted
  ```
- **Reason:** `levelCache` is a process-long `Map`. Synthetic `tempPath` keys using `Date.now()` are unique on every call. With no eviction policy, repeated level loads (editing, browsing, testing) grow the map unboundedly across a session.

---

**BUG-P4-M3**
- **Severity:** Medium
- **Category:** Memory Leak — Thumbnail Generator Spawns Unbounded Concurrent Promises
- **File:Line:** `src/main.ts:29-49`
- **Code:**
  ```ts
  if (courseThumbnailCache.has(key)) return courseThumbnailCache.get(key)!;
  (async () => {
    const all = await firebaseManager.levels.getAllLevels(undefined); // full DB read
    courseThumbnailCache.set(key, thumb);
  })(); // spawned every call until cache is populated
  return '';
  ```
- **Reason:** `getCourseThumbnail()` can be called repeatedly during rendering. Until the cache is populated, each call spawns a new async task with no in-flight guard. This hammers Firebase with parallel `getAllLevels()` calls. `courseThumbnailCache` and `courseImageCache` also have no size limit.

---

### Low

---

**BUG-P4-L1**
- **Severity:** Low
- **Category:** Input Handling — Dev Key Toggle Fires Multiple Times Per Keypress
- **File:Line:** `src/main.ts:5632-5651`
- **Code:**
  ```ts
  window.addEventListener('keydown', handleDevPreviewToggle);
  document.addEventListener('keydown', handleDevPreviewToggle);
  canvas.addEventListener('keydown', handleDevPreviewToggle as any);
  window.addEventListener('keyup', (e) => handleDevPreviewToggle(e as any));
  document.addEventListener('keypress', (e) => handleDevPreviewToggle(e as any));
  canvas.addEventListener('keypress', (e) => handleDevPreviewToggle(e as any));
  ```
- **Reason:** `handleDevPreviewToggle` is registered on 6 different targets for overlapping event types. A single physical key press fires `keydown` + `keypress` + `keyup`, each bubbling through multiple targets. The toggle can flip multiple times per keystroke, leaving it in an inconsistent state.

---

**BUG-P4-L2**
- **Severity:** Low
- **Category:** Debug Logging — Persistent `console.log` in UI Code
- **File:Line:** `src/main.ts:442-449`
- **Code:**
  ```ts
  console.log('showUiList called with title:', title, 'items:', items.length);
  console.log('showUiList set uiOverlay:', uiOverlay);
  ```
- **Reason:** Persistent debug `console.log` calls in frequently-executed UI overlay code spam the console in production and can measurably degrade performance if called in tight loops or during heavy overlay rendering.

---

## Phase 5 — Editor Logic (src/editor/)

### High

---

**BUG-P5-H1**
- **Severity:** High
- **Category:** Algorithm Bug — A* `bannedEdges` Option Is Ignored
- **File:Line:** `src/editor/levelHeuristics.ts:351-449`, `src/editor/levelHeuristics.ts:922-931`
- **Code:**
  ```ts
  const bannedEdges = opts?.bannedEdges; // read from options
  // ...never consulted inside neighbor expansion loop
  ```
- **Reason:** `aStarWithBannedEdges()` reads the `bannedEdges` option but never uses it in the neighbor expansion. The function is effectively identical to a plain A* call. Any caller expecting edge-banning (e.g., for K-diverse path generation in the level heuristics) gets no effect — silently producing incorrect or suboptimal results.

---

### Medium

---

**BUG-P5-M1**
- **Severity:** Medium
- **Category:** Geometry Bug — Division by Zero in Point-in-Polygon
- **File:Line:** `src/editor/importScreenshot.ts:1444-1452`
- **Code:**
  ```ts
  (x < (points[j].x - points[i].x) * (y - points[i].y) / (points[j].y - points[i].y) + points[i].x)
  ```
- **Reason:** When `points[j].y === points[i].y` (a horizontal edge), this divides by zero, producing `Infinity`, `-Infinity`, or `NaN`. This causes incorrect hit-testing (false inside/outside results) for horizontal polygon edges. The companion function in `levelHeuristics.ts` guards against this with `|| 1e-6`; this function does not.

---

**BUG-P5-M2**
- **Severity:** Medium
- **Category:** File I/O — Directory "Restore" Recovers the Wrong Handle
- **File:Line:** `src/editor/filesystem.ts:29-47`
- **Code:**
  ```ts
  localStorage.setItem('vp.userLevelsDirectory', 'selected');
  // "restore" path:
  userLevelsDirectoryHandle = await (navigator.storage as any).getDirectory?.();
  ```
- **Reason:** The "restore" path calls `navigator.storage.getDirectory()`, which returns the **origin private file system root** — not the user-selected directory. The user-picked handle is not persisted (the File System Access API does not support serializing directory handles to localStorage). On reload, the user will be re-prompted or files will write to an unexpected internal location, silently breaking the "remembered directory" feature.

---

### Low

---

**BUG-P5-L1**
- **Severity:** Low
- **Category:** File I/O — User Cancellation Treated as Error
- **File:Line:** `src/editor/filesystem.ts:42-105`
- **Code:**
  ```ts
  } catch (e) {
    console.error('Failed to open directory:', e);
    return false; // DOMException: AbortError (user cancelled) lands here
  }
  ```
- **Reason:** When the user cancels the file/directory picker, the browser throws a `DOMException` with `name === 'AbortError'`. This is caught by the same handler as real errors and logged as "Failed to open directory". The UX presents a cancellation as a failure rather than a no-op.

---

## Cross-Phase Summary — Highest Priority Bugs

| # | Severity | Phase | File:Line | Issue |
|---|----------|-------|-----------|-------|
| 1 | **Critical** | P1 | `src/main.ts:4410,4414` | Username `"admin"` grants admin role — no real auth check |
| 2 | **Critical** | P3 | `src/firebase/AdminCleanup.ts:98-108` | `quickCleanup()` exposed on `window` with no auth guard — mass-delete from console |
| 3 | **Critical** | P3 | `src/firebase/FirebaseUsersStore.ts:70,75,199,219` | `ensureAdminInvariant` never awaited — admin invariant silently fails |
| 4 | **Critical** | P3 | `src/firebase/FirebaseUsersStore.ts:296-342` | Non-atomic user import — orphaned dual state on interrupted operation |
| 5 | **Critical** | P1 | `src/main.ts:1469-1493` | Polygon serialization via `as any` — `{y: undefined}` written to Firebase |
| 6 | **High** | P2 | `src/main.ts:4396-4418` | Empty catch on user store parse → fail-open admin assignment |
| 7 | **High** | P3 | `src/firebase/FirebaseLeaderboardStore.ts:184-208` | TOCTOU race on leaderboard — attempts counter permanently under-counted |
| 8 | **High** | P4 | `src/main.ts:779+` | 38 event listeners, 0 removals — duplicate handlers accumulate on reload |
| 9 | **High** | P1 | `src/firebase/database.ts:129,203,290` | `push().key!` — null key corrupts all DB paths silently |
| 10 | **High** | P3 | `src/firebase/FirebaseUsersStore.ts:155-163` | Swallowed `createUser` failure → phantom user in local cache |
