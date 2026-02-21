// LeaderboardsAdmin.ts — Leaderboard admin panel state and logic
// Extracted from main.ts as part of monolith reduction (M2).

import type { LeaderboardSettings, LeaderboardBoard } from './firebase/FirebaseLeaderboardStore';
import type { LeaderboardKind } from './firebase/database';
import type { FirebaseLeaderboardStore } from './firebase/FirebaseLeaderboardStore';

export type LeaderboardTab = 'levels' | 'courses';
export type LeaderboardsAdminHotspot = {
  kind:
    | 'back'
    | 'tabLevels'
    | 'tabCourses'
    | 'refresh'
    | 'boardItem'
    | 'resetBoard'
    | 'pruneBoard'
    | 'applyRetention'
    | 'saveSettings'
    | 'reloadSettings'
    | 'toggleResets'
    | 'toggleAllowTies'
    | 'cycleVisibility'
    | 'retentionMinus'
    | 'retentionPlus'
    | 'maxMinus'
    | 'maxPlus';
  x: number; y: number; w: number; h: number;
  boardId?: string;
  index?: number;
};

let leaderboardsAdminHotspots: LeaderboardsAdminHotspot[] = [];
let leaderboardsAdminState: {
  tab: LeaderboardTab;
  boards: LeaderboardBoard[];
  selectedIndex: number;
  scrollOffset: number;
  loadingBoards: boolean;
  loadingSettings: boolean;
  savingSettings: boolean;
  message: string;
} = {
  tab: 'levels',
  boards: [],
  selectedIndex: -1,
  scrollOffset: 0,
  loadingBoards: false,
  loadingSettings: false,
  savingSettings: false,
  message: ''
};
let leaderboardsSettingsDraft: LeaderboardSettings = {
  resetsEnabled: true,
  retentionDays: 365,
  visibility: 'public',
  allowTies: false,
  maxEntriesPerBoard: 100,
  lastModified: 0
};
let leaderboardsAdminBoardsToken: symbol | null = null;
let leaderboardsAdminSettingsToken: symbol | null = null;

let leaderboardsAdminHoverIndex: number | null = null;
let leaderboardsAdminHoverAction: string | null = null;

export type { LeaderboardKind } from './firebase/database';

export const LEADERBOARD_ITEM_HEIGHT = 50;
export const LEADERBOARD_ITEM_GAP = 4;
export const LEADERBOARD_RETENTION_STEP = 30; // days
export const LEADERBOARD_MAX_STEP = 5;

// ─── Dependencies injected via init ──────────────────────────────────────────────

interface LeaderboardsAdminDeps {
  getFirebaseReady: () => boolean;
  getFirebaseLeaderboardStore: () => FirebaseLeaderboardStore;
  showUiToast: (msg: string) => void;
  showUiConfirm: (msg: string, title?: string) => Promise<boolean>;
  setGameState: (state: string) => void;
}

let _deps: LeaderboardsAdminDeps;

/** Wire up runtime dependencies. Must be called once at startup. */
export function initLeaderboardsAdmin(deps: LeaderboardsAdminDeps): void {
  _deps = deps;
}

// ─── Accessors for mutable state ───────────────────────────────────────────────────

export function getLeaderboardsAdminState(): typeof leaderboardsAdminState {
  return leaderboardsAdminState;
}

export function getLeaderboardsSettingsDraft(): LeaderboardSettings {
  return leaderboardsSettingsDraft;
}

export function getLeaderboardsAdminHotspots(): LeaderboardsAdminHotspot[] {
  return leaderboardsAdminHotspots;
}

export function setLeaderboardsAdminHotspots(hs: LeaderboardsAdminHotspot[]): void {
  leaderboardsAdminHotspots = hs;
}

export function getLeaderboardsAdminHoverIndex(): number | null {
  return leaderboardsAdminHoverIndex;
}

export function setLeaderboardsAdminHoverIndex(v: number | null): void {
  leaderboardsAdminHoverIndex = v;
}

export function getLeaderboardsAdminHoverAction(): string | null {
  return leaderboardsAdminHoverAction;
}

export function setLeaderboardsAdminHoverAction(v: string | null): void {
  leaderboardsAdminHoverAction = v;
}

// ─── Functions ─────────────────────────────────────────────────────────────────

export function getLeaderboardsVisibleCount(): number {
  return Math.max(1, Math.floor(360 / (LEADERBOARD_ITEM_HEIGHT + LEADERBOARD_ITEM_GAP)));
}

export function clampLeaderboardsScroll(): void {
  const maxScroll = Math.max(0, leaderboardsAdminState.boards.length - getLeaderboardsVisibleCount());
  if (leaderboardsAdminState.scrollOffset < 0) leaderboardsAdminState.scrollOffset = 0;
  if (leaderboardsAdminState.scrollOffset > maxScroll) leaderboardsAdminState.scrollOffset = maxScroll;
}

export function leaderboardKindForTab(tab: LeaderboardTab): LeaderboardKind {
  return tab === 'levels' ? 'levels' : 'courses';
}

export function getSelectedLeaderboardBoard(): LeaderboardBoard | null {
  const idx = leaderboardsAdminState.selectedIndex;
  if (idx < 0 || idx >= leaderboardsAdminState.boards.length) return null;
  return leaderboardsAdminState.boards[idx];
}

function markLeaderboardsSettingsDirty(message = 'Settings modified — Save to persist'): void {
  leaderboardsAdminState.message = message;
}

export function switchLeaderboardsTab(tab: LeaderboardTab): void {
  if (leaderboardsAdminState.tab === tab && leaderboardsAdminState.loadingBoards) return;
  leaderboardsAdminState.selectedIndex = -1;
  leaderboardsAdminState.scrollOffset = 0;
  leaderboardsAdminState.boards = [];
  leaderboardsAdminState.tab = tab;
  leaderboardsAdminState.message = `Loading ${tab === 'levels' ? 'level' : 'course'} leaderboards…`;
  refreshLeaderboardsAdminBoards(tab);
}

export function setLeaderboardsSelectedIndex(index: number): void {
  if (index < 0 || index >= leaderboardsAdminState.boards.length) return;
  leaderboardsAdminState.selectedIndex = index;
  ensureLeaderboardSelectionVisible();
  const board = leaderboardsAdminState.boards[index];
  leaderboardsAdminState.message = `Selected ${board.kind === 'levels' ? 'Level' : 'Course'} board ${board.id}`;
}

export function toggleLeaderboardsResets(): void {
  leaderboardsSettingsDraft.resetsEnabled = !leaderboardsSettingsDraft.resetsEnabled;
  markLeaderboardsSettingsDirty();
}

export function toggleLeaderboardsAllowTies(): void {
  leaderboardsSettingsDraft.allowTies = !leaderboardsSettingsDraft.allowTies;
  markLeaderboardsSettingsDirty();
}

export function cycleLeaderboardsVisibility(): void {
  const order: Array<LeaderboardSettings['visibility']> = ['public', 'friends', 'private'];
  const idx = order.indexOf(leaderboardsSettingsDraft.visibility);
  const next = order[(idx + 1) % order.length];
  leaderboardsSettingsDraft.visibility = next;
  markLeaderboardsSettingsDirty(`Visibility set to ${next}. Save to persist.`);
}

export function adjustLeaderboardsRetentionDays(delta: number): void {
  const minDays = 0;
  const maxDays = 1095;
  const next = Math.max(minDays, Math.min(maxDays, leaderboardsSettingsDraft.retentionDays + delta));
  if (next === leaderboardsSettingsDraft.retentionDays) return;
  leaderboardsSettingsDraft.retentionDays = next;
  markLeaderboardsSettingsDirty(`Retention set to ${next} day${next === 1 ? '' : 's'}. Save to persist.`);
}

export function adjustLeaderboardsMaxEntries(delta: number): void {
  const minEntries = 5;
  const maxEntries = 500;
  const next = Math.max(minEntries, Math.min(maxEntries, leaderboardsSettingsDraft.maxEntriesPerBoard + delta));
  if (next === leaderboardsSettingsDraft.maxEntriesPerBoard) return;
  leaderboardsSettingsDraft.maxEntriesPerBoard = next;
  markLeaderboardsSettingsDirty(`Max entries set to ${next}. Save to persist.`);
}

function ensureLeaderboardSelectionVisible(): void {
  if (leaderboardsAdminState.selectedIndex < 0) return;
  const visibleItems = getLeaderboardsVisibleCount();
  const minIndex = leaderboardsAdminState.scrollOffset;
  const maxIndex = leaderboardsAdminState.scrollOffset + visibleItems - 1;
  if (leaderboardsAdminState.selectedIndex < minIndex) {
    leaderboardsAdminState.scrollOffset = leaderboardsAdminState.selectedIndex;
  } else if (leaderboardsAdminState.selectedIndex > maxIndex) {
    leaderboardsAdminState.scrollOffset = leaderboardsAdminState.selectedIndex - visibleItems + 1;
  }
  clampLeaderboardsScroll();
}

export async function refreshLeaderboardsAdminBoards(tab: LeaderboardTab = leaderboardsAdminState.tab): Promise<void> {
  if (!_deps.getFirebaseReady()) {
    _deps.showUiToast('Firebase services are not ready yet.');
    leaderboardsAdminState.message = 'Firebase not ready.';
    return;
  }
  const token = Symbol('leaderboardsBoards');
  leaderboardsAdminBoardsToken = token;
  leaderboardsAdminState.loadingBoards = true;
  leaderboardsAdminState.tab = tab;
  const previousSelectedId = getSelectedLeaderboardBoard()?.id ?? null;
  try {
    const kind = leaderboardKindForTab(tab);
    const boards = await _deps.getFirebaseLeaderboardStore().listBoards(kind);
    if (leaderboardsAdminBoardsToken !== token) return;
    boards.sort((a, b) => (b.lastUpdated ?? 0) - (a.lastUpdated ?? 0));
    leaderboardsAdminState.boards = boards;
    let nextIndex = -1;
    if (previousSelectedId) {
      nextIndex = boards.findIndex(board => board.id === previousSelectedId);
    }
    if (nextIndex < 0 && boards.length > 0) {
      nextIndex = 0;
    }
    leaderboardsAdminState.selectedIndex = nextIndex;
    leaderboardsAdminState.scrollOffset = 0;
    clampLeaderboardsScroll();
    ensureLeaderboardSelectionVisible();
    const count = boards.length;
    leaderboardsAdminState.message = count > 0 ? `${count} leaderboard${count === 1 ? '' : 's'} loaded.` : 'No leaderboards found for this tab.';
  } catch (error) {
    if (leaderboardsAdminBoardsToken !== token) return;
    console.error('Failed to load leaderboards list', error);
    leaderboardsAdminState.message = 'Failed to load leaderboards.';
    _deps.showUiToast('Failed to load leaderboards.');
  } finally {
    if (leaderboardsAdminBoardsToken === token) {
      leaderboardsAdminState.loadingBoards = false;
    }
  }
}

async function refreshLeaderboardsAdminSettings(): Promise<void> {
  if (!_deps.getFirebaseReady()) return;
  const token = Symbol('leaderboardsSettings');
  leaderboardsAdminSettingsToken = token;
  leaderboardsAdminState.loadingSettings = true;
  try {
    const settings = await _deps.getFirebaseLeaderboardStore().getSettings();
    if (leaderboardsAdminSettingsToken !== token) return;
    leaderboardsSettingsDraft = { ...settings };
    leaderboardsAdminState.message = 'Leaderboard settings loaded.';
  } catch (error) {
    if (leaderboardsAdminSettingsToken !== token) return;
    console.error('Failed to load leaderboard settings', error);
    leaderboardsAdminState.message = 'Failed to load settings.';
    _deps.showUiToast('Failed to load leaderboard settings.');
  } finally {
    if (leaderboardsAdminSettingsToken === token) {
      leaderboardsAdminState.loadingSettings = false;
    }
  }
}

export function openLeaderboardsAdminPanel(): void {
  if (!_deps.getFirebaseReady()) {
    _deps.showUiToast('Firebase services are not ready yet.');
    return;
  }
  leaderboardsAdminState = {
    tab: 'levels',
    boards: [],
    selectedIndex: -1,
    scrollOffset: 0,
    loadingBoards: false,
    loadingSettings: false,
    savingSettings: false,
    message: 'Loading leaderboards…'
  };
  leaderboardsSettingsDraft = {
    resetsEnabled: true,
    retentionDays: 365,
    visibility: 'public',
    allowTies: false,
    maxEntriesPerBoard: 100,
    lastModified: 0
  };
  leaderboardsAdminHoverIndex = null;
  leaderboardsAdminHoverAction = null;
  _deps.setGameState('leaderboardsAdmin');
  refreshLeaderboardsAdminSettings();
  refreshLeaderboardsAdminBoards('levels');
}

export async function saveLeaderboardsSettings(): Promise<void> {
  if (!_deps.getFirebaseReady()) return;
  leaderboardsAdminState.savingSettings = true;
  leaderboardsAdminState.message = 'Saving settings…';
  try {
    await _deps.getFirebaseLeaderboardStore().saveSettings({ ...leaderboardsSettingsDraft });
    leaderboardsAdminState.message = 'Settings saved.';
    _deps.showUiToast('Leaderboard settings saved.');
    await refreshLeaderboardsAdminSettings();
  } catch (error) {
    console.error('Failed to save leaderboard settings', error);
    leaderboardsAdminState.message = 'Failed to save settings.';
    _deps.showUiToast('Failed to save leaderboard settings.');
  } finally {
    leaderboardsAdminState.savingSettings = false;
  }
}

export async function reloadLeaderboardsSettings(): Promise<void> {
  if (!_deps.getFirebaseReady()) return;
  leaderboardsAdminState.message = 'Reloading settings…';
  await refreshLeaderboardsAdminSettings();
}

export async function resetLeaderboardBoard(board: LeaderboardBoard): Promise<void> {
  if (!_deps.getFirebaseReady()) return;
  const confirmed = await _deps.showUiConfirm(`Reset all entries for "${board.id}"? This cannot be undone.`, 'Reset Leaderboard');
  if (!confirmed) return;
  leaderboardsAdminState.message = `Resetting leaderboard ${board.id}…`;
  try {
    await _deps.getFirebaseLeaderboardStore().resetBoard(board.kind, board.id);
    _deps.showUiToast(`Reset leaderboard ${board.id}`);
  } catch (error) {
    console.error('Failed to reset leaderboard', error);
    leaderboardsAdminState.message = 'Failed to reset leaderboard.';
    _deps.showUiToast('Failed to reset leaderboard.');
    return;
  }
  await refreshLeaderboardsAdminBoards();
}

export async function pruneLeaderboardBoard(board: LeaderboardBoard): Promise<void> {
  if (!_deps.getFirebaseReady()) return;
  leaderboardsAdminState.message = `Pruning leaderboard ${board.id}…`;
  try {
    await _deps.getFirebaseLeaderboardStore().pruneBoardBySettings(board.kind, board.id);
    _deps.showUiToast(`Pruned leaderboard ${board.id} to top ${leaderboardsSettingsDraft.maxEntriesPerBoard}.`);
  } catch (error) {
    console.error('Failed to prune leaderboard', error);
    leaderboardsAdminState.message = 'Failed to prune leaderboard.';
    _deps.showUiToast('Failed to prune leaderboard.');
    return;
  }
  await refreshLeaderboardsAdminBoards();
}

export async function applyRetentionToLeaderboard(board: LeaderboardBoard): Promise<void> {
  if (!_deps.getFirebaseReady()) return;
  leaderboardsAdminState.message = `Applying retention policy to ${board.id}…`;
  try {
    const removed = await _deps.getFirebaseLeaderboardStore().applyRetentionPolicy(board.kind, board.id);
    if (removed > 0) {
      _deps.showUiToast(`Removed ${removed} expired entr${removed === 1 ? 'y' : 'ies'} from ${board.id}.`);
    } else {
      _deps.showUiToast('No expired entries to remove.');
    }
  } catch (error) {
    console.error('Failed to apply retention policy', error);
    leaderboardsAdminState.message = 'Failed to apply retention policy.';
    _deps.showUiToast('Failed to apply retention policy.');
    return;
  }
  await refreshLeaderboardsAdminBoards();
}
