/**
 * Editor Undo/Redo — EditorSnapshot type and pure snapshot operations.
 * Extracted from levelEditor.ts as part of Wave 6 monolith refactor.
 *
 * These are pure functions that operate on snapshot data and EditorEnv;
 * the LevelEditorImpl class delegates to them and manages the stacks.
 */

import type { EditorEnv } from './levelEditor';

// ---- Types ----------------------------------------------------------------

export type EditorSnapshot = {
  levelData: any;
  globalState: any;
  timestamp: number;
  description: string;
};

// ---- Pure snapshot helpers ------------------------------------------------

/**
 * Capture the current editor state into a snapshot.
 * @param levelData  The editor's current level data object (will be deep-cloned).
 * @param env        The EditorEnv providing globalState.
 * @param description  Human-readable label for this snapshot (e.g. "Place wall").
 */
export function createSnapshot(levelData: any, env: EditorEnv, description: string): EditorSnapshot {
  return {
    levelData: levelData ? JSON.parse(JSON.stringify(levelData)) : null,
    globalState: JSON.parse(JSON.stringify(env.getGlobalState())),
    timestamp: Date.now(),
    description,
  };
}

/**
 * Apply a snapshot, restoring levelData and globalState via the env.
 * Returns the restored levelData so the caller can update its field.
 *
 * @param snapshot   The snapshot to restore.
 * @param env        The EditorEnv for setGlobalState.
 * @returns          The restored levelData (deep clone of snapshot.levelData).
 */
export function applySnapshot(
  snapshot: EditorSnapshot,
  env: EditorEnv,
): any {
  const restoredLevelData = snapshot.levelData
    ? JSON.parse(JSON.stringify(snapshot.levelData))
    : null;
  env.setGlobalState(JSON.parse(JSON.stringify(snapshot.globalState)));
  return restoredLevelData;
}

/**
 * Push a new undo snapshot onto the stack, trimming to maxSteps.
 * Optionally clears the redo stack (default: true).
 *
 * @returns  The (possibly trimmed) undo stack.
 */
export function pushUndoSnapshot(
  undoStack: EditorSnapshot[],
  redoStack: EditorSnapshot[],
  snapshot: EditorSnapshot,
  maxUndoSteps: number,
  clearRedo: boolean,
): { undoStack: EditorSnapshot[]; redoStack: EditorSnapshot[] } {
  const newUndo = [...undoStack, snapshot];
  if (newUndo.length > maxUndoSteps) {
    newUndo.shift();
  }
  return {
    undoStack: newUndo,
    redoStack: clearRedo ? [] : redoStack,
  };
}

/** Returns true if there is at least one entry to undo. */
export function canUndo(undoStack: EditorSnapshot[]): boolean {
  return undoStack.length > 0;
}

/** Returns true if there is at least one entry to redo. */
export function canRedo(redoStack: EditorSnapshot[]): boolean {
  return redoStack.length > 0;
}

/**
 * Perform an undo step.
 *
 * Saves the current state to the redo stack, pops the last undo snapshot,
 * and applies it. Returns updated stacks plus the restored levelData.
 */
export function performUndoStep(
  undoStack: EditorSnapshot[],
  redoStack: EditorSnapshot[],
  currentLevelData: any,
  env: EditorEnv,
): {
  undoStack: EditorSnapshot[];
  redoStack: EditorSnapshot[];
  restoredLevelData: any;
  description: string;
} | null {
  if (!canUndo(undoStack)) return null;

  const currentSnapshot = createSnapshot(currentLevelData, env, 'Current state before undo');
  const newRedo = [...redoStack, currentSnapshot];
  const newUndo = [...undoStack];
  const undoSnapshot = newUndo.pop()!;
  const restoredLevelData = applySnapshot(undoSnapshot, env);

  return {
    undoStack: newUndo,
    redoStack: newRedo,
    restoredLevelData,
    description: undoSnapshot.description,
  };
}

/**
 * Perform a redo step.
 *
 * Saves the current state to the undo stack, pops the last redo snapshot,
 * and applies it. Returns updated stacks plus the restored levelData.
 */
export function performRedoStep(
  undoStack: EditorSnapshot[],
  redoStack: EditorSnapshot[],
  currentLevelData: any,
  env: EditorEnv,
): {
  undoStack: EditorSnapshot[];
  redoStack: EditorSnapshot[];
  restoredLevelData: any;
  description: string;
} | null {
  if (!canRedo(redoStack)) return null;

  const currentSnapshot = createSnapshot(currentLevelData, env, 'Current state before redo');
  const newUndo = [...undoStack, currentSnapshot];
  const newRedo = [...redoStack];
  const redoSnapshot = newRedo.pop()!;
  const restoredLevelData = applySnapshot(redoSnapshot, env);

  return {
    undoStack: newUndo,
    redoStack: newRedo,
    restoredLevelData,
    description: redoSnapshot.description,
  };
}
