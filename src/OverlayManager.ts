// OverlayManager.ts — Extracted from main.ts (M1 Stage 1)
// Manages overlay UI state, show* functions, and input handlers.
// renderGlobalOverlays remains in main.ts and reads state via exported getters.

import { computePolysFromThresholds, buildDefaultThresholds, importLevelFromAnnotations, AnnotationData, AnnotationOptions, findAnnotationAtPoint } from './editor/importScreenshot';
import type { Level } from './types.js';

// Dependencies injected from main.ts via initOverlayManager()
interface OverlayManagerDeps {
  getWIDTH: () => number;
  getHEIGHT: () => number;
  worldFromEvent: (e: MouseEvent) => { x: number; y: number };
  getCanvas: () => HTMLCanvasElement;
  loadLevelFromData: (data: any) => Promise<void>;
}

let _deps: OverlayManagerDeps;

/** Inject runtime dependencies and register event listeners. Call once at startup. */
export function initOverlayManager(d: OverlayManagerDeps): void {
  _deps = d;
  // Register capture-phase event listeners for overlay input interception
  const canvas = _deps.getCanvas();
  window.addEventListener('keyup', swallowOverlayKey, true);
  window.addEventListener('keypress', swallowOverlayKey as any, true);
  document.addEventListener('keypress', swallowOverlayKey as any, true);
  try { canvas.addEventListener('keypress', swallowOverlayKey as any, true); } catch {}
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
                const normOpts = {
                  ...opts,
                  sourceWidth: canvas.width,
                  sourceHeight: canvas.height
                } as any;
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
        } as UiOverlayState;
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
            uiOverlay = { kind: 'none' } as any;
            return;
          }
          if (a === 'cancel') {
            uiOverlay.resolve?.(null);
            uiOverlay = { kind: 'none' } as any;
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
            const tool = action.replace('tool_', '') as any;
            uiOverlay.currentTool = tool;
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
            const f = action.replace('filter_', '') as any;
            uiOverlay.loadFilter = f;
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
          if (a === 'load' || a === 'play' || a === 'cancel') uiOverlay.hoverBtn = a as any;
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
