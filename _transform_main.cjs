const fs = require('fs');
const content = fs.readFileSync('src/main.ts', 'utf8');
const lines = content.split(/\r?\n/);

console.log('Input lines:', lines.length);

// Define blocks to remove (1-indexed, inclusive ranges)
const blocksToRemove = [
  { start: 203, end: 307, replace: '// [M1] Overlay types and state → src/OverlayManager.ts' },
  { start: 309, end: 320, replace: '// [M1] isOverlayActive, showUiToast, showUiConfirm → src/OverlayManager.ts' },
  { start: 398, end: 583, replace: '// [M1] Annotation & show* overlay functions → src/OverlayManager.ts' },
  { start: 585, end: 872, replace: '// [M1] handleOverlayKey, swallowOverlayKey → src/OverlayManager.ts' },
  { start: 874, end: 879, replace: '// [M1] OverlayHotspot, CourseSelectHotspot types & state → src/OverlayManager.ts' },
  { start: 881, end: 1338, replace: '// [M1] handleOverlayMouseDown → src/OverlayManager.ts' },
  { start: 1340, end: 1441, replace: '// [M1] handleOverlayMouseMove → src/OverlayManager.ts' },
  { start: 1444, end: 1492, replace: '// [M1] handleOverlayMouseUp → src/OverlayManager.ts' },
  { start: 1523, end: 1541, replace: '// [M1] showUiLoadLevels → src/OverlayManager.ts' },
];

// Build removal set and process blocks in reverse to preserve indices
const removeSet = new Set();
blocksToRemove.forEach(b => {
  for (let i = b.start; i <= b.end; i++) removeSet.add(i);
});

// Build new lines array
const newLines = [];
let blockIdx = 0;
const sortedBlocks = [...blocksToRemove].sort((a, b) => a.start - b.start);

for (let i = 0; i < lines.length; i++) {
  const lineNum = i + 1;
  
  // Check if this line is the start of a block to remove
  const block = sortedBlocks.find(b => b.start === lineNum);
  if (block) {
    newLines.push(block.replace);
    // Skip all lines in this block
    i = block.end - 1; // -1 because loop will increment
    continue;
  }
  
  // If this line is inside a block (shouldn't happen with correct ranges), skip
  if (removeSet.has(lineNum)) continue;
  
  newLines.push(lines[i]);
}

console.log('After removal:', newLines.length, 'lines');

// Now add the OverlayManager import after the existing imports
// Find the line with 'from ./LevelAdapter.js'
const adapterImportIdx = newLines.findIndex(l => l.includes("from './LevelAdapter.js'"));
if (adapterImportIdx === -1) {
  console.error('Could not find LevelAdapter import!');
  process.exit(1);
}

// Insert OverlayManager import after LevelAdapter import
const overlayImport = [
  '',
  'import {',
  '  type UiOverlayKind,',
  '  type UiToast,',
  '  type UiListItem,',
  '  type UiOverlayState,',
  '  type OverlayHotspot,',
  '  type CourseSelectHotspot,',
  '  initOverlayManager,',
  '  isOverlayActive,',
  '  showUiToast,',
  '  showUiConfirm,',
  '  showUiPrompt,',
  '  showUiMetadataForm,',
  '  showUiList,',
  '  showUiDnDList,',
  '  showUiCourseEditor,',
  '  showUiCourseCreator,',
  '  showUiLoadLevels,',
  '  showUiImportReview,',
  '  showAnnotateScreenshot,',
  '  handleOverlayKey,',
  '  handleOverlayMouseDown,',
  '  handleOverlayMouseMove,',
  '  handleOverlayMouseUp,',
  '  swallowOverlayKey,',
  '  getUiOverlay,',
  '  setUiOverlay,',
  '  getUiToasts,',
  '  setUiToasts,',
  '  getOverlayHotspots,',
  '  setOverlayHotspots,',
  '  getCourseSelectHotspots,',
  '  setCourseSelectHotspots,',
  "} from './OverlayManager.js';",
];

newLines.splice(adapterImportIdx + 1, 0, ...overlayImport);
console.log('After adding import:', newLines.length, 'lines');

// Now replace uiOverlay references:
// 1. Full reassignments: uiOverlay = { ... } → setUiOverlay({ ... })
// 2. Property reads: uiOverlay.kind → getUiOverlay().kind  
// 3. Property mutations: uiOverlay.posX = px → getUiOverlay().posX = px
// 4. uiToasts references
// 5. overlayHotspots references
// 6. courseSelectHotspots references

for (let i = 0; i < newLines.length; i++) {
  let line = newLines[i];
  
  // Skip comment lines and the import block
  if (line.trim().startsWith('//') || line.trim().startsWith('*') || line.trim().startsWith("'")) continue;
  if (line.includes("from './OverlayManager.js'")) continue;
  if (line.trim().startsWith('import ')) continue;
  
  // 1. Full reassignments: uiOverlay = { ... 
  // Pattern: uiOverlay = { kind: ... } (possibly with leading whitespace)
  // But NOT uiOverlay.prop = ...
  if (/\buiOverlay\s*=\s*\{/.test(line) && !/\buiOverlay\.\w+\s*=/.test(line)) {
    line = line.replace(/\buiOverlay\s*=\s*\{/, 'setUiOverlay({');
    // Need to find the matching closing brace and add )
    // For single-line cases like: uiOverlay = { kind: 'none' };
    if (/setUiOverlay\(\{[^}]*\}\s*;/.test(line)) {
      line = line.replace(/\}\s*;/, '});');
    }
    // For multi-line cases, we need to track braces
    else if (!/\}/.test(line.split('setUiOverlay(')[1] || '')) {
      // Opening of multi-line — need to find closing
      let depth = 0;
      const afterSet = line.substring(line.indexOf('setUiOverlay('));
      for (const ch of afterSet) {
        if (ch === '{') depth++;
        if (ch === '}') depth--;
      }
      if (depth > 0) {
        // Multi-line, find the closing line
        for (let j = i + 1; j < newLines.length && j < i + 30; j++) {
          for (const ch of newLines[j]) {
            if (ch === '{') depth++;
            if (ch === '}') depth--;
          }
          if (depth === 0) {
            // This line has the closing brace
            newLines[j] = newLines[j].replace(/\}\s*;/, '});');
            break;
          }
        }
      }
    }
  }
  
  // 2. Property reads and mutations: uiOverlay.xxx → getUiOverlay().xxx
  // But NOT inside setUiOverlay() calls
  if (/\buiOverlay\./.test(line) && !line.includes('setUiOverlay')) {
    line = line.replace(/\buiOverlay\./g, 'getUiOverlay().');
  }
  
  // 3. Bare uiOverlay references (like passing as arg, or in conditions)
  // e.g., isOverlayActive() checks, or uiOverlay?.resolve
  if (/\buiOverlay\b/.test(line) && !line.includes('setUiOverlay') && !line.includes('getUiOverlay()') && !line.includes('UiOverlay')) {
    // Check for uiOverlay?.resolve pattern
    line = line.replace(/\buiOverlay\?\./g, 'getUiOverlay()?.');
    // Any remaining bare uiOverlay (not followed by .)
    if (/\buiOverlay\b/.test(line) && !line.includes('getUiOverlay()') && !line.includes('setUiOverlay') && !line.includes('UiOverlay')) {
      // Leave it — probably in a comment or type annotation
    }
  }
  
  // 4. uiToasts references
  if (/\buiToasts\b/.test(line) && !line.includes("'uiToasts'") && !line.includes('"uiToasts"')) {
    // uiToasts = [...] → setUiToasts([...])
    if (/\buiToasts\s*=\s*/.test(line) && !/\buiToasts\.\w+\s*=/.test(line)) {
      line = line.replace(/\buiToasts\s*=\s*/, 'setUiToasts(');
      // Find the semicolon and wrap
      line = line.replace(/;\s*$/, ');');
    } else {
      line = line.replace(/\buiToasts\b/g, 'getUiToasts()');
    }
  }
  
  // 5. overlayHotspots references 
  if (/\boverlayHotspots\b/.test(line) && !line.includes("'overlayHotspots'")) {
    if (/\boverlayHotspots\s*=\s*/.test(line) && !/\boverlayHotspots\.\w+\s*=/.test(line)) {
      line = line.replace(/\boverlayHotspots\s*=\s*/, 'setOverlayHotspots(');
      line = line.replace(/;\s*$/, ');');
    } else {
      line = line.replace(/\boverlayHotspots\b/g, 'getOverlayHotspots()');
    }
  }
  
  // 6. courseSelectHotspots references
  if (/\bcourseSelectHotspots\b/.test(line) && !line.includes("'courseSelectHotspots'")) {
    if (/\bcourseSelectHotspots\s*=\s*/.test(line) && !/\bcourseSelectHotspots\.\w+\s*=/.test(line)) {
      line = line.replace(/\bcourseSelectHotspots\s*=\s*/, 'setCourseSelectHotspots(');
      line = line.replace(/;\s*$/, ');');
    } else {
      line = line.replace(/\bcourseSelectHotspots\b/g, 'getCourseSelectHotspots()');
    }
  }
  
  newLines[i] = line;
}

// Write with CRLF
const output = newLines.join('\r\n');
fs.writeFileSync('src/main.ts', output);
console.log('Final line count:', newLines.length);
console.log('Lines removed:', lines.length - newLines.length + overlayImport.length);
