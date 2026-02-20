import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Mock the Firebase database layer so no real network calls are made.
// Pattern mirrors FirebaseIntegration.test.ts.
vi.mock('../firebase/database', () => ({
  FirebaseDatabase: {
    initializeDefaultData: vi.fn().mockResolvedValue(undefined),
    getLevels: vi.fn().mockResolvedValue([]),
    getUsers: vi.fn().mockResolvedValue([]),
    getUserLevels: vi.fn().mockResolvedValue([]),
    getAllUserLevels: vi.fn().mockResolvedValue([]),
    saveLevel: vi.fn().mockImplementation(() => Promise.resolve(`level-${Date.now()}`)),
    updateLevel: vi.fn().mockResolvedValue(undefined),
    deleteLevel: vi.fn().mockResolvedValue(undefined),
    getLevel: vi.fn().mockResolvedValue(null),
    createUser: vi.fn().mockImplementation(() => Promise.resolve(`user-${Date.now()}`)),
    updateUser: vi.fn().mockResolvedValue(undefined),
    deleteUser: vi.fn().mockResolvedValue(undefined),
    getUser: vi.fn().mockResolvedValue(null),
    onUsersChange: vi.fn().mockReturnValue(() => {}), // mock no-op — unsubscribe callback not needed in tests
    onLevelsChange: vi.fn().mockReturnValue(() => {}), // mock no-op — unsubscribe callback not needed in tests
    saveScore: vi.fn().mockResolvedValue(undefined),
    getBestScore: vi.fn().mockResolvedValue(null),
    getScores: vi.fn().mockResolvedValue([]),
    getUserScores: vi.fn().mockResolvedValue([]),
    getLevelScores: vi.fn().mockResolvedValue([]),
    getUserSettings: vi.fn().mockResolvedValue(null),
    saveUserSettings: vi.fn().mockResolvedValue(undefined),
  },
}));

// Also mock the firebase/config module to prevent the SDK from trying to
// connect to a real Firebase project when the store modules are imported.
vi.mock('../firebase/config', () => ({
  database: {},
  app: {},
  auth: {},
}));

// Mock the firebase/database sub-imports used by FirebaseScoreStore
// (ref / onValue / off from 'firebase/database').
vi.mock('firebase/database', () => ({
  ref: vi.fn().mockReturnValue({}),
  onValue: vi.fn().mockReturnValue(() => {}), // mock no-op — unsubscribe callback not needed in tests
  off: vi.fn(),
  set: vi.fn().mockResolvedValue(undefined),
  get: vi.fn().mockResolvedValue({ exists: () => false, val: () => null }),
  push: vi.fn().mockReturnValue({ key: `pushed-${Date.now()}` }),
  remove: vi.fn().mockResolvedValue(undefined),
  update: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn().mockReturnValue({ currentUser: null }),
  signInAnonymously: vi.fn().mockResolvedValue({ user: { uid: 'anon-uid' } }),
}));

// Helper to safely extract an error message from unknown
function getErrorMessage(err: unknown): string {
  if (err instanceof Error && typeof err.message === 'string') return err.message;
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

// ─── Minimal level fixture ────────────────────────────────────────────────────
const TEST_LEVEL = {
  canvas: { width: 800, height: 600 },
  tee: { x: 100, y: 100 },
  cup: { x: 200, y: 200, r: 12 },
  walls: [],
  wallsPoly: [],
  bridges: [],
  water: [],
  waterPoly: [],
  sand: [],
  sandPoly: [],
  hills: [],
  course: { index: 1, total: 1, title: 'Connection Test Level', par: 2 },
  meta: {
    authorId: 'connection-test-user',
    authorName: 'Connection Test',
    created: new Date().toISOString(),
    modified: new Date().toISOString(),
  },
} as const;

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('Firebase Connection Verification', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let firebaseManager: any;

  beforeEach(async () => {
    vi.clearAllMocks();
    firebaseManager = (await import('../firebase')).default;
  });

  afterEach(() => {
    if (firebaseManager && typeof firebaseManager.destroy === 'function') {
      firebaseManager.destroy();
    }
  });

  // ─── Basic Connectivity ───────────────────────────────────────────────────

  describe('Basic Connectivity', () => {
    it('should initialise without throwing', async () => {
      await expect(firebaseManager.init()).resolves.toBeUndefined();
    });

    it('should expose all expected service accessors', async () => {
      await firebaseManager.init();

      expect(firebaseManager.users).toBeDefined();
      expect(firebaseManager.levels).toBeDefined();
      expect(firebaseManager.settings).toBeDefined();
      expect(firebaseManager.scores).toBeDefined();
    });

    it('should not re-initialise when init() is called a second time', async () => {
      await firebaseManager.init();
      await firebaseManager.init(); // second call must be a no-op

      // The init path calls getLevels + getUsers as a preflight; they should
      // only have been called once (during the first init).
      const { FirebaseDatabase } = await import('../firebase/database');
      expect(vi.mocked(FirebaseDatabase.getLevels)).toHaveBeenCalledTimes(1);
    });
  });

  // ─── Database Read / Write ────────────────────────────────────────────────

  describe('Database Read/Write Operations', () => {
    beforeEach(async () => {
      await firebaseManager.init();
    });

    it('should return an array from getAllLevels()', async () => {
      const levels = await firebaseManager.levels.getAllLevels('test-user');
      expect(Array.isArray(levels)).toBe(true);
    });

    it('should return a non-empty string ID from saveLevel()', async () => {
      const { FirebaseDatabase } = await import('../firebase/database');
      vi.mocked(FirebaseDatabase.saveLevel).mockResolvedValueOnce('new-level-id');

      const levelId = await firebaseManager.levels.saveLevel(TEST_LEVEL, undefined, 'test-user');
      expect(typeof levelId).toBe('string');
      expect(levelId.length).toBeGreaterThan(0);
    });

    it('should propagate the level ID returned by the database on save', async () => {
      const { FirebaseDatabase } = await import('../firebase/database');
      vi.mocked(FirebaseDatabase.saveLevel).mockResolvedValueOnce('deterministic-id');

      const levelId = await firebaseManager.levels.saveLevel(TEST_LEVEL, undefined, 'write-test-user');
      expect(levelId).toBe('deterministic-id');
    });

    it('should resolve deleteLevel() without throwing', async () => {
      const { FirebaseDatabase } = await import('../firebase/database');
      vi.mocked(FirebaseDatabase.saveLevel).mockResolvedValueOnce('to-delete-id');

      const levelId = await firebaseManager.levels.saveLevel(TEST_LEVEL, undefined, 'test-user');
      await expect(
        firebaseManager.levels.deleteLevel(levelId, 'test-user'),
      ).resolves.toBeUndefined();
    });
  });

  // ─── Data Accessibility ───────────────────────────────────────────────────

  describe('Data Accessibility Verification', () => {
    beforeEach(async () => {
      await firebaseManager.init();
    });

    it('should return arrays for two distinct user IDs', async () => {
      const user1Levels = await firebaseManager.levels.getAllLevels('test-user-1');
      const user2Levels = await firebaseManager.levels.getAllLevels('test-user-2');

      expect(Array.isArray(user1Levels)).toBe(true);
      expect(Array.isArray(user2Levels)).toBe(true);
    });

    it('should return an array from users.getAll()', async () => {
      const users = firebaseManager.users.getAll();
      expect(Array.isArray(users)).toBe(true);
    });

    it('should return an object from settings.getSettings()', async () => {
      const { FirebaseDatabase } = await import('../firebase/database');
      vi.mocked(FirebaseDatabase.getUserSettings).mockResolvedValueOnce({
        userId: 'test-user',
        volume: 0.7,
        muted: false,
      });

      const settings = await firebaseManager.settings.getSettings('test-user');
      expect(typeof settings).toBe('object');
      expect(settings).not.toBeNull();
    });

    it('should return null from scores.getBestScore() when no score exists', async () => {
      const bestScore = await firebaseManager.scores.getBestScore('test-user', 'test-level');
      expect(bestScore).toBeNull();
    });

    it('should return a numeric best score after saving one', async () => {
      const { FirebaseDatabase } = await import('../firebase/database');

      // Seed the score cache by saving, then read back via the in-memory cache
      await firebaseManager.scores.saveScore('score-user', 'score-level', 5);

      // getBestScore reads from the in-memory cache that saveScore populated
      vi.mocked(FirebaseDatabase.getUserScores).mockResolvedValueOnce([]);
      const best = await firebaseManager.scores.getBestScore('score-user', 'score-level');
      expect(best).toBe(5);
    });
  });

  // ─── Performance and Reliability ─────────────────────────────────────────

  describe('Performance and Reliability', () => {
    beforeEach(async () => {
      await firebaseManager.init();
    });

    it('should complete concurrent read operations well within the time budget', async () => {
      const start = Date.now();

      await Promise.all([
        firebaseManager.levels.getAllLevels('perf-test-user'),
        firebaseManager.users.getAll(),
        firebaseManager.settings.getSettings('perf-test-user'),
      ]);

      const duration = Date.now() - start;
      // Mocked calls should resolve far faster than 1 s
      expect(duration).toBeLessThan(1000);
    });

    it('should propagate errors thrown by the database layer', async () => {
      const { FirebaseDatabase } = await import('../firebase/database');
      vi.mocked(FirebaseDatabase.saveLevel).mockRejectedValueOnce(
        new Error('simulated write failure'),
      );

      await expect(
        firebaseManager.levels.saveLevel(TEST_LEVEL, undefined, 'err-test-user'),
      ).rejects.toThrow('simulated write failure');
    });

    it('should surface database errors from init() and re-throw them', async () => {
      // destroy to reset the initialized flag so init() runs again
      firebaseManager.destroy();

      const { FirebaseDatabase } = await import('../firebase/database');
      vi.mocked(FirebaseDatabase.getLevels).mockRejectedValueOnce(
        new Error('preflight failed'),
      );

      await expect(firebaseManager.init()).rejects.toThrow('preflight failed');
    });
  });

  // ─── Error handling helpers ───────────────────────────────────────────────

  describe('Error message extraction (internal helper)', () => {
    it('should extract message from an Error instance', () => {
      expect(getErrorMessage(new Error('boom'))).toBe('boom');
    });

    it('should JSON-stringify non-Error objects', () => {
      expect(getErrorMessage({ code: 42 })).toBe('{"code":42}');
    });

    it('should fall back to String() for unstringifiable values', () => {
      const circular: Record<string, unknown> = {};
      circular['self'] = circular;
      // JSON.stringify throws on circular refs, so String() fallback is used
      expect(typeof getErrorMessage(circular)).toBe('string');
    });
  });
});
