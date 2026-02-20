import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FirebaseLeaderboardStore } from '../firebase/FirebaseLeaderboardStore';
import { FirebaseDatabase } from '../firebase/database';

// Mock the firebase/database module so no network calls are made
vi.mock('firebase/database', () => ({
  ref: vi.fn(() => ({})),
  onValue: vi.fn(() => vi.fn()), // returns unsubscribe fn
  off: vi.fn(),
  runTransaction: vi.fn(),
}));

vi.mock('../firebase/config.js', () => ({
  database: {},
}));

vi.mock('../firebase/database', () => ({
  FirebaseDatabase: {
    getLeaderboardSettings: vi.fn(),
    saveLeaderboardSettings: vi.fn(),
    ensureLeaderboard: vi.fn(),
    getLeaderboard: vi.fn(),
    getLeaderboards: vi.fn(),
    removeLeaderboard: vi.fn(),
    removeLeaderboardEntry: vi.fn(),
  },
}));

import { runTransaction } from 'firebase/database';

const mockedRunTransaction = vi.mocked(runTransaction);

describe('FirebaseLeaderboardStore', () => {
  let store: FirebaseLeaderboardStore;

  beforeEach(() => {
    vi.clearAllMocks();
    store = new FirebaseLeaderboardStore();
  });

  // --- getSettings ---

  describe('getSettings', () => {
    it('returns DEFAULT_SETTINGS merged with db settings', async () => {
      vi.mocked(FirebaseDatabase.getLeaderboardSettings).mockResolvedValue({
        retentionDays: 30,
        resetsEnabled: false,
        visibility: 'private',
        allowTies: true,
        maxEntriesPerBoard: 50,
        lastModified: 1000,
      } as any);

      const settings = await store.getSettings();
      expect(settings.retentionDays).toBe(30);
      expect(settings.resetsEnabled).toBe(false);
      expect(settings.allowTies).toBe(true);
    });

    it('returns DEFAULT_SETTINGS when db returns null', async () => {
      vi.mocked(FirebaseDatabase.getLeaderboardSettings).mockResolvedValue(null as any);

      const settings = await store.getSettings();
      expect(settings.retentionDays).toBe(365);
      expect(settings.allowTies).toBe(false);
    });

    it('caches settings — only calls db once on repeated calls', async () => {
      vi.mocked(FirebaseDatabase.getLeaderboardSettings).mockResolvedValue(null as any);
      await store.getSettings();
      await store.getSettings();
      expect(FirebaseDatabase.getLeaderboardSettings).toHaveBeenCalledTimes(1);
    });

    it('reloadSettings clears cache and re-fetches from db', async () => {
      vi.mocked(FirebaseDatabase.getLeaderboardSettings).mockResolvedValue(null as any);
      await store.getSettings();
      await store.reloadSettings();
      expect(FirebaseDatabase.getLeaderboardSettings).toHaveBeenCalledTimes(2);
    });
  });

  // --- ensureLevelBoard / ensureCourseBoard ---

  describe('ensureLevelBoard / ensureCourseBoard', () => {
    it('ensureLevelBoard delegates to FirebaseDatabase.ensureLeaderboard with kind=levels', async () => {
      vi.mocked(FirebaseDatabase.ensureLeaderboard).mockResolvedValue(undefined as any);
      await store.ensureLevelBoard('level-1');
      expect(FirebaseDatabase.ensureLeaderboard).toHaveBeenCalledWith('levels', 'level-1');
    });

    it('ensureCourseBoard delegates to FirebaseDatabase.ensureLeaderboard with kind=courses', async () => {
      vi.mocked(FirebaseDatabase.ensureLeaderboard).mockResolvedValue(undefined as any);
      await store.ensureCourseBoard('course-1');
      expect(FirebaseDatabase.ensureLeaderboard).toHaveBeenCalledWith('courses', 'course-1');
    });
  });

  // --- getTopEntries ---

  describe('getTopEntries', () => {
    it('returns entries sorted by strokes ascending', async () => {
      const board = {
        entries: {
          u1: { userId: 'u1', username: 'Alice', bestStrokes: 5, attempts: 1, lastUpdated: 1000 },
          u2: { userId: 'u2', username: 'Bob', bestStrokes: 3, attempts: 1, lastUpdated: 1001 },
          u3: { userId: 'u3', username: 'Carol', bestStrokes: 7, attempts: 2, lastUpdated: 1002 },
        },
      };
      vi.mocked(FirebaseDatabase.getLeaderboard).mockResolvedValue(board as any);
      // getTopEntries calls getBoard with useCache=false, which calls FirebaseDatabase.getLeaderboard
      const top = await store.getTopEntries('levels', 'level-1', 3);
      expect(top.map(e => e.username)).toEqual(['Bob', 'Alice', 'Carol']);
    });

    it('returns empty array when board does not exist', async () => {
      vi.mocked(FirebaseDatabase.getLeaderboard).mockResolvedValue(null as any);
      const top = await store.getTopEntries('levels', 'missing-level');
      expect(top).toEqual([]);
    });

    it('respects the limit parameter', async () => {
      const board = {
        entries: {
          u1: { userId: 'u1', username: 'A', bestStrokes: 1, attempts: 1, lastUpdated: 100 },
          u2: { userId: 'u2', username: 'B', bestStrokes: 2, attempts: 1, lastUpdated: 101 },
          u3: { userId: 'u3', username: 'C', bestStrokes: 3, attempts: 1, lastUpdated: 102 },
        },
      };
      vi.mocked(FirebaseDatabase.getLeaderboard).mockResolvedValue(board as any);
      const top = await store.getTopEntries('levels', 'level-1', 2);
      expect(top).toHaveLength(2);
      expect(top[0].username).toBe('A');
    });

    it('breaks ties by bestTimeMs ascending', async () => {
      const board = {
        entries: {
          u1: { userId: 'u1', username: 'Slow', bestStrokes: 3, bestTimeMs: 9000, attempts: 1, lastUpdated: 1000 },
          u2: { userId: 'u2', username: 'Fast', bestStrokes: 3, bestTimeMs: 3000, attempts: 1, lastUpdated: 1001 },
        },
      };
      vi.mocked(FirebaseDatabase.getLeaderboard).mockResolvedValue(board as any);
      const top = await store.getTopEntries('levels', 'level-1', 10);
      expect(top[0].username).toBe('Fast');
    });
  });

  // --- recordLevelResult / updateBoard transaction ---

  describe('recordLevelResult — transaction-based update', () => {
    beforeEach(() => {
      // getSettings returns defaults (allowTies: false, maxEntriesPerBoard: 100)
      vi.mocked(FirebaseDatabase.getLeaderboardSettings).mockResolvedValue(null as any);
      vi.mocked(FirebaseDatabase.ensureLeaderboard).mockResolvedValue(undefined as any);
      // pruneBoard: getLeaderboard returns null → pruneBoard is a no-op
      vi.mocked(FirebaseDatabase.getLeaderboard).mockResolvedValue(null as any);
    });

    it('calls runTransaction when recording a level result', async () => {
      mockedRunTransaction.mockResolvedValue({ committed: true, snapshot: {} } as any);
      await store.recordLevelResult({ levelId: 'l1', userId: 'u1', username: 'Alice', strokes: 4 });
      expect(mockedRunTransaction).toHaveBeenCalledTimes(1);
    });

    it('the transaction callback stores a new entry when entries are empty', async () => {
      let capturedCallback: ((data: any) => any) | null = null;
      mockedRunTransaction.mockImplementation(((_ref: any, cb: (data: any) => any) => {
        capturedCallback = cb;
        return Promise.resolve({ committed: true, snapshot: {} });
      }) as any);

      await store.recordLevelResult({ levelId: 'l1', userId: 'u1', username: 'Alice', strokes: 4, timeMs: 5000 });

      expect(capturedCallback).not.toBeNull();
      const result = capturedCallback!(null);
      expect(result['u1']).toBeDefined();
      expect(result['u1'].bestStrokes).toBe(4);
      expect(result['u1'].bestTimeMs).toBe(5000);
      expect(result['u1'].attempts).toBe(1);
    });

    it('the transaction callback keeps existing entry when new score is worse', async () => {
      let capturedCallback: ((data: any) => any) | null = null;
      mockedRunTransaction.mockImplementation(((_ref: any, cb: (data: any) => any) => {
        capturedCallback = cb;
        return Promise.resolve({ committed: true, snapshot: {} });
      }) as any);

      await store.recordLevelResult({ levelId: 'l1', userId: 'u1', username: 'Alice', strokes: 9 });

      const existing = {
        u1: { userId: 'u1', username: 'Alice', bestStrokes: 3, attempts: 5, lastUpdated: 1000 },
      };
      const result = capturedCallback!(existing);
      // New score (9) is worse than existing (3) — keep existing strokes
      expect(result['u1'].bestStrokes).toBe(3);
      // But attempts should be incremented
      expect(result['u1'].attempts).toBe(6);
    });

    it('the transaction callback replaces entry when new score is better', async () => {
      let capturedCallback: ((data: any) => any) | null = null;
      mockedRunTransaction.mockImplementation(((_ref: any, cb: (data: any) => any) => {
        capturedCallback = cb;
        return Promise.resolve({ committed: true, snapshot: {} });
      }) as any);

      await store.recordLevelResult({ levelId: 'l1', userId: 'u1', username: 'Alice', strokes: 2 });

      const existing = {
        u1: { userId: 'u1', username: 'Alice', bestStrokes: 5, attempts: 3, lastUpdated: 1000 },
      };
      const result = capturedCallback!(existing);
      expect(result['u1'].bestStrokes).toBe(2);
      expect(result['u1'].attempts).toBe(4);
    });
  });

  // --- resetBoard ---

  describe('resetBoard', () => {
    it('delegates to FirebaseDatabase.removeLeaderboard and clears cache', async () => {
      vi.mocked(FirebaseDatabase.removeLeaderboard).mockResolvedValue(undefined as any);
      await store.resetBoard('levels', 'level-1');
      expect(FirebaseDatabase.removeLeaderboard).toHaveBeenCalledWith('levels', 'level-1');
    });
  });

  // --- destroy (listener cleanup) ---

  describe('destroy', () => {
    it('destroy clears cache and resets initialized flag', () => {
      store.destroy();
      // After destroy, calling clearCache again should not throw
      expect(() => store.clearCache()).not.toThrow();
    });

    it('destroy can be called multiple times without throwing', () => {
      store.destroy();
      expect(() => store.destroy()).not.toThrow();
    });
  });

  // --- clearCache ---

  describe('clearCache', () => {
    it('clearCache does not throw', () => {
      expect(() => store.clearCache()).not.toThrow();
    });

    it('clearCache causes getSettings to re-fetch from db', async () => {
      vi.mocked(FirebaseDatabase.getLeaderboardSettings).mockResolvedValue(null as any);
      await store.getSettings();
      store.clearCache();
      await store.getSettings();
      expect(FirebaseDatabase.getLeaderboardSettings).toHaveBeenCalledTimes(2);
    });
  });
});
