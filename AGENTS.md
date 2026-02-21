# AGENTS.md — Agent Playbook for MiniGolf (vector-putt)

Canonical quick-reference for automated agents and human contributors working on this TypeScript / Vite project.

## Environment

- **Node.js 20** (CI enforced via `.github/workflows/ci.yml`).
- **Package manager:** npm with exact lockfile (`package-lock.json`). Use `npm ci` for clean installs.
- **Module system:** ES modules (`"type": "module"` in `package.json`).
- **TypeScript:** `strict: true`, target ES2020, module ESNext, bundler module-resolution (`tsconfig.json`).

## Commands

| Task | Command |
|---|---|
| Install (clean / CI) | `npm ci` |
| Install (dev) | `npm install` |
| Dev server (Vite) | `npm run dev` |
| Production build | `npm run build` |
| TypeScript emit (for scripts) | `npm run build:ts` |
| Preview prod build | `npm run preview` |
| Run all tests | `npm run test` |
| Run tests in watch mode | `npm run test:watch` |
| Coverage report | `npm run coverage` |

### Running a single test

```bash
# By file path (recommended when iterating on one module):
npm run test -- src/__tests__/UsersStore.test.ts

# By test name (focused debugging):
npm run test -- -t "cannot remove the last enabled admin"
```

Tests use **Vitest** with `jsdom` available as a devDependency for DOM tests.

### Scripts requiring a prior TS build

Scripts like `cleanup:db`, `migrate:levels` internally run `npm run build:ts` first. Ensure that command succeeds before invoking them.

## CI Pipeline

`.github/workflows/ci.yml` runs on every push/PR:
1. `npm ci`
2. `npm run test`
3. `npm run build`

Keep changes fast and deterministic; match these steps locally before pushing.

## Project Layout

```
src/                  Application source (TypeScript)
src/__tests__/        Vitest test files (*.test.ts)
src/firebase/         Firebase store classes and database helpers
src/editor/           Level editor modules
src/UsersStore.ts     Multi-user management with roles and persistence
tsconfig.json         Main TS config (strict: true)
tsconfig.build.json   TS config for script emit (excludes tests)
docs/                 Design docs (PALETTE.md, DATABASE_CLEANUP.md)
.github/workflows/    CI configuration
.windsurf/rules/      Lightweight project rules (see below)
```

## Code Style

No committed ESLint/Prettier config. Follow these conventions, derived from the existing codebase.

### Formatting

- **Indentation:** 2 spaces.
- **Semicolons:** always.
- **Quotes:** single quotes unless the string contains a single quote.
- **Line length:** aim for <= 100 characters; break long expressions into well-named locals.
- **Trailing whitespace:** remove. End every file with a single newline.

### Imports

- ES module syntax (`import ... from ...`) everywhere.
- Ordering (grouped, not strictly linted):
  1. Node built-ins (if any)
  2. External packages (`firebase`, `vite`, `vitest`, etc.)
  3. Absolute project imports
  4. Relative imports, nearest to farthest (`./`, `../`)
- Prefer named exports for utility functions. Default exports are fine for singletons (e.g. `export default usersStore`).

### Types & TypeScript

- `strict: true` is enabled — preserve full type-safety.
- Avoid `any` except at clearly documented interop boundaries.
- Prefer explicit return types on exported functions and public methods.
- Use `interface` for object shapes that may be extended; `type` for unions and aliases.
- Mark values `readonly` when not mutated after creation.
- Prefer union literal types for domain enums (e.g. `type UserRole = 'admin' | 'user'`).

### Naming

- **Files:** PascalCase for files exporting a single class/symbol (`UsersStore.ts`, `FirebaseCourseStore.ts`). Utility modules may use camelCase or kebab-case, consistently within a directory.
- **Types/classes:** PascalCase (`UserRecord`, `FirebaseManager`).
- **Variables/functions:** camelCase.
- **Constants:** UPPER_SNAKE (`LS_KEY`, `LS_SETTINGS_KEY`).

### Error Handling

- Never swallow errors silently. Prefer: throw with a clear message, catch-and-rethrow with context, or catch with a logged fallback.
- No empty `catch {}` blocks without a comment explaining why ignoring is safe.
- Use plain `new Error('message')` unless you need to distinguish error types.

### Async

- Prefer `async/await` over raw Promise chains.
- Avoid unbounded parallelism. Be explicit about concurrency boundaries.
- Keep I/O operations cancellable or idempotent where reasonable.

## Tests

- Use **Vitest** APIs: `describe`, `it`, `expect`, `beforeEach`, `vi` for mocks.
- Tests live in `src/__tests__/` with the naming pattern `*.test.ts`.
- Mock globals (e.g. `localStorage`, `fetch`) in `beforeEach` for isolation (see `UsersStore.test.ts` for patterns).
- Keep tests fast and deterministic — no real network calls.

## Project Rules (Windsurf)

No Cursor rules (`.cursor/rules/`, `.cursorrules`) or Copilot rules (`.github/copilot-instructions.md`) exist in this repo.

Windsurf rules in `.windsurf/rules/`:
- **`ui-design-rule.md`**: When creating or updating any UI/UX, always refer to `UI_Design.md`.
- **`data.md`**: When working with the database, always refer to `firebase.md` for the schema. Also consult `docs/DATABASE_CLEANUP.md` for cleanup-related behavior.

## Agent Checklist (before opening a PR)

1. `npm ci` — clean install.
2. `npm run test` — all tests pass.
3. If touching code used by Node scripts (`scripts/`), run `npm run build:ts` first.
4. `npm run build` — production bundle succeeds.
5. Update `CHANGELOG.md` or `PROGRESS.md` if the change is user-visible.
6. Open a focused, single-topic PR with reproduction steps for reviewers.

## Adding New Tooling

Commit any new config files and update this `AGENTS.md` with exact commands. Agents should prefer repo-local configs over global rules.

## When In Doubt

Inspect `tsconfig.json`, `package.json`, and `.github/workflows/ci.yml` for canonical behavior and replicate the same steps CI runs.

## Does
- When doing code base queries and searches, you must use the cocoindex MCP server
- All Documentation should live in the `/docs` folder.
- All Plan Documentation should live in the `/Docs/plans` folder.
- All Summary Documentation should live in the `/Docs/summary` folder.
- The Primary must always assign sub agents to tasks and plans. The Primary should never do anything itself, unless there isn't a sub agent available for the task.
- Always make sure to add a code review loop for bugs and issues that send that feedback back to the sub agent to fix them if needed. Once this each tasks passes and have a the the correct Sub Agent update the docs and do a commit.
- Always commit after any bug fix or feature added via git-workflow sub agent.
- Update documents when changes are made before doing commits.
- When envoking the ui-designer sub agent, make sure to always add the frontend-design skill.
- Use the correct skills when needed.
