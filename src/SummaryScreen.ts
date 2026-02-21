// SummaryScreen.ts — Summary screen state, rendering, and actions
// Extracted from main.ts as part of monolith reduction (M5).

export type SummaryMode = 'course' | 'level';
export type SummaryHotspot = { action: 'restart' | 'mainMenu' | 'backToUserLevels' | 'backToCourseSelect'; x: number; y: number; w: number; h: number };

let summaryMode: SummaryMode = 'course';
let summaryOrigin: 'courseSelect' | 'userLevels' | null = null;
let summaryHotspots: SummaryHotspot[] = [];
let summaryFocusIndex = 0;
let summaryScrollOffset = 0;
const SUMMARY_ROW_HEIGHT = 22;
const SUMMARY_ROWS_PADDING_TOP = 12;
const SUMMARY_TOTAL_BLOCK_HEIGHT = 60;

// --- Dependencies injected via init ---
interface SummaryScreenDeps {
  getWIDTH: () => number;
  getHEIGHT: () => number;
  getUserProfile: () => { name?: string } | null;
  drawLeaderboardPanel: (ctx: CanvasRenderingContext2D, opts: {
    x: number; y: number; width: number; title: string;
    rows: any[]; loading: boolean; emptyMessage: string; maxRows: number;
  }) => void;
  getCourseInfo: () => { title?: string; par?: number; index: number; total: number };
  getCourseScores: () => (number | undefined)[];
  getCoursePars: () => (number | undefined)[];
  getCourseTimes: () => (number | null)[];
  getCurrentLevelIndex: () => number;
  getStrokes: () => number;
  getLevelPaths: () => string[];
  getActiveCourseId: () => string | null;
  getCourseLeaderboard: () => { courseId: string | null; rows: any[]; loading: boolean };
  getLevelLeaderboard: () => { boardId: string | null; rows: any[]; loading: boolean };
  getLevelBoardIds: () => (string | null)[];
  getSingleLevelMode: () => boolean;
  getCurrentLevelPath: () => string;
  // Setters for restartFromSummary / goToMainMenuFromSummary / handleSummaryAction
  setGameState: (s: string) => void;
  setPaused: (v: boolean) => void;
  setIsAiming: (v: boolean) => void;
  setBallVelocity: (vx: number, vy: number) => void;
  setBallMoving: (v: boolean) => void;
  setTransitioning: (v: boolean) => void;
  setCourseStartMs: (v: number | null) => void;
  setFreshStart: (v: boolean) => void;
  resetCourseArrays: () => void;
  setCurrentLevelIndex: (v: number) => void;
  preloadLevelByIndex: (index: number) => void;
  loadLevelByIndex: (index: number) => Promise<void>;
  loadLevel: (path: string) => Promise<void>;
  setHoleRecorded: (v: boolean) => void;
  clearSummaryTimer: () => void;
  setSingleLevelMode: (v: boolean) => void;
}

let _deps: SummaryScreenDeps;

/** Wire up runtime dependencies. Must be called once at startup. */
export function initSummaryScreen(deps: SummaryScreenDeps): void {
  _deps = deps;
}
// --- Accessors for mutable state ---

export function getSummaryMode(): SummaryMode {
  return summaryMode;
}

export function setSummaryMode(mode: SummaryMode): void {
  summaryMode = mode;
}

export function getSummaryOrigin(): 'courseSelect' | 'userLevels' | null {
  return summaryOrigin;
}

export function setSummaryOrigin(origin: 'courseSelect' | 'userLevels' | null): void {
  summaryOrigin = origin;
}

export function getSummaryHotspots(): SummaryHotspot[] {
  return summaryHotspots;
}

export function getSummaryFocusIndex(): number {
  return summaryFocusIndex;
}

export function setSummaryFocusIndex(index: number): void {
  summaryFocusIndex = index;
}

export function getSummaryScrollOffset(): number {
  return summaryScrollOffset;
}

export function setSummaryScrollOffset(offset: number): void {
  summaryScrollOffset = offset;
}

export function getSummaryRowHeight(): number {
  return SUMMARY_ROW_HEIGHT;
}

// --- Functions ---

export function resetSummaryHotspots(): void {
  summaryHotspots = [];
  summaryFocusIndex = 0;
  summaryScrollOffset = 0;
}
export function getSummaryLayout(): {
  panelX: number;
  panelY: number;
  panelW: number;
  panelH: number;
  contentX: number;
  contentY: number;
  contentW: number;
  contentH: number;
} {
  const WIDTH = _deps.getWIDTH();
  const HEIGHT = _deps.getHEIGHT();
  const panelW = Math.min(780, WIDTH - 80);
  const panelH = Math.min(540, HEIGHT - 120);
  const panelX = Math.floor((WIDTH - panelW) / 2);
  const panelY = Math.floor((HEIGHT - panelH) / 2);
  const contentX = panelX + 24;
  const contentY = panelY + 130;
  const contentW = Math.floor(panelW * 0.55);
  const contentH = panelH - 220;
  return { panelX, panelY, panelW, panelH, contentX, contentY, contentW, contentH };
}

export function getCourseSummaryScrollMetrics(contentHeight: number): { viewportHeight: number; maxScroll: number } {
  const viewportHeight = Math.max(0, contentHeight - SUMMARY_TOTAL_BLOCK_HEIGHT - SUMMARY_ROWS_PADDING_TOP);
  const totalRowHeight = _deps.getLevelPaths().length * SUMMARY_ROW_HEIGHT;
  const maxScroll = Math.max(0, totalRowHeight - viewportHeight);
  return { viewportHeight, maxScroll };
}
export function renderSummaryScreen(ctx: CanvasRenderingContext2D): void {
  const WIDTH = _deps.getWIDTH();
  const HEIGHT = _deps.getHEIGHT();
  const courseInfo = _deps.getCourseInfo();
  const courseScores = _deps.getCourseScores();
  const coursePars = _deps.getCoursePars();
  const courseTimes = _deps.getCourseTimes();
  const currentLevelIndex = _deps.getCurrentLevelIndex();
  const strokes = _deps.getStrokes();
  const levelPaths = _deps.getLevelPaths();

  ctx.fillStyle = 'rgba(8, 12, 18, 0.88)';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const layout = getSummaryLayout();
  let { panelX, panelY, panelW, panelH, contentX, contentY, contentW, contentH } = layout;

  ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
  ctx.fillRect(panelX, panelY, panelW, panelH);
  ctx.strokeStyle = '#cfd2cf';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(panelX + 0.5, panelY + 0.5, panelW - 1, panelH - 1);

  const title = summaryMode === 'course' ? 'Course Summary' : 'Level Summary';
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = '24px system-ui, sans-serif';
  ctx.fillText(title, panelX + panelW / 2, panelY + 18);

  const profile = _deps.getUserProfile();
  const username = (profile?.name || 'Player').trim() || 'Player';
  ctx.textAlign = 'left';
  ctx.font = '16px system-ui, sans-serif';
  ctx.fillStyle = '#cfd2cf';
  let metaY = panelY + 62;
  let metaBottom = metaY;
  const metaX = panelX + 28;
  ctx.fillText(`Player: ${username}`, metaX, metaY);
  metaY += 20;
  if (summaryMode === 'course') {
    const elapsed = courseTimes.reduce<number>((sum, t) => sum + (typeof t === 'number' ? t : 0), 0);
    const durationText = elapsed > 0 ? `${Math.floor(elapsed / 60000)}m ${(Math.floor(elapsed / 1000) % 60).toString().padStart(2, '0')}s` : '—';
    const courseTitle = courseInfo.title || 'Untitled Course';
    const truncatedCourse = courseTitle.length > 45 ? courseTitle.slice(0, 44) + '…' : courseTitle;
    ctx.fillText(`Course: ${truncatedCourse}`, metaX, metaY);
    metaY += 20;
    ctx.fillText(`Total Time: ${durationText}`, metaX, metaY);
    metaY += 20;
    metaBottom = metaY;
  } else {
    const levelTitle = courseInfo.title || 'User Level';
    const truncatedLevel = levelTitle.length > 45 ? levelTitle.slice(0, 44) + '…' : levelTitle;
    ctx.fillText(`Level: ${truncatedLevel}`, metaX, metaY);
    metaY += 20;
    const s = courseScores[currentLevelIndex] ?? strokes;
    ctx.fillText(`Strokes: ${s}`, metaX, metaY);
    metaY += 20;
    const parValue = coursePars[currentLevelIndex] ?? courseInfo.par;
    ctx.fillText(`Par: ${parValue ?? '—'}`, metaX, metaY);
    metaY += 20;
    metaBottom = metaY;
  }

  const desiredContentTop = metaBottom + 8;
  if (contentY < desiredContentTop) {
    const shift = desiredContentTop - contentY;
    contentY += shift;
    contentH = Math.max(0, contentH - shift);
  }

  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fillRect(contentX, contentY, contentW, contentH);
  ctx.strokeStyle = 'rgba(207, 210, 207, 0.35)';
  ctx.strokeRect(contentX + 0.5, contentY + 0.5, contentW - 1, contentH - 1);

  ctx.save();
  ctx.beginPath();
  ctx.rect(contentX, contentY, contentW, contentH);
  ctx.clip();
  if (summaryMode === 'course') {
    ctx.font = '16px system-ui, sans-serif';
    const { viewportHeight, maxScroll } = getCourseSummaryScrollMetrics(contentH);
    if (summaryScrollOffset > maxScroll) summaryScrollOffset = maxScroll;
    const rowsViewportTop = contentY + SUMMARY_ROWS_PADDING_TOP;
    const rowsViewportBottom = rowsViewportTop + viewportHeight;
    let rowY = rowsViewportTop - summaryScrollOffset;
    for (let i = 0; i < levelPaths.length; i++) {
      const s = courseScores[i] ?? 0;
      const p = coursePars[i] ?? 0;
      const d = s - p;
      const deltaText = d === 0 ? 'E' : (d > 0 ? `+${d}` : `${d}`);
      const color = d === 0 ? '#ffffff' : (d > 0 ? '#ff9a9a' : '#9aff9a');
      if (rowY <= rowsViewportBottom) {
        ctx.fillStyle = color;
        ctx.fillText(`Hole ${i + 1}`, contentX + 16, rowY);
        ctx.fillStyle = '#cfd2cf';
        ctx.fillText(`Par ${p}`, contentX + 110, rowY);
        ctx.fillText(`Strokes ${s}`, contentX + 194, rowY);
        ctx.fillStyle = color;
        ctx.fillText(deltaText, contentX + 320, rowY);
      }
      rowY += SUMMARY_ROW_HEIGHT;
      if (rowY > rowsViewportBottom + SUMMARY_ROW_HEIGHT) {
        break;
      }
    }

    const total = courseScores.reduce<number>((a, b) => a + (b ?? 0), 0);
    const parTotal = coursePars.reduce<number>((a, b) => a + (b ?? 0), 0);
    const totalDelta = total - parTotal;
    const totalDeltaText = totalDelta === 0 ? 'E' : (totalDelta > 0 ? `+${totalDelta}` : `${totalDelta}`);
    const totalColor = totalDelta === 0 ? '#ffffff' : (totalDelta > 0 ? '#ff9a9a' : '#9aff9a');
    ctx.fillStyle = totalColor;
    ctx.fillText(`Total: ${total} (Par ${parTotal}, ${totalDeltaText})`, contentX + 16, contentY + contentH - 40);
  } else {
    summaryScrollOffset = 0;
    ctx.font = '18px system-ui, sans-serif';
    const s = courseScores[currentLevelIndex] ?? strokes;
    const p = coursePars[currentLevelIndex] ?? courseInfo.par ?? 0;
    const d = s - p;
    const deltaText = d === 0 ? 'Even Par' : (d > 0 ? `${d} Over` : `${Math.abs(d)} Under`);
    const color = d === 0 ? '#ffffff' : (d > 0 ? '#ff9a9a' : '#9aff9a');
    ctx.fillStyle = color;
    ctx.fillText(`Final Score: ${s} (Par ${p})`, contentX + 16, contentY + 18);
    ctx.fillText(deltaText, contentX + 16, contentY + 48);
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillStyle = '#cfd2cf';
    ctx.fillText('Time tracking not yet available for single-level runs.', contentX + 16, contentY + 88);
  }

  ctx.restore();

  const leaderboardW = panelW - contentW - 48;
  const leaderboardX = contentX + contentW + 24;
  const leaderboardY = panelY + 130;
  const leaderboardTitle = summaryMode === 'course' ? 'Course Leaderboard' : 'Level Leaderboard';
  const activeCourseId = _deps.getActiveCourseId();
  const levelBoardIds = _deps.getLevelBoardIds();
  const boardId = summaryMode === 'course' ? activeCourseId : (levelBoardIds[currentLevelIndex] || null);
  const courseLeaderboard = _deps.getCourseLeaderboard();
  const levelLeaderboard = _deps.getLevelLeaderboard();
  const rows = summaryMode === 'course'
    ? (activeCourseId && courseLeaderboard.courseId === activeCourseId ? courseLeaderboard.rows : [])
    : (boardId && levelLeaderboard.boardId === boardId ? levelLeaderboard.rows : []);
  const loading = summaryMode === 'course'
    ? (activeCourseId ? (courseLeaderboard.courseId === activeCourseId ? courseLeaderboard.loading : false) : false)
    : (boardId ? (levelLeaderboard.boardId === boardId ? levelLeaderboard.loading : false) : false);

  _deps.drawLeaderboardPanel(ctx, {
    x: leaderboardX,
    y: leaderboardY,
    width: Math.max(280, leaderboardW),
    title: leaderboardTitle,
    rows,
    loading,
    emptyMessage: 'No entries yet',
    maxRows: 6
  });

  renderSummaryButtons(ctx, panelX, panelY, panelW, panelH);
}

function renderSummaryButtons(ctx: CanvasRenderingContext2D, panelX: number, panelY: number, panelW: number, panelH: number): void {
  const buttonY = panelY + panelH - 68;
  const buttons: Array<{ label: string; action: SummaryHotspot['action']; primary?: boolean }> = [];

  buttons.push({ label: 'Restart', action: 'restart', primary: true });
  if (summaryOrigin === 'userLevels') {
    buttons.push({ label: 'User Levels', action: 'backToUserLevels' });
  } else if (summaryOrigin === 'courseSelect' && summaryMode === 'course') {
    buttons.push({ label: 'Course Select', action: 'backToCourseSelect' });
  }
  buttons.push({ label: 'Main Menu', action: 'mainMenu' });

  const buttonGap = 16;
  const buttonWidth = 150;
  const totalWidth = buttons.length * buttonWidth + (buttons.length - 1) * buttonGap;
  let x = Math.floor(panelX + (panelW - totalWidth) / 2);

  summaryHotspots = [];

  buttons.forEach((btn, index) => {
    const w = buttonWidth;
    const h = 40;
    const focused = summaryFocusIndex === index;
    ctx.fillStyle = btn.primary ? 'rgba(120, 190, 255, 0.25)' : 'rgba(255,255,255,0.08)';
    if (focused) ctx.fillStyle = 'rgba(120, 190, 255, 0.35)';
    ctx.fillRect(x, buttonY, w, h);
    ctx.strokeStyle = btn.primary ? '#7abfff' : '#cfd2cf';
    ctx.lineWidth = focused ? 2 : 1.5;
    ctx.strokeRect(x + 0.5, buttonY + 0.5, w - 1, h - 1);
    ctx.fillStyle = '#ffffff';
    ctx.font = '16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(btn.label, x + w / 2, buttonY + h / 2 + 0.5);
    summaryHotspots.push({ action: btn.action, x, y: buttonY, w, h });
    x += w + buttonGap;
  });

  if (summaryHotspots.length > 0) {
    summaryFocusIndex = Math.max(0, Math.min(summaryFocusIndex, summaryHotspots.length - 1));
  }
}

export function handleSummaryAction(action: SummaryHotspot['action']): void {
  switch (action) {
    case 'restart':
      restartFromSummary();
      break;
    case 'mainMenu':
      goToMainMenuFromSummary();
      break;
    case 'backToUserLevels':
      _deps.clearSummaryTimer();
      _deps.setPaused(false);
      _deps.setIsAiming(false);
      summaryOrigin = null;
      _deps.setGameState('userLevels');
      resetSummaryHotspots();
      break;
    case 'backToCourseSelect':
      _deps.clearSummaryTimer();
      _deps.setPaused(false);
      _deps.setIsAiming(false);
      summaryOrigin = null;
      _deps.setGameState('course');
      resetSummaryHotspots();
      break;
    default: {
      const _exhaustive: never = action;
      throw new Error(`Unhandled case: ${String(_exhaustive)}`);
    }
  }
}

export function restartFromSummary(): void {
  _deps.setPaused(false);
  _deps.setIsAiming(false);
  _deps.clearSummaryTimer();
  _deps.setTransitioning(false);
  _deps.setCourseStartMs(null);
  _deps.setFreshStart(true);
  _deps.resetCourseArrays();
  if (!_deps.getSingleLevelMode()) {
    _deps.setCurrentLevelIndex(0);
    _deps.preloadLevelByIndex(1);
    _deps.loadLevelByIndex(0).catch(console.error);
  } else {
    const path = _deps.getCurrentLevelPath();
    if (path) {
      _deps.loadLevel(path).catch(console.error);
    }
  }
  _deps.setGameState('play');
  resetSummaryHotspots();
}

export function goToMainMenuFromSummary(): void {
  _deps.setPaused(false);
  _deps.setIsAiming(false);
  _deps.setBallVelocity(0, 0);
  _deps.setBallMoving(false);
  _deps.clearSummaryTimer();
  _deps.setTransitioning(false);
  _deps.setHoleRecorded(true);
  _deps.setSingleLevelMode(false);
  summaryOrigin = null;
  _deps.setGameState('menu');
  resetSummaryHotspots();
}

