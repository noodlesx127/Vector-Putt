/**
 * editorSaveLoad.ts — Editor Save / Load / Session helpers
 *
 * Extracted from LevelEditorImpl. All functions receive a SaveLoadContext
 * rather than closing over class fields, keeping this module free of
 * circular dependencies with levelEditor.ts.
 *
 * Behavioral contract: identical to the original class methods.
 */

import {
  applyLevelDataFixups,
  validateLevelData,
} from './filesystem';
import firebaseLevelStore from '../firebase/FirebaseLevelStore';
import type { LevelEntry as FirebaseLevelEntry } from '../firebase/FirebaseLevelStore';
import firebaseCourseStore from '../firebase/FirebaseCourseStore';
import type { EditorEnv } from './levelEditor';

// ---------------------------------------------------------------------------
// Context interface — mirrors the class fields / methods needed here
// ---------------------------------------------------------------------------

export interface SaveLoadContext {
  /** Current level data (may be null before first init) */
  getLevelData(): any;
  /** Firebase document ID of the currently open level, or null */
  getSavedId(): string | null;
  /** Update the Firebase document ID after a successful save */
  setSavedId(id: string | null): void;
  /** Apply level data to the live editor env (triggers re-render) */
  applyLevelToEnv(level: any, env: EditorEnv): void;
  /** Sync editor data from global state before saving */
  syncEditorDataFromGlobals(env: EditorEnv): void;
  /** Resolve a human-friendly display name for the current user */
  resolveDisplayName(env: EditorEnv): string;
  /** Clear undo/redo stacks */
  clearHistory(): void;
  /** Run resetEditorSession on the class (clears all transient state) */
  resetSession(): void;
}

// ---------------------------------------------------------------------------
// newLevel
// ---------------------------------------------------------------------------

export async function newLevel(ctx: SaveLoadContext, env: EditorEnv): Promise<void> {
  const gs = env.getGlobalState();
  const W = (gs?.WIDTH ?? 800);
  const H = (gs?.HEIGHT ?? 600);
  const M = (gs?.COURSE_MARGIN ?? 40);
  const displayName = ctx.resolveDisplayName(env);

  const level = {
    canvas: { width: Math.max(600, Math.min(W, 1600)), height: Math.max(400, Math.min(H, 1200)) },
    course: { index: 1, total: 1 },
    par: 3,
    tee: { x: M + 60, y: Math.floor(H / 2) },
    cup: { x: W - M - 60, y: Math.floor(H / 2), r: 12 },
    walls: [],
    wallsPoly: [],
    posts: [],
    bridges: [],
    water: [],
    waterPoly: [],
    sand: [],
    sandPoly: [],
    hills: [],
    decorations: [],
    meta: {
      authorId: env.getUserId(),
      authorName: displayName || undefined,
      created: new Date().toISOString(),
      modified: new Date().toISOString(),
    },
  };

  ctx.setSavedId(null);
  ctx.clearHistory();
  ctx.applyLevelToEnv(level, env);
  env.showToast('New level created');
}

// ---------------------------------------------------------------------------
// save
// ---------------------------------------------------------------------------

export async function save(ctx: SaveLoadContext, env: EditorEnv): Promise<void> {
  ctx.syncEditorDataFromGlobals(env);

  const username = env.getUserId();
  const displayName = ctx.resolveDisplayName(env);
  const level = applyLevelDataFixups({ ...ctx.getLevelData() });
  level.meta = level.meta || {};
  if (!level.meta.created) level.meta.created = new Date().toISOString();
  level.meta.modified = new Date().toISOString();
  (level.meta as any).lastModified = Date.now();
  if (!level.meta.title) {
    const ct = level.course?.title?.toString().trim();
    if (ct) level.meta.title = ct;
  }

  const validation = validateLevelData(level);
  if (!validation.valid) {
    env.showToast(`Save failed: ${validation.errors.join(', ')}`);
    return;
  }

  if (!ctx.getSavedId()) {
    await saveAs(ctx, env);
    return;
  }

  const userRole = env.getUserRole?.() || 'user';
  const isAdmin = userRole === 'admin';
  if (!isAdmin) {
    try {
      const existing = await firebaseLevelStore.loadLevel(ctx.getSavedId()!);
      const ownerId = existing && (existing as any).meta ? (existing as any).meta.authorId : undefined;
      if (ownerId !== username) {
        env.showToast('You cannot overwrite a level you do not own. Saving a copy instead.');
        await saveAs(ctx, env);
        return;
      }
    } catch {
      // If load fails, fall through; Firebase will enforce permissions as a backstop
    }
  }

  try {
    if (!level.meta.authorName || level.meta.authorName === 'Unknown') {
      level.meta.authorName = displayName;
    }
    const id = await firebaseLevelStore.saveLevel(level, ctx.getSavedId()!, username);
    ctx.setSavedId(id);
    const title = level.course?.title || level.meta?.title || 'Level';
    env.showToast(`Saved "${title}"`);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('save failed:', msg);
    env.showToast('Save failed');
  }
}

// ---------------------------------------------------------------------------
// saveAs
// ---------------------------------------------------------------------------

export async function saveAs(ctx: SaveLoadContext, env: EditorEnv): Promise<void> {
  ctx.syncEditorDataFromGlobals(env);

  const username = env.getUserId();
  const displayName = ctx.resolveDisplayName(env);
  const level = applyLevelDataFixups({ ...ctx.getLevelData() });
  level.meta = level.meta || {};
  level.meta.authorId = username;
  level.meta.authorName = displayName;
  if (!level.meta.created) level.meta.created = new Date().toISOString();
  level.meta.modified = new Date().toISOString();
  (level.meta as any).lastModified = Date.now();

  const suggested = (level.course?.title || level.meta?.title || 'Untitled').toString().trim();
  const rawTitle = await env.showPrompt('Level Title:', suggested, 'Save');
  if (rawTitle === null) return;
  const title = String(rawTitle).trim();
  if (!title) { env.showToast('Please enter a level title.'); return; }
  if (title.length > 120) { env.showToast('Title too long (max 120 characters).'); return; }

  level.course = level.course || { index: 1, total: 1 };
  (level.course as any).title = title || 'Untitled';
  level.meta = level.meta || {};
  level.meta.title = title || 'Untitled';

  {
    const validation = validateLevelData(level);
    if (!validation.valid) {
      env.showToast(`Save failed: ${validation.errors.join(', ')}`);
      return;
    }
  }

  try {
    const id = await firebaseLevelStore.saveLevel(level, undefined, username);
    ctx.setSavedId(id);
    env.showToast(`Saved "${title || 'Untitled'}"`);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('saveAs failed:', msg);
    env.showToast('Save failed');
  }
}

// ---------------------------------------------------------------------------
// openLoadPicker
// ---------------------------------------------------------------------------

export async function openLoadPicker(ctx: SaveLoadContext, env: EditorEnv): Promise<void> {
  const username = env.getUserId();
  const userRole = env.getUserRole?.() || 'user';
  const isAdmin = userRole === 'admin';

  let allEntries: FirebaseLevelEntry[] = [];
  try {
    if (isAdmin) {
      allEntries = await firebaseLevelStore.getAllLevels(username, true);
    } else {
      const userLevels = await firebaseLevelStore.getUserLevels(username);
      const publicLevels = await firebaseLevelStore.getAllLevels(username);
      const userLevelIds = new Set(userLevels.map(l => l.name));
      const accessiblePublic = publicLevels.filter(l => !userLevelIds.has(l.name));
      allEntries = [...userLevels, ...accessiblePublic];
    }
  } catch (error) {
    console.error('Failed to load levels for picker:', error);
    env.showToast('Failed to load levels');
    return;
  }

  if (!allEntries || allEntries.length === 0) {
    env.showToast('No levels found');
    return;
  }

  // Prefer the richer Level Browser overlay if available
  if (typeof env.showLoadLevels === 'function') {
    const entries = allEntries.map(e => ({
      id: e.name,
      title: e.title,
      author: e.author,
      source: 'cloud' as const,
      data: e.data,
      lastModified: e.lastModified,
    }));
    const chosen = await env.showLoadLevels(entries);
    if (!chosen) return;
    const ok = await env.showConfirm('Load selected level and discard current changes?', 'Load Level');
    if (!ok) return;
    const id = (chosen.id ?? chosen.value?.id ?? chosen.value?.name ?? chosen.name) as string;
    let levelData: any = chosen.data ?? chosen.value?.data;
    if (typeof levelData === 'string') {
      try { levelData = JSON.parse(levelData); } catch { levelData = null; }
    }
    if (!levelData || typeof levelData !== 'object') {
      let fetched = await firebaseLevelStore.loadLevel(id, username);
      if (!fetched && isAdmin) fetched = await firebaseLevelStore.loadLevel(id);
      if (!fetched) { env.showToast('Failed to load level data'); return; }
      levelData = fetched;
    }
    const fixed = applyLevelDataFixups(levelData);
    ctx.applyLevelToEnv(fixed, env);
    ctx.setSavedId(id);
    env.showToast(`Loaded "${chosen.title || 'Untitled'}" by ${chosen.author || 'Unknown'}`);
    return;
  }

  // Fallback: simple list flow with filters
  // L5-23: Compare authorId (user ID) rather than author display name for ownership checks.
  // The display-name fallback is removed: it compared the user's UID against e.author (a display
  // name), which could never match correctly and is an identity-concept confusion.
  // Legacy levels without authorId are treated as "dev/system" entries until migrated.
  const myLevels = allEntries.filter(e => e.data?.meta?.authorId === username);
  const otherUserLevels = allEntries.filter(e =>
    e.data?.meta?.authorId !== username &&
    e.author !== 'Unknown' && e.author !== 'Dev');
  const devLevels = allEntries.filter(e =>
    e.author === 'Dev' || e.author === 'Unknown' ||
    (!e.data?.meta?.authorId && !e.data?.meta?.authorName));

  const filterOptions = [
    { label: `All Levels (${allEntries.length})`, value: 'all' },
    { label: `My Levels (${myLevels.length})`, value: 'mine' },
    { label: `Other Users (${otherUserLevels.length})`, value: 'others' },
    { label: `Dev Levels (${devLevels.length})`, value: 'dev' },
  ];

  const filterChoice = await env.showList('Load Level - Select Filter', filterOptions, 0);
  if (!filterChoice) return;

  const filterValue = (filterChoice as any)?.value || 'all';
  let filteredEntries: FirebaseLevelEntry[];
  switch (filterValue) {
    case 'mine':   filteredEntries = myLevels; break;
    case 'others': filteredEntries = otherUserLevels; break;
    case 'dev':    filteredEntries = devLevels; break;
    default:       filteredEntries = allEntries;
  }

  if (filteredEntries.length === 0) {
    env.showToast('No levels found for selected filter');
    return;
  }

  filteredEntries.sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));

  const items = filteredEntries.map((e) => ({
    label: `${e.title} by ${e.author} (${new Date(e.lastModified || 0).toLocaleDateString()})`,
    value: e,
  }));

  const chosen = await env.showList('Load Level - Select Level', items, 0);
  if (!chosen) return;

  const ok = await env.showConfirm('Load selected level and discard current changes?', 'Load Level');
  if (!ok) return;

  const chosenItem: any = chosen as any;
  const le: FirebaseLevelEntry = (chosenItem && chosenItem.value) ? chosenItem.value : (chosen as FirebaseLevelEntry);

  let levelData: any = (le as any)?.data ?? (chosenItem && chosenItem.value ? chosenItem.value.data : undefined);
  if (typeof levelData === 'string') {
    try {
      levelData = JSON.parse(levelData);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn('Level data JSON string parse failed, will refetch:', msg);
      levelData = null;
    }
  }

  if (!levelData || typeof levelData !== 'object') {
    let fetched = await firebaseLevelStore.loadLevel(le.name, username);
    if (!fetched && isAdmin) {
      fetched = await firebaseLevelStore.loadLevel(le.name);
    }
    if (!fetched) {
      env.showToast('Failed to load level data');
      return;
    }
    levelData = fetched;
  }

  const fixed = applyLevelDataFixups(levelData);
  ctx.applyLevelToEnv(fixed, env);
  ctx.setSavedId(le.name);
  env.showToast(`Loaded "${le.title}" by ${le.author}`);
}

// ---------------------------------------------------------------------------
// openDeletePicker
// ---------------------------------------------------------------------------

export async function openDeletePicker(ctx: SaveLoadContext, env: EditorEnv): Promise<void> {
  const username = env.getUserId();

  let entries: FirebaseLevelEntry[];
  try {
    entries = await firebaseLevelStore.getUserLevels(username);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('openDeletePicker: getUserLevels failed', msg);
    env.showToast('Failed to load levels');
    return;
  }

  if (!entries || entries.length === 0) {
    env.showToast('No user levels to delete');
    return;
  }

  const items = entries.map((e) => ({ label: `${e.title}`, value: e }));
  const chosen = await env.showList('Delete Level', items, 0);
  if (!chosen) return;

  const chosenDelItem: any = chosen as any;
  const le: FirebaseLevelEntry = (chosenDelItem && chosenDelItem.value)
    ? chosenDelItem.value
    : (chosen as FirebaseLevelEntry);
  const ok = await env.showConfirm(`Permanently delete "${le.title}"?`, 'Delete Level');
  if (!ok) return;

  try {
    await firebaseLevelStore.deleteLevel(le.name, username);
    if (ctx.getSavedId() === le.name) ctx.setSavedId(null);
    env.showToast(`Deleted "${le.title}"`);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('openDeletePicker: deleteLevel failed', msg);
    env.showToast('Delete failed');
  }
}

// ---------------------------------------------------------------------------
// testLevel
// ---------------------------------------------------------------------------

export async function testLevel(ctx: SaveLoadContext, env: EditorEnv): Promise<void> {
  ctx.syncEditorDataFromGlobals(env);
  if (typeof env.testLevel === 'function') {
    await env.testLevel(ctx.getLevelData());
  } else {
    env.showToast('Test not supported in this build');
  }
}

// ---------------------------------------------------------------------------
// openCourseCreator
// ---------------------------------------------------------------------------

export async function openCourseCreator(ctx: SaveLoadContext, env: EditorEnv): Promise<void> {
  const isAdmin = (typeof env.getUserRole === 'function') ? (env.getUserRole() === 'admin') : false;
  if (!isAdmin) {
    env.showToast('Admin only');
    return;
  }

  const labelForLevelId = async (id: string): Promise<string> => {
    try {
      const all = await firebaseLevelStore.getAllLevels(env.getUserId(), true);
      const found = all.find(le => le.name === id);
      return found ? found.title : id;
    } catch {
      return id;
    }
  };

  const pickLevelFromAll = async (excludeIds: Set<string>): Promise<{ id: string; title: string } | null> => {
    let all: FirebaseLevelEntry[];
    try {
      all = await firebaseLevelStore.getAllLevels(env.getUserId(), true);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('pickLevelFromAll: getAllLevels failed', msg);
      env.showToast('Failed to load levels');
      return null;
    }
    const candidates = all.filter(le => !excludeIds.has(le.name));
    if (candidates.length === 0) {
      env.showToast('No more levels to add');
      return null;
    }
    const items = candidates.map(le => ({ label: `${le.title} — ${le.author}`, value: le }));
    const chosen = await env.showList('Add Level to Course', items, 0);
    if (!chosen) return null;
    const le: any = (chosen as any).value ?? chosen;
    return { id: le.name, title: le.title };
  };

  let courses: any[];
  try {
    courses = await firebaseCourseStore.getCourses();
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('openCourseCreator: getCourses failed', msg);
    env.showToast('Failed to load courses');
    return;
  }

  const coursesWithTitles = await Promise.allSettled(
    courses.map(async (c) => {
      const levelTitles = await Promise.all(c.levelIds.map((id: string) => labelForLevelId(id)));
      return { id: c.id, title: c.title, levelIds: [...(c.levelIds || [])], levelTitles };
    })
  ).then(results => results
    .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
    .map(r => r.value)
  );

  const chosen = await env.showUiCourseCreator?.(coursesWithTitles);
  if (!chosen) return;

  let courseData: { id: string; title: string; levelIds: string[]; levelTitles: string[] };

  if (chosen.action === 'newCourse') {
    const title = await env.showPrompt('New course title:', 'New Course', 'Create Course');
    if (title === null) return;
    let id: string;
    try {
      id = await firebaseCourseStore.createCourse(title, [], true);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('openCourseCreator: createCourse failed', msg);
      env.showToast('Failed to create course');
      return;
    }
    env.showToast(`Created course "${title}"`);
    courseData = { id, title, levelIds: [], levelTitles: [] };
  } else if (chosen.action === 'editCourse' && chosen.courseData) {
    courseData = chosen.courseData;
  } else if (chosen.action === 'deleteCourse' && chosen.courseData) {
    const ok = await env.showConfirm(`Permanently delete course "${chosen.courseData.title}"?`, 'Delete Course');
    if (ok) {
      try {
        await firebaseCourseStore.deleteCourse(chosen.courseData.id);
        env.showToast('Course deleted');
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('openCourseCreator: deleteCourse failed', msg);
        env.showToast('Failed to delete course');
      }
    }
    return;
  } else {
    return;
  }

  // Show the Course Editor UI loop
  while (true) {
    const result = await (env as any).showCourseEditor(courseData);
    if (!result) break;

    const { action } = result;

    if (action === 'save') {
      const updated = (result as any).courseData || courseData;
      try {
        await firebaseCourseStore.updateCourse(updated.id, {
          title: updated.title,
          levelIds: Array.isArray(updated.levelIds) ? [...updated.levelIds] : [],
        } as any);
        env.showToast('Course saved');
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('CourseEditor: Save failed', msg);
        env.showToast('Failed to save course');
      }
      break;
    }

    if (action === 'addLevel') {
      const exclude = new Set(courseData.levelIds);
      const pick = await pickLevelFromAll(exclude);
      if (pick) {
        courseData.levelIds.push(pick.id);
        courseData.levelTitles.push(pick.title);
        env.showToast(`Added level: ${pick.title}`);
      }
      continue;
    }

    if (action === 'removeLevel') {
      const levelIndex = result.levelIndex;
      if (levelIndex >= 0 && levelIndex < courseData.levelIds.length) {
        const removedTitle = courseData.levelTitles[levelIndex] || courseData.levelIds[levelIndex];
        courseData.levelIds.splice(levelIndex, 1);
        courseData.levelTitles.splice(levelIndex, 1);
        env.showToast(`Removed level: ${removedTitle}`);
      }
      continue;
    }

    if (action === 'deleteCourse') {
      const ok = await env.showConfirm(`Permanently delete course "${courseData.title}"?`, 'Delete Course');
      if (ok) {
        try {
          await firebaseCourseStore.deleteCourse(courseData.id);
          env.showToast('Course deleted');
        } catch (e: unknown) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error('openCourseCreator: deleteCourse failed', msg);
          env.showToast('Failed to delete course');
        }
        break;
      }
      continue;
    }
  }
}
