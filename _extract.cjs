const fs = require('fs');
const src = fs.readFileSync('src/main.ts', 'utf8');
const lines = src.split(/\r?\n/);

function getLines(start, end) {
  return lines.slice(start - 1, end);
}

const parts = [];

// === HEADER ===
parts.push(
  '// OverlayManager.ts \u2014 Extracted from main.ts (M1 Stage 1)',
  '// Manages overlay UI state, show* functions, and input handlers.',
  '// renderGlobalOverlays remains in main.ts and reads state via exported getters.',
  '',
  "import { computePolysFromThresholds, buildDefaultThresholds, importLevelFromAnnotations, AnnotationData, AnnotationOptions, findAnnotationAtPoint } from './editor/importScreenshot';",
  "import type { Level } from './types.js';",
  '',
  '// Dependencies injected from main.ts via initOverlayManager()',
  'interface OverlayManagerDeps {',
  '  getWIDTH: () => number;',
  '  getHEIGHT: () => number;',
  '  worldFromEvent: (e: MouseEvent) => { x: number; y: number };',
  '  getCanvas: () => HTMLCanvasElement;',
  '  loadLevelFromData: (data: any) => Promise<void>;',
  '}',
  '',
  'let _deps: OverlayManagerDeps;',
  '',
  '/** Inject runtime dependencies and register event listeners. Call once at startup. */',
  'export function initOverlayManager(d: OverlayManagerDeps): void {',
  '  _deps = d;',
  '  // Register capture-phase event listeners for overlay input interception',
  '  const canvas = _deps.getCanvas();',
  "  window.addEventListener('keyup', swallowOverlayKey, true);",
  "  window.addEventListener('keypress', swallowOverlayKey as any, true);",
  "  document.addEventListener('keypress', swallowOverlayKey as any, true);",
  "  try { canvas.addEventListener('keypress', swallowOverlayKey as any, true); } catch {}",
  "  canvas.addEventListener('mousedown', handleOverlayMouseDown, { capture: true });",
  "  canvas.addEventListener('mousemove', handleOverlayMouseMove, { capture: true });",
  '}',
  ''
);

// === TYPES (205-303) ===
parts.push('// --- Types ---');
const typesBlock = getLines(205, 303);
typesBlock[0] = 'export ' + typesBlock[0];
typesBlock[1] = 'export ' + typesBlock[1];
typesBlock[2] = 'export ' + typesBlock[2];
typesBlock[3] = 'export ' + typesBlock[3];
parts.push(...typesBlock);
parts.push('');

// === STATE (305-307) ===
parts.push('// --- State ---');
parts.push(...getLines(305, 307));
parts.push('');

// === STATE ACCESSORS ===
parts.push(
  '// --- State accessors (for main.ts renderGlobalOverlays and other consumers) ---',
  'export function getUiOverlay(): UiOverlayState { return uiOverlay; }',
  'export function setUiOverlay(state: UiOverlayState): void { uiOverlay = state; }',
  'export function getUiToasts(): UiToast[] { return uiToasts; }',
  'export function setUiToasts(toasts: UiToast[]): void { uiToasts = toasts; }',
  'export function getOverlayHotspots(): OverlayHotspot[] { return overlayHotspots; }',
  'export function setOverlayHotspots(hs: OverlayHotspot[]): void { overlayHotspots = hs; }',
  'export function getCourseSelectHotspots(): CourseSelectHotspot[] { return courseSelectHotspots; }',
  'export function setCourseSelectHotspots(hs: CourseSelectHotspot[]): void { courseSelectHotspots = hs; }',
  ''
);

// === CORE OVERLAY FUNCTIONS (309-320) ===
parts.push('// --- Core overlay functions ---');
const coreFns = getLines(309, 320);
coreFns[0] = 'export ' + coreFns[0]; // isOverlayActive
for (let i = 0; i < coreFns.length; i++) {
  if (coreFns[i].startsWith('function showUiToast')) coreFns[i] = 'export ' + coreFns[i];
  if (coreFns[i].startsWith('function showUiConfirm')) coreFns[i] = 'export ' + coreFns[i];
}
parts.push(...coreFns);
parts.push('');

// === ANNOTATE + IMPORT REVIEW (398-512) ===
parts.push('// --- Annotation & Import Review overlays ---');
const annotateBlock = getLines(398, 512);
for (let i = 0; i < annotateBlock.length; i++) {
  if (annotateBlock[i].startsWith('async function showUiImportReview')) {
    annotateBlock[i] = 'export ' + annotateBlock[i];
  }
  // showAnnotateScreenshot already has export
}
parts.push(...annotateBlock);
parts.push('');

// === SHOW FUNCTIONS (514-583) ===
parts.push('// --- Show overlay functions ---');
const showFns = getLines(514, 583);
for (let i = 0; i < showFns.length; i++) {
  if (showFns[i].startsWith('function showUi')) showFns[i] = 'export ' + showFns[i];
}
parts.push(...showFns);
parts.push('');

// === HANDLE OVERLAY KEY (586-858) ===
parts.push('// --- Overlay input handling ---');
const keyHandler = getLines(586, 858);
keyHandler[0] = 'export ' + keyHandler[0];
for (let i = 0; i < keyHandler.length; i++) {
  keyHandler[i] = keyHandler[i].replace(/\bHEIGHT\b/g, '_deps.getHEIGHT()');
}
parts.push(...keyHandler);
parts.push('// handleOverlayKey is called via handleGlobalKeyDown (registered once at bottom of main.ts)');
parts.push('');

// === SWALLOW OVERLAY KEY (862-867) ===
parts.push("// Swallow keyup/keypress when an overlay is active so other global handlers don't fire");
const swallowFn = getLines(862, 867);
swallowFn[0] = 'export ' + swallowFn[0];
parts.push(...swallowFn);
parts.push('// Event listeners registered in initOverlayManager()');
parts.push('');

// === HOTSPOT TYPES AND STATE (874-879) ===
parts.push('// --- Hotspot types and state ---');
const hotspotBlock = getLines(874, 879);
hotspotBlock[0] = 'export ' + hotspotBlock[0];
for (let i = 0; i < hotspotBlock.length; i++) {
  if (hotspotBlock[i].startsWith('type CourseSelectHotspot')) {
    hotspotBlock[i] = 'export ' + hotspotBlock[i];
  }
}
parts.push(...hotspotBlock);
parts.push('');

// === MOUSE HANDLERS (881-1335, 1340-1441, 1444-1521) ===
parts.push('// --- Mouse handlers ---');
const mouseDownBlock = getLines(881, 1335);
mouseDownBlock[0] = 'export ' + mouseDownBlock[0];
for (let i = 0; i < mouseDownBlock.length; i++) {
  let line = mouseDownBlock[i];
  line = line.replace(/const p = worldFromEvent\(e\)/g, 'const p = _deps.worldFromEvent(e)');
  line = line.replace(/worldFromEvent\(e\)/g, '_deps.worldFromEvent(e)');
  line = line.replace(/\bWIDTH\b/g, '_deps.getWIDTH()');
  line = line.replace(/\bHEIGHT\b/g, '_deps.getHEIGHT()');
  line = line.replace(/await loadLevelFromData\(/g, 'await _deps.loadLevelFromData(');
  mouseDownBlock[i] = line;
}
parts.push(...mouseDownBlock);
parts.push('// Event listeners registered in initOverlayManager()');
parts.push('');

const mouseMoveBlock = getLines(1340, 1441);
mouseMoveBlock[0] = 'export ' + mouseMoveBlock[0];
for (let i = 0; i < mouseMoveBlock.length; i++) {
  let line = mouseMoveBlock[i];
  line = line.replace(/const p = worldFromEvent\(e\)/g, 'const p = _deps.worldFromEvent(e)');
  line = line.replace(/\bWIDTH\b/g, '_deps.getWIDTH()');
  line = line.replace(/\bHEIGHT\b/g, '_deps.getHEIGHT()');
  mouseMoveBlock[i] = line;
}
parts.push(...mouseMoveBlock);
parts.push('');

const mouseUpBlock = getLines(1444, 1521);
mouseUpBlock[0] = 'export ' + mouseUpBlock[0];
parts.push(...mouseUpBlock);
parts.push('');

// === SHOW UI LOAD LEVELS (1524-1541) ===
parts.push('// --- Load Levels overlay ---');
const loadLevelsBlock = getLines(1524, 1541);
loadLevelsBlock[0] = 'export ' + loadLevelsBlock[0];
parts.push(...loadLevelsBlock);
parts.push('');

// Write file with CRLF
const content = parts.join('\r\n');
fs.writeFileSync('src/OverlayManager.ts', content);
console.log('Created src/OverlayManager.ts with', content.split(/\r?\n/).length, 'lines');
