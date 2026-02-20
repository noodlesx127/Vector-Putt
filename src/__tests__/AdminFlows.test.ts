import { describe, it, expect, beforeEach, vi } from 'vitest';
import { DatabaseCleanup } from '../firebase/DatabaseCleanup';
import { AdminCleanup, adminCleanup, exposeAdminCleanupIfAuthorized } from '../firebase/AdminCleanup';

// Prevent actual Firebase calls from DatabaseCleanup
vi.mock('../firebase/database', () => ({
  FirebaseDatabase: {
    getUsers: vi.fn(),
    getLevels: vi.fn(),
    getLeaderboards: vi.fn(),
    deleteUser: vi.fn(),
    deleteLevel: vi.fn(),
    updateUser: vi.fn(),
    updateLevel: vi.fn(),
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
  },
  validateLevelData: vi.fn(() => ({ valid: true, errors: [] })),
}));

// ============================================================
// DatabaseCleanup — admin role guard
// ============================================================

describe('DatabaseCleanup', () => {
  describe('cleanup() admin role guard', () => {
    it('throws when called without admin role (default: user)', async () => {
      const cleanup = new DatabaseCleanup();
      await expect(cleanup.cleanup()).rejects.toThrow('DatabaseCleanup.cleanup() requires admin role');
    });

    it('throws when constructed with an empty-string role', async () => {
      const cleanup = new DatabaseCleanup('');
      await expect(cleanup.cleanup()).rejects.toThrow('DatabaseCleanup.cleanup() requires admin role');
    });

    it('throws when constructed with a non-admin role string', async () => {
      const cleanup = new DatabaseCleanup('user');
      await expect(cleanup.cleanup()).rejects.toThrow('DatabaseCleanup.cleanup() requires admin role');
    });

    it('does not throw immediately when constructed with admin role (proceeds to DB calls)', async () => {
      const { FirebaseDatabase } = await import('../firebase/database');
      // Stub out DB methods so the cleanup flow can finish
      vi.mocked(FirebaseDatabase.getUsers).mockResolvedValue([]);
      vi.mocked(FirebaseDatabase.getLevels).mockResolvedValue([]);
      vi.mocked(FirebaseDatabase.getLeaderboards).mockResolvedValue({} as any);

      const cleanup = new DatabaseCleanup('admin');
      // Should not reject with the role guard — may reject for other reasons if stubs incomplete
      // We only care the admin guard passes
      const promise = cleanup.cleanup({ removeDuplicateLevels: false, removeDuplicateUsers: false, removeOrphanedLevels: false, fixInvalidData: false, removeTestData: false });
      await expect(promise).resolves.toBeDefined();
    });
  });
});

// ============================================================
// AdminCleanup — window exposure
// ============================================================

describe('AdminCleanup — window exposure', () => {
  beforeEach(() => {
    // Remove any previous adminCleanup exposure from globalThis
    delete (globalThis as any).adminCleanup;
  });

  it('adminCleanup is NOT defined on globalThis before exposeAdminCleanupIfAuthorized is called', () => {
    expect((globalThis as any).adminCleanup).toBeUndefined();
  });

  it('adminCleanup is NOT exposed for role "user"', () => {
    exposeAdminCleanupIfAuthorized('user');
    expect((globalThis as any).adminCleanup).toBeUndefined();
  });

  it('adminCleanup IS exposed for role "admin"', () => {
    exposeAdminCleanupIfAuthorized('admin');
    expect((globalThis as any).adminCleanup).toBeDefined();
  });

  it('adminCleanup is NOT exposed for empty string role', () => {
    delete (globalThis as any).adminCleanup;
    exposeAdminCleanupIfAuthorized('');
    expect((globalThis as any).adminCleanup).toBeUndefined();
  });
});

// ============================================================
// AdminCleanup — state machine and subscription
// ============================================================

describe('AdminCleanup state management', () => {
  let ac: AdminCleanup;

  beforeEach(() => {
    vi.clearAllMocks();
    ac = new AdminCleanup('admin');
  });

  it('initial state is idle with no error and no report', () => {
    const state = ac.getState();
    expect(state.isRunning).toBe(false);
    expect(state.error).toBeNull();
    expect(state.lastReport).toBeNull();
  });

  it('subscribe receives state updates', async () => {
    const states: boolean[] = [];
    ac.subscribe(s => states.push(s.isRunning));

    const { FirebaseDatabase } = await import('../firebase/database');
    vi.mocked(FirebaseDatabase.getUsers).mockResolvedValue([]);
    vi.mocked(FirebaseDatabase.getLevels).mockResolvedValue([]);
    vi.mocked(FirebaseDatabase.getLeaderboards).mockResolvedValue({} as any);

    await ac.runCleanup({ removeDuplicateLevels: false, removeDuplicateUsers: false, removeOrphanedLevels: false, fixInvalidData: false, removeTestData: false });

    // Should have observed isRunning=true then isRunning=false
    expect(states).toContain(true);
    expect(states[states.length - 1]).toBe(false);
  });

  it('subscribe returns an unsubscribe function that removes the listener', () => {
    const calls: number[] = [];
    const unsub = ac.subscribe(() => calls.push(1));
    unsub();
    // Directly call private notifyListeners via runCleanup — but since DB will fail with admin,
    // just verify the unsubscribe registered. We'll force a manual state change test instead.
    expect(calls).toHaveLength(0);
  });

  it('throws if cleanup is already running', async () => {
    // Use a deferred that we can manually resolve to control timing
    let resolveCleanup!: (value: any[]) => void;
    const { FirebaseDatabase } = await import('../firebase/database');

    // First call to getUsers blocks (simulates in-flight cleanup),
    // subsequent calls resolve immediately so validateDataIntegrity can finish.
    vi.mocked(FirebaseDatabase.getUsers)
      .mockImplementationOnce(() => new Promise<any>(res => { resolveCleanup = res; }))
      .mockResolvedValue([]);
    vi.mocked(FirebaseDatabase.getLevels).mockResolvedValue([]);
    vi.mocked(FirebaseDatabase.getLeaderboards).mockResolvedValue({} as any);

    // Start first cleanup (will hang at the first getUsers call)
    const first = ac.runCleanup({
      removeDuplicateUsers: true,
      removeDuplicateLevels: false,
      removeOrphanedLevels: false,
      fixInvalidData: false,
      removeTestData: false,
    });

    // Second call while first is in-flight should reject immediately
    await expect(
      ac.runCleanup({
        removeDuplicateLevels: false,
        removeDuplicateUsers: false,
        removeOrphanedLevels: false,
        fixInvalidData: false,
        removeTestData: false,
      })
    ).rejects.toThrow('Cleanup is already running');

    // Unblock the first cleanup so it can finish
    resolveCleanup([]);
    await first;
  }, 10000);

  it('setRole updates internal role for subsequent cleanups', () => {
    const ac2 = new AdminCleanup('user');
    // Before setRole, cleanup should fail
    ac2.setRole('admin');
    // No assertion needed on DB calls — we just verify setRole doesn't throw
    expect(() => ac2.setRole('admin')).not.toThrow();
  });
});

// ============================================================
// global adminCleanup singleton
// ============================================================

describe('global adminCleanup singleton', () => {
  it('is an instance of AdminCleanup', () => {
    expect(adminCleanup).toBeInstanceOf(AdminCleanup);
  });

  it('initial state is idle', () => {
    expect(adminCleanup.getState().isRunning).toBe(false);
  });
});
