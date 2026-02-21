// Firebase-based level persistence system
import { FirebaseDatabase, FirebaseLevel } from './database.js';

// Level interfaces (harmonized with firebase.md LevelData)
export interface Level {
  canvas: { width: number; height: number };
  course?: { index: number; total: number; title?: string };
  par?: number;
  tee: { x: number; y: number; r?: number };
  cup: { x: number; y: number; r: number };
  walls?: Array<{ x: number; y: number; w: number; h: number; rot?: number }>;
  wallsPoly?: Array<{ points: number[] }>;
  posts?: Array<{ x: number; y: number; r: number }>;
  bridges?: Array<{ x: number; y: number; w: number; h: number; rot?: number }>;
  water?: Array<{ x: number; y: number; w: number; h: number; rot?: number }>;
  waterPoly?: Array<{ points: number[] }>;
  sand?: Array<{ x: number; y: number; w: number; h: number; rot?: number }>;
  sandPoly?: Array<{ points: number[] }>;
  hills?: Array<{ x: number; y: number; w: number; h: number; dir: string; strength?: number; falloff?: number; rot?: number }>;
  decorations?: Array<{ x: number; y: number; w: number; h: number; kind: string }>;
  meta?: {
    title?: string;
    authorId?: string;
    authorName?: string;
    created?: string;
    modified?: string;
    lastModified?: number;
  };
}

/**
 * Type-guard: verifies that an unknown value has the minimum required shape of a Level.
 * Callers that access FirebaseLevel.data (typed unknown) must pass through this guard.
 */
function isLevel(value: unknown): value is Level {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['canvas'] === 'object' && v['canvas'] !== null &&
    typeof v['tee'] === 'object' && v['tee'] !== null &&
    typeof v['cup'] === 'object' && v['cup'] !== null
  );
}

export interface LevelEntry {
  name: string;
  title: string;
  author: string;
  data: Level;
  source: 'firebase' | 'localStorage' | 'filesystem';
  lastModified?: number;
}

export class FirebaseLevelStore {
  private initialized = false;
  private cachedLevels: Map<string, FirebaseLevel> = new Map();
  private userLevelsCache: Map<string, FirebaseLevel[]> = new Map();

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
  }

  // Get all levels visible to players
  // Returns: public levels + ALL user-created levels (read-only for non-owners)
  // Editing/deleting is still permission-gated via canEditLevel()/canDeleteLevel().
  // L5-22: Non-admin users only receive public levels and their own private levels.
  async getAllLevels(currentUserId?: string, isAdmin = false): Promise<LevelEntry[]> {
    const allLevels: LevelEntry[] = [];

    try {
      // Get public levels
      const publicLevels = await FirebaseDatabase.getLevels();
      for (const level of publicLevels) {
        if (!isLevel(level.data)) continue;
        allLevels.push({
          name: level.id,
          title: level.title || 'Untitled Level',
          author: level.authorName || 'Unknown',
          data: level.data,
          source: 'firebase',
          lastModified: level.lastModified,
        });
      }

      // L5-22: Non-admin users must never receive the full /userLevels tree.
      // - Admins: fetch all users' levels then return everything.
      // - Non-admins: fetch only the current user's own levels (own drafts + public own),
      //   and let public levels (fetched above via getLevels()) cover what others published.
      // This keeps bandwidth and data exposure minimal for non-admin callers.
      let userLevelsCombined: FirebaseLevel[] = [];
      if (isAdmin) {
        // Admin path: read entire /userLevels subtree (privileged).
        const hasAllUserLevels = typeof FirebaseDatabase.getAllUserLevels === 'function';
        if (hasAllUserLevels) {
          try {
            userLevelsCombined = await FirebaseDatabase.getAllUserLevels();
          } catch (e) {
            console.warn('getAllUserLevels failed; falling back to getUserLevels for current user', e);
            if (currentUserId && typeof FirebaseDatabase.getUserLevels === 'function') {
              userLevelsCombined = await FirebaseDatabase.getUserLevels(currentUserId);
            }
          }
        } else if (currentUserId && typeof FirebaseDatabase.getUserLevels === 'function') {
          userLevelsCombined = await FirebaseDatabase.getUserLevels(currentUserId);
        }
      } else {
        // Non-admin path: fetch only the current user's own levels.
        // This prevents client-side reads of other users' private drafts.
        if (currentUserId && typeof FirebaseDatabase.getUserLevels === 'function') {
          try {
            userLevelsCombined = await FirebaseDatabase.getUserLevels(currentUserId);
          } catch (e) {
            console.warn('getUserLevels failed for current user', e);
          }
        }
      }

      // For non-admins, all fetched user levels are already scoped to the current user,
      // so no further filtering is needed. For admins, include everything.
      const visibleUserLevels = userLevelsCombined;

      for (const level of visibleUserLevels) {
        if (!isLevel(level.data)) continue;
        allLevels.push({
          name: level.id,
          title: level.title || 'Untitled Level',
          author: level.authorName || 'Unknown',
          data: level.data,
          source: 'firebase',
          lastModified: level.lastModified,
        });
      }

      // Cache the results (public + whichever user levels we loaded)
      const toCache = [...publicLevels, ...userLevelsCombined];
      for (const level of toCache) {
        this.cachedLevels.set(level.id, level);
      }
    } catch (error) {
      console.error('Failed to load levels from Firebase:', error);
    }

    return allLevels.sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));
  }

  // Get user-created levels only
  async getUserLevels(userId: string): Promise<LevelEntry[]> {
    try {
      const userLevels = await FirebaseDatabase.getUserLevels(userId);
      this.userLevelsCache.set(userId, userLevels);

      return userLevels
        .filter((level): level is FirebaseLevel & { data: Level } => isLevel(level.data))
        .map(level => ({
          name: level.id,
          title: level.title || 'Untitled Level',
          author: level.authorName || 'Unknown',
          data: level.data,
          source: 'firebase' as const,
          lastModified: level.lastModified
        })).sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));

    } catch (error) {
      console.error('Failed to load user levels from Firebase:', error);
      return [];
    }
  }

  // Save a level
  async saveLevel(levelData: Level, levelId?: string, userId?: string): Promise<string> {
    try {
      const firebaseLevel: Omit<FirebaseLevel, 'id'> = {
        title: levelData.meta?.title || 'Untitled Level',
        authorId: userId || levelData.meta?.authorId || 'unknown',
        authorName: levelData.meta?.authorName || 'Unknown',
        data: levelData,
        createdAt: Date.now(),
        lastModified: Date.now(),
        isPublic: false // User levels are private by default
      };

      let savedId: string;

      if (levelId) {
        // Update existing level
        // Do NOT overwrite createdAt, isPublic, or authorId on updates.
        // Only update mutable fields and allow database layer to set lastModified.
        const updates: Partial<FirebaseLevel> = {
          title: firebaseLevel.title,
          data: firebaseLevel.data,
          // Keep authorName in sync if provided, but avoid changing authorId/isPublic here
          authorName: firebaseLevel.authorName,
        };
        await FirebaseDatabase.updateLevel(levelId, updates, userId);
        savedId = levelId;
      } else {
        // Create new level
        savedId = await FirebaseDatabase.saveLevel(firebaseLevel, true);
      }

      // Update cache
      this.cachedLevels.set(savedId, { id: savedId, ...firebaseLevel });
      
      // Clear user cache to force refresh
      if (userId) {
        this.userLevelsCache.delete(userId);
      }

      return savedId;

    } catch (error) {
      console.error('Failed to save level to Firebase:', error);
      if (error instanceof Error) {
        // Preserve original error so callers/tests can assert specific messages
        throw error;
      }
      throw new Error('Failed to save level to database');
    }
  }

  // Get a single level entry by its Firebase Push ID (checks user path first, then public)
  async getLevelById(levelId: string, userId?: string): Promise<LevelEntry | null> {
    try {
      const level = await FirebaseDatabase.getLevel(levelId, userId);
      if (!level) return null;
      if (!isLevel(level.data)) {
        console.warn('[FirebaseLevelStore] getLevelById: invalid level data for', levelId);
        return null;
      }
      return {
        name: level.id,
        title: level.title || 'Untitled Level',
        author: level.authorName || 'Unknown',
        data: level.data,
        source: 'firebase',
        lastModified: level.lastModified,
      };
    } catch (error) {
      console.error('getLevelById failed for', levelId, error);
      return null;
    }
  }

  // Load a specific level
  async loadLevel(levelId: string, userId?: string): Promise<Level | null> {
    try {
      // Check cache first
      if (this.cachedLevels.has(levelId)) {
        const cached = this.cachedLevels.get(levelId);
        if (!cached || !isLevel(cached.data)) return null;
        return cached.data;
      }

      // Load from Firebase
      const level = await FirebaseDatabase.getLevel(levelId, userId);
      if (!level) return null;

      // Cache the result
      this.cachedLevels.set(levelId, level);

      if (!isLevel(level.data)) return null;
      return level.data;

    } catch (error) {
      console.error('Failed to load level from Firebase:', error);
      return null;
    }
  }

  // Delete a level
  async deleteLevel(levelId: string, userId?: string): Promise<void> {
    try {
      await FirebaseDatabase.deleteLevel(levelId, userId);
      
      // Remove from cache
      this.cachedLevels.delete(levelId);
      
      // Clear user cache to force refresh
      if (userId) {
        this.userLevelsCache.delete(userId);
      }

    } catch (error) {
      console.error('Failed to delete level from Firebase:', error);
      throw new Error('Failed to delete level from database');
    }
  }

  // Check if user can edit a level
  canEditLevel(level: LevelEntry, userId: string, userRole: 'admin' | 'user'): boolean {
    // Admins can edit any level
    if (userRole === 'admin') return true;
    
    // Users can only edit their own levels
    const levelData = this.cachedLevels.get(level.name);
    return levelData?.authorId === userId;
  }

  // Check if user can delete a level
  canDeleteLevel(level: LevelEntry, userId: string, userRole: 'admin' | 'user'): boolean {
    return this.canEditLevel(level, userId, userRole);
  }

  // Migration helpers
  async migrateFromLocalStorage(): Promise<void> {
    try {
      const LS_LEVELS_KEY = 'vp.levels.v1';
      const localData = localStorage.getItem(LS_LEVELS_KEY);
      
      if (localData) {
        const doc = JSON.parse(localData);
        
        if (doc && doc.version === 1 && Array.isArray(doc.levels)) {
          const migrationPromises: Promise<string>[] = [];
          
          for (const savedLevel of doc.levels) {
            if (savedLevel && savedLevel.level && savedLevel.id) {
              const level = savedLevel.level;
              
              // Ensure meta exists
              if (!level.meta) level.meta = {};
              level.meta.title = level.meta.title || savedLevel.id;
              level.meta.authorName = level.meta.authorName || 'Migrated User';
              level.meta.lastModified = Date.now();
              
              migrationPromises.push(this.saveLevel(level));
            }
          }
          
          await Promise.all(migrationPromises);
          
          // Clear localStorage after successful migration
          localStorage.removeItem(LS_LEVELS_KEY);
        }
      }

      // Also migrate legacy single level
      const legacyLevel = localStorage.getItem('vp.editor.level');
      if (legacyLevel) {
        try {
          const parsed = JSON.parse(legacyLevel);
          if (parsed && parsed.tee && parsed.cup) {
            if (!parsed.meta) parsed.meta = {};
            parsed.meta.title = parsed.meta.title || 'Legacy Level';
            parsed.meta.authorName = parsed.meta.authorName || 'Migrated User';
            parsed.meta.lastModified = Date.now();
            
            await this.saveLevel(parsed);
            localStorage.removeItem('vp.editor.level');
          }
        } catch (e) {
          console.error('Failed to migrate legacy level:', e);
        }
      }

    } catch (error) {
      console.error('Failed to migrate levels from localStorage:', error);
    }
  }

  // Migrate bundled levels from filesystem to Firebase
  async migrateBundledLevels(): Promise<void> {
    try {
      // Check if we already have public levels in Firebase
      const existingLevels = await FirebaseDatabase.getLevels();
      if (existingLevels.length > 0) {
        return;
      }

      const migrationPromises: Promise<string>[] = [];
      let successCount = 0;
      
      // Try fetch approach first
      const levelFiles = ['level1.json', 'level2.json', 'level3.json', 'level4.json', 'level5.json', 'level6.json', 'level7.json', 'level8.json'];
      
      for (const filename of levelFiles) {
        try {
          const response = await fetch(`/levels/${filename}`);
          
          if (response.ok) {
            const levelData = await response.json();
            
            // Ensure meta exists and set appropriate values
            if (!levelData.meta) levelData.meta = {};
            levelData.meta.title = levelData.meta.title || `Level ${filename.replace('level', '').replace('.json', '')}`;
            levelData.meta.authorName = levelData.meta.authorName || 'Game Developer';
            levelData.meta.authorId = 'system';
            levelData.meta.lastModified = Date.now();
            
            // Create Firebase level as public
            const firebaseLevel: Omit<FirebaseLevel, 'id'> = {
              title: levelData.meta.title,
              authorId: 'system',
              authorName: 'Game Developer',
              data: levelData,
              createdAt: Date.now(),
              lastModified: Date.now(),
              isPublic: true
            };
            
            migrationPromises.push(FirebaseDatabase.saveLevel(firebaseLevel, false));
            successCount++;
          }
        } catch (error) {
          console.error(`Failed to load bundled level ${filename}:`, error);
        }
      }
      
      // If fetch approach failed, use fallback with hardcoded data
      if (successCount === 0) {
        await this.migrateBundledLevelsFallback();
        return;
      }
      
      if (migrationPromises.length > 0) {
        await Promise.all(migrationPromises);
      } else {
        console.warn('No levels were successfully loaded for migration');
      }
      
    } catch (error) {
      console.error('Failed to migrate bundled levels:', error);
    }
  }

  // Fallback migration with hardcoded level data
  private async migrateBundledLevelsFallback(): Promise<void> {
    // Hardcoded level data as fallback
    const bundledLevels = [
      {
        title: 'Level 1',
        data: {
          canvas: { width: 800, height: 600 },
          course: { index: 1, total: 8 },
          par: 3,
          tee: { x: 240, y: 340 },
          cup: { x: 600, y: 240, r: 12 },
          decorations: [
            { x: 40, y: 16, w: 720, h: 16, kind: 'flowers' },
            { x: 40, y: 568, w: 720, h: 16, kind: 'flowers' }
          ],
          walls: [
            { x: 40, y: 40, w: 720, h: 20 },
            { x: 40, y: 540, w: 720, h: 20 },
            { x: 40, y: 60, w: 20, h: 480 },
            { x: 740, y: 60, w: 20, h: 480 },
            { x: 300, y: 60, w: 20, h: 260 },
            { x: 300, y: 360, w: 200, h: 20 }
          ],
          meta: {
            title: '',
            authorName: '',
            authorId: '',
            lastModified: 0
          }
        }
      },
      // Add more levels as needed - for now just Level 1 to test
    ];

    const migrationPromises: Promise<string>[] = [];
    
    for (const levelDef of bundledLevels) {
      const levelData = levelDef.data;
      
      // Set meta properties
      levelData.meta.title = levelDef.title;
      levelData.meta.authorName = 'Game Developer';
      levelData.meta.authorId = 'system';
      levelData.meta.lastModified = Date.now();
      
      const firebaseLevel: Omit<FirebaseLevel, 'id'> = {
        title: levelDef.title,
        authorId: 'system',
        authorName: 'Game Developer',
        data: levelData,
        createdAt: Date.now(),
        lastModified: Date.now(),
        isPublic: true
      };
      
      migrationPromises.push(FirebaseDatabase.saveLevel(firebaseLevel, false));
    }
    
    if (migrationPromises.length > 0) {
      await Promise.all(migrationPromises);
    }
  }

  // Clear cache
  clearCache(): void {
    this.cachedLevels.clear();
    this.userLevelsCache.clear();
  }
}

const firebaseLevelStore = new FirebaseLevelStore();
export default firebaseLevelStore;
