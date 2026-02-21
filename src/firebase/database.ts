// Firebase Realtime Database service layer
import { database } from './config.js';
import { ref, set, get, push, remove, update, onValue, off, runTransaction } from 'firebase/database';

// LevelData type used by DatabaseCleanup for data validation
export interface LevelData {
  tee?: { x: number; y: number };
  cup?: { x: number; y: number; r?: number };
  walls?: unknown[];
  wallsPoly?: unknown[];
  bridges?: unknown[];
  water?: unknown[];
  waterPoly?: unknown[];
  sand?: unknown[];
  sandPoly?: unknown[];
  hills?: unknown[];
  course?: {
    index?: number;
    total?: number;
    title?: string;
    par?: number;
  };
  meta?: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * Validate and coerce raw level data into a LevelData structure.
 * Throws if the input is not an object.
 */
export function validateLevelData(raw: unknown): LevelData {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid level data: expected a non-null object');
  }
  return raw as LevelData;
}

// Database paths
const PATHS = {
  users: 'users',
  levels: 'levels',
  userLevels: 'userLevels',
  scores: 'scores',
  settings: 'settings',
  courses: 'courses',
  gameSettings: 'gameSettings',
  leaderboards: 'leaderboards'
} as const;

// User data interface
export interface FirebaseUser {
  id: string;
  name: string;
  role: 'admin' | 'user';
  enabled: boolean;
  createdAt: number;
  lastActive?: number;
  /** Set to true on records created for testing — used by DatabaseCleanup.isTestRecord */
  isTest?: boolean;
}

// Level data interface
export interface FirebaseLevel {
  id: string;
  title: string;
  authorId: string;
  authorName: string;
  data: unknown; // Level JSON data — callers must validate before use
  createdAt: number;
  lastModified: number;
  isPublic: boolean;
  /** Set to true on records created for testing — used by DatabaseCleanup.isTestRecord */
  isTest?: boolean;
}

// Score data interface
export interface FirebaseScore {
  userId: string;
  levelId: string;
  strokes: number;
  timestamp: number;
  courseId?: string;
}

// Course data interface
export interface FirebaseCourse {
  id: string;
  title: string;
  levelIds: string[];
  createdAt: number;
  lastModified: number;
  isPublic?: boolean;
}

// Settings data interface
export interface FirebaseSettings {
  userId: string;
  volume: number;
  muted: boolean;
  lastUsername?: string;
}

// Global game settings (admin-tunable)
export interface FirebaseGameSettings {
  slopeAccel: number;      // px/s^2 base acceleration for hills
  frictionK: number;       // base exponential damping (global)
  sandMultiplier: number;  // multiplier applied to frictionK when in sand
  // Par/heuristic tuning (optional)
  baselineShotPx?: number;       // D baseline in px per stroke (default 320)
  turnPenaltyPerTurn?: number;   // default 0.08
  hillBump?: number;             // default 0.2
  bankWeight?: number;           // default 0.12
  ballRadius?: number;           // default 8px radius
  lastModified: number;    // Unix timestamp
}

export type LeaderboardKind = 'levels' | 'courses';

export interface FirebaseLeaderboardEntry {
  userId: string;
  username: string;
  bestStrokes: number;
  bestTimeMs?: number;
  attempts: number;
  lastUpdated: number;
}

export interface FirebaseLeaderboardBoard {
  id: string;
  kind: LeaderboardKind;
  entries: Record<string, FirebaseLeaderboardEntry>;
  createdAt: number;
  lastUpdated: number;
}

export interface FirebaseLeaderboardSettings {
  resetsEnabled: boolean;
  retentionDays: number;
  visibility: 'public' | 'friends' | 'private';
  allowTies: boolean;
  maxEntriesPerBoard: number;
  lastModified: number;
}

// Generic database operations
export class FirebaseDatabase {
  // Users
  static async getUsers(): Promise<FirebaseUser[]> {
    const snapshot = await get(ref(database, PATHS.users));
    if (!snapshot.exists()) return [];
    
    const users = snapshot.val();
    return Object.keys(users).map(id => ({ id, ...users[id] }));
  }

  static async getUser(userId: string): Promise<FirebaseUser | null> {
    const snapshot = await get(ref(database, `${PATHS.users}/${userId}`));
    if (!snapshot.exists()) return null;
    
    return { id: userId, ...snapshot.val() };
  }

  static async createUser(user: Omit<FirebaseUser, 'id'>): Promise<string> {
    const userRef = push(ref(database, PATHS.users));
    const userId = userRef.key;
    if (!userId) throw new Error('createUser: Firebase push() returned a null key');

    await set(userRef, {
      ...user,
      createdAt: Date.now()
    });
    
    return userId;
  }

  static async updateUser(userId: string, updates: Partial<FirebaseUser>): Promise<void> {
    await update(ref(database, `${PATHS.users}/${userId}`), {
      ...updates,
      lastActive: Date.now()
    });
  }

  static async deleteUser(userId: string): Promise<void> {
    await remove(ref(database, `${PATHS.users}/${userId}`));
  }

  // Levels
  static async getLevels(): Promise<FirebaseLevel[]> {
    const snapshot = await get(ref(database, PATHS.levels));
    if (!snapshot.exists()) return [];
    
    const levels = snapshot.val();
    return Object.keys(levels).map(id => ({ id, ...levels[id] }));
  }

  static async getUserLevels(userId: string): Promise<FirebaseLevel[]> {
    const snapshot = await get(ref(database, `${PATHS.userLevels}/${userId}`));
    if (!snapshot.exists()) return [];
    
    const levels = snapshot.val();
    return Object.keys(levels).map(id => ({ id, ...levels[id] }));
  }

  // Admin helper: fetch all user levels across all users
  static async getAllUserLevels(): Promise<FirebaseLevel[]> {
    const snapshot = await get(ref(database, PATHS.userLevels));
    if (!snapshot.exists()) return [];

    const byUser = snapshot.val();
    const result: FirebaseLevel[] = [];
    Object.keys(byUser).forEach((userId) => {
      const levels = byUser[userId];
      Object.keys(levels).forEach((levelId) => {
        result.push({ id: levelId, ...levels[levelId] });
      });
    });

    return result;
  }

  static async getLevel(levelId: string, userId?: string): Promise<FirebaseLevel | null> {
    // Try user levels first if userId provided
    if (userId) {
      const userSnapshot = await get(ref(database, `${PATHS.userLevels}/${userId}/${levelId}`));
      if (userSnapshot.exists()) {
        return { id: levelId, ...userSnapshot.val() };
      }
    }
    
    // Try public levels
    const snapshot = await get(ref(database, `${PATHS.levels}/${levelId}`));
    if (!snapshot.exists()) return null;
    
    return { id: levelId, ...snapshot.val() };
  }

  static async saveLevel(level: Omit<FirebaseLevel, 'id'>, isUserLevel = true): Promise<string> {
    const path = isUserLevel ? `${PATHS.userLevels}/${level.authorId}` : PATHS.levels;
    const levelRef = push(ref(database, path));
    const levelId = levelRef.key;
    if (!levelId) throw new Error('saveLevel: Firebase push() returned a null key');

    await set(levelRef, {
      ...level,
      createdAt: level.createdAt || Date.now(),
      lastModified: Date.now()
    });
    
    return levelId;
  }

  static async updateLevel(levelId: string, updates: Partial<FirebaseLevel>, userId?: string): Promise<void> {
    // First, try to determine if this is a public level or user level
    let path: string;
    
    // Check if level exists in public levels first
    // TODO(P3-M2): TOCTOU — public-path existence check is not atomic with the subsequent write.
    // A full fix requires wrapping the public/user path decision in runTransaction.
    const publicSnapshot = await get(ref(database, `${PATHS.levels}/${levelId}`));
    if (publicSnapshot.exists()) {
      path = `${PATHS.levels}/${levelId}`;
    } else if (userId) {
      // Check if level exists in user levels
      const userSnapshot = await get(ref(database, `${PATHS.userLevels}/${userId}/${levelId}`));
      if (userSnapshot.exists()) {
        path = `${PATHS.userLevels}/${userId}/${levelId}`;
      } else {
        throw new Error(`Level ${levelId} not found in public or user levels`);
      }
    } else {
      // Fallback to public levels path if no userId provided
      path = `${PATHS.levels}/${levelId}`;
    }
    
    await update(ref(database, path), {
      ...updates,
      lastModified: Date.now()
    });
  }

  static async deleteLevel(levelId: string, userId?: string): Promise<void> {
    // Prefer deleting from public levels if it exists there
    const publicPath = `${PATHS.levels}/${levelId}`;
    const publicRef = ref(database, publicPath);
    const publicSnapshot = await get(publicRef);
    if (publicSnapshot.exists()) {
      await remove(publicRef);
      return;
    }

    // Otherwise, delete from user levels if userId provided
    if (userId) {
      const userPath = `${PATHS.userLevels}/${userId}/${levelId}`;
      const userRef = ref(database, userPath);
      const userSnapshot = await get(userRef);
      if (userSnapshot.exists()) {
        await remove(userRef);
        return;
      }
    }

    // P3-L4: Level was not found in either path — throw a descriptive error instead
    // of silently resolving. Callers that handle this case should catch the error.
    throw new Error(`deleteLevel: level '${levelId}' not found in public or user paths`);
  }

  // Courses
  static async getCourses(): Promise<FirebaseCourse[]> {
    const snapshot = await get(ref(database, PATHS.courses));
    if (!snapshot.exists()) return [];

    const courses = snapshot.val();
    return Object.keys(courses).map(id => ({ id, ...courses[id] }));
  }

  static async getCourse(courseId: string): Promise<FirebaseCourse | null> {
    const snapshot = await get(ref(database, `${PATHS.courses}/${courseId}`));
    if (!snapshot.exists()) return null;

    return { id: courseId, ...snapshot.val() };
  }

  static async saveCourse(course: Omit<FirebaseCourse, 'id'>): Promise<string> {
    const courseRef = push(ref(database, PATHS.courses));
    const courseId = courseRef.key;
    if (!courseId) throw new Error('saveCourse: Firebase push() returned a null key');

    await set(courseRef, {
      ...course,
      createdAt: course.createdAt || Date.now(),
      lastModified: Date.now()
    });

    return courseId;
  }

  static async updateCourse(courseId: string, updates: Partial<FirebaseCourse>): Promise<void> {
    await update(ref(database, `${PATHS.courses}/${courseId}`), {
      ...updates,
      lastModified: Date.now()
    });
  }

  static async deleteCourse(courseId: string): Promise<void> {
    await remove(ref(database, `${PATHS.courses}/${courseId}`));
  }

  // Scores
  static async getUserScores(userId: string): Promise<FirebaseScore[]> {
    const snapshot = await get(ref(database, `${PATHS.scores}/${userId}`));
    if (!snapshot.exists()) return [];
    
    const scores = snapshot.val();
    return Object.keys(scores).map(id => scores[id]);
  }

  static async getLevelScores(levelId: string): Promise<FirebaseScore[]> {
    // TODO(P3-M3): use Firebase orderByChild('levelId') query once index is defined in security rules.
    // Currently fetches ALL scores and filters client-side, which is an unbounded read.
    const snapshot = await get(ref(database, PATHS.scores));
    if (!snapshot.exists()) return [];
    
    const allScores: FirebaseScore[] = [];
    const users = snapshot.val();

    if (!users || typeof users !== 'object' || Array.isArray(users)) {
      return [];
    }
    
    Object.keys(users).forEach(userId => {
      const userScores = users[userId];
      if (!userScores || typeof userScores !== 'object' || Array.isArray(userScores)) {
        return;
      }
      Object.keys(userScores).forEach(scoreId => {
        const score = userScores[scoreId];
        if (score && score.levelId === levelId) {
          allScores.push(score);
        }
      });
    });
    
    return allScores.sort((a, b) => a.strokes - b.strokes);
  }

  static async saveScore(score: FirebaseScore): Promise<void> {
    const scoreRef = push(ref(database, `${PATHS.scores}/${score.userId}`));
    await set(scoreRef, {
      ...score,
      timestamp: Date.now()
    });
  }

  // Leaderboards
  private static leaderboardPath(kind: LeaderboardKind, boardId?: string): string {
    if (!boardId) return `${PATHS.leaderboards}/${kind}`;
    return `${PATHS.leaderboards}/${kind}/${boardId}`;
  }

  static async getLeaderboard(kind: LeaderboardKind, boardId: string): Promise<FirebaseLeaderboardBoard | null> {
    const snapshot = await get(ref(database, this.leaderboardPath(kind, boardId)));
    if (!snapshot.exists()) return null;

    const value = snapshot.val();
    return {
      id: boardId,
      kind,
      entries: value.entries || {},
      createdAt: value.createdAt ?? Date.now(),
      lastUpdated: value.lastUpdated ?? Date.now()
    };
  }

  static async getLeaderboards(kind: LeaderboardKind): Promise<Record<string, FirebaseLeaderboardBoard>> {
    const snapshot = await get(ref(database, this.leaderboardPath(kind)));
    if (!snapshot.exists()) return {};
    const raw = snapshot.val() as Record<string, Partial<FirebaseLeaderboardBoard>>;
    const result: Record<string, FirebaseLeaderboardBoard> = {};
    for (const [boardId, board] of Object.entries(raw)) {
      if (!board || typeof board !== 'object') continue;
      result[boardId] = {
        id: boardId,
        kind,
        entries: board.entries ?? {},
        createdAt: board.createdAt ?? 0,
        lastUpdated: board.lastUpdated ?? 0
      };
    }
    return result;
  }

  static async ensureLeaderboard(kind: LeaderboardKind, boardId: string): Promise<void> {
    const boardRef = ref(database, this.leaderboardPath(kind, boardId));
    // F3-01: Use a transaction to atomically create the leaderboard only if it does not
    // already exist, preventing race conditions from concurrent writers.
    const now = Date.now();
    await runTransaction(boardRef, (current) => {
      if (current !== null) return; // already exists — abort transaction
      return { entries: {}, createdAt: now, lastUpdated: now };
    });
  }

  static async upsertLeaderboardEntry(kind: LeaderboardKind, boardId: string, userId: string, entry: FirebaseLeaderboardEntry): Promise<void> {
    const entryRef = ref(database, `${this.leaderboardPath(kind, boardId)}/entries/${userId}`);
    await set(entryRef, { ...entry, lastUpdated: Date.now() });
    await update(ref(database, this.leaderboardPath(kind, boardId)), { lastUpdated: Date.now() });
  }

  static async removeLeaderboardEntry(kind: LeaderboardKind, boardId: string, userId: string): Promise<void> {
    await remove(ref(database, `${this.leaderboardPath(kind, boardId)}/entries/${userId}`));
    await update(ref(database, this.leaderboardPath(kind, boardId)), { lastUpdated: Date.now() });
  }

  static async pruneLeaderboard(kind: LeaderboardKind, boardId: string, keepUserIds: Set<string>): Promise<void> {
    const board = await this.getLeaderboard(kind, boardId);
    if (!board) return;

    // P3-M4: Collect all deletions into a single multi-location update() call instead
    // of issuing individual remove() calls in a loop, which would each be a separate
    // round-trip to Firebase.
    const updates: Record<string, null> = {};
    for (const userId of Object.keys(board.entries)) {
      if (!keepUserIds.has(userId)) {
        updates[`${this.leaderboardPath(kind, boardId)}/entries/${userId}`] = null;
      }
    }
    if (Object.keys(updates).length > 0) {
      await update(ref(database, '/'), updates);
    }
  }

  static async removeLeaderboard(kind: LeaderboardKind, boardId: string): Promise<void> {
    await remove(ref(database, this.leaderboardPath(kind, boardId)));
  }

  static async getLeaderboardEntries(kind: LeaderboardKind, boardId: string): Promise<Record<string, FirebaseLeaderboardEntry>> {
    const board = await this.getLeaderboard(kind, boardId);
    return board?.entries ?? {};
  }

  static async getLeaderboardSettings(): Promise<FirebaseLeaderboardSettings | null> {
    const snapshot = await get(ref(database, `${PATHS.leaderboards}/settings`));
    if (!snapshot.exists()) return null;
    return snapshot.val() as FirebaseLeaderboardSettings;
  }

  static async saveLeaderboardSettings(settings: FirebaseLeaderboardSettings): Promise<void> {
    const payload = { ...settings, lastModified: Date.now() } as FirebaseLeaderboardSettings;
    await set(ref(database, `${PATHS.leaderboards}/settings`), payload);
  }

  static async updateLeaderboardSettings(updates: Partial<FirebaseLeaderboardSettings>): Promise<void> {
    await update(ref(database, `${PATHS.leaderboards}/settings`), { ...updates, lastModified: Date.now() });
  }

  // Settings
  static async getUserSettings(userId: string): Promise<FirebaseSettings | null> {
    const snapshot = await get(ref(database, `${PATHS.settings}/${userId}`));
    if (!snapshot.exists()) return null;
    
    return { userId, ...snapshot.val() };
  }

  static async saveUserSettings(settings: FirebaseSettings): Promise<void> {
    await set(ref(database, `${PATHS.settings}/${settings.userId}`), settings);
  }

  // Game Settings (global)
  static async getGameSettings(): Promise<FirebaseGameSettings | null> {
    const snapshot = await get(ref(database, PATHS.gameSettings));
    if (!snapshot.exists()) return null;
    return snapshot.val() as FirebaseGameSettings;
  }

  static async saveGameSettings(settings: FirebaseGameSettings): Promise<void> {
    const toSave = { ...settings, lastModified: Date.now() } as FirebaseGameSettings;
    await set(ref(database, PATHS.gameSettings), toSave);
  }

  static async updateGameSettings(updates: Partial<FirebaseGameSettings>): Promise<void> {
    await update(ref(database, PATHS.gameSettings), { ...updates, lastModified: Date.now() });
  }

  // Real-time listeners
  static onUsersChange(callback: (users: FirebaseUser[]) => void): () => void {
    const usersRef = ref(database, PATHS.users);
    
    const unsubscribe = onValue(usersRef, (snapshot) => {
      if (!snapshot.exists()) {
        callback([]);
        return;
      }
      
      const users = snapshot.val();
      const userList = Object.keys(users).map(id => ({ id, ...users[id] }));
      callback(userList);
    });
    
    return () => off(usersRef, 'value', unsubscribe);
  }

  static onUserLevelsChange(userId: string, callback: (levels: FirebaseLevel[]) => void): () => void {
    const levelsRef = ref(database, `${PATHS.userLevels}/${userId}`);
    
    const unsubscribe = onValue(levelsRef, (snapshot) => {
      if (!snapshot.exists()) {
        callback([]);
        return;
      }
      
      const levels = snapshot.val();
      const levelList = Object.keys(levels).map(id => ({ id, ...levels[id] }));
      callback(levelList);
    });
    
    return () => off(levelsRef, 'value', unsubscribe);
  }

  // Utility methods
  static async initializeDefaultData(): Promise<void> {
    // Check if admin user exists
    const users = await this.getUsers();
    const adminExists = users.some(user => user.role === 'admin');
    
    if (!adminExists) {
      // Create default admin user
      await this.createUser({
        name: 'admin',
        role: 'admin',
        enabled: true,
        createdAt: Date.now()
      });
    }
  }

}
