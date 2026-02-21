// Level Adapter & Validation — extracted from main.ts (M3)
// Handles Firebase<->main level format conversion, filesystem I/O,
// schema validation, and combined level retrieval.

import type { Level, Poly } from './types.js';
import { getUserProfile, getUserId } from './UserIdentity.js';

// --- Types ---

export type SavedLevelV1 = { id: string; level: Level };
export type LevelsDocV1 = { version: 1; levels: SavedLevelV1[] };

/** A polygon point as stored in Firebase (object form). */
export type FirebasePoint = { x: number; y: number };
/** A polygon as stored in Firebase (array of {x,y} objects). */
export type FirebasePoly = { points: FirebasePoint[] };

/**
 * Representation of a Level as it lives in Firebase.
 * Polygon arrays use FirebasePoly (object points) instead of the main app's
 * flat number[] Poly format.  Meta is expanded to include title/par.
 */
export type FirebaseLevel = Omit<Level, 'wallsPoly' | 'waterPoly' | 'sandPoly' | 'meta'> & {
  wallsPoly?: FirebasePoly[];
  waterPoly?: FirebasePoly[];
  sandPoly?: FirebasePoly[];
  meta?: {
    authorId?: string;
    authorName?: string;
    created?: string;
    modified?: string;
    title?: string;
    par?: number;
  };
};

export type LevelSource = 'localStorage' | 'filesystem' | 'firebase';
export type LevelEntry = {
  id: string;
  level: Level;
  source: LevelSource;
  filename?: string; // for filesystem levels
};

// --- Module state ---

let filesystemLevelsCache: LevelEntry[] = [];
let filesystemCacheValid = false;

// --- Dependency injection ---

interface LevelAdapterDeps {
  getFirebaseReady: () => boolean;
  getFirebaseManager: () => {
    levels: {
      getAllLevels(userId: string | undefined): Promise<unknown[]>;
      // Accepts FirebaseLevel (or broader unknown) since this crosses the Firebase serialisation boundary.
      saveLevel(level: unknown, id: string, userId: string): Promise<string | void>;
    };
  };
  isDevBuild: () => boolean;
}

let _deps: LevelAdapterDeps;

export function initLevelAdapter(deps: LevelAdapterDeps): void {
  _deps = deps;
}

// --- Format adapters ---

export function adaptFirebaseLevelToMain(firebaseLevel: any): Level {
  const level = { ...firebaseLevel };
  
  // Convert polygon points from Firebase format to main app flat number[] format.
  // Firebase may store polygons as:
  //   A) { points: number[] }  — flat pairs (current live DB format)
  //   B) { points: {x,y}[] }  — object pairs (older serialisation)
  //   C) number[]              — bare flat array (defensive)
  // In all cases we produce { points: number[] } with only finite numeric values.
  const normalizePoly = (arr: any[]) => arr.map((poly: any) => {
    // Case C: bare flat number array stored directly as the polygon entry
    if (Array.isArray(poly) && (poly.length === 0 || typeof poly[0] === 'number')) {
      return { points: poly.filter((n: any) => typeof n === 'number' && isFinite(n)) };
    }

    const pts = poly?.points ?? [];

    if (!Array.isArray(pts)) return { points: [] };

    if (pts.length === 0) return { points: [] };

    if (typeof pts[0] === 'number') {
      // Case A: already flat number[] — filter out any non-finite values
      return { points: (pts as any[]).filter((n: any) => typeof n === 'number' && isFinite(n)) };
    }

    // Case B: array of {x,y} objects — flatten to [x0,y0,x1,y1,...] filtering invalid pairs
    const flat: number[] = [];
    for (const p of pts as any[]) {
      const x = p?.x;
      const y = p?.y;
      if (typeof x === 'number' && isFinite(x) && typeof y === 'number' && isFinite(y)) {
        flat.push(x, y);
      } else {
        console.warn('[LevelAdapter] skipping invalid polygon point:', p);
      }
    }
    return { points: flat };
  });
  if (Array.isArray(level.wallsPoly)) level.wallsPoly = normalizePoly(level.wallsPoly);
  if (Array.isArray(level.waterPoly)) level.waterPoly = normalizePoly(level.waterPoly);
  if (Array.isArray(level.sandPoly)) level.sandPoly = normalizePoly(level.sandPoly);
  // Normalize posts radius property for engine (expects r)
  if (Array.isArray(level.posts)) {
    level.posts = level.posts.map((p: any) => ({ ...p, r: (p?.r ?? p?.radius ?? 8) }));
  }
  // Ensure cup radius is provided
  if (level.cup && typeof level.cup.r !== 'number') {
    level.cup.r = 12;
  }
  
  // Ensure required fields exist
  if (!level.course) level.course = { index: 1, total: 1, title: level.meta?.title || 'Untitled' };
  if (!level.par) level.par = level.meta?.par || 3;
  
  return level;
}

/** Convert a flat `number[]` Poly to the Firebase `{x,y}[]` FirebasePoly.
 * Guards against odd-length input: if the array has an odd number of elements,
 * the last element is dropped and a warning is emitted to prevent `{y: undefined}`
 * being silently written to Firebase.
 */
function polyToFirebase(poly: Poly): FirebasePoly {
  const pts = poly.points;
  if (pts.length % 2 !== 0) {
    console.warn('[LevelAdapter] polygon has odd number of points; truncating last:', pts.length);
  }
  const points: FirebasePoint[] = [];
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = pts[i];
    const y = pts[i + 1];
    if (typeof x === 'number' && isFinite(x) && typeof y === 'number' && isFinite(y)) {
      points.push({ x, y });
    } else {
      console.warn('[LevelAdapter] skipping non-finite polygon point pair at index', i, ':', x, y);
    }
  }
  return { points };
}

export function adaptMainLevelToFirebase(mainLevel: Level): FirebaseLevel {
  // Build the FirebaseLevel by spreading the base level then overriding polygon fields.
  const { wallsPoly, waterPoly, sandPoly, meta, ...rest } = mainLevel;

  const firebaseLevel: FirebaseLevel = {
    ...rest,
    // Convert polygon points from main app format number[] to Firebase format {x,y}[]
    wallsPoly: wallsPoly?.map(polyToFirebase),
    waterPoly: waterPoly?.map(polyToFirebase),
    sandPoly: sandPoly?.map(polyToFirebase),
    // Merge existing meta with course/par fields for Firebase storage
    meta: {
      ...meta,
      title: mainLevel.course?.title,
      par: mainLevel.par,
    },
  };

  return firebaseLevel;
}

// --- Level persistence (Firebase-backed) ---

export async function readLevelsDoc(): Promise<LevelsDocV1> {
  if (!_deps.getFirebaseReady()) return { version: 1, levels: [] };
  
  try {
    const userId = (getUserProfile().role === 'admin') ? undefined : getUserId();
    const levelEntries = await _deps.getFirebaseManager().levels.getAllLevels(userId) as Array<{ name: string; data: unknown }>;
    const savedLevels: SavedLevelV1[] = levelEntries.map(entry => ({
      id: entry.name,
      level: adaptFirebaseLevelToMain(entry.data)
    }));
    return { version: 1, levels: savedLevels };
  } catch (error) {
    console.error('Failed to read levels from Firebase:', error);
    return { version: 1, levels: [] };
  }
}

export async function writeLevelsDoc(doc: LevelsDocV1): Promise<void> {
  if (!_deps.getFirebaseReady()) return;
  
  try {
    // Save each level to Firebase
    const userId = getUserId();
    for (const savedLevel of doc.levels) {
      const firebaseLevel = adaptMainLevelToFirebase(savedLevel.level);
      await _deps.getFirebaseManager().levels.saveLevel(firebaseLevel, savedLevel.id, userId);
    }
  } catch (error) {
    console.error('Failed to write levels to Firebase:', error);
  }
}

// --- Filesystem operations ---

export async function scanFilesystemLevels(): Promise<LevelEntry[]> {
  // Only available during development builds to avoid 404s in production
  if (!_deps.isDevBuild()) {
    return [];
  }
  try {
    const levels: LevelEntry[] = [];
    
    // Known level files to try loading (fallback for dev mode)
    const knownLevels = [
      'level1.json', 'level2.json', 'level3.json', 'level4.json', 
      'level5.json', 'level6.json', 'level7.json', 'level8.json'
    ];
    
    // First try to scan directory (works in production)
    try {
      const response = await fetch('/levels/');
      if (response.ok) {
        const html = await response.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const links = doc.querySelectorAll('a[href$=".json"]');
        
        if (links.length > 0) {
          for (const link of links) {
            const href = link.getAttribute('href');
            if (!href || href === 'course.json') continue;
            
            try {
              const levelData = await loadFilesystemLevel(href);
              if (levelData) {
                const id = `fs_${href.replace('.json', '')}`;
                levels.push({
                  id,
                  level: levelData,
                  source: 'filesystem',
                  filename: href
                });
              }
            } catch (error) {
              console.warn(`Failed to load level ${href}:`, error);
            }
          }
          return levels;
        }
      }
    } catch (error) {
      // Directory listing failed; fall through to known level files
    }
    
    // Fallback: try known level files directly
    for (const filename of knownLevels) {
      try {
        const levelData = await loadFilesystemLevel(filename);
        if (levelData) {
          const id = `fs_${filename.replace('.json', '')}`;
          levels.push({
            id,
            level: levelData,
            source: 'filesystem',
            filename
          });
        }
      } catch (error) {
        // Silently continue - level file doesn't exist
      }
    }
    
    return levels;
  } catch (error) {
    console.warn('Failed to scan filesystem levels:', error);
    return [];
  }
}

export async function loadFilesystemLevel(filename: string): Promise<Level | null> {
  try {
    const response = await fetch(`/levels/${filename}`);
    if (!response.ok) return null;
    
    const levelData = await response.json() as Level;
    
    // Schema validation
    const validation = validateLevelSchema(levelData);
    if (!validation.valid) {
      console.warn(`Invalid level schema in ${filename}:`, validation.errors);
      return null;
    }
    
    return levelData;
  } catch (error) {
    console.warn(`Failed to load filesystem level ${filename}:`, error);
    return null;
  }
}

export async function saveFilesystemLevel(level: Level, filename: string, userDirectory?: boolean): Promise<boolean> {
  try {
    // Determine save path based on user preference
    let suggestedPath = filename;
    if (userDirectory && getUserProfile().name) {
      const sanitizedUsername = getUserProfile().name.replace(/[^a-zA-Z0-9\s-]/g, '').replace(/\s+/g, '_');
      suggestedPath = `User_Levels/${sanitizedUsername}/${filename}`;
    }
    
    // In a real filesystem integration, this would write to the actual filesystem
    // For now, we'll use the File System Access API if available, or fall back to download
    
    if ('showSaveFilePicker' in window) {
      // Use File System Access API
      const fileHandle = await (window as any).showSaveFilePicker({
        suggestedName: filename,
        types: [{
          description: 'Level files',
          accept: { 'application/json': ['.json'] }
        }]
      });
      
      const writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(level, null, 2));
      await writable.close();
      
      return true;
    } else {
      // Fall back to download with suggested directory structure in filename
      const downloadFilename = userDirectory ? suggestedPath.replace(/\//g, '_') : filename;
      const blob = new Blob([JSON.stringify(level, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      
      return true;
    }
  } catch (error) {
    console.warn(`Failed to save filesystem level ${filename}:`, error);
    return false;
  }
}

// --- Combined level operations ---

export async function getAllLevels(): Promise<LevelEntry[]> {
  const allLevels: LevelEntry[] = [];
  
  // Get Firebase levels
  if (_deps.getFirebaseReady()) {
    try {
      const userId = (getUserProfile().role === 'admin') ? undefined : getUserId();
      const firebaseLevels = await _deps.getFirebaseManager().levels.getAllLevels(userId) as Array<{ name: string; data: unknown }>;
      for (const levelEntry of firebaseLevels) {
        allLevels.push({
          id: levelEntry.name,
          level: adaptFirebaseLevelToMain(levelEntry.data),
          source: 'firebase'
        });
      }
    } catch (error) {
      console.error('Failed to get Firebase levels:', error);
    }
  }
  
  // Get filesystem levels (cached)
  if (!filesystemCacheValid) {
    filesystemLevelsCache = await scanFilesystemLevels();
    filesystemCacheValid = true;
  }
  
  allLevels.push(...filesystemLevelsCache);
  
  return allLevels;
}

export function invalidateFilesystemCache(): void {
  filesystemCacheValid = false;
}

// --- Schema validation ---

export function validateLevelSchema(data: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  if (!data || typeof data !== 'object') {
    errors.push('Level data must be an object');
    return { valid: false, errors };
  }
  
  // Required fields
  if (!data.canvas || typeof data.canvas !== 'object') {
    errors.push('Missing or invalid canvas field');
  } else {
    if (typeof data.canvas.width !== 'number' || data.canvas.width <= 0) {
      errors.push('Canvas width must be a positive number');
    }
    if (typeof data.canvas.height !== 'number' || data.canvas.height <= 0) {
      errors.push('Canvas height must be a positive number');
    }
  }
  
  if (!data.tee || typeof data.tee !== 'object') {
    errors.push('Missing or invalid tee field');
  } else {
    if (typeof data.tee.x !== 'number' || typeof data.tee.y !== 'number') {
      errors.push('Tee position must have numeric x and y coordinates');
    }
  }
  
  if (!data.cup || typeof data.cup !== 'object') {
    errors.push('Missing or invalid cup field');
  } else {
    if (typeof data.cup.x !== 'number' || typeof data.cup.y !== 'number') {
      errors.push('Cup position must have numeric x and y coordinates');
    }
    if (data.cup.r !== undefined && (typeof data.cup.r !== 'number' || data.cup.r <= 0)) {
      errors.push('Cup radius must be a positive number');
    }
  }
  
  // Optional but validated if present
  if (data.par !== undefined && (typeof data.par !== 'number' || data.par < 1)) {
    errors.push('Par must be a positive number');
  }
  
  // Validate arrays if present
  const arrayFields = ['walls', 'wallsPoly', 'posts', 'bridges', 'water', 'waterPoly', 'sand', 'sandPoly', 'hills', 'decorations'];
  for (const field of arrayFields) {
    if (data[field] !== undefined && !Array.isArray(data[field])) {
      errors.push(`${field} must be an array if present`);
    }
  }
  
  // Validate wall objects
  if (Array.isArray(data.walls)) {
    data.walls.forEach((wall: any, i: number) => {
      if (!wall || typeof wall !== 'object') {
        errors.push(`Wall ${i} must be an object`);
      } else {
        const requiredFields = ['x', 'y', 'w', 'h'];
        for (const field of requiredFields) {
          if (typeof wall[field] !== 'number') {
            errors.push(`Wall ${i} missing or invalid ${field}`);
          }
        }
      }
    });
  }
  
  // Validate posts
  if (Array.isArray(data.posts)) {
    data.posts.forEach((post: any, i: number) => {
      if (!post || typeof post !== 'object') {
        errors.push(`Post ${i} must be an object`);
      } else {
        if (typeof post.x !== 'number' || typeof post.y !== 'number' || typeof post.r !== 'number') {
          errors.push(`Post ${i} must have numeric x, y, and r fields`);
        }
      }
    });
  }
  
  return { valid: errors.length === 0, errors };
}
