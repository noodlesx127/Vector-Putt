// Filesystem utilities for Level Editor persistence
// Supports File System Access API and fallback download/upload

export interface LevelFile {
  name: string;
  path: string;
  data: any;
  source: 'filesystem' | 'bundled' | 'user';
  lastModified?: number;
}

export interface FileSystemOptions {
  username?: string;
  useUserDirectory?: boolean;
}

// -----------------------------------------------------------------------
// IndexedDB helpers for persisting FileSystemDirectoryHandle
// localStorage is not used because it cannot store non-serialisable objects.
// -----------------------------------------------------------------------

const IDB_NAME = 'vp-filesystem';
const IDB_VERSION = 1;
const IDB_STORE = 'handles';
const IDB_KEY = 'userLevelsDirectory';

function openHandleStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadHandleFromIDB(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openHandleStore();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('loadHandleFromIDB: failed to read stored handle', msg);
    return null;
  }
}

async function saveHandleToIDB(handle: FileSystemDirectoryHandle): Promise<void> {
  try {
    const db = await openHandleStore();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const req = tx.objectStore(IDB_STORE).put(handle, IDB_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('saveHandleToIDB: failed to persist handle', msg);
  }
}

async function verifyHandlePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    const opts = { mode: 'readwrite' };
    const state = await (handle as any).queryPermission(opts);
    if (state === 'granted') return true;
    const requested = await (handle as any).requestPermission(opts);
    return requested === 'granted';
  } catch {
    return false;
  }
}

// Check if File System Access API is supported
export function isFileSystemAccessSupported(): boolean {
  return 'showDirectoryPicker' in window && 'showSaveFilePicker' in window;
}

// Get User_Levels directory handle or create it
let userLevelsDirectoryHandle: FileSystemDirectoryHandle | null = null;

export async function getUserLevelsDirectory(username: string): Promise<FileSystemDirectoryHandle | null> {
  if (!isFileSystemAccessSupported()) return null;

  try {
    if (!userLevelsDirectoryHandle) {
      // Try to restore handle from IndexedDB and verify it still has permission
      const stored = await loadHandleFromIDB();
      if (stored) {
        const ok = await verifyHandlePermission(stored);
        if (ok) {
          userLevelsDirectoryHandle = stored;
        } else {
          console.warn('getUserLevelsDirectory: stored handle permission denied; will re-prompt');
        }
      }

      // If no valid handle, prompt user to select User_Levels directory
      if (!userLevelsDirectoryHandle) {
        userLevelsDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: 'readwrite',
          startIn: 'documents'
        });
        if (userLevelsDirectoryHandle) {
          await saveHandleToIDB(userLevelsDirectoryHandle);
        }
      }
    }

    // Get or create username subdirectory
    if (userLevelsDirectoryHandle) {
      const userDir = await userLevelsDirectoryHandle.getDirectoryHandle(username, { create: true });
      return userDir;
    }
    return null;
  } catch (error) {
    console.error('Failed to access User_Levels directory:', error);
    return null;
  }
}

/**
 * Save level data to the local filesystem using the File System Access API.
 * Falls back to a browser download if the API is not supported.
 *
 * @throws {AbortError} When the user cancels the file picker (caller should silently ignore).
 * @throws {Error} On any other failure (caller should surface this to the user, e.g. via toast).
 */
export async function saveLevelToFilesystem(
  levelData: any,
  filename: string,
  options: FileSystemOptions = {}
): Promise<void> {
  if (!isFileSystemAccessSupported()) {
    saveLevelAsDownload(levelData, filename);
    return;
  }

  try {
    let directoryHandle: FileSystemDirectoryHandle | null = null;

    if (options.useUserDirectory && options.username) {
      directoryHandle = await getUserLevelsDirectory(options.username);
    }

    if (!directoryHandle) {
      // Use File System Access API to save directly
      const fileHandle = await (window as any).showSaveFilePicker({
        suggestedName: filename.endsWith('.json') ? filename : `${filename}.json`,
        types: [{
          description: 'Level files',
          accept: { 'application/json': ['.json'] }
        }]
      });

      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(levelData, null, 2));
      await writable.close();
    } else {
      // Save to User_Levels/<username>/
      const fileName = filename.endsWith('.json') ? filename : `${filename}.json`;
      const fileHandle = await directoryHandle.getFileHandle(fileName, { create: true });
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(levelData, null, 2));
      await writable.close();
    }
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw error;
    }
    const msg = error instanceof Error ? error.message : String(error);
    throw new Error(msg);
  }
}

/**
 * Save level data as a browser download (anchor-click fallback).
 *
 * @throws {Error} If the download trigger throws (caller should surface this to the user).
 */
export function saveLevelAsDownload(levelData: any, filename: string): void {
  try {
    const blob = new Blob([JSON.stringify(levelData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.endsWith('.json') ? filename : `${filename}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (error: unknown) {
    throw error instanceof Error ? error : new Error(String(error));
  }
}

// Load levels from filesystem
export async function loadLevelsFromFilesystem(options: FileSystemOptions = {}): Promise<LevelFile[]> {
  const levels: LevelFile[] = [];
  
  // Load from bundled levels/ directory (if accessible)
  try {
    const bundledLevels = await loadBundledLevels();
    levels.push(...bundledLevels);
  } catch (error) {
    console.warn('Could not load bundled levels:', error);
  }
  
  // Load from User_Levels/<username>/ if available
  if (options.useUserDirectory && options.username && isFileSystemAccessSupported()) {
    try {
      const userLevels = await loadUserLevels(options.username);
      levels.push(...userLevels);
    } catch (error) {
      console.warn('Could not load user levels:', error);
    }
  }
  
  return levels;
}

// Load bundled levels from levels/ directory
async function loadBundledLevels(): Promise<LevelFile[]> {
  const levels: LevelFile[] = [];
  
  // Try to fetch level files - this works in dev mode
  const levelFiles = ['level1.json', 'level2.json', 'level3.json', 'level4.json', 'level5.json', 'level6.json', 'level7.json', 'level8.json'];
  
  for (const filename of levelFiles) {
    try {
      const response = await fetch(`/levels/${filename}`);
      if (response.ok) {
        const data = await response.json();
        levels.push({
          name: data.course?.title || filename.replace('.json', ''),
          path: `/levels/${filename}`,
          data,
          source: 'bundled'
        });
      }
    } catch (error) {
      // File doesn't exist or can't be loaded, skip
    }
  }
  
  return levels;
}

// Load user levels from User_Levels/<username>/
async function loadUserLevels(username: string): Promise<LevelFile[]> {
  const levels: LevelFile[] = [];
  
  try {
    const userDir = await getUserLevelsDirectory(username);
    if (!userDir) return levels;
    
    for await (const [name, handle] of userDir.entries()) {
      if (handle.kind === 'file' && name.endsWith('.json')) {
        try {
          const fileHandle = handle as FileSystemFileHandle;
          const file = await fileHandle.getFile();
          const text = await file.text();
          const data = JSON.parse(text);
          
          levels.push({
            name: data.course?.title || name.replace('.json', ''),
            path: `User_Levels/${username}/${name}`,
            data,
            source: 'user',
            lastModified: file.lastModified
          });
        } catch (error) {
          console.warn(`Failed to load user level ${name}:`, error);
        }
      }
    }
  } catch (error) {
    console.error('Failed to load user levels:', error);
  }
  
  return levels;
}

// Import level from file upload with validation
export async function importLevelFromFile(): Promise<any | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.multiple = false;
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        
        // Validate the level data
        const validation = validateLevelData(data);
        if (!validation.valid) {
          console.error('Invalid level data:', validation.errors);
          alert(`Invalid level file:\n${validation.errors.join('\n')}`);
          resolve(null);
          return;
        }
        
        resolve(data);
      } catch (error) {
        console.error('Failed to import level:', error);
        alert('Failed to import level: Invalid JSON file');
        resolve(null);
      }
    };
    input.click();
  });
}

// Import multiple levels from file upload with validation
export async function importMultipleLevelsFromFiles(): Promise<Array<{name: string, data: any, source: string}> | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.multiple = true;
    input.onchange = async (e) => {
      const files = Array.from((e.target as HTMLInputElement).files || []);
      if (files.length === 0) {
        resolve(null);
        return;
      }
      
      const results: Array<{name: string, data: any, source: string}> = [];
      const errors: string[] = [];
      
      for (const file of files) {
        try {
          const text = await file.text();
          const data = JSON.parse(text);
          
          // Validate the level data
          const validation = validateLevelData(data);
          if (!validation.valid) {
            errors.push(`${file.name}: ${validation.errors.join(', ')}`);
            continue;
          }
          
          // Apply automatic fix-ups
          const fixedData = applyLevelDataFixups(data);
          
          results.push({
            name: file.name.replace('.json', ''),
            data: fixedData,
            source: 'import'
          });
        } catch (error) {
          errors.push(`${file.name}: Invalid JSON file`);
        }
      }
      
      if (errors.length > 0) {
        console.warn('Import errors:', errors);
        alert(`Import completed with errors:\n${errors.join('\n')}`);
      }
      
      resolve(results.length > 0 ? results : null);
    };
    input.click();
  });
}

// Validate level data schema
export function validateLevelData(data: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  if (!data || typeof data !== 'object') {
    errors.push('Level data must be an object');
    return { valid: false, errors };
  }
  
  // Check required fields
  if (!data.tee || typeof data.tee.x !== 'number' || typeof data.tee.y !== 'number') {
    errors.push('Level must have a valid tee position');
  }
  
  if (!data.cup || typeof data.cup.x !== 'number' || typeof data.cup.y !== 'number') {
    errors.push('Level must have a valid cup position');
  }
  
  if (!data.canvas || typeof data.canvas.width !== 'number' || typeof data.canvas.height !== 'number') {
    errors.push('Level must have valid canvas dimensions');
  }
  // Canvas bounds per firebase.md
  if (data.canvas && typeof data.canvas.width === 'number' && typeof data.canvas.height === 'number') {
    const w = data.canvas.width;
    const h = data.canvas.height;
    if (w < 400 || w > 1920) errors.push('Canvas width must be between 400 and 1920');
    if (h < 300 || h > 1080) errors.push('Canvas height must be between 300 and 1080');

    // Tee/Cup must be within canvas
    if (data.tee && (data.tee.x < 0 || data.tee.x > w || data.tee.y < 0 || data.tee.y > h)) {
      errors.push('Tee must be within canvas bounds');
    }
    if (data.cup && (data.cup.x < 0 || data.cup.x > w || data.cup.y < 0 || data.cup.y > h)) {
      errors.push('Cup must be within canvas bounds');
    }
  }

  // Tee and Cup must not be collocated (within 5px of each other)
  if (
    data.tee && data.cup &&
    typeof data.tee.x === 'number' && typeof data.tee.y === 'number' &&
    typeof data.cup.x === 'number' && typeof data.cup.y === 'number'
  ) {
    const dist = Math.hypot(data.cup.x - data.tee.x, data.cup.y - data.tee.y);
    if (dist < 5) {
      errors.push('Tee and Cup cannot be at the same position');
    }
  }

  // Par must be a positive integer 1-20
  if (data.par !== undefined) {
    if (typeof data.par !== 'number' || !Number.isInteger(data.par) || data.par < 1 || data.par > 20) {
      errors.push('Par must be an integer between 1 and 20');
    }
  }

  // Check arrays
  const arrayFields = ['walls', 'oneWayWalls', 'wallsPoly', 'posts', 'bridges', 'water', 'waterPoly', 'sand', 'sandPoly', 'hills', 'decorations'];
  for (const field of arrayFields) {
    if (data[field] && !Array.isArray(data[field])) {
      errors.push(`${field} must be an array`);
    }
  }

  if (Array.isArray(data.oneWayWalls)) {
    data.oneWayWalls.forEach((wall: any, index: number) => {
      if (!wall || typeof wall !== 'object') {
        errors.push(`oneWayWalls[${index}] must be an object`);
        return;
      }
      if (typeof wall.x !== 'number' || typeof wall.y !== 'number' || typeof wall.w !== 'number' || typeof wall.h !== 'number') {
        errors.push(`oneWayWalls[${index}] must have numeric x, y, w, h`);
      } else if (wall.w <= 0 || wall.h <= 0) {
        errors.push(`oneWayWalls[${index}] has non-positive width or height`);
      }
      const dir = wall.orientation;
      if (dir !== 'N' && dir !== 'E' && dir !== 'S' && dir !== 'W') {
        errors.push(`oneWayWalls[${index}] has invalid orientation (expected 'N','E','S','W')`);
      }
    });
  }

  // Validate object-specific dimensions
  const ensurePositive = (v: any) => typeof v === 'number' && v > 0;
  if (Array.isArray(data.walls)) {
    data.walls.forEach((o: any, i: number) => {
      if (!ensurePositive(o.w) || !ensurePositive(o.h)) errors.push(`walls[${i}] must have positive width/height`);
    });
  }
  if (Array.isArray(data.bridges)) {
    data.bridges.forEach((o: any, i: number) => {
      if (!ensurePositive(o.w) || !ensurePositive(o.h)) errors.push(`bridges[${i}] must have positive width/height`);
    });
  }
  if (Array.isArray(data.water)) {
    data.water.forEach((o: any, i: number) => {
      if (!ensurePositive(o.w) || !ensurePositive(o.h)) errors.push(`water[${i}] must have positive width/height`);
    });
  }
  if (Array.isArray(data.sand)) {
    data.sand.forEach((o: any, i: number) => {
      if (!ensurePositive(o.w) || !ensurePositive(o.h)) errors.push(`sand[${i}] must have positive width/height`);
    });
  }
  if (Array.isArray(data.posts)) {
    data.posts.forEach((o: any, i: number) => {
      if (!ensurePositive(o.r)) errors.push(`posts[${i}] must have positive radius`);
    });
  }
  if (data.cup && !ensurePositive(data.cup.r)) {
    errors.push('Cup radius must be positive');
  }
  if (data.tee && data.tee.r !== undefined && !ensurePositive(data.tee.r)) {
    errors.push('Tee radius must be positive when provided');
  }

  const checkPoly = (arr: any[], name: string) => {
    arr.forEach((o: any, i: number) => {
      if (!o || !Array.isArray(o.points) || o.points.length < 6 || o.points.length % 2 !== 0) {
        errors.push(`${name}[${i}].points must be an even-length number[] with at least 3 points`);
      } else if (!o.points.every((n: any) => typeof n === 'number' && isFinite(n))) {
        errors.push(`${name}[${i}].points must contain only numbers`);
      }
    });
  };
  if (Array.isArray(data.wallsPoly)) checkPoly(data.wallsPoly, 'wallsPoly');
  if (Array.isArray(data.waterPoly)) checkPoly(data.waterPoly, 'waterPoly');
  if (Array.isArray(data.sandPoly)) checkPoly(data.sandPoly, 'sandPoly');

  // Geometry count limits to help keep data size manageable
  const countLimit = 800; // generous total objects per type
  const polyCountLimit = 300; // polygons per type
  const polyPointsLimit = 1000; // points per polygon (i.e., 500 vertices)
  const exceed = (arr: any[] | undefined, lim: number) => Array.isArray(arr) && arr.length > lim;
  if (exceed(data.walls, countLimit)) errors.push(`Too many walls: max ${countLimit}`);
  if (exceed(data.bridges, countLimit)) errors.push(`Too many bridges: max ${countLimit}`);
  if (exceed(data.water, countLimit)) errors.push(`Too many water rects: max ${countLimit}`);
  if (exceed(data.sand, countLimit)) errors.push(`Too many sand rects: max ${countLimit}`);
  if (exceed(data.posts, countLimit)) errors.push(`Too many posts: max ${countLimit}`);
  if (exceed(data.hills, countLimit)) errors.push(`Too many hills: max ${countLimit}`);
  if (exceed(data.decorations, countLimit)) errors.push(`Too many decorations: max ${countLimit}`);
  if (exceed(data.wallsPoly, polyCountLimit)) errors.push(`wallsPoly exceeds max ${polyCountLimit} polygon walls`);
  if (exceed(data.waterPoly, polyCountLimit)) errors.push(`waterPoly exceeds max ${polyCountLimit} polygon water areas`);
  if (exceed(data.sandPoly, polyCountLimit)) errors.push(`sandPoly exceeds max ${polyCountLimit} polygon sand areas`);
  const checkPolyPointsLimit = (arr: any[] | undefined, name: string) => {
    if (!Array.isArray(arr)) return;
    arr.forEach((o, i) => {
      if (Array.isArray(o?.points) && o.points.length > polyPointsLimit) {
        errors.push(`${name}[${i}] has too many points: max ${polyPointsLimit}`);
      }
    });
  };
  checkPolyPointsLimit(data.wallsPoly, 'wallsPoly');
  checkPolyPointsLimit(data.waterPoly, 'waterPoly');
  checkPolyPointsLimit(data.sandPoly, 'sandPoly');

  // Overall serialized size limit (approximate) per firebase.md guidance (<= 1MB)
  try {
    const sizeBytes = new Blob([JSON.stringify(data)]).size;
    if (sizeBytes > 1_000_000) {
      errors.push(`Level data exceeds 1MB (${(sizeBytes / 1024).toFixed(0)} KB). Reduce geometry or simplify polygons.`);
    }
  } catch {}
  
  return { valid: errors.length === 0, errors };
}

// Apply automatic fix-ups to level data where safe
export function applyLevelDataFixups(data: any): any {
  const fixed = JSON.parse(JSON.stringify(data)); // Deep clone
  
  // Ensure all required arrays exist
  const arrayFields = ['walls', 'oneWayWalls', 'wallsPoly', 'posts', 'bridges', 'water', 'waterPoly', 'sand', 'sandPoly', 'hills', 'decorations'];
  for (const field of arrayFields) {
    if (!fixed[field]) {
      fixed[field] = [];
    }
  }
  
  // Ensure canvas dimensions are valid
  if (!fixed.canvas) {
    fixed.canvas = { width: 800, height: 600 };
  }
  if (typeof fixed.canvas.width !== 'number' || fixed.canvas.width <= 0) {
    fixed.canvas.width = 800;
  }
  if (typeof fixed.canvas.height !== 'number' || fixed.canvas.height <= 0) {
    fixed.canvas.height = 600;
  }

  const W = Math.max(1, Math.min(1920, fixed.canvas.width));
  const H = Math.max(1, Math.min(1080, fixed.canvas.height));
  fixed.canvas.width = W;
  fixed.canvas.height = H;
  
  // Ensure par is valid
  if (typeof fixed.par !== 'number' || fixed.par <= 0) {
    fixed.par = 3;
  }
  if (!Number.isInteger(fixed.par) || fixed.par < 1 || fixed.par > 20) {
    fixed.par = Math.max(1, Math.min(20, Math.round(fixed.par || 3)));
  }
  
  // Ensure course metadata exists
  if (!fixed.course) {
    fixed.course = { index: 1, total: 1 };
  }
  if (typeof fixed.course.index !== 'number') {
    fixed.course.index = 1;
  }
  if (typeof fixed.course.total !== 'number') {
    fixed.course.total = 1;
  }
  
  // Ensure meta object exists for author tracking
  if (!fixed.meta) {
    fixed.meta = {};
  }
  
  // Set lastModified if not present
  if (!fixed.meta.lastModified) {
    fixed.meta.lastModified = Date.now();
  }

  // Defaults for tee/cup radii
  if (!fixed.tee) fixed.tee = { x: W / 4, y: H / 2, r: 8 };
  if (typeof fixed.tee.r !== 'number' || fixed.tee.r <= 0) fixed.tee.r = 8;
  if (!fixed.cup) fixed.cup = { x: (3 * W) / 4, y: H / 2, r: 12 };
  if (typeof fixed.cup.r !== 'number' || fixed.cup.r <= 0) fixed.cup.r = 12;

  // Helpers
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
  const clampPoint = (x: number, y: number, r = 0) => ({
    x: clamp(x, r, W - r),
    y: clamp(y, r, H - r),
  });
  const clampRect = (o: any) => {
    if (typeof o.w !== 'number' || o.w < 0) o.w = Math.abs(o.w || 0);
    if (typeof o.h !== 'number' || o.h < 0) o.h = Math.abs(o.h || 0);
    if (!Number.isFinite(o.x)) o.x = 0; if (!Number.isFinite(o.y)) o.y = 0;
    o.x = clamp(o.x, 0, W);
    o.y = clamp(o.y, 0, H);
    return o;
  };
  const clampPost = (o: any) => {
    if (typeof o.r !== 'number' || o.r <= 0) o.r = 8;
    if (!Number.isFinite(o.x)) o.x = 0; if (!Number.isFinite(o.y)) o.y = 0;
    const p = clampPoint(o.x, o.y, o.r);
    o.x = p.x; o.y = p.y; return o;
  };
  const clampPoly = (poly: any) => {
    if (!Array.isArray(poly.points)) return poly;
    poly.points = poly.points.map((n: any, i: number) => {
      const val = (typeof n === 'number' && isFinite(n)) ? n : 0;
      // Even indices are x, odd are y
      return (i % 2 === 0) ? clamp(val, 0, W) : clamp(val, 0, H);
    });
    return poly;
  };

  // Clamp tee/cup inside canvas (inset by their radius)
  if (fixed.tee) { const p = clampPoint(fixed.tee.x, fixed.tee.y, fixed.tee.r || 8); fixed.tee.x = p.x; fixed.tee.y = p.y; }
  if (fixed.cup) { const p = clampPoint(fixed.cup.x, fixed.cup.y, fixed.cup.r || 12); fixed.cup.x = p.x; fixed.cup.y = p.y; }

  // Clamp rect-like arrays
  ['walls', 'oneWayWalls', 'bridges', 'water', 'sand', 'hills', 'decorations'].forEach((key) => {
    if (!Array.isArray((fixed as any)[key])) return;
    (fixed as any)[key] = (fixed as any)[key].map((o: any) => clampRect(o));
  });

  if (Array.isArray(fixed.oneWayWalls)) {
    fixed.oneWayWalls = fixed.oneWayWalls.map((o: any) => {
      if (!o || typeof o !== 'object') return { x: 0, y: 0, w: 0, h: 0, orientation: 'N' };
      if (typeof o.orientation !== 'string' || !['N','E','S','W'].includes(o.orientation)) {
        o.orientation = 'N';
      }
      return o;
    });
  }

  // Clamp posts
  if (Array.isArray(fixed.posts)) fixed.posts = fixed.posts.map((o: any) => clampPost(o));

  // Clamp polygons
  if (Array.isArray(fixed.wallsPoly)) fixed.wallsPoly = fixed.wallsPoly.map((p: any) => clampPoly(p));
  if (Array.isArray(fixed.waterPoly)) fixed.waterPoly = fixed.waterPoly.map((p: any) => clampPoly(p));
  if (Array.isArray(fixed.sandPoly)) fixed.sandPoly = fixed.sandPoly.map((p: any) => clampPoly(p));

  // Hills: clamp direction/strength/falloff
  const validDirs = new Set(['N','S','E','W','NE','NW','SE','SW']);
  if (Array.isArray(fixed.hills)) {
    fixed.hills = fixed.hills.map((h: any) => {
      if (!validDirs.has(h.dir)) h.dir = 'N';
      if (typeof h.strength !== 'number' || !isFinite(h.strength)) h.strength = 0.5;
      if (typeof h.falloff !== 'number' || !isFinite(h.falloff)) h.falloff = 0.25;
      h.strength = clamp(h.strength, 0, 1);
      h.falloff = clamp(h.falloff, 0, 1);
      return h;
    });
  }

  return fixed;
}
