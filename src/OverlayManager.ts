// OverlayManager.ts — Extracted from main.ts (M1 Stage 1)
// Manages overlay UI state, show* functions, input handlers, and global overlay rendering.

import { computePolysFromThresholds, buildDefaultThresholds, importLevelFromAnnotations, AnnotationData, AnnotationOptions, findAnnotationAtPoint } from './editor/importScreenshot';
import { truncateText } from './canvasUtils.js';
import type { Level } from './types.js';
import type { UserProfile } from './UserIdentity.js';

// Dependencies injected from main.ts via initOverlayManager()
interface OverlayManagerDeps {
  getWIDTH: () => number;
  getHEIGHT: () => number;
  getCtx: () => CanvasRenderingContext2D;
  worldFromEvent: (e: MouseEvent) => { x: number; y: number };
  getCanvas: () => HTMLCanvasElement;
  loadLevelFromData: (data: any) => Promise<void>;
  // Render deps for renderGlobalOverlays
  getIsDevBuild: () => boolean;
  getGameState: () => string;
  getUserProfile: () => UserProfile | null;
  generateLevelThumbnail: (data: any) => string;
  loadLevelThumbCache: Map<string, string>;
  loadLevelImageCache: Map<string, HTMLImageElement>;
}

let _deps: OverlayManagerDeps;

/** Inject runtime dependencies and register event listeners. Call once at startup. */
export function initOverlayManager(d: OverlayManagerDeps): void {
  _deps = d;
  // Register capture-phase event listeners for overlay input interception
  const canvas = _deps.getCanvas();
  window.addEventListener('keyup', swallowOverlayKey, true);
  window.addEventListener('keypress', swallowOverlayKey, true);
  document.addEventListener('keypress', swallowOverlayKey, true);
  try { canvas.addEventListener('keypress', swallowOverlayKey, true); } catch {}
  canvas.addEventListener('mousedown', handleOverlayMouseDown, { capture: true });
  canvas.addEventListener('mousemove', handleOverlayMouseMove, { capture: true });
  canvas.addEventListener('mouseup', handleOverlayMouseUp, { capture: true });
}

// --- Types ---
export type UiOverlayKind = 'none' | 'toast' | 'confirm' | 'prompt' | 'list' | 'dndList' | 'courseEditor' | 'courseCreator' | 'metadata' | 'loadLevels' | 'importReview' | 'annotateScreenshot';
export type UiToast = { id: number; message: string; expiresAt: number };
export type UiListItem = { id?: string; label: string; value?: any; disabled?: boolean };
export type UiOverlayState = {
  kind: UiOverlayKind;
  title?: string;
  message?: string;
  // Shared positioning and dragging
  posX?: number;
  posY?: number;
  // Drag state (internal)
  dragActive?: boolean;
  dragOffsetX?: number;
  dragOffsetY?: number;
  // Prompt
  inputText?: string;
  inputPlaceholder?: string;
  // List
  listItems?: UiListItem[];
  listIndex?: number;
  // DnD List (internal)
  dndDragIndex?: number;
  dndTargetIndex?: number;
  dndPointerY?: number;
  dndScroll?: number;
  // Course Editor
  courseData?: {
    id: string;
    title: string;
    levelIds: string[];
    levelTitles: string[];
  };
  courseEditingTitle?: boolean;
  courseNewTitle?: string;
  selectedLevelIndex?: number;
  scrollOffset?: number;
  dragState?: {
    dragIndex: number;
    startY: number;
    currentY: number;
    isDragging: boolean;
    targetIndex?: number;
  } | null;
  // Course Creator
  courseList?: Array<{ id: string; title: string; levelIds: string[]; levelTitles: string[] }>;
  selectedCourseIndex?: number;
  courseScrollOffset?: number;
  // Import Review overlay
  imageData?: ImageData;
  thresholds?: any;
  fairway?: { x: number; y: number; w: number; h: number };
  gridSize?: number;
  canvas?: { width: number; height: number };
  currentPolys?: { wallsPoly: Array<{ points: number[] }>; sandPoly: Array<{ points: number[] }>; waterPoly: Array<{ points: number[] }> };
  previewPolys?: { wallsPoly: Array<{ points: number[] }>; sandPoly: Array<{ points: number[] }>; waterPoly: Array<{ points: number[] }> };
  showWalls?: boolean;
  showSand?: boolean;
  showWater?: boolean;
  // Load Levels overlay state
  loadLevels?: Array<{ id: string; title: string; author: string; source: 'built-in' | 'cloud' | 'local'; data: any; lastModified?: number }>; 
  loadFilter?: 'all' | 'built-in' | 'user' | 'local' | 'cloud';
  loadSearch?: string;
  loadSearchFocus?: boolean;
  hoverFilter?: 'all' | 'built-in' | 'user' | 'local' | 'cloud' | null;
  hoverLevelIndex?: number | null;
  hoverBtn?: 'load' | 'play' | 'cancel' | null;
  hoverSearch?: boolean;
  // DnD overlay hovers
  hoverDnDIndex?: number | null;
  hoverDnDBtn?: 'save' | 'cancel' | null;
  // Resolution
  resolve?: (value: any) => void;
  reject?: (reason?: any) => void;
  cancelable?: boolean;
  // Metadata form fields
  metaTitle?: string;
  metaAuthor?: string;
  metaPar?: string; // keep as string while editing
  metaDescription?: string;
  metaTags?: string; // comma-separated while editing
  metaFocus?: 'title' | 'author' | 'par' | 'description' | 'tags' | 'none';
  // Annotation overlay
  annotationImage?: HTMLImageElement;
  annotationCanvas?: HTMLCanvasElement;
  annotationData?: AnnotationData;
  currentTool?: 'select' | 'walls' | 'water' | 'sand' | 'hills' | 'posts' | 'fairway' | 'tee' | 'cup';
  isDrawing?: boolean;
  currentPath?: Array<{ x: number; y: number }>;
  selectedItem?: { type: string; index: number } | null;
  selectedPoint?: { itemType: string; itemIndex: number; pointIndex: number } | null;
  // Annotation canvas rendering cache (populated during draw, consumed by mouse handler)
  canvasInfo?: { x: number; y: number; w: number; h: number; scale: number };
  // Import Review rendering cache (populated during draw)
  imageCanvas?: HTMLCanvasElement;
  // Import Review: timestamp of last threshold recompute
  lastRecomputeAt?: number;
  // Prompt overlay custom label
  okLabel?: string;
  // Annotation undo history
  undoStack?: AnnotationData[];
};

// --- State ---
let uiOverlay: UiOverlayState = { kind: 'none' };
let uiToasts: UiToast[] = [];
let toastCounter = 0;

// --- State accessors (for main.ts renderGlobalOverlays and other consumers) ---
export function getUiOverlay(): UiOverlayState { return uiOverlay; }
export function setUiOverlay(state: UiOverlayState): void { uiOverlay = state; }
export function getUiToasts(): UiToast[] { return uiToasts; }
export function setUiToasts(toasts: UiToast[]): void { uiToasts = toasts; }
export function getOverlayHotspots(): OverlayHotspot[] { return overlayHotspots; }
export function setOverlayHotspots(hs: OverlayHotspot[]): void { overlayHotspots = hs; }
export function getCourseSelectHotspots(): CourseSelectHotspot[] { return courseSelectHotspots; }
export function setCourseSelectHotspots(hs: CourseSelectHotspot[]): void { courseSelectHotspots = hs; }

// --- Core overlay functions ---
export function isOverlayActive(): boolean { return uiOverlay.kind !== 'none'; }

export function showUiToast(message: string, durationMs = 2200): void {
  const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
  uiToasts.push({ id: ++toastCounter, message, expiresAt: now + durationMs });
}

export function showUiConfirm(message: string, title = 'Confirm'): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    uiOverlay = { kind: 'confirm', title, message, resolve, cancelable: true };
  });
}

// --- Annotation & Import Review overlays ---
// Annotation overlay: allows manual tracing of level elements
export async function showAnnotateScreenshot(file: File, opts: AnnotationOptions): Promise<Level | null> {
  return new Promise(async (resolve) => {
    try {
      // Load and prepare image
      const img = new Image();
      const url = URL.createObjectURL(file);
      
      img.onload = () => {
        URL.revokeObjectURL(url);
        
        // Create annotation canvas
        const canvas = document.createElement('canvas');
        const maxSize = Math.min(window.innerWidth * 0.8, window.innerHeight * 0.8);
        const scale = Math.min(maxSize / img.width, maxSize / img.height);
        
        canvas.width = img.width * scale;
        canvas.height = img.height * scale;
        
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        
        // Initialize annotation state
        const annotationData: AnnotationData = {
          walls: [],
          water: [],
          sand: [],
          hills: [],
          posts: [],
          fairway: undefined,
          tee: undefined,
          cup: undefined
        };
        
        uiOverlay = {
          kind: 'annotateScreenshot',
          title: 'Annotate Screenshot',
          annotationImage: img,
          annotationCanvas: canvas,
          annotationData,
          currentTool: 'walls',
          isDrawing: false,
          currentPath: [],
          undoStack: [],
          resolve: (result) => {
            if (result) {
              // Convert annotations to level using new import function
              try {
                const normOpts: AnnotationOptions = {
                  ...opts,
                  sourceWidth: canvas.width,
                  sourceHeight: canvas.height
                };
                const level = importLevelFromAnnotations(result, normOpts);
                resolve(level);
              } catch (err) {
                console.error('Failed to import from annotations:', err);
                resolve(null);
              }
            } else {
              resolve(null);
            }
          }
        };
      };
      
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      
      img.src = url;
    } catch (e) {
      console.error('Failed to show annotation overlay:', e);
      resolve(null);
    }
  });
}

// Import Review overlay: allows reviewing detected polys and optionally clearing categories.
export async function showUiImportReview(init: {
  imageData: ImageData;
  thresholds: any;
  fairway: { x: number; y: number; w: number; h: number };
  gridSize: number;
  canvas: { width: number; height: number };
  currentPolys: { wallsPoly: Array<{ points: number[] }>; sandPoly: Array<{ points: number[] }>; waterPoly: Array<{ points: number[] }> };
}): Promise<{ thresholds: any; polys: { wallsPoly: Array<{ points: number[] }>; sandPoly: Array<{ points: number[] }>; waterPoly: Array<{ points: number[] }> } } | null> {
  return new Promise(async (resolve) => {
    // Seed overlay state and eagerly compute an initial preview so Accept works even if user never hits Recompute
    const state: any = {
      kind: 'importReview',
      title: 'Import Review',
      ...init,
      clearWalls: false,
      clearSand: false,
      clearWater: false,
      loosenClicks: 0,
      resolve
    };
    try {
      if (!state.previewPolys && state.imageData && state.thresholds && state.fairway) {
        state.previewPolys = await computePolysFromThresholds(
          state.imageData,
          state.fairway,
          state.thresholds,
          Math.max(2, state.gridSize || 20),
          (state.canvas?.width) || state.imageData.width,
          (state.canvas?.height) || state.imageData.height
        );
      }
    } catch {}
    uiOverlay = state as UiOverlayState;
  });
}

// --- Show overlay functions ---
export function showUiPrompt(message: string, def = '', title = 'Input'): Promise<string | null> {
  return new Promise<string | null>((resolve) => {
    uiOverlay = { kind: 'prompt', title, message, inputText: def, cancelable: true, resolve };
  });
}

// Metadata form overlay
export function showUiMetadataForm(init: { title: string; author: string; par: string; description?: string; tags?: string }, dialogTitle = 'Metadata') {
  return new Promise<{ title: string; author: string; par: string; description: string; tags: string } | null>((resolve) => {
    uiOverlay = {
      kind: 'metadata',
      title: dialogTitle,
      metaTitle: init.title ?? '',
      metaAuthor: init.author ?? '',
      metaPar: init.par ?? '3',
      metaDescription: init.description ?? '',
      metaTags: init.tags ?? '',
      metaFocus: 'title',
      cancelable: true,
      resolve
    } as any;
  });
}

export function showUiList(title: string, items: UiListItem[], startIndex = 0): Promise<UiListItem | null> {
  return new Promise<UiListItem | null>((resolve) => {
    const idx = Math.max(0, Math.min(items.length - 1, startIndex));
    uiOverlay = { kind: 'list', title, listItems: items, listIndex: idx, cancelable: true, resolve };
  });
}

// Draggable, scrollable list with explicit Save/Cancel used by Course Creator
export function showUiDnDList(title: string, items: UiListItem[]): Promise<UiListItem[] | null> {
  return new Promise<UiListItem[] | null>((resolve) => {
    // Clone items to avoid mutating caller's array until Save
    const cloned = items.map(it => ({ ...it }));
    uiOverlay = { kind: 'dndList', title, listItems: cloned, dndScroll: 0, listIndex: 0, cancelable: true, resolve };
  });
}

export function showUiCourseEditor(courseData: { id: string; title: string; levelIds: string[]; levelTitles: string[] }): Promise<{ action: string; courseData?: any } | null> {
  return new Promise<{ action: string; courseData?: any } | null>((resolve) => {
    uiOverlay = {
      kind: 'courseEditor',
      title: `Edit Course: ${courseData.title}`,
      courseData: { ...courseData },
      courseEditingTitle: false,
      courseNewTitle: courseData.title,
      selectedLevelIndex: -1,
      scrollOffset: 0,
      dragState: null,
      cancelable: true,
      resolve
    };
  });
}

export function showUiCourseCreator(courseList: Array<{ id: string; title: string; levelIds: string[]; levelTitles: string[] }>): Promise<{ action: string; courseData?: any } | null> {
  return new Promise<{ action: string; courseData?: any } | null>((resolve) => {
    uiOverlay = {
      kind: 'courseCreator',
      title: 'Course Creator',
      courseList: [...courseList],
      selectedCourseIndex: -1,
      courseScrollOffset: 0,
      cancelable: true,
      resolve
    };
  });
}

// --- Overlay input handling ---
export function handleOverlayKey(e: KeyboardEvent): void {
  if (!isOverlayActive()) return;
  try { e.preventDefault(); } catch {}
  try { e.stopPropagation(); } catch {}
  try { e.stopImmediatePropagation(); } catch {}
  const k = uiOverlay.kind;
  if (k === 'confirm') {
    if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') { uiOverlay.resolve?.(true); uiOverlay = { kind: 'none' }; return; }
    if (e.code === 'Escape') { uiOverlay.resolve?.(false); uiOverlay = { kind: 'none' }; return; }
  } else if (k === 'prompt') {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { uiOverlay.resolve?.(uiOverlay.inputText ?? ''); uiOverlay = { kind: 'none' }; return; }
    if (e.code === 'Escape') { uiOverlay.resolve?.(null); uiOverlay = { kind: 'none' }; return; }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      uiOverlay.inputText = (uiOverlay.inputText ?? '') + e.key;
      return;
    }
    if (e.code === 'Backspace') {
      const t = (uiOverlay.inputText ?? '');
      uiOverlay.inputText = t.slice(0, Math.max(0, t.length - 1));
      return;
    }
  } else if (k === 'annotateScreenshot') {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      // Complete current polygon
      if (uiOverlay.isDrawing && uiOverlay.currentPath && uiOverlay.currentPath.length >= 3) {
        const tool = uiOverlay.currentTool || 'walls';
        const data = uiOverlay.annotationData;
        if (data) {
          const polygon = { points: [...uiOverlay.currentPath] };
          
          if (tool === 'walls') {
            data.walls.push(polygon);
          } else if (tool === 'water') {
            data.water.push(polygon);
          } else if (tool === 'sand') {
            data.sand.push(polygon);
          } else if (tool === 'hills') {
            data.hills.push({ ...polygon, direction: 0 });
          } else if (tool === 'fairway') {
            data.fairway = polygon;
          }
        }
        
        // Reset drawing state
        uiOverlay.isDrawing = false;
        uiOverlay.currentPath = [];
      }
      return;
    }
    if (e.code === 'Escape') {
      if (uiOverlay.isDrawing) {
        // Cancel current polygon
        uiOverlay.isDrawing = false;
        uiOverlay.currentPath = [];
      } else if (uiOverlay.selectedItem) {
        // Clear selection
        uiOverlay.selectedItem = null;
      } else {
        // Cancel entire annotation
        uiOverlay.resolve?.(null);
        uiOverlay = { kind: 'none' };
      }
      return;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') {
      // Delete selected item
      const selected = uiOverlay.selectedItem;
      const data = uiOverlay.annotationData;
      if (selected && data) {
        if (selected.type === 'posts') {
          data.posts.splice(selected.index, 1);
        } else if (selected.type === 'tee') {
          data.tee = undefined;
        } else if (selected.type === 'cup') {
          data.cup = undefined;
        } else if (selected.type === 'fairway') {
          data.fairway = undefined;
        } else if (selected.type === 'walls') {
          data.walls.splice(selected.index, 1);
        } else if (selected.type === 'water') {
          data.water.splice(selected.index, 1);
        } else if (selected.type === 'sand') {
          data.sand.splice(selected.index, 1);
        } else if (selected.type === 'hills') {
          data.hills.splice(selected.index, 1);
        }
        uiOverlay.selectedItem = null; // Clear selection after deletion
      }
      return;
    }
  } else if (k === 'list') {
    const items = uiOverlay.listItems ?? [];
    if (e.code === 'ArrowDown') { uiOverlay.listIndex = Math.min(items.length - 1, (uiOverlay.listIndex ?? 0) + 1); return; }
    if (e.code === 'ArrowUp') { uiOverlay.listIndex = Math.max(0, (uiOverlay.listIndex ?? 0) - 1); return; }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      const idx = uiOverlay.listIndex ?? 0;
      uiOverlay.resolve?.(items[idx] ?? null); uiOverlay = { kind: 'none' }; return;
    }
    if (e.code === 'Escape') { uiOverlay.resolve?.(null); uiOverlay = { kind: 'none' }; return; }
  } else if (k === 'metadata') {
    if (e.code === 'Escape') { uiOverlay.resolve?.(null); uiOverlay = { kind: 'none' }; return; }
    if (e.code === 'Tab') {
      const order: Array<typeof uiOverlay.metaFocus> = ['title','author','par','description','tags'];
      const idx = order.indexOf(uiOverlay.metaFocus || 'title');
      const next = (idx + 1) % order.length;
      uiOverlay.metaFocus = order[next];
      return;
    }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      uiOverlay.resolve?.({
        title: uiOverlay.metaTitle || '',
        author: uiOverlay.metaAuthor || '',
        par: uiOverlay.metaPar || '3',
        description: uiOverlay.metaDescription || '',
        tags: uiOverlay.metaTags || ''
      });
      uiOverlay = { kind: 'none' };
      return;
    }
    // Text input into the focused field
    const key = e.key;
    if (key && key.length === 1 && !e.ctrlKey && !e.metaKey) {
      const f = uiOverlay.metaFocus || 'title';
      if (f === 'title') uiOverlay.metaTitle = (uiOverlay.metaTitle || '') + key;
      else if (f === 'author') uiOverlay.metaAuthor = (uiOverlay.metaAuthor || '') + key;
      else if (f === 'par') uiOverlay.metaPar = (uiOverlay.metaPar || '') + key;
      else if (f === 'description') uiOverlay.metaDescription = (uiOverlay.metaDescription || '') + key;
      else if (f === 'tags') uiOverlay.metaTags = (uiOverlay.metaTags || '') + key;
      return;
    }
    if (e.code === 'Backspace') {
      const f = uiOverlay.metaFocus || 'title';
      const rm1 = (s?: string) => (s ?? '').slice(0, Math.max(0, (s ?? '').length - 1));
      if (f === 'title') uiOverlay.metaTitle = rm1(uiOverlay.metaTitle);
      else if (f === 'author') uiOverlay.metaAuthor = rm1(uiOverlay.metaAuthor);
      else if (f === 'par') uiOverlay.metaPar = rm1(uiOverlay.metaPar);
      else if (f === 'description') uiOverlay.metaDescription = rm1(uiOverlay.metaDescription);
      else if (f === 'tags') uiOverlay.metaTags = rm1(uiOverlay.metaTags);
      return;
    }
  } else if (k === 'loadLevels') {
    // Keyboard handling for Load Levels overlay
    const items = uiOverlay.loadLevels ?? [];
    // Recompute filtered list to keep keyboard navigation consistent with UI
    const active = uiOverlay.loadFilter || 'all';
    const bySource = items.filter((it) => (active === 'all') ? true : it.source === active);
    const query = (uiOverlay.loadSearch || '').toLowerCase().trim();
    const filtered = query ? bySource.filter((it) => {
      const t = (it.title || '').toLowerCase();
      const a = (it.author || '').toLowerCase();
      return t.includes(query) || a.includes(query);
    }) : bySource;
    if (uiOverlay.loadSearchFocus) {
      if (e.code === 'Escape') { uiOverlay.loadSearchFocus = false; return; }
      if (e.code === 'Enter' || e.code === 'NumpadEnter') { /* keep focus but do not close */ return; }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) { uiOverlay.loadSearch = (uiOverlay.loadSearch || '') + e.key; return; }
      if (e.code === 'Backspace') { const t = uiOverlay.loadSearch || ''; uiOverlay.loadSearch = t.slice(0, Math.max(0, t.length - 1)); return; }
      return;
    }
    // Arrow navigation and quick load
    if (e.code === 'ArrowDown') { uiOverlay.selectedLevelIndex = Math.min(filtered.length - 1, (uiOverlay.selectedLevelIndex ?? 0) + 1); return; }
    if (e.code === 'ArrowUp') { uiOverlay.selectedLevelIndex = Math.max(0, (uiOverlay.selectedLevelIndex ?? 0) - 1); return; }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { const idx = Math.max(0, Math.min(filtered.length - 1, uiOverlay.selectedLevelIndex ?? 0)); uiOverlay.resolve?.(filtered[idx] ?? null); uiOverlay = { kind: 'none' }; return; }
    if (e.code === 'Escape') { uiOverlay.resolve?.(null); uiOverlay = { kind: 'none' }; return; }
  } else if (k === 'courseEditor') {
    if (uiOverlay.courseEditingTitle) {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        uiOverlay.courseEditingTitle = false;
        if (uiOverlay.courseData && uiOverlay.courseNewTitle) {
          uiOverlay.courseData.title = uiOverlay.courseNewTitle;
          uiOverlay.title = `Edit Course: ${uiOverlay.courseNewTitle}`;
        }
        return;
      }
      if (e.code === 'Escape') {
        uiOverlay.courseEditingTitle = false;
        uiOverlay.courseNewTitle = uiOverlay.courseData?.title || '';
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
        uiOverlay.courseNewTitle = (uiOverlay.courseNewTitle || '') + e.key;
        return;
      }
      if (e.code === 'Backspace') {
        const t = (uiOverlay.courseNewTitle || '');
        uiOverlay.courseNewTitle = t.slice(0, Math.max(0, t.length - 1));
        return;
      }
    } else {
      const levels = uiOverlay.courseData?.levelIds || [];
      if (e.code === 'ArrowDown') {
        const newIndex = Math.min(levels.length - 1, (uiOverlay.selectedLevelIndex ?? -1) + 1);
        uiOverlay.selectedLevelIndex = newIndex;
        // Auto-scroll to keep selection visible
        const rowHeight = 40;
        const maxVisibleRows = Math.floor((Math.min(600, _deps.getHEIGHT() - 120) - 200) / rowHeight);
        const scrollOffset = uiOverlay.scrollOffset ?? 0;
        if (newIndex >= scrollOffset + maxVisibleRows) {
          uiOverlay.scrollOffset = newIndex - maxVisibleRows + 1;
        }
        return;
      }
      if (e.code === 'ArrowUp') {
        const newIndex = Math.max(-1, (uiOverlay.selectedLevelIndex ?? -1) - 1);
        uiOverlay.selectedLevelIndex = newIndex;
        // Auto-scroll to keep selection visible
        const scrollOffset = uiOverlay.scrollOffset ?? 0;
        if (newIndex >= 0 && newIndex < scrollOffset) {
          uiOverlay.scrollOffset = newIndex;
        }
        return;
      }
      if (e.code === 'Escape') {
        uiOverlay.resolve?.(null);
        uiOverlay = { kind: 'none' };
        return;
      }
    }
  } else if (k === 'courseCreator') {
    const courses = uiOverlay.courseList || [];
    if (e.code === 'ArrowDown') {
      const newIndex = Math.min(courses.length, (uiOverlay.selectedCourseIndex ?? -1) + 1); // Allow selecting "New Course"
      uiOverlay.selectedCourseIndex = newIndex;
      // Auto-scroll to keep selection visible
      const rowHeight = 40;
      const maxVisibleRows = Math.floor((Math.min(600, _deps.getHEIGHT() - 120) - 200) / rowHeight);
      const scrollOffset = uiOverlay.courseScrollOffset ?? 0;
      if (newIndex >= scrollOffset + maxVisibleRows) {
        uiOverlay.courseScrollOffset = newIndex - maxVisibleRows + 1;
      }
      return;
    }
    if (e.code === 'ArrowUp') {
      const newIndex = Math.max(-1, (uiOverlay.selectedCourseIndex ?? -1) - 1);
      uiOverlay.selectedCourseIndex = newIndex;
      // Auto-scroll to keep selection visible
      const scrollOffset = uiOverlay.courseScrollOffset ?? 0;
      if (newIndex >= 0 && newIndex < scrollOffset) {
        uiOverlay.courseScrollOffset = newIndex;
      }
      return;
    }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      const idx = uiOverlay.selectedCourseIndex ?? -1;
      if (idx === courses.length) {
        // "New Course" selected
        uiOverlay.resolve?.({ action: 'newCourse' });
        uiOverlay = { kind: 'none' };
      } else if (idx >= 0 && idx < courses.length) {
        // Existing course selected
        uiOverlay.resolve?.({ action: 'editCourse', courseData: courses[idx] });
        uiOverlay = { kind: 'none' };
      }
      return;
    }
    if (e.code === 'Escape') {
      uiOverlay.resolve?.(null);
      uiOverlay = { kind: 'none' };
      return;
    }
  } else if (k === 'dndList') {
    const items = uiOverlay.listItems ?? [];
    if (e.code === 'ArrowDown') { uiOverlay.listIndex = Math.min(items.length - 1, (uiOverlay.listIndex ?? 0) + 1); return; }
    if (e.code === 'ArrowUp') { uiOverlay.listIndex = Math.max(0, (uiOverlay.listIndex ?? 0) - 1); return; }
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      // Save
      uiOverlay.resolve?.(items);
      uiOverlay = { kind: 'none' };
      return;
    }
    if (e.code === 'Escape') { uiOverlay.resolve?.(null); uiOverlay = { kind: 'none' }; return; }
  }
}
// handleOverlayKey is called via handleGlobalKeyDown (registered once at bottom of main.ts)

// Swallow keyup/keypress when an overlay is active so other global handlers don't fire
export function swallowOverlayKey(e: KeyboardEvent): void {
  if (!isOverlayActive()) return;
  try { e.preventDefault(); } catch {}
  try { e.stopPropagation(); } catch {}
  try { e.stopImmediatePropagation(); } catch {}
}
// Event listeners registered in initOverlayManager()

// --- Hotspot types and state ---
export type OverlayHotspot = { kind: 'btn' | 'listItem' | 'input' | 'drag' | 'levelItem' | 'canvas'; index?: number; action?: string; id?: string; x: number; y: number; w: number; h: number };
let overlayHotspots: OverlayHotspot[] = [];

// Course Select hotspots
export type CourseSelectHotspot = { kind: 'courseItem' | 'btn'; index?: number; action?: string; x: number; y: number; w: number; h: number };
let courseSelectHotspots: CourseSelectHotspot[] = [];

// --- Mouse handlers ---
export function handleOverlayMouseDown(e: MouseEvent): void {
  if (!isOverlayActive()) return;
  // Swallow clicks when an overlay is active so underlying UI doesn't receive them
  try { e.preventDefault(); } catch {}
  try { e.stopPropagation(); } catch {}
  const p = _deps.worldFromEvent(e);
  for (const hs of overlayHotspots) {
    if (p.x >= hs.x && p.x <= hs.x + hs.w && p.y >= hs.y && p.y <= hs.y + hs.h) {
      if (uiOverlay.kind === 'confirm' && hs.kind === 'btn') {
        const isOk = hs.index === 0; // 0: OK, 1: Cancel
        uiOverlay.resolve?.(!!isOk);
        uiOverlay = { kind: 'none' };
        return;
      }
      if (uiOverlay.kind === 'prompt') {
        if (hs.kind === 'btn') {
          const isOk = hs.index === 0;
          uiOverlay.resolve?.(isOk ? (uiOverlay.inputText ?? '') : null);
          uiOverlay = { kind: 'none' };
          return;
        }
        if (hs.kind === 'input') {
          // focusing is implicit; typing handled by key handler
          return;
        }
      }
      if (uiOverlay.kind === 'importReview') {
        if (hs.kind === 'btn') {
          const a = hs.action || '';
          const applyToggle = (key: 'showWalls'|'showSand'|'showWater') => { uiOverlay[key] = !(uiOverlay[key] !== false); };
          const nudgeThresholds = (looser: boolean) => {
            const t = uiOverlay.thresholds || buildDefaultThresholds();
            const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
            const clamp360 = (v: number) => Math.max(0, Math.min(360, v));
            // Slightly larger nudge so users see an effect per click
            const dH = looser ? 12 : -12;
            const dS = looser ? 0.05 : -0.05;
            const dV = looser ? 0.05 : -0.05;
            // Fairway
            t.fairway.hMin = clamp360(t.fairway.hMin - dH);
            t.fairway.hMax = clamp360(t.fairway.hMax + dH);
            t.fairway.sMin = clamp01(t.fairway.sMin - dS);
            t.fairway.vMin = clamp01(t.fairway.vMin - dV);
            // Water
            t.water.hMin = clamp360(t.water.hMin - dH);
            t.water.hMax = clamp360(t.water.hMax + dH);
            t.water.sMin = clamp01(t.water.sMin - dS);
            t.water.vMin = clamp01(t.water.vMin - dV);
            // Sand
            t.sand.hMin = clamp360(t.sand.hMin - dH);
            t.sand.hMax = clamp360(t.sand.hMax + dH);
            t.sand.sMin = clamp01(t.sand.sMin - dS);
            t.sand.vMin = clamp01(t.sand.vMin - dV);
            // Walls (gray/low sat high val)
            t.walls.sMax = clamp01(t.walls.sMax + (looser ? dS : -dS));
            t.walls.vMin = clamp01(t.walls.vMin - dV);
            uiOverlay.thresholds = t;
          };
          const recompute = async () => {
            try {
              const img: ImageData | undefined = uiOverlay.imageData;
              if (!img) return;
              const fair = uiOverlay.fairway || { x: 0, y: 0, w: img.width, h: img.height };
              const grid = uiOverlay.gridSize || 20;
              const cw = uiOverlay.canvas?.width || img.width;
              const ch = uiOverlay.canvas?.height || img.height;
              if (uiOverlay.thresholds) {
                uiOverlay.previewPolys = await computePolysFromThresholds(img, fair, uiOverlay.thresholds, grid, cw, ch);
              }
              uiOverlay.lastRecomputeAt = (typeof performance !== 'undefined') ? performance.now() : Date.now();
            } catch {}
          };
          if (a === 'toggle_walls') { applyToggle('showWalls'); return; }
          if (a === 'toggle_sand') { applyToggle('showSand'); return; }
          if (a === 'toggle_water') { applyToggle('showWater'); return; }
          if (a === 'looser') { nudgeThresholds(true); recompute().catch(console.error); return; }
          if (a === 'stricter') { nudgeThresholds(false); recompute().catch(console.error); return; }
          if (a === 'recompute') { recompute().catch(console.error); return; }
          if (a === 'accept') {
            const polys0 = (uiOverlay.previewPolys || uiOverlay.currentPolys) || { wallsPoly: [], sandPoly: [], waterPoly: [] };
            // Honor visibility toggles: if a layer is hidden in the review, exclude it on Accept
            const polys = {
              wallsPoly: (uiOverlay.showWalls === false) ? [] : (polys0.wallsPoly || []),
              sandPoly:  (uiOverlay.showSand  === false) ? [] : (polys0.sandPoly  || []),
              waterPoly: (uiOverlay.showWater === false) ? [] : (polys0.waterPoly || [])
            };
            uiOverlay.resolve?.({ thresholds: uiOverlay.thresholds, polys });
            uiOverlay = { kind: 'none' };
            return;
          }
          if (a === 'cancel') {
            uiOverlay.resolve?.(null);
            uiOverlay = { kind: 'none' };
            return;
          }
        }
        return;
      }
      if (uiOverlay.kind === 'annotateScreenshot') {
        if (hs.kind === 'btn') {
          const action = hs.action || '';
          if (action.startsWith('tool_')) {
            // Tool selection
            const toolName = action.replace('tool_', '');
            const validTools = ['select','walls','water','sand','hills','posts','fairway','tee','cup'] as const;
            type ToolName = typeof validTools[number];
            if ((validTools as readonly string[]).includes(toolName)) {
              uiOverlay.currentTool = toolName as ToolName;
            }
            return;
          }
          if (action === 'clear_all') {
            // Clear all annotations
            if (uiOverlay.annotationData) {
              uiOverlay.annotationData = {
                walls: [], water: [], sand: [], hills: [], posts: [],
                fairway: undefined, tee: undefined, cup: undefined
              };
            }
            // Also cancel any current drawing and clear selection
            uiOverlay.isDrawing = false;
            uiOverlay.currentPath = [];
            uiOverlay.selectedItem = null;
            return;
          }
          if (action === 'delete_selected') {
            // Delete the selected item
            const selected = uiOverlay.selectedItem;
            const data = uiOverlay.annotationData;
            if (selected && data) {
              if (selected.type === 'posts') {
                data.posts.splice(selected.index, 1);
              } else if (selected.type === 'tee') {
                data.tee = undefined;
              } else if (selected.type === 'cup') {
                data.cup = undefined;
              } else if (selected.type === 'fairway') {
                data.fairway = undefined;
              } else if (selected.type === 'walls') {
                data.walls.splice(selected.index, 1);
              } else if (selected.type === 'water') {
                data.water.splice(selected.index, 1);
              } else if (selected.type === 'sand') {
                data.sand.splice(selected.index, 1);
              } else if (selected.type === 'hills') {
                data.hills.splice(selected.index, 1);
              }
              uiOverlay.selectedItem = null; // Clear selection after deletion
            }
            return;
          }
          if (action === 'accept') {
            // Accept annotations and create level
            const annotationData = uiOverlay.annotationData || {
              walls: [], water: [], sand: [], hills: [], posts: [],
              fairway: undefined, tee: undefined, cup: undefined
            };
            uiOverlay.resolve?.(annotationData);
            uiOverlay = { kind: 'none' };
            return;
          }
          if (action === 'cancel') {
            // Cancel annotation
            uiOverlay.resolve?.(null);
            uiOverlay = { kind: 'none' };
            return;
          }
        }
        if (hs.kind === 'canvas') {
          // Canvas interaction functionality
          const tool = uiOverlay.currentTool || 'walls';
          const canvasInfo = uiOverlay.canvasInfo;
          if (!canvasInfo) return;
          
          // Convert screen coordinates to image coordinates
          const p = _deps.worldFromEvent(e);
          const canvasX = (p.x - canvasInfo.x) / canvasInfo.scale;
          const canvasY = (p.y - canvasInfo.y) / canvasInfo.scale;
          
          // Ensure we have annotation data
          if (!uiOverlay.annotationData) {
            uiOverlay.annotationData = {
              walls: [], water: [], sand: [], hills: [], posts: [],
              fairway: undefined, tee: undefined, cup: undefined
            };
          }
          
          const data = uiOverlay.annotationData;
          
          if (tool === 'select') {
            // Selection mode - use improved selection logic from importScreenshot module
            const selected = findAnnotationAtPoint(data, canvasX, canvasY, 10);
            
            if (selected) {
              uiOverlay.selectedItem = selected;
            } else {
              uiOverlay.selectedItem = null;
            }
            
          } else {
            // Drawing mode - existing functionality
            if (tool === 'tee') {
              // Single click to place tee
              data.tee = { x: canvasX, y: canvasY, r: 8 };
            } else if (tool === 'cup') {
              // Single click to place cup
              data.cup = { x: canvasX, y: canvasY, r: 12 };
            } else if (tool === 'posts') {
              // Single click to place post
              data.posts.push({ x: canvasX, y: canvasY, r: 6 });
            } else {
              // Polygon tools (walls, water, sand, hills, fairway)
              if (!uiOverlay.isDrawing) {
                // Start new polygon
                uiOverlay.isDrawing = true;
                uiOverlay.currentPath = [{ x: canvasX, y: canvasY }];
              } else {
                // Add point to current polygon
                if (uiOverlay.currentPath) {
                  uiOverlay.currentPath.push({ x: canvasX, y: canvasY });
                }
              }
            }
          }
          return;
        }
        return;
      }
      if (uiOverlay.kind === 'list') {
        if (hs.kind === 'listItem' && typeof hs.index === 'number') {
          const items = uiOverlay.listItems ?? [];
          const item = items[hs.index];
          if (item && !item.disabled) {
            uiOverlay.resolve?.(item);
            uiOverlay = { kind: 'none' };
          }
          return;
        }
        if (hs.kind === 'btn') {
          // Cancel button
          uiOverlay.resolve?.(null);
          uiOverlay = { kind: 'none' };
          return;
        }
      }
      if (uiOverlay.kind === 'dndList') {
        if (hs.kind === 'listItem' && typeof hs.index === 'number') {
          // Begin drag for this item
          uiOverlay.dndDragIndex = hs.index;
          uiOverlay.dndPointerY = p.y;
          uiOverlay.dndTargetIndex = hs.index;
          return;
        }
        if (hs.kind === 'btn' && typeof hs.index === 'number') {
          const isSave = hs.index === 0; // 0: Save, 1: Cancel
          if (isSave) {
            uiOverlay.resolve?.(uiOverlay.listItems ?? []);
          } else {
            uiOverlay.resolve?.(null);
          }
          uiOverlay = { kind: 'none' };
          return;
        }
      }
      if (uiOverlay.kind === 'metadata') {
        if (hs.kind === 'btn' && typeof hs.index === 'number') {
          const isSave = hs.index === 0; // 0: Save, 1: Cancel
          if (isSave) {
            uiOverlay.resolve?.({
              title: uiOverlay.metaTitle || '',
              author: uiOverlay.metaAuthor || '',
              par: uiOverlay.metaPar || '3',
              description: uiOverlay.metaDescription || '',
              tags: uiOverlay.metaTags || ''
            });
          } else {
            uiOverlay.resolve?.(null);
          }
          uiOverlay = { kind: 'none' };
          return;
        }
        if (hs.kind === 'input' && typeof hs.index === 'number') {
          const order = ['title','author','par','description','tags'] as const;
          const idx = Math.max(0, Math.min(order.length - 1, hs.index));
          uiOverlay.metaFocus = order[idx];
          return;
        }
      }
      if (uiOverlay.kind === 'courseEditor') {
        if (hs.kind === 'btn') {
          const action = hs.action || '';
          if (action === 'renameCourse') {
            uiOverlay.courseEditingTitle = true;
            return;
          }
          if (action === 'addLevel') {
            uiOverlay.resolve?.({ action: 'addLevel', courseData: uiOverlay.courseData });
            uiOverlay = { kind: 'none' };
            return;
          }
          if (action === 'removeLevel') {
            const idx = uiOverlay.selectedLevelIndex ?? -1;
            if (idx >= 0) {
              uiOverlay.resolve?.({ action: 'removeLevel', levelIndex: idx, courseData: uiOverlay.courseData });
              uiOverlay = { kind: 'none' };
            }
            return;
          }
          if (action === 'deleteCourse') {
            uiOverlay.resolve?.({ action: 'deleteCourse', courseData: uiOverlay.courseData });
            uiOverlay = { kind: 'none' };
            return;
          }
          if (action === 'save') {
            uiOverlay.resolve?.({ action: 'save', courseData: uiOverlay.courseData });
            uiOverlay = { kind: 'none' };
            return;
          }
          if (action === 'cancel') {
            uiOverlay.resolve?.({ action: 'cancel' });
            uiOverlay = { kind: 'none' };
            return;
          }
        }
        if (hs.kind === 'levelItem' && typeof hs.index === 'number') {
          uiOverlay.selectedLevelIndex = hs.index;
          // Start drag state for reordering
          uiOverlay.dragState = {
            dragIndex: hs.index,
            startY: e.clientY,
            currentY: e.clientY,
            isDragging: false
          };
          return;
        }
      }
      if (uiOverlay.kind === 'courseCreator') {
        if (hs.kind === 'btn') {
          const action = hs.action || '';
          if (action === 'newCourse') {
            uiOverlay.resolve?.({ action: 'newCourse' });
            uiOverlay = { kind: 'none' };
            return;
          }
          if (action === 'editCourse') {
            const idx = uiOverlay.selectedCourseIndex ?? -1;
            const courses = uiOverlay.courseList || [];
            if (idx >= 0 && idx < courses.length) {
              uiOverlay.resolve?.({ action: 'editCourse', courseData: courses[idx] });
              uiOverlay = { kind: 'none' };
            }
            return;
          }
          if (action === 'deleteCourse') {
            const idx = uiOverlay.selectedCourseIndex ?? -1;
            const courses = uiOverlay.courseList || [];
            if (idx >= 0 && idx < courses.length) {
              uiOverlay.resolve?.({ action: 'deleteCourse', courseData: courses[idx] });
              uiOverlay = { kind: 'none' };
            }
            return;
          }
          if (action === 'cancel') {
            uiOverlay.resolve?.(null);
            uiOverlay = { kind: 'none' };
            return;
          }
        }
        if (hs.kind === 'listItem' && typeof hs.index === 'number') {
          uiOverlay.selectedCourseIndex = hs.index;
          return;
        }
      }
      if (uiOverlay.kind === 'loadLevels') {
        // Click into search field
        if (hs.kind === 'input' && hs.id === 'loadSearch') {
          uiOverlay.loadSearchFocus = true;
          return;
        }
        // Clicking elsewhere clears search focus
        uiOverlay.loadSearchFocus = false;
        if (hs.kind === 'btn') {
          const action = hs.action || '';
          if (action.startsWith('filter_')) {
            const filterName = action.replace('filter_', '');
            const validFilters = ['all', 'built-in', 'user', 'local', 'cloud'] as const;
            type FilterName = typeof validFilters[number];
            if ((validFilters as readonly string[]).includes(filterName)) {
              uiOverlay.loadFilter = filterName as FilterName;
            }
            // Reset scrolling and selection when filter changes
            uiOverlay.scrollOffset = 0;
            uiOverlay.selectedLevelIndex = 0;
            return;
          }
          if (action === 'load') {
            const all = uiOverlay.loadLevels ?? [];
            // Recompute filtered in click path
            const active = uiOverlay.loadFilter || 'all';
            const bySource = all.filter((it) => (active === 'all') ? true : it.source === active);
            const query = (uiOverlay.loadSearch || '').toLowerCase().trim();
            const filtered = query ? bySource.filter((it) => {
              const t = (it.title || '').toLowerCase();
              const a = (it.author || '').toLowerCase();
              return t.includes(query) || a.includes(query);
            }) : bySource;
            const idx = Math.max(0, Math.min(filtered.length - 1, uiOverlay.selectedLevelIndex ?? 0));
            uiOverlay.resolve?.(filtered[idx] ?? null);
            uiOverlay = { kind: 'none' };
            return;
          }
          if (action === 'play') {
            const all = uiOverlay.loadLevels ?? [];
            const active = uiOverlay.loadFilter || 'all';
            const bySource = all.filter((it) => (active === 'all') ? true : it.source === active);
            const query = (uiOverlay.loadSearch || '').toLowerCase().trim();
            const filtered = query ? bySource.filter((it) => {
              const t = (it.title || '').toLowerCase();
              const a = (it.author || '').toLowerCase();
              return t.includes(query) || a.includes(query);
            }) : bySource;
            const idx = Math.max(0, Math.min(filtered.length - 1, uiOverlay.selectedLevelIndex ?? 0));
            const sel = filtered[idx];
            if (sel && sel.data) {
              (async () => {
                try {
                  await _deps.loadLevelFromData(sel.data);
                  showUiToast(`Playing: ${sel.title} by ${sel.author}`);
                } catch (err) {
                  console.error('Quick Play failed:', err);
                  showUiToast('Failed to play level');
                }
              })();
            }
            // Resolve with null to close promise for any awaiting caller
            uiOverlay.resolve?.(null);
            uiOverlay = { kind: 'none' };
            return;
          }
          if (action === 'cancel') {
            uiOverlay.resolve?.(null);
            uiOverlay = { kind: 'none' };
            return;
          }
        }
        if (hs.kind === 'levelItem' && typeof hs.index === 'number') {
          uiOverlay.selectedLevelIndex = hs.index;
          return;
        }
      }
      // Drag start (title bar)
      if (hs.kind === 'drag') {
        uiOverlay.dragActive = true;
        uiOverlay.dragOffsetX = p.x - hs.x;
        uiOverlay.dragOffsetY = p.y - hs.y;
        // Initialize position if not set
        if (typeof uiOverlay.posX !== 'number') uiOverlay.posX = hs.x;
        if (typeof uiOverlay.posY !== 'number') uiOverlay.posY = hs.y;
        return;
      }
    }
  }
}
// Event listeners registered in initOverlayManager()

export function handleOverlayMouseMove(e: MouseEvent): void {
  if (!isOverlayActive()) return;
  try { e.preventDefault(); } catch {}
  try { e.stopPropagation(); } catch {}
  const p = _deps.worldFromEvent(e);
  // Overlay panel dragging
  if (uiOverlay.dragActive) {
    const panelW = Math.min(640, _deps.getWIDTH() - 80);
    const margin = 20;
    let px = p.x - (uiOverlay.dragOffsetX ?? 0);
    let py = p.y - (uiOverlay.dragOffsetY ?? 0);
    px = Math.max(margin, Math.min(_deps.getWIDTH() - panelW - margin, px));
    py = Math.max(margin, Math.min(_deps.getHEIGHT() - 120, py));
    uiOverlay.posX = px;
    uiOverlay.posY = py;
  }
  // DnD list dragging logic
  if (uiOverlay.kind === 'dndList' && typeof uiOverlay.dndDragIndex === 'number') {
    uiOverlay.dndPointerY = p.y;
    // Determine target index by inspecting visible listItem hotspots
    let target: number | null = null;
    for (const hs of overlayHotspots) {
      if (hs.kind === 'listItem') {
        const mid = hs.y + hs.h / 2;
        if (p.y < mid && p.y >= hs.y - 2 && p.y <= hs.y + hs.h + 2) {
          target = Math.max(0, (hs.index ?? 0));
          break;
        }
        if (p.y >= mid && p.y <= hs.y + hs.h + 6) {
          target = Math.min((uiOverlay.listItems?.length ?? 1), (hs.index ?? 0) + 1);
        }
      }
    }
    if (target !== null) uiOverlay.dndTargetIndex = target;
  }
  // Overlay hover tracking (loadLevels, dndList)
  if (uiOverlay.kind === 'loadLevels') {
    uiOverlay.hoverFilter = undefined;
    uiOverlay.hoverSearch = false;
    uiOverlay.hoverLevelIndex = undefined;
    uiOverlay.hoverBtn = undefined;
    for (const hs of overlayHotspots) {
      if (p.x >= hs.x && p.x <= hs.x + hs.w && p.y >= hs.y && p.y <= hs.y + hs.h) {
        if (hs.kind === 'btn' && (hs.action || '').startsWith('filter_')) {
          const filt = (hs.action || '').replace('filter_', '') as 'all' | 'built-in' | 'user' | 'local' | 'cloud';
          uiOverlay.hoverFilter = filt;
        } else if (hs.kind === 'input' && hs.id === 'loadSearch') {
          uiOverlay.hoverSearch = true;
        } else if (hs.kind === 'levelItem' && typeof hs.index === 'number') {
          uiOverlay.hoverLevelIndex = hs.index;
        } else if (hs.kind === 'btn') {
          const a = hs.action || '';
          if (a === 'load' || a === 'play' || a === 'cancel') uiOverlay.hoverBtn = a;
        }
        break;
      }
    }
  } else if (uiOverlay.kind === 'dndList') {
    uiOverlay.hoverDnDIndex = undefined;
    uiOverlay.hoverDnDBtn = undefined;
    for (const hs of overlayHotspots) {
      if (p.x >= hs.x && p.x <= hs.x + hs.w && p.y >= hs.y && p.y <= hs.y + hs.h) {
        if (hs.kind === 'listItem' && typeof hs.index === 'number') {
          uiOverlay.hoverDnDIndex = hs.index;
        }
        if (hs.kind === 'btn' && typeof hs.index === 'number') {
          uiOverlay.hoverDnDBtn = hs.index === 0 ? 'save' : 'cancel';
        }
        break;
      }
    }
  }
  // Course Editor drag-and-drop logic
  if (uiOverlay.kind === 'courseEditor' && uiOverlay.dragState) {
    const dragState = uiOverlay.dragState;
    dragState.currentY = e.clientY;
    const dragDistance = Math.abs(dragState.currentY - dragState.startY);
    if (dragDistance > 5 && !dragState.isDragging) {
      dragState.isDragging = true;
    }
    if (dragState.isDragging) {
      // Determine target index by inspecting visible levelItem hotspots
      let target: number | null = null;
      for (const hs of overlayHotspots) {
        if (hs.kind === 'levelItem') {
          const mid = hs.y + hs.h / 2;
          if (p.y < mid && p.y >= hs.y - 2 && p.y <= hs.y + hs.h + 2) {
            target = Math.max(0, (hs.index ?? 0));
            break;
          }
          if (p.y >= mid && p.y <= hs.y + hs.h + 6) {
            const levels = uiOverlay.courseData?.levelIds || [];
            target = Math.min(levels.length, (hs.index ?? 0) + 1);
          }
        }
      }
      if (target !== null && target !== dragState.dragIndex) {
        dragState.targetIndex = target;
      }
    }
  }
}

export function handleOverlayMouseUp(e: MouseEvent): void {
  if (!isOverlayActive()) return;
  try { e.preventDefault(); } catch {}
  try { e.stopPropagation(); } catch {}
  if (uiOverlay.dragActive) {
    uiOverlay.dragActive = false;
  }
  if (uiOverlay.kind === 'dndList' && typeof uiOverlay.dndDragIndex === 'number') {
    const from = uiOverlay.dndDragIndex;
    let to = typeof uiOverlay.dndTargetIndex === 'number' ? uiOverlay.dndTargetIndex : from;
    const items = uiOverlay.listItems ?? [];
    if (to < 0) to = 0;
    if (to > items.length) to = items.length;
    if (from !== to && items.length > 0) {
      const copy = items.slice();
      const [moved] = copy.splice(from, 1);
      copy.splice(to > from ? to - 1 : to, 0, moved);
      uiOverlay.listItems = copy;
    }
    uiOverlay.dndDragIndex = undefined;
    uiOverlay.dndTargetIndex = undefined;
    uiOverlay.dndPointerY = undefined;
  }
  // Course Editor drag-and-drop completion
  if (uiOverlay.kind === 'courseEditor' && uiOverlay.dragState) {
    const dragState = uiOverlay.dragState;
    if (dragState.isDragging && typeof dragState.targetIndex === 'number') {
      const from = dragState.dragIndex;
      const to = dragState.targetIndex;
      const courseData = uiOverlay.courseData;
      if (courseData && from !== to) {
        // Reorder level IDs and titles
        const levelIds = [...courseData.levelIds];
        const levelTitles = [...courseData.levelTitles];
        const [movedId] = levelIds.splice(from, 1);
        const [movedTitle] = levelTitles.splice(from, 1);
        const insertIndex = to > from ? to - 1 : to;
        levelIds.splice(insertIndex, 0, movedId);
        levelTitles.splice(insertIndex, 0, movedTitle);
        courseData.levelIds = levelIds;
        courseData.levelTitles = levelTitles;
        // Update selected index to follow the moved item
        uiOverlay.selectedLevelIndex = insertIndex;
      }
    }
    uiOverlay.dragState = null;
  }
}


// --- Load Levels overlay ---
export function showUiLoadLevels(levels: Array<{ id: string; title: string; author: string; source: 'built-in' | 'cloud' | 'local'; data: any; lastModified?: number }>): Promise<any> {
  return new Promise((resolve) => {
    uiOverlay = {
      kind: 'loadLevels',
      title: 'Load Levels',
      loadLevels: levels,
      loadFilter: 'all',
      selectedLevelIndex: 0,
      loadSearch: '',
      loadSearchFocus: false,
      hoverFilter: null,
      hoverLevelIndex: null,
      hoverBtn: null,
      hoverSearch: false,
      resolve
    };
  });
}


// --- Render global overlays (toasts + modal panels) ---
// Disabled-state tokens (mirrors COLORS.disabledBorder / disabledFill from main.ts)
const DISABLED_BORDER = 'rgba(207,210,207,0.4)';
const DISABLED_FILL   = 'rgba(255,255,255,0.05)';

export function renderGlobalOverlays(): void {
  const ctx = _deps.getCtx();
  // Draw toasts (top-right stack) and cull expired
  {
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    setUiToasts(getUiToasts().filter(t => t.expiresAt > now));
    const boxH = 24;
    const toastGap = 8;
    const maxVisible = Math.floor((_deps.getHEIGHT() - 24) / (boxH + toastGap));
    const visibleToasts = getUiToasts().slice(0, maxVisible);
    let ty = 12;
    for (const t of visibleToasts) {
      const padX = 12;
      ctx.font = '14px system-ui, sans-serif';
      const textW = Math.min(_deps.getWIDTH() - 40, ctx.measureText(t.message).width);
      const boxW = Math.min(_deps.getWIDTH() - 40, Math.max(140, textW + padX * 2));
      const x = _deps.getWIDTH() - boxW - 12;
      const y = ty;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(x, y, boxW, boxH);
      ctx.strokeStyle = '#cfd2cf';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, boxW - 1, boxH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncateText(ctx, t.message, boxW - padX * 2), x + padX, y + boxH / 2 + 0.5);
      ty += boxH + toastGap;
    }
  }

  // Modal overlays (confirm, prompt, list, dndList)
  if (isOverlayActive() && getUiOverlay().kind !== 'toast') {
    setOverlayHotspots([]);
    // dim background
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, _deps.getWIDTH(), _deps.getHEIGHT());
    // panel metrics
    let panelW = Math.min(640, _deps.getWIDTH() - 80);
    const pad = 16;
    let panelH = 160;
    const hasTitle = !!getUiOverlay().title;
    const titleH = hasTitle ? 28 : 0;
    const standardW = Math.min(800, _deps.getWIDTH() - 80);
    const standardH = Math.min(600, _deps.getHEIGHT() - 120);
    if (getUiOverlay().kind === 'prompt') { panelW = standardW; panelH = standardH; }
    if (getUiOverlay().kind === 'list') { panelW = standardW; panelH = standardH; }
    if (getUiOverlay().kind === 'loadLevels') { panelW = standardW; panelH = standardH; }
    if (getUiOverlay().kind === 'metadata') { panelW = standardW; panelH = standardH; }
    if (getUiOverlay().kind === 'importReview') { panelW = standardW; panelH = standardH; }
    if (getUiOverlay().kind === 'annotateScreenshot') { 
      panelW = Math.min(_deps.getWIDTH() - 40, 1200); 
      panelH = Math.min(_deps.getHEIGHT() - 40, 800); 
    }
    if (getUiOverlay().kind === 'dndList') {
      const items = getUiOverlay().listItems ?? [];
      const visible = Math.min(items.length, 10);
      panelH = 120 + visible * 32 + 56; // title+list+buttons
      panelH = Math.min(panelH, _deps.getHEIGHT() - 120);
    }
    // Persisted or centered position
    let px = getUiOverlay().posX ?? Math.floor(_deps.getWIDTH() / 2 - panelW / 2);
    let py = getUiOverlay().posY ?? Math.floor(_deps.getHEIGHT() / 2 - panelH / 2);
    // Clamp to viewport bounds (leave margins so outline remains visible)
    const margin = 20;
    px = Math.max(margin, Math.min(_deps.getWIDTH() - panelW - margin, px));
    py = Math.max(margin, Math.min(_deps.getHEIGHT() - panelH - margin, py));
    // Update stored position to clamped values to avoid drift
    getUiOverlay().posX = px;
    getUiOverlay().posY = py;
    // panel background and border per UI_Design.md — unified gray-border standard
    const panelBg = 'rgba(0,0,0,0.85)';
    const panelBorder = '#cfd2cf';
    ctx.fillStyle = panelBg;
    ctx.fillRect(px, py, panelW, panelH);
    ctx.strokeStyle = panelBorder;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 0.5, py + 0.5, panelW - 1, panelH - 1);
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'top';
    let cy = py + pad;
    // title
    if (hasTitle) {
      const isCoursePanelKind = (getUiOverlay().kind === 'courseEditor' || getUiOverlay().kind === 'courseCreator');
      const centerTitle = !isCoursePanelKind; // center titles for standard panels
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.textAlign = centerTitle ? 'center' : 'left';
      if (centerTitle) ctx.fillText(getUiOverlay().title!, px + panelW / 2, cy);
      else ctx.fillText(getUiOverlay().title!, px + pad, cy);
      cy += titleH;
      // Reset alignment for body content to left to avoid off-center text
      ctx.textAlign = 'left';
    }
    // Title bar drag handle (top region)
    const dragH = Math.max(24, titleH || 0);
    getOverlayHotspots().push({ kind: 'drag', x: px, y: py, w: panelW, h: dragH });
    // message (simple line-break support)
    if (getUiOverlay().message) {
      ctx.font = '14px system-ui, sans-serif';
      const lines = String(getUiOverlay().message).split('\n');
      for (const ln of lines) { ctx.fillText(ln, px + pad, cy); cy += 20; }
      cy += 6;
    }
    // kind-specific content
    if (getUiOverlay().kind === 'confirm') {
      // Buttons: OK (index 0) and Cancel (index 1)
      const bw = 110, bh = 30, gap = 12;
      const by = py + panelH - pad - bh;
      const okx = px + panelW - pad - bw * 2 - gap;
      const cx = px + panelW - pad - bw;
      // Danger styling for destructive confirms (Delete/Remove)
      const danger = /delete|remove|permanent/i.test(String(getUiOverlay().title || '')) || /delete|remove|permanent/i.test(String(getUiOverlay().message || ''));
      const okLabel = danger ? 'Delete' : 'OK';
      // OK
      ctx.fillStyle = danger ? 'rgba(255,0,0,0.20)' : 'rgba(255,255,255,0.10)';
      ctx.fillRect(okx, by, bw, bh);
      ctx.strokeStyle = danger ? '#ff5555' : '#cfd2cf';
      ctx.lineWidth = 1.5; ctx.strokeRect(okx, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText(okLabel, okx + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', index: 0, x: okx, y: by, w: bw, h: bh });
      // Cancel
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(cx, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(cx, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Cancel', cx + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', index: 1, x: cx, y: by, w: bw, h: bh });
    } else if (getUiOverlay().kind === 'prompt') {
      // Input field
      const ih = 28;
      const iw = panelW - pad * 2;
      const ix = px + pad;
      const iy = cy;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(ix, iy, iw, ih);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1; ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, ih - 1);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
      const txt = getUiOverlay().inputText ?? '';
      ctx.fillText(truncateText(ctx, txt, iw - 16), ix + 8, iy + ih / 2 + 0.5);
      // Blinking caret at end of text
      {
        const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
        if (Math.floor(now / 500) % 2 === 0) {
          const caretX = ix + 8 + ctx.measureText(String(txt)).width + 2;
          const caretTop = iy + 6;
          const caretBottom = iy + ih - 6;
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(caretX, caretTop); ctx.lineTo(caretX, caretBottom); ctx.stroke();
        }
      }
      getOverlayHotspots().push({ kind: 'input', x: ix, y: iy, w: iw, h: ih });
      // Buttons
      const bw = 110, bh = 30, gap = 12;
      const by = py + panelH - pad - bh;
      const okx = px + panelW - pad - bw * 2 - gap;
      const cx = px + panelW - pad - bw;
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(okx, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(okx, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '15px system-ui, sans-serif';
      const okLabel = getUiOverlay().okLabel || ((getUiOverlay().title === 'Save' || getUiOverlay().title === 'Save As' || getUiOverlay().title === 'Metadata') ? 'Save' : 'OK');
      ctx.fillText(okLabel, okx + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', index: 0, x: okx, y: by, w: bw, h: bh });
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(cx, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(cx, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Cancel', cx + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', index: 1, x: cx, y: by, w: bw, h: bh });
    } else if (getUiOverlay().kind === 'list') {
      // List items
      const items = getUiOverlay().listItems ?? [];
      const rowH = 28;
      const maxRows = Math.max(1, Math.floor((panelH - (cy - py) - 80) / rowH));
      const visible = Math.min(items.length, maxRows);
      ctx.font = '14px system-ui, sans-serif';
      for (let i = 0; i < visible; i++) {
        const item = items[i];
        const iy = cy + i * rowH;
        const ix = px + pad;
        const iw = panelW - pad * 2;
        const selected = (getUiOverlay().listIndex ?? 0) === i;
        ctx.fillStyle = selected ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.25)';
        ctx.fillRect(ix, iy, iw, rowH - 2);
        ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1; ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, rowH - 2 - 1);
        ctx.fillStyle = item.disabled ? '#a0a0a0' : '#ffffff';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, item.label, iw - 16), ix + 8, iy + (rowH - 2) / 2 + 0.5);
        getOverlayHotspots().push({ kind: 'listItem', index: i, x: ix, y: iy, w: iw, h: rowH - 2 });
      }
      // Cancel button
      const bw = 120, bh = 30;
      const by = py + panelH - pad - bh;
      const bx = px + panelW - pad - bw;
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Cancel', bx + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', x: bx, y: by, w: bw, h: bh });
    } else if (getUiOverlay().kind === 'dndList') {
      // DnD List items
      const items = getUiOverlay().listItems ?? [];
      const rowH = 32;
      const maxRows = Math.min(10, Math.floor((panelH - (cy - py) - 80) / rowH));
      const scroll = Math.max(0, Math.min((items.length - maxRows), Math.floor(getUiOverlay().dndScroll ?? 0)));
      ctx.font = '14px system-ui, sans-serif';
      for (let vi = 0; vi < Math.min(items.length - scroll, maxRows); vi++) {
        const i = scroll + vi;
        const item = items[i];
        const iy = cy + vi * rowH;
        const ix = px + pad;
        const iw = panelW - pad * 2;
        const selected = (getUiOverlay().listIndex ?? 0) === i;
        const isHoverRow = getUiOverlay().hoverDnDIndex === i;
        ctx.fillStyle = selected ? 'rgba(255,255,255,0.12)' : (isHoverRow ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.25)');
        ctx.fillRect(ix, iy, iw, rowH - 4);
        ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1; ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, rowH - 4 - 1);
        ctx.fillStyle = item.disabled ? '#a0a0a0' : '#ffffff';
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, item.label, iw - 16), ix + 8, iy + (rowH - 4) / 2 + 0.5);
        getOverlayHotspots().push({ kind: 'listItem', index: i, x: ix, y: iy, w: iw, h: rowH - 4 });

        // If this row is currently being dragged, show a subtle grabbed outline
        if (typeof getUiOverlay().dndDragIndex === 'number' && getUiOverlay().dndDragIndex === i) {
          try { (ctx as any).setLineDash?.([4, 2]); } catch {}
          ctx.strokeStyle = '#88d4ff';
          ctx.lineWidth = 1;
          ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, rowH - 4 - 1);
          try { (ctx as any).setLineDash?.([]); } catch {}
        }
      }
      // If dragging, draw insertion indicator
      const _dndDragIdx = getUiOverlay().dndDragIndex;
      const _dndTargetIdx = getUiOverlay().dndTargetIndex;
      if (typeof _dndDragIdx === 'number' && typeof _dndTargetIdx === 'number') {
        const vi = _dndTargetIdx - scroll;
        if (vi >= 0 && vi <= maxRows) {
          const y = cy + vi * rowH;
          ctx.strokeStyle = '#88d4ff';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(px + pad, y);
          ctx.lineTo(px + panelW - pad, y);
          ctx.stroke();

          // End caps to better indicate the insertion slot
          ctx.beginPath();
          ctx.moveTo(px + pad, y - 6);
          ctx.lineTo(px + pad, y + 6);
          ctx.moveTo(px + panelW - pad, y - 6);
          ctx.lineTo(px + panelW - pad, y + 6);
          ctx.stroke();
        }
        // Ghost preview of dragged item
        const dragIdx = _dndDragIdx;
        const dragItem = items[dragIdx];
        if (dragItem) {
          const ghostY = (getUiOverlay().dndPointerY ?? (cy)) - rowH / 2;
          const gx = px + pad + 4;
          const gw = panelW - pad * 2 - 8;
          const gh = rowH - 6;
          ctx.globalAlpha = 0.6;
          ctx.fillStyle = 'rgba(136,212,255,0.25)';
          ctx.fillRect(gx, ghostY, gw, gh);
          ctx.strokeStyle = '#88d4ff'; ctx.lineWidth = 1;
          ctx.strokeRect(gx + 0.5, ghostY + 0.5, gw - 1, gh - 1);
          ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
          ctx.fillText(truncateText(ctx, String(dragItem.label || ''), gw - 16), gx + 8, ghostY + gh / 2 + 0.5);
          ctx.globalAlpha = 1.0;
        }
      }
      // Buttons: Save (index 0) and Cancel (index 1)
      const bw = 120, bh = 30, gap = 12;
      const by = py + panelH - pad - bh;
      const saveX = px + panelW - pad - bw * 2 - gap;
      const cancelX = px + panelW - pad - bw;
      // Save
      const saveHover = getUiOverlay().hoverDnDBtn === 'save';
      ctx.fillStyle = saveHover ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.10)';
      ctx.fillRect(saveX, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(saveX, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Save', saveX + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', index: 0, x: saveX, y: by, w: bw, h: bh });
      // Cancel
      const cancelHover = getUiOverlay().hoverDnDBtn === 'cancel';
      ctx.fillStyle = cancelHover ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.10)';
      ctx.fillRect(cancelX, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(cancelX, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Cancel', cancelX + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', index: 1, x: cancelX, y: by, w: bw, h: bh });
    } else if (getUiOverlay().kind === 'metadata') {
      // Build a simple 2-column form inside a panel
      const labels = ['Title','Author','Par','Description','Tags'];
      const values = [getUiOverlay().metaTitle||'', getUiOverlay().metaAuthor||'', getUiOverlay().metaPar||'3', getUiOverlay().metaDescription||'', getUiOverlay().metaTags||''];
      const rows = labels.length;
      const lh = 28;
      const lw = 110;
      const iw = panelW - pad * 3 - lw;
      for (let i = 0; i < rows; i++) {
        const iy = cy + i * (lh + 10);
        // Label
        ctx.fillStyle = '#ffffff'; ctx.font = '14px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(labels[i], px + pad, iy + lh/2);
        // Input
        const ix = px + pad + lw;
        const ih = (i === 3) ? 60 : lh; // bigger for Description
        const multi = i === 3;
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(ix, iy, iw, ih);
        ctx.strokeStyle = (getUiOverlay().metaFocus === ['title','author','par','description','tags'][i]) ? '#ffffff' : '#cfd2cf';
        ctx.lineWidth = 1; ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, ih - 1);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.font = '14px system-ui, sans-serif';
        const text = values[i];
        const ty = multi ? iy + 6 : iy + (ih/2 - 8);
        ctx.fillText(truncateText(ctx, text, iw - 16), ix + 8, ty + 0.5);
        getOverlayHotspots().push({ kind: 'input', index: i, x: ix, y: iy, w: iw, h: ih });
        if (multi) { cy += 32; }
        // Blinking caret for focused single-line fields
        if (!multi && getUiOverlay().metaFocus === ['title','author','par','description','tags'][i]) {
          const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
          if (Math.floor(now / 500) % 2 === 0) {
            const caretX = ix + 8 + ctx.measureText(String(text)).width + 2;
            const caretTop = iy + 6;
            const caretBottom = iy + ih - 6;
            ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(caretX, caretTop); ctx.lineTo(caretX, caretBottom); ctx.stroke();
          }
        }
      }
      cy += rows * 4;
      // Buttons: Save (index 0) and Cancel (index 1)
      const bw = 120, bh = 30, gap = 12;
      const by = py + panelH - pad - bh;
      const okx = px + panelW - pad - bw * 2 - gap;
      const cxBtn = px + panelW - pad - bw;
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(okx, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(okx, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Save', okx + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', index: 0, x: okx, y: by, w: bw, h: bh });
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(cxBtn, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(cxBtn, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Cancel', cxBtn + bw / 2, by + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', index: 1, x: cxBtn, y: by, w: bw, h: bh });
    } else if (getUiOverlay().kind === 'importReview') {
      // Import Review overlay UI
      const o = getUiOverlay();
      const padSm = 10;
      const sectionW = panelW - pad * 2;
      let y = cy;
      // Build/cached preview canvas for the imageData
      if (!o.imageCanvas && o.imageData) {
        try {
          const cv = document.createElement('canvas');
          cv.width = o.imageData.width; cv.height = o.imageData.height;
          const c2d = cv.getContext('2d')!;
          c2d.putImageData(o.imageData, 0, 0);
          o.imageCanvas = cv;
        } catch {}
      }
      const imgCv = o.imageCanvas;
      const imgW = imgCv ? imgCv.width : 0;
      const imgH = imgCv ? imgCv.height : 0;
      // Preview rect (keep aspect)
      const prevH = Math.min(360, panelH - (cy - py) - 160);
      const prevW = Math.min(sectionW, Math.round(prevH * (imgW && imgH ? (imgW / imgH) : 1.6)));
      const prevX = px + pad;
      const prevY = y;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(prevX, prevY, prevW, prevH);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1; ctx.strokeRect(prevX + 0.5, prevY + 0.5, prevW - 1, prevH - 1);
      if (imgCv) {
        // Draw scaled
        const scale = Math.min(prevW / imgW, prevH / imgH);
        const dw = Math.floor(imgW * scale), dh = Math.floor(imgH * scale);
        const dx = prevX + Math.floor((prevW - dw) / 2);
        const dy = prevY + Math.floor((prevH - dh) / 2);
        ctx.drawImage(imgCv, dx, dy, dw, dh);
        // Overlay polys (previewPolys if present; else currentPolys)
        const polys = (o.previewPolys || o.currentPolys) || { wallsPoly: [], sandPoly: [], waterPoly: [] };
        const drawPoly = (pts: number[], stroke: string) => {
          if (!pts || pts.length < 4) return;
          ctx.beginPath();
          for (let i = 0; i + 1 < pts.length; i += 2) {
            const x = dx + Math.round(pts[i] * scale);
            const y = dy + Math.round(pts[i + 1] * scale);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.closePath();
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 2;
          try { (ctx as any).setLineDash?.([4, 3]); } catch {}
          ctx.stroke();
          try { (ctx as any).setLineDash?.([]); } catch {}
        };
        const showWalls = (o.showWalls !== false);
        const showSand = (o.showSand !== false);
        const showWater = (o.showWater !== false);
        if (showWalls) for (const p of (polys.wallsPoly || [])) drawPoly(p.points, '#e2e2e2');
        if (showSand) for (const p of (polys.sandPoly || [])) drawPoly(p.points, '#d4b36a');
        if (showWater) for (const p of (polys.waterPoly || [])) drawPoly(p.points, '#1f6dff');
      }
      y += prevH + 12;

      // Brief detection counts feedback
      {
        const polys = (o.previewPolys || o.currentPolys) || { wallsPoly: [], sandPoly: [], waterPoly: [] };
        const wCount = (polys.wallsPoly || []).length | 0;
        const sCount = (polys.sandPoly || []).length | 0;
        const waCount = (polys.waterPoly || []).length | 0;
        const info = `Detected — Walls: ${wCount}  Sand: ${sCount}  Water: ${waCount}`;
        ctx.fillStyle = '#aaaaaa';
        ctx.font = '12px system-ui, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(info, px + pad, y - 4);
        if (wCount + sCount + waCount === 0) {
          ctx.fillText('No features detected. Try Looser and Recompute.', px + pad, y + 14);
        }
      }

      // Controls row: toggles
      const btnH = 28; const btnW = 110; let bx = px + pad;
      const drawToggle = (label: string, on: boolean, action: string) => {
        ctx.fillStyle = on ? 'rgba(100,150,200,0.5)' : 'rgba(255,255,255,0.10)';
        ctx.fillRect(bx, y, btnW, btnH);
        ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, y + 0.5, btnW - 1, btnH - 1);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
        ctx.fillText(label, bx + btnW / 2, y + btnH / 2 + 0.5);
        getOverlayHotspots().push({ kind: 'btn', action, x: bx, y, w: btnW, h: btnH });
        bx += btnW + padSm;
      };
      drawToggle('Walls', (o.showWalls !== false), 'toggle_walls');
      drawToggle('Sand', (o.showSand !== false), 'toggle_sand');
      drawToggle('Water', (o.showWater !== false), 'toggle_water');

      // Threshold presets and recompute
      const rx = px + panelW - pad - (btnW * 3 + padSm * 2);
      const by = y;
      const drawBtn = (label: string, action: string, x: number) => {
        ctx.fillStyle = 'rgba(255,255,255,0.10)';
        ctx.fillRect(x, by, btnW, btnH);
        ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.5, by + 0.5, btnW - 1, btnH - 1);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
        ctx.fillText(label, x + btnW / 2, by + btnH / 2 + 0.5);
        getOverlayHotspots().push({ kind: 'btn', action, x, y: by, w: btnW, h: btnH });
      };
      drawBtn('Looser', 'looser', rx);
      drawBtn('Stricter', 'stricter', rx + btnW + padSm);
      drawBtn('Recompute', 'recompute', rx + (btnW + padSm) * 2);

      // Accept/Cancel
      const bw = 120, bh = 30, gap = 12;
      const by2 = py + panelH - pad - bh;
      const okx = px + panelW - pad - bw * 2 - gap;
      const cxBtn = px + panelW - pad - bw;
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(okx, by2, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(okx, by2, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Accept', okx + bw / 2, by2 + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', action: 'accept', x: okx, y: by2, w: bw, h: bh });
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(cxBtn, by2, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(cxBtn, by2, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.font = '15px system-ui, sans-serif';
      ctx.fillText('Cancel', cxBtn + bw / 2, by2 + bh / 2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', action: 'cancel', x: cxBtn, y: by2, w: bw, h: bh });
    } else if (getUiOverlay().kind === 'loadLevels') {
      // Level Load overlay: filters + scrollable list + Load/Cancel
      const all = getUiOverlay().loadLevels ?? [];
      const padSm = 10;
      // Filters row
      const filters: Array<{ id: 'all'|'built-in'|'user'|'local'|'cloud'; label: string }>= [
        { id: 'all', label: 'All' },
        { id: 'built-in', label: 'Bundled' },
        { id: 'user', label: 'User' },
        { id: 'local', label: 'Local' },
        { id: 'cloud', label: 'Cloud' }
      ];
      const active = getUiOverlay().loadFilter || 'all';
      let fx = px + pad;
      const fy = cy;
      const fH = 28;
      for (const f of filters) {
        const fw = 100;
        const isActive = (active === f.id);
        const isHover = (getUiOverlay().hoverFilter === f.id);
        ctx.fillStyle = isActive ? 'rgba(100,150,200,0.8)' : (isHover ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.1)');
        ctx.fillRect(fx, fy, fw, fH);
        ctx.strokeStyle = isActive ? 'rgba(100,150,200,0.8)' : '#cfd2cf'; ctx.lineWidth = 1; ctx.strokeRect(fx + 0.5, fy + 0.5, fw - 1, fH - 1);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
        ctx.fillText(f.label, fx + fw/2, fy + fH/2 + 0.5);
        getOverlayHotspots().push({ kind: 'btn', action: `filter_${f.id}`, x: fx, y: fy, w: fw, h: fH });
        fx += fw + padSm;
      }
      // Search box on the right side of the filters row
      const searchW = 240;
      const searchX = px + panelW - pad - searchW;
      const searchY = fy;
      const searchH = fH;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(searchX, searchY, searchW, searchH);
      const searchFocused = !!getUiOverlay().loadSearchFocus;
      const searchHover = !!getUiOverlay().hoverSearch;
      ctx.strokeStyle = searchFocused ? '#ffffff' : (searchHover ? '#cfd2cf' : '#888888');
      ctx.lineWidth = 1; ctx.strokeRect(searchX + 0.5, searchY + 0.5, searchW - 1, searchH - 1);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
      const q = (getUiOverlay().loadSearch || '').toString();
      const placeholder = 'Search title or author…';
      const textToShow = q.length ? q : placeholder;
      ctx.globalAlpha = q.length ? 1.0 : 0.6;
      ctx.fillText(truncateText(ctx, textToShow, searchW - 16), searchX + 8, searchY + searchH/2 + 0.5);
      ctx.globalAlpha = 1.0;
      getOverlayHotspots().push({ kind: 'input', id: 'loadSearch', x: searchX, y: searchY, w: searchW, h: searchH });
      // Blinking caret when search is focused
      if (searchFocused) {
        const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
        if (Math.floor(now / 500) % 2 === 0) {
          const caretX = searchX + 8 + ctx.measureText(q).width + 2;
          const caretTop = searchY + 6;
          const caretBottom = searchY + searchH - 6;
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(caretX, caretTop); ctx.lineTo(caretX, caretBottom); ctx.stroke();
        }
      }
      // Inline hint
      ctx.fillStyle = '#aaaaaa';
      ctx.font = '12px system-ui, sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('Type to search • Enter to load • Esc to cancel', px + pad, fy + fH + 10);
      cy += fH + 12;

      // Filter items
      const filteredBySource = all.filter((it) => {
        if (active === 'all') return true;
        if (active === 'user') {
          const my = ((_deps.getUserProfile()?.name || '').trim().toLowerCase());
          return my ? ((it.author || '').toLowerCase() === my) : false;
        }
        return it.source === active;
      });
      const query = (getUiOverlay().loadSearch || '').toLowerCase().trim();
      const filtered = query ? filteredBySource.filter((it) => {
        const t = (it.title || '').toLowerCase();
        const a = (it.author || '').toLowerCase();
        return t.includes(query) || a.includes(query);
      }) : filteredBySource;

      // Layout: list on left, details on right
      const listW = Math.floor(panelW * 0.58);
      const detailW = panelW - listW - pad * 3;
      const listX = px + pad;
      const listY = cy;
      const rowH = 40; // UI_Design.md standard list row height
      const listH = panelH - (cy - py) - 80;
      const maxRows = Math.max(1, Math.floor(listH / rowH));
      const scroll = Math.max(0, Math.min(Math.max(0, filtered.length - maxRows), getUiOverlay().scrollOffset ?? 0));
      ctx.font = '16px system-ui, sans-serif';
      // Clamp selection to available items
      if ((getUiOverlay().selectedLevelIndex ?? 0) > Math.max(0, filtered.length - 1)) {
        getUiOverlay().selectedLevelIndex = Math.max(0, filtered.length - 1);
      }
      const selIdx = Math.max(0, Math.min(filtered.length - 1, getUiOverlay().selectedLevelIndex ?? 0));
      for (let vi = 0; vi < Math.min(filtered.length - scroll, maxRows); vi++) {
        const i = scroll + vi;
        const item = filtered[i];
        const iy = listY + vi * rowH;
        const selected = selIdx === i;
        const isHoverRow = (getUiOverlay().hoverLevelIndex === i);
        ctx.fillStyle = selected ? 'rgba(100,150,200,0.30)' : (isHoverRow ? 'rgba(255,255,255,0.10)' : 'rgba(255,255,255,0.05)');
        ctx.fillRect(listX, iy, listW, rowH - 2);
        ctx.strokeStyle = selected ? 'rgba(100,150,200,0.8)' : (isHoverRow ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.1)');
        ctx.lineWidth = 1;
        ctx.strokeRect(listX + 0.5, iy + 0.5, listW - 1, rowH - 2 - 1);
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
        const label = `${item.title} — ${item.author}`;
        ctx.fillText(truncateText(ctx, label, listW - 20), listX + 10, iy + (rowH - 2)/2 + 0.5);
        getOverlayHotspots().push({ kind: 'levelItem', index: i, x: listX, y: iy, w: listW, h: rowH - 2 });
      }

      // Right-side details
      const detX = listX + listW + pad;
      const detY = listY;
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fillRect(detX, detY, detailW, listH);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(detX + 0.5, detY + 0.5, detailW - 1, listH - 1);
      // Selected details text
      const idx = getUiOverlay().selectedLevelIndex ?? 0;
      if (filtered[idx]) {
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        const sel = filtered[idx];
        ctx.fillText(truncateText(ctx, sel.title, detailW - 20), detX + 10, detY + 10);
        ctx.fillStyle = '#aaaaaa';
        const meta2 = `by ${sel.author} • ${sel.source}${sel.lastModified ? ' • ' + new Date(sel.lastModified).toLocaleString() : ''}`;
        ctx.fillText(truncateText(ctx, meta2, detailW - 20), detX + 10, detY + 34);

        // Thumbnail preview box
        const prevX = detX + 10;
        const prevY = detY + 60;
        const prevW = detailW - 20;
        const prevH = Math.min(160, listH - 100);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(prevX, prevY, prevW, prevH);
        ctx.strokeStyle = '#cfd2cf'; ctx.strokeRect(prevX + 0.5, prevY + 0.5, prevW - 1, prevH - 1);
        try {
          const id = sel.id || `${sel.source}:${sel.title}`;
          let dataUrl = _deps.loadLevelThumbCache.get(id);
          if (!dataUrl) {
            dataUrl = _deps.generateLevelThumbnail(sel.data);
            _deps.loadLevelThumbCache.set(id, dataUrl);
          }
          if (dataUrl) {
            let img = _deps.loadLevelImageCache.get(id);
            if (!img) { img = new Image(); img.src = dataUrl; _deps.loadLevelImageCache.set(id, img); }
            if (img && (img.complete || (img as any).naturalWidth)) {
              // Fit image into preview rect with aspect preserved
              const imgW = (img as any).naturalWidth || 120;
              const imgH = (img as any).naturalHeight || 80;
              const scale = Math.min(prevW / imgW, prevH / imgH);
              const dw = Math.floor(imgW * scale), dh = Math.floor(imgH * scale);
              const dx = prevX + Math.floor((prevW - dw) / 2);
              const dy = prevY + Math.floor((prevH - dh) / 2);
              ctx.drawImage(img as any, dx, dy, dw, dh);
            }
          }
        } catch {}
      }

      // Buttons: Load, (Quick Play when not in editor), Cancel per UI_Design.md (standard height 28px)
      const bw = 110, bh = 28, gap = 12;
      const by = py + panelH - pad - bh;
      // Layout: [Play] [Load] [Cancel] when not in editor; otherwise [Load] [Cancel]
      const isEditor = _deps.getGameState() === 'levelEditor';
      const btnCount = isEditor ? 2 : 3;
      const loadX = isEditor ? (px + panelW - pad - bw * 2 - gap) : (px + panelW - pad - bw * 3 - gap * 2);
      const playX = isEditor ? -1 : (px + panelW - pad - bw * 2 - gap);
      const cancelX = px + panelW - pad - bw;
      const canLoad = filtered.length > 0;
      const loadHover = getUiOverlay().hoverBtn === 'load';
      ctx.fillStyle = canLoad ? (loadHover ? 'rgba(120,170,220,0.95)' : 'rgba(100,150,200,0.80)') : DISABLED_FILL;
      ctx.fillRect(loadX, by, bw, bh);
      ctx.strokeStyle = canLoad ? (loadHover ? 'rgba(120,170,220,0.95)' : 'rgba(100,150,200,0.80)') : DISABLED_BORDER; ctx.lineWidth = 1.5; ctx.strokeRect(loadX, by, bw, bh);
      ctx.fillStyle = canLoad ? '#ffffff' : '#999999'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
      ctx.fillText('Load', loadX + bw/2, by + bh/2 + 0.5);
      if (canLoad) getOverlayHotspots().push({ kind: 'btn', action: 'load', x: loadX, y: by, w: bw, h: bh });

      if (!isEditor) {
        const playHover = getUiOverlay().hoverBtn === 'play';
        ctx.fillStyle = canLoad ? (playHover ? 'rgba(136,212,255,0.95)' : 'rgba(136,212,255,0.80)') : DISABLED_FILL;
        ctx.fillRect(playX, by, bw, bh);
        ctx.strokeStyle = canLoad ? (playHover ? '#88d4ff' : '#88d4ff') : DISABLED_BORDER; ctx.lineWidth = 1.5; ctx.strokeRect(playX, by, bw, bh);
        ctx.fillStyle = canLoad ? '#0b3b14' : '#999999'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '14px system-ui, sans-serif';
        ctx.fillText('Play', playX + bw/2, by + bh/2 + 0.5);
        if (canLoad) getOverlayHotspots().push({ kind: 'btn', action: 'play', x: playX, y: by, w: bw, h: bh });
      }

      const cancelHover = getUiOverlay().hoverBtn === 'cancel';
      ctx.fillStyle = cancelHover ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.10)';
      ctx.fillRect(cancelX, by, bw, bh);
      ctx.strokeStyle = '#cfd2cf'; ctx.lineWidth = 1.5; ctx.strokeRect(cancelX, by, bw, bh);
      ctx.fillStyle = '#ffffff'; ctx.font = '14px system-ui, sans-serif'; ctx.fillText('Cancel', cancelX + bw/2, by + bh/2 + 0.5);
      getOverlayHotspots().push({ kind: 'btn', action: 'cancel', x: cancelX, y: by, w: bw, h: bh });

    } else if (getUiOverlay().kind === 'courseEditor') {
      // Course Editor UI - single screen with center-listed levels
      const courseData = getUiOverlay().courseData;
      if (!courseData) return;
      
      // Adjust panel size for Course Editor
      const editorPanelW = Math.min(800, _deps.getWIDTH() - 80);
      const editorPanelH = Math.min(600, _deps.getHEIGHT() - 120);
      
      // Recalculate position for larger panel
      px = Math.floor(_deps.getWIDTH() / 2 - editorPanelW / 2);
      py = Math.floor(_deps.getHEIGHT() / 2 - editorPanelH / 2);
      px = Math.max(margin, Math.min(_deps.getWIDTH() - editorPanelW - margin, px));
      py = Math.max(margin, Math.min(_deps.getHEIGHT() - editorPanelH - margin, py));
      
      // Redraw panel with new dimensions
      ctx.fillStyle = 'rgba(0,0,0,0.85)';
      ctx.fillRect(px, py, editorPanelW, editorPanelH);
      ctx.strokeStyle = '#cfd2cf';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px + 0.5, py + 0.5, editorPanelW - 1, editorPanelH - 1);
      
      // Title area
      ctx.fillStyle = '#ffffff';
      ctx.font = '20px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const titleText = getUiOverlay().courseEditingTitle ? 'Edit Course Name:' : getUiOverlay().title || 'Edit Course';
      ctx.fillText(titleText, px + pad, py + pad);
      
      let contentY = py + pad + 32;
      
      // Course title editing area
      if (getUiOverlay().courseEditingTitle) {
        const inputH = 32;
        const inputW = editorPanelW - pad * 2;
        const inputX = px + pad;
        
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.fillRect(inputX, contentY, inputW, inputH);
        ctx.strokeStyle = '#88d4ff';
        ctx.lineWidth = 2;
        ctx.strokeRect(inputX + 0.5, contentY + 0.5, inputW - 1, inputH - 1);
        
        ctx.fillStyle = '#ffffff';
        ctx.font = '16px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const editText = getUiOverlay().courseNewTitle || '';
        ctx.fillText(truncateText(ctx, editText, inputW - 16), inputX + 8, contentY + inputH / 2);
        
        // Cursor
        const textWidth = ctx.measureText(editText).width;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(inputX + 8 + textWidth + 2, contentY + 6);
        ctx.lineTo(inputX + 8 + textWidth + 2, contentY + inputH - 6);
        ctx.stroke();
        
        contentY += inputH + 16;
      }
      
      // Level list area
      const listStartY = contentY;
      const listEndY = py + editorPanelH - 80; // Leave space for buttons
      const listHeight = listEndY - listStartY;
      const rowHeight = 40;
      const maxVisibleRows = Math.floor(listHeight / rowHeight);
      
      ctx.fillStyle = '#ffffff';
      ctx.font = '16px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      
      // Render level rows with scrolling support
      const levels = courseData.levelIds || [];
      const levelTitles = courseData.levelTitles || [];
      const scrollOffset = getUiOverlay().scrollOffset ?? 0;
      const visibleLevels = levels.slice(scrollOffset, scrollOffset + maxVisibleRows);
      
      // Draw scrollbar if needed
      if (levels.length > maxVisibleRows) {
        const scrollbarX = px + editorPanelW - 20;
        const scrollbarY = listStartY;
        const scrollbarH = listHeight;
        const scrollbarW = 16;
        
        // Scrollbar track
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.fillRect(scrollbarX, scrollbarY, scrollbarW, scrollbarH);
        ctx.strokeStyle = '#cfd2cf';
        ctx.lineWidth = 1;
        ctx.strokeRect(scrollbarX + 0.5, scrollbarY + 0.5, scrollbarW - 1, scrollbarH - 1);
        
        // Scrollbar thumb
        const thumbHeight = Math.max(20, (maxVisibleRows / levels.length) * scrollbarH);
        const thumbY = scrollbarY + (scrollOffset / (levels.length - maxVisibleRows)) * (scrollbarH - thumbHeight);
        ctx.fillStyle = 'rgba(136, 212, 255, 0.6)';
        ctx.fillRect(scrollbarX + 2, thumbY, scrollbarW - 4, thumbHeight);
        ctx.strokeStyle = '#88d4ff';
        ctx.strokeRect(scrollbarX + 2.5, thumbY + 0.5, scrollbarW - 5, thumbHeight - 1);
      }
      
      const dragState = getUiOverlay().dragState;
      const isDragging = dragState?.isDragging;
      const dragIndex = dragState?.dragIndex;
      const targetIndex = dragState?.targetIndex;
      
      for (let i = 0; i < visibleLevels.length; i++) {
        const actualIndex = scrollOffset + i;
        const rowY = listStartY + i * rowHeight;
        const rowX = px + pad;
        const rowW = editorPanelW - pad * 2 - (levels.length > maxVisibleRows ? 24 : 0); // Account for scrollbar
        const isSelected = (getUiOverlay().selectedLevelIndex === actualIndex);
        const isBeingDragged = isDragging && dragIndex === actualIndex;
        
        // Draw drop indicator line if dragging
        if (isDragging && typeof targetIndex === 'number') {
          if (targetIndex === actualIndex) {
            // Draw drop line above this row
            ctx.strokeStyle = '#00ff00';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(rowX, rowY - 1);
            ctx.lineTo(rowX + rowW, rowY - 1);
            ctx.stroke();
          } else if (targetIndex === actualIndex + 1) {
            // Draw drop line below this row
            ctx.strokeStyle = '#00ff00';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(rowX, rowY + rowHeight - 2);
            ctx.lineTo(rowX + rowW, rowY + rowHeight - 2);
            ctx.stroke();
          }
        }
        
        // Row background
        ctx.fillStyle = isBeingDragged ? 'rgba(255,255,255,0.1)' : (isSelected ? 'rgba(136, 212, 255, 0.2)' : 'rgba(255,255,255,0.05)');
        ctx.fillRect(rowX, rowY, rowW, rowHeight - 2);
        
        // Row border
        ctx.strokeStyle = isBeingDragged ? '#ffaa00' : (isSelected ? '#88d4ff' : '#cfd2cf');
        ctx.lineWidth = isBeingDragged ? 2 : 1;
        ctx.strokeRect(rowX + 0.5, rowY + 0.5, rowW - 1, rowHeight - 2 - 1);
        
        // Level text
        ctx.fillStyle = isBeingDragged ? '#cccccc' : '#ffffff';
        ctx.font = '14px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const levelTitle = levelTitles[actualIndex] || levels[actualIndex] || 'level';
        ctx.fillText(truncateText(ctx, levelTitle, rowW - 24), rowX + 12, rowY + (rowHeight - 2) / 2);
        
        // Add hotspot for level selection
        getOverlayHotspots().push({ kind: 'levelItem', index: actualIndex, x: rowX, y: rowY, w: rowW, h: rowHeight - 2 });
      }
      
      
      // Control buttons (left side)
      const buttonY = py + editorPanelH - 60;
      const buttonH = 28;
      const buttonGap = 8;
      let buttonX = px + pad;
      
      // Rename Course button
      const renameBtnW = 120;
      ctx.fillStyle = 'rgba(255,165,0,0.2)';
      ctx.fillRect(buttonX, buttonY, renameBtnW, buttonH);
      ctx.strokeStyle = '#ffa500';
      ctx.lineWidth = 1;
      ctx.strokeRect(buttonX + 0.5, buttonY + 0.5, renameBtnW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.font = '13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('📝 Rename Course', buttonX + renameBtnW / 2, buttonY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'renameCourse', x: buttonX, y: buttonY, w: renameBtnW, h: buttonH });
      buttonX += renameBtnW + buttonGap;
      
      // Add Level button
      const addBtnW = 100;
      ctx.fillStyle = 'rgba(0,255,0,0.2)';
      ctx.fillRect(buttonX, buttonY, addBtnW, buttonH);
      ctx.strokeStyle = '#00ff00';
      ctx.lineWidth = 1;
      ctx.strokeRect(buttonX + 0.5, buttonY + 0.5, addBtnW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('➕ Add Level', buttonX + addBtnW / 2, buttonY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'addLevel', x: buttonX, y: buttonY, w: addBtnW, h: buttonH });
      buttonX += addBtnW + buttonGap;
      
      // Remove Level button
      const removeBtnW = 120;
      const hasSelection = (getUiOverlay().selectedLevelIndex ?? -1) >= 0;
      ctx.fillStyle = hasSelection ? 'rgba(255,0,0,0.2)' : DISABLED_FILL;
      ctx.fillRect(buttonX, buttonY, removeBtnW, buttonH);
       ctx.strokeStyle = hasSelection ? '#ff0000' : DISABLED_BORDER;
      ctx.lineWidth = 1;
      ctx.strokeRect(buttonX + 0.5, buttonY + 0.5, removeBtnW - 1, buttonH - 1);
      ctx.fillStyle = hasSelection ? '#ffffff' : '#999999';
      ctx.fillText('➖ Remove Level', buttonX + removeBtnW / 2, buttonY + buttonH / 2);
      if (hasSelection) {
        getOverlayHotspots().push({ kind: 'btn', action: 'removeLevel', x: buttonX, y: buttonY, w: removeBtnW, h: buttonH });
      }
      buttonX += removeBtnW + buttonGap;
      
      // Delete Course button
      const deleteBtnW = 120;
      ctx.fillStyle = 'rgba(139,0,0,0.3)';
      ctx.fillRect(buttonX, buttonY, deleteBtnW, buttonH);
      ctx.strokeStyle = '#8b0000';
      ctx.lineWidth = 1;
      ctx.strokeRect(buttonX + 0.5, buttonY + 0.5, deleteBtnW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('🗑️ Delete Course', buttonX + deleteBtnW / 2, buttonY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'deleteCourse', x: buttonX, y: buttonY, w: deleteBtnW, h: buttonH });
      
      // Save/Cancel buttons (bottom right)
      const saveCancelY = buttonY;
      const saveCancelW = 80;
      const saveCancelGap = 12;
      
      // Save button
      const saveX = px + editorPanelW - pad - saveCancelW * 2 - saveCancelGap;
      ctx.fillStyle = 'rgba(0,128,0,0.3)';
      ctx.fillRect(saveX, saveCancelY, saveCancelW, buttonH);
      ctx.strokeStyle = '#008000';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(saveX + 0.5, saveCancelY + 0.5, saveCancelW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText('Save', saveX + saveCancelW / 2, saveCancelY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'save', x: saveX, y: saveCancelY, w: saveCancelW, h: buttonH });
      
      // Cancel button
      const cancelX = px + editorPanelW - pad - saveCancelW;
      ctx.fillStyle = 'rgba(128,128,128,0.3)';
      ctx.fillRect(cancelX, saveCancelY, saveCancelW, buttonH);
      ctx.strokeStyle = '#808080';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cancelX + 0.5, saveCancelY + 0.5, saveCancelW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Cancel', cancelX + saveCancelW / 2, saveCancelY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'cancel', x: cancelX, y: saveCancelY, w: saveCancelW, h: buttonH });
    } else if (getUiOverlay().kind === 'courseCreator') {
      // Course Creator UI - matches Edit Course design
      const courses = getUiOverlay().courseList || [];
      
      // Adjust panel size for Course Creator
      const editorPanelW = Math.min(800, _deps.getWIDTH() - 80);
      const editorPanelH = Math.min(600, _deps.getHEIGHT() - 120);
      
      // Recalculate position for larger panel
      px = Math.floor(_deps.getWIDTH() / 2 - editorPanelW / 2);
      py = Math.floor(_deps.getHEIGHT() / 2 - editorPanelH / 2);
      px = Math.max(margin, Math.min(_deps.getWIDTH() - editorPanelW - margin, px));
      py = Math.max(margin, Math.min(_deps.getHEIGHT() - editorPanelH - margin, py));
      
      // Redraw panel with new dimensions
      ctx.fillStyle = 'rgba(0,0,0,0.85)';
      ctx.fillRect(px, py, editorPanelW, editorPanelH);
      ctx.strokeStyle = '#cfd2cf';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px + 0.5, py + 0.5, editorPanelW - 1, editorPanelH - 1);
      
      // Title area
      ctx.fillStyle = '#ffffff';
      ctx.font = '20px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(getUiOverlay().title || 'Course Creator', px + pad, py + pad);
      
      let contentY = py + pad + 32;
      
      // Course list area
      const listStartY = contentY;
      const listEndY = py + editorPanelH - 80; // Leave space for buttons
      const listHeight = listEndY - listStartY;
      const rowHeight = 40;
      const maxVisibleRows = Math.floor(listHeight / rowHeight);
      
      ctx.fillStyle = '#ffffff';
      ctx.font = '16px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      
      // Render course rows with scrolling support
      const totalItems = courses.length + 1; // +1 for "New Course" item
      const scrollOffset = getUiOverlay().courseScrollOffset ?? 0;
      const visibleItems = [];
      
      // Add existing courses
      for (let i = scrollOffset; i < Math.min(courses.length, scrollOffset + maxVisibleRows); i++) {
        if (i >= 0) visibleItems.push({ type: 'course', index: i, data: courses[i] });
      }
      
      // Add "New Course" item if it should be visible
      const newCourseIndex = courses.length;
      if (newCourseIndex >= scrollOffset && visibleItems.length < maxVisibleRows) {
        visibleItems.push({ type: 'newCourse', index: newCourseIndex, data: null });
      }
      
      // Draw scrollbar if needed
      if (totalItems > maxVisibleRows) {
        const scrollbarX = px + editorPanelW - 20;
        const scrollbarY = listStartY;
        const scrollbarH = listHeight;
        const scrollbarW = 16;
        
        // Scrollbar track
        ctx.fillStyle = 'rgba(255,255,255,0.1)';
        ctx.fillRect(scrollbarX, scrollbarY, scrollbarW, scrollbarH);
        ctx.strokeStyle = DISABLED_BORDER;
        ctx.lineWidth = 1;
        ctx.strokeRect(scrollbarX + 0.5, scrollbarY + 0.5, scrollbarW - 1, scrollbarH - 1);
        
        // Scrollbar thumb
        const thumbHeight = Math.max(20, (maxVisibleRows / totalItems) * scrollbarH);
        const thumbY = scrollbarY + (scrollOffset / (totalItems - maxVisibleRows)) * (scrollbarH - thumbHeight);
        ctx.fillStyle = 'rgba(136, 212, 255, 0.6)';
        ctx.fillRect(scrollbarX + 2, thumbY, scrollbarW - 4, thumbHeight);
        ctx.strokeStyle = '#88d4ff';
        ctx.strokeRect(scrollbarX + 2.5, thumbY + 0.5, scrollbarW - 5, thumbHeight - 1);
      }
      
      for (let i = 0; i < visibleItems.length; i++) {
        const item = visibleItems[i];
        const rowY = listStartY + i * rowHeight;
        const rowX = px + pad;
        const rowW = editorPanelW - pad * 2 - (totalItems > maxVisibleRows ? 24 : 0); // Account for scrollbar
        const isSelected = (getUiOverlay().selectedCourseIndex === item.index);
        
        // Row background
        ctx.fillStyle = isSelected ? 'rgba(136, 212, 255, 0.2)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(rowX, rowY, rowW, rowHeight - 2);
        
        // Row border
        ctx.strokeStyle = isSelected ? '#88d4ff' : '#cfd2cf';
        ctx.lineWidth = 1;
        ctx.strokeRect(rowX + 0.5, rowY + 0.5, rowW - 1, rowHeight - 2 - 1);
        
        // Item text
        ctx.fillStyle = '#ffffff';
        ctx.font = '14px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        
        let itemText = '';
        if (item.type === 'course' && item.data) {
          const course = item.data;
          itemText = `${course.title} (${course.levelIds.length} levels)`;
        } else if (item.type === 'newCourse') {
          itemText = '➕ New Course…';
          ctx.fillStyle = '#90EE90'; // Light green for new course option
        }
        
        ctx.fillText(truncateText(ctx, itemText, rowW - 24), rowX + 12, rowY + (rowHeight - 2) / 2);
        
        // Add hotspot for item selection
        getOverlayHotspots().push({ kind: 'listItem', index: item.index, x: rowX, y: rowY, w: rowW, h: rowHeight - 2 });
      }
      
      // Control buttons (bottom area)
      const buttonY = py + editorPanelH - 60;
      const buttonH = 28;
      const buttonGap = 8;
      let buttonX = px + pad;
      
      // Edit Course button (only enabled if a course is selected)
      const editBtnW = 120;
      const hasSelection = (getUiOverlay().selectedCourseIndex ?? -1) >= 0 && (getUiOverlay().selectedCourseIndex ?? -1) < courses.length;
      ctx.fillStyle = hasSelection ? 'rgba(0,128,255,0.2)' : DISABLED_FILL;
      ctx.fillRect(buttonX, buttonY, editBtnW, buttonH);
      ctx.strokeStyle = hasSelection ? '#0080ff' : DISABLED_BORDER;
      ctx.lineWidth = 1;
      ctx.strokeRect(buttonX + 0.5, buttonY + 0.5, editBtnW - 1, buttonH - 1);
      ctx.fillStyle = hasSelection ? '#ffffff' : '#999999';
      ctx.font = '13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('📝 Edit Course', buttonX + editBtnW / 2, buttonY + buttonH / 2);
      if (hasSelection) {
        getOverlayHotspots().push({ kind: 'btn', action: 'editCourse', x: buttonX, y: buttonY, w: editBtnW, h: buttonH });
      }
      buttonX += editBtnW + buttonGap;
      
      // New Course button
      const newBtnW = 120;
      ctx.fillStyle = 'rgba(0,255,0,0.2)';
      ctx.fillRect(buttonX, buttonY, newBtnW, buttonH);
      ctx.strokeStyle = '#00ff00';
      ctx.lineWidth = 1;
      ctx.strokeRect(buttonX + 0.5, buttonY + 0.5, newBtnW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('➕ New Course', buttonX + newBtnW / 2, buttonY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'newCourse', x: buttonX, y: buttonY, w: newBtnW, h: buttonH });
      buttonX += newBtnW + buttonGap;
      
      // Delete Course button
      const deleteBtnW = 120;
      ctx.fillStyle = hasSelection ? 'rgba(139,0,0,0.3)' : DISABLED_FILL;
      ctx.fillRect(buttonX, buttonY, deleteBtnW, buttonH);
      ctx.strokeStyle = hasSelection ? '#8b0000' : DISABLED_BORDER;
      ctx.lineWidth = 1;
      ctx.strokeRect(buttonX + 0.5, buttonY + 0.5, deleteBtnW - 1, buttonH - 1);
      ctx.fillStyle = hasSelection ? '#ffffff' : '#999999';
      ctx.fillText('🗑️ Delete Course', buttonX + deleteBtnW / 2, buttonY + buttonH / 2);
      if (hasSelection) {
        getOverlayHotspots().push({ kind: 'btn', action: 'deleteCourse', x: buttonX, y: buttonY, w: deleteBtnW, h: buttonH });
      }
      
      // Cancel button (bottom right)
      const cancelBtnY = buttonY;
      const cancelBtnW = 80;
      const cancelX = px + editorPanelW - pad - cancelBtnW;
      ctx.fillStyle = 'rgba(128,128,128,0.3)';
      ctx.fillRect(cancelX, cancelBtnY, cancelBtnW, buttonH);
      ctx.strokeStyle = '#808080';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cancelX + 0.5, cancelBtnY + 0.5, cancelBtnW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText('Cancel', cancelX + cancelBtnW / 2, cancelBtnY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'cancel', x: cancelX, y: cancelBtnY, w: cancelBtnW, h: buttonH });
    } else if (getUiOverlay().kind === 'annotateScreenshot') {
      // Annotation overlay for manual screenshot tracing
      const pad = 20;
      
      // Tool palette on the left
      const toolsW = 150;
      const toolsX = px + pad;
      const toolsY = py + titleH + pad;
      const toolsH = panelH - titleH - pad * 3 - 40; // Leave space for buttons
      
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.fillRect(toolsX, toolsY, toolsW, toolsH);
      ctx.strokeStyle = '#cfd2cf';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(toolsX + 0.5, toolsY + 0.5, toolsW - 1, toolsH - 1);
      
      // Tool buttons with counts
      const data = getUiOverlay().annotationData;
      const tools = [
        { id: 'select', label: '🖱️ Select/Edit', color: '#FFFFFF' },
        { id: 'walls', label: `🧱 Walls (${data?.walls?.length || 0})`, color: '#888888' },
        { id: 'water', label: `💧 Water (${data?.water?.length || 0})`, color: '#4169E1' },
        { id: 'sand', label: `🏖️ Sand (${data?.sand?.length || 0})`, color: '#F4A460' },
        { id: 'hills', label: `⛰️ Hills (${data?.hills?.length || 0})`, color: '#8B4513' },
        { id: 'posts', label: `📍 Posts (${data?.posts?.length || 0})`, color: '#FFD700' },
        { id: 'fairway', label: `🟢 Fairway ${data?.fairway ? '✓' : ''}`, color: '#228B22' },
        { id: 'tee', label: `🏌️ Tee ${data?.tee ? '✓' : ''}`, color: '#00FF00' },
        { id: 'cup', label: `🕳️ Cup ${data?.cup ? '✓' : ''}`, color: '#000000' }
      ];
      
      let toolY = toolsY + 10;
      const toolH = 30;
      const currentTool = getUiOverlay().currentTool || 'walls';
      
      for (const tool of tools) {
        const isSelected = currentTool === tool.id;
        ctx.fillStyle = isSelected ? 'rgba(100,150,200,0.4)' : 'rgba(255,255,255,0.1)';
        ctx.fillRect(toolsX + 5, toolY, toolsW - 10, toolH);
        ctx.strokeStyle = isSelected ? '#64a8c8' : '#cfd2cf';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(toolsX + 5.5, toolY + 0.5, toolsW - 11, toolH - 1);
        
        ctx.fillStyle = '#ffffff';
        ctx.font = '12px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tool.label, toolsX + 10, toolY + toolH / 2);
        
        getOverlayHotspots().push({ kind: 'btn', action: `tool_${tool.id}`, x: toolsX + 5, y: toolY, w: toolsW - 10, h: toolH });
        toolY += toolH + 5;
      }
      
      // Clear/Undo button
      toolY += 10; // Add some spacing
      const clearH = 25;
      ctx.fillStyle = 'rgba(255,100,100,0.3)';
      ctx.fillRect(toolsX + 5, toolY, toolsW - 10, clearH);
      ctx.strokeStyle = '#ff6464';
      ctx.lineWidth = 1;
      ctx.strokeRect(toolsX + 5.5, toolY + 0.5, toolsW - 11, clearH - 1);
      
      ctx.fillStyle = '#ffffff';
      ctx.font = '11px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🗑️ Clear All', toolsX + toolsW / 2, toolY + clearH / 2);
      
      getOverlayHotspots().push({ kind: 'btn', action: 'clear_all', x: toolsX + 5, y: toolY, w: toolsW - 10, h: clearH });
      
      // Delete Selected button (only show if something is selected)
      if (getUiOverlay().selectedItem) {
        toolY += clearH + 5;
        const deleteH = 25;
        ctx.fillStyle = 'rgba(255,50,50,0.4)';
        ctx.fillRect(toolsX + 5, toolY, toolsW - 10, deleteH);
        ctx.strokeStyle = '#ff3232';
        ctx.lineWidth = 1;
        ctx.strokeRect(toolsX + 5.5, toolY + 0.5, toolsW - 11, deleteH - 1);
        
        ctx.fillStyle = '#ffffff';
        ctx.font = '11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('❌ Delete Selected', toolsX + toolsW / 2, toolY + deleteH / 2);
        
        getOverlayHotspots().push({ kind: 'btn', action: 'delete_selected', x: toolsX + 5, y: toolY, w: toolsW - 10, h: deleteH });
      }
      
      // Canvas area on the right
      const canvasX = toolsX + toolsW + pad;
      const canvasY = toolsY;
      const canvasW = panelW - toolsW - pad * 3;
      const canvasH = toolsH;
      
      // Draw the screenshot image if available
      const annotCanvas = getUiOverlay().annotationCanvas;
      if (annotCanvas) {
        const scale = Math.min(canvasW / annotCanvas.width, canvasH / annotCanvas.height);
        const drawW = annotCanvas.width * scale;
        const drawH = annotCanvas.height * scale;
        const drawX = canvasX + (canvasW - drawW) / 2;
        const drawY = canvasY + (canvasH - drawH) / 2;
        
        ctx.drawImage(annotCanvas, drawX, drawY, drawW, drawH);
        
        // Store canvas info for mouse handling
        (getUiOverlay() as any).canvasInfo = { x: drawX, y: drawY, w: drawW, h: drawH, scale };
        
        // Draw annotations on top of the image
        const _annotData = getUiOverlay().annotationData;
        if (_annotData) {
          const data = _annotData;
          const scale = (getUiOverlay() as any).canvasInfo.scale;
          
          // Helper function to convert image coordinates to screen coordinates
          const toScreen = (x: number, y: number) => ({
            x: drawX + x * scale,
            y: drawY + y * scale
          });
          
          // Draw completed polygons
          const drawPolygon = (points: Array<{ x: number; y: number }>, color: string, alpha: number = 0.3) => {
            if (points.length < 2) return;
            
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.fillStyle = color;
            ctx.strokeStyle = color;
            ctx.lineWidth = 2;
            
            ctx.beginPath();
            const first = toScreen(points[0].x, points[0].y);
            ctx.moveTo(first.x, first.y);
            
            for (let i = 1; i < points.length; i++) {
              const p = toScreen(points[i].x, points[i].y);
              ctx.lineTo(p.x, p.y);
            }
            
            if (points.length >= 3) {
              ctx.closePath();
              ctx.fill();
            }
            ctx.stroke();
            ctx.restore();
          };
          
          // Draw walls (gray)
          for (let i = 0; i < data.walls.length; i++) {
            const wall = data.walls[i];
            const isSelected = getUiOverlay().selectedItem?.type === 'walls' && getUiOverlay().selectedItem?.index === i;
            drawPolygon(wall.points, '#888888', isSelected ? 0.6 : 0.4);
            if (isSelected) {
              // Draw selection outline
              ctx.save();
              ctx.strokeStyle = '#FFFF00';
              ctx.lineWidth = 3;
              ctx.setLineDash([8, 4]);
              ctx.beginPath();
              const first = toScreen(wall.points[0].x, wall.points[0].y);
              ctx.moveTo(first.x, first.y);
              for (let j = 1; j < wall.points.length; j++) {
                const p = toScreen(wall.points[j].x, wall.points[j].y);
                ctx.lineTo(p.x, p.y);
              }
              ctx.closePath();
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
          }
          
          // Draw water (blue)
          for (let i = 0; i < data.water.length; i++) {
            const water = data.water[i];
            const isSelected = getUiOverlay().selectedItem?.type === 'water' && getUiOverlay().selectedItem?.index === i;
            drawPolygon(water.points, '#4169E1', isSelected ? 0.6 : 0.4);
            if (isSelected) {
              // Draw selection outline
              ctx.save();
              ctx.strokeStyle = '#FFFF00';
              ctx.lineWidth = 3;
              ctx.setLineDash([8, 4]);
              ctx.beginPath();
              const first = toScreen(water.points[0].x, water.points[0].y);
              ctx.moveTo(first.x, first.y);
              for (let j = 1; j < water.points.length; j++) {
                const p = toScreen(water.points[j].x, water.points[j].y);
                ctx.lineTo(p.x, p.y);
              }
              ctx.closePath();
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
          }
          
          // Draw sand (tan)
          for (let i = 0; i < data.sand.length; i++) {
            const sand = data.sand[i];
            const isSelected = getUiOverlay().selectedItem?.type === 'sand' && getUiOverlay().selectedItem?.index === i;
            drawPolygon(sand.points, '#F4A460', isSelected ? 0.6 : 0.4);
            if (isSelected) {
              // Draw selection outline
              ctx.save();
              ctx.strokeStyle = '#FFFF00';
              ctx.lineWidth = 3;
              ctx.setLineDash([8, 4]);
              ctx.beginPath();
              const first = toScreen(sand.points[0].x, sand.points[0].y);
              ctx.moveTo(first.x, first.y);
              for (let j = 1; j < sand.points.length; j++) {
                const p = toScreen(sand.points[j].x, sand.points[j].y);
                ctx.lineTo(p.x, p.y);
              }
              ctx.closePath();
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
          }
          
          // Draw hills (brown)
          for (let i = 0; i < data.hills.length; i++) {
            const hill = data.hills[i];
            const isSelected = getUiOverlay().selectedItem?.type === 'hills' && getUiOverlay().selectedItem?.index === i;
            drawPolygon(hill.points, '#8B4513', isSelected ? 0.6 : 0.4);
            if (isSelected) {
              // Draw selection outline
              ctx.save();
              ctx.strokeStyle = '#FFFF00';
              ctx.lineWidth = 3;
              ctx.setLineDash([8, 4]);
              ctx.beginPath();
              const first = toScreen(hill.points[0].x, hill.points[0].y);
              ctx.moveTo(first.x, first.y);
              for (let j = 1; j < hill.points.length; j++) {
                const p = toScreen(hill.points[j].x, hill.points[j].y);
                ctx.lineTo(p.x, p.y);
              }
              ctx.closePath();
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
          }
          
          // Draw fairway (green)
          if (data.fairway) {
            const isSelected = getUiOverlay().selectedItem?.type === 'fairway';
            drawPolygon(data.fairway.points, '#228B22', isSelected ? 0.4 : 0.2);
            if (isSelected) {
              // Draw selection outline
              ctx.save();
              ctx.strokeStyle = '#FFFF00';
              ctx.lineWidth = 3;
              ctx.setLineDash([8, 4]);
              ctx.beginPath();
              const first = toScreen(data.fairway.points[0].x, data.fairway.points[0].y);
              ctx.moveTo(first.x, first.y);
              for (let j = 1; j < data.fairway.points.length; j++) {
                const p = toScreen(data.fairway.points[j].x, data.fairway.points[j].y);
                ctx.lineTo(p.x, p.y);
              }
              ctx.closePath();
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
          }
          
          // Draw posts (yellow circles)
          for (let i = 0; i < data.posts.length; i++) {
            const post = data.posts[i];
            const isSelected = getUiOverlay().selectedItem?.type === 'posts' && getUiOverlay().selectedItem?.index === i;
            const p = toScreen(post.x, post.y);
            
            ctx.fillStyle = '#FFD700';
            ctx.strokeStyle = '#FFD700';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(p.x, p.y, post.r * scale, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            
            if (isSelected) {
              // Draw selection ring
              ctx.strokeStyle = '#FFFF00';
              ctx.lineWidth = 3;
              ctx.setLineDash([6, 3]);
              ctx.beginPath();
              ctx.arc(p.x, p.y, (post.r + 4) * scale, 0, Math.PI * 2);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }
          
          // Draw tee (bright green circle)
          if (data.tee) {
            const isSelected = getUiOverlay().selectedItem?.type === 'tee';
            const p = toScreen(data.tee.x, data.tee.y);
            ctx.fillStyle = '#00FF00';
            ctx.strokeStyle = '#00FF00';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(p.x, p.y, data.tee.r * scale, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            
            if (isSelected) {
              // Draw selection ring
              ctx.strokeStyle = '#FFFF00';
              ctx.lineWidth = 3;
              ctx.setLineDash([6, 3]);
              ctx.beginPath();
              ctx.arc(p.x, p.y, (data.tee.r + 4) * scale, 0, Math.PI * 2);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }
          
          // Draw cup (black circle)
          if (data.cup) {
            const isSelected = getUiOverlay().selectedItem?.type === 'cup';
            const p = toScreen(data.cup.x, data.cup.y);
            ctx.fillStyle = '#000000';
            ctx.strokeStyle = '#000000';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(p.x, p.y, data.cup.r * scale, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            
            if (isSelected) {
              // Draw selection ring
              ctx.strokeStyle = '#FFFF00';
              ctx.lineWidth = 3;
              ctx.setLineDash([6, 3]);
              ctx.beginPath();
              ctx.arc(p.x, p.y, (data.cup.r + 4) * scale, 0, Math.PI * 2);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }
          
          // Draw current path being drawn
          const _curPath = getUiOverlay().currentPath;
          if (getUiOverlay().isDrawing && _curPath && _curPath.length > 0) {
            const currentTool = getUiOverlay().currentTool || 'walls';
            const toolColors: Record<string, string> = {
              walls: '#888888',
              water: '#4169E1',
              sand: '#F4A460',
              hills: '#8B4513',
              fairway: '#228B22'
            };
            
            const color = toolColors[currentTool] || '#888888';
            ctx.strokeStyle = color;
            ctx.lineWidth = 3;
            ctx.setLineDash([5, 5]); // Dashed line for current path
            
            ctx.beginPath();
            const first = toScreen(_curPath[0].x, _curPath[0].y);
            ctx.moveTo(first.x, first.y);
            
            for (let i = 1; i < _curPath.length; i++) {
              const p = toScreen(_curPath[i].x, _curPath[i].y);
              ctx.lineTo(p.x, p.y);
            }
            ctx.stroke();
            ctx.setLineDash([]); // Reset line dash
            
            // Draw points
            ctx.fillStyle = color;
            for (const point of _curPath) {
              const p = toScreen(point.x, point.y);
              ctx.beginPath();
              ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        
        // Canvas border
        ctx.strokeStyle = '#cfd2cf';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(drawX - 1, drawY - 1, drawW + 2, drawH + 2);
        
        // Add canvas as hotspot for drawing
        getOverlayHotspots().push({ kind: 'canvas', x: drawX, y: drawY, w: drawW, h: drawH });
      } else {
        // Placeholder
        ctx.fillStyle = 'rgba(100,100,100,0.3)';
        ctx.fillRect(canvasX, canvasY, canvasW, canvasH);
        ctx.strokeStyle = '#cfd2cf';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(canvasX + 0.5, canvasY + 0.5, canvasW - 1, canvasH - 1);
        
        ctx.fillStyle = '#ffffff';
        ctx.font = '16px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Loading image...', canvasX + canvasW / 2, canvasY + canvasH / 2);
      }
      
      // Instructions
      ctx.fillStyle = '#aaaaaa';
      ctx.font = '12px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const instrY = py + panelH - 75;
      
      const selectedTool = getUiOverlay().currentTool || 'walls';
      const isDrawing = getUiOverlay().isDrawing;
      
      if (isDrawing) {
        ctx.fillText(`Drawing ${selectedTool} polygon... Click to add points, Enter to complete, Esc to cancel`, px + pad, instrY);
        const pointCount = getUiOverlay().currentPath?.length || 0;
        ctx.fillText(`Current polygon: ${pointCount} points (minimum 3 needed to complete)`, px + pad, instrY + 15);
      } else if (selectedTool === 'select') {
        const _selItem = getUiOverlay().selectedItem;
        if (_selItem) {
          ctx.fillText(`Selected: ${_selItem.type} ${_selItem.type === 'posts' ? (_selItem.index ?? 0) + 1 : ''} • Delete key or button to remove • Esc to deselect`, px + pad, instrY);
        } else {
          ctx.fillText('SELECT mode: Click on any annotation to select it for editing or deletion', px + pad, instrY);
        }
        ctx.fillText('Switch tools to draw new elements • Yellow highlight shows selected item', px + pad, instrY + 15);
      } else {
        if (selectedTool === 'tee' || selectedTool === 'cup' || selectedTool === 'posts') {
          ctx.fillText(`${selectedTool.toUpperCase()} tool: Click once on the image to place`, px + pad, instrY);
        } else if (selectedTool === 'walls') {
          ctx.fillText('WALLS tool: Draw multiple polygons for complex boundaries (outer walls, inner walls, etc.)', px + pad, instrY);
        } else {
          ctx.fillText(`${selectedTool.toUpperCase()} tool: Click to start drawing polygon, Enter to complete, Esc to cancel`, px + pad, instrY);
        }
        ctx.fillText('Use Select tool to edit existing annotations • Accept when done • Esc to cancel', px + pad, instrY + 15);
      }
      
      // Bottom buttons
      const buttonY = py + panelH - 35;
      const buttonH = 25;
      const buttonGap = 10;
      
      // Accept button
      const acceptW = 80;
      const acceptX = px + panelW - pad - acceptW - buttonGap - 80; // Leave space for Cancel
      ctx.fillStyle = 'rgba(0,128,0,0.3)';
      ctx.fillRect(acceptX, buttonY, acceptW, buttonH);
      ctx.strokeStyle = '#008000';
      ctx.lineWidth = 1;
      ctx.strokeRect(acceptX + 0.5, buttonY + 0.5, acceptW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.font = '13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Accept', acceptX + acceptW / 2, buttonY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'accept', x: acceptX, y: buttonY, w: acceptW, h: buttonH });
      
      // Cancel button
      const cancelW = 80;
      const cancelX = px + panelW - pad - cancelW;
      ctx.fillStyle = 'rgba(128,0,0,0.3)';
      ctx.fillRect(cancelX, buttonY, cancelW, buttonH);
      ctx.strokeStyle = '#800000';
      ctx.lineWidth = 1;
      ctx.strokeRect(cancelX + 0.5, buttonY + 0.5, cancelW - 1, buttonH - 1);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Cancel', cancelX + cancelW / 2, buttonY + buttonH / 2);
      getOverlayHotspots().push({ kind: 'btn', action: 'cancel', x: cancelX, y: buttonY, w: cancelW, h: buttonH });
    }
  }
}
