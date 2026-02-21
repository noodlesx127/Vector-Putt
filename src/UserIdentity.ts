// UserIdentity.ts — User identity, profile, and score management
// Extracted from main.ts as part of monolith reduction (M4).

export type UserRole = 'admin' | 'user';
export type UserProfile = { name: string; role: UserRole; id?: string };

export type UserScores = {
  [userId: string]: {
    [levelPath: string]: {
      bestScore: number;
      attempts: number;
      lastPlayed: string;
    };
  };
};

let userProfile: UserProfile = { name: '', role: 'user' };
let isEditingUserName = false;
let userScores: UserScores = {};

// --- Dependencies injected via init ---
interface UserIdentityDeps {
  getCurrentUserId: () => string;
  getFirebaseReady: () => boolean;
  getFirebaseManager: () => {
    scores: {
      saveScore(userId: string, levelPath: string, score: number): Promise<void>;
      getBestScore(userId: string, levelPath: string): Promise<number | null>;
    };
    users: {
      getAll(): any[];
    };
  };
  getSingleLevelMode: () => boolean;
  getCurrentLevelPath: () => string;
  setBestScoreForCurrentLevel: (v: number | null) => void;
}

let _deps: UserIdentityDeps;

/** Wire up runtime dependencies. Must be called once at startup. */
export function initUserIdentity(deps: UserIdentityDeps): void {
  _deps = deps;
}

// --- Accessors for mutable state ---

export function getUserProfile(): UserProfile {
  return userProfile;
}

export function setUserProfile(profile: UserProfile): void {
  userProfile = profile;
}

export function getIsEditingUserName(): boolean {
  return isEditingUserName;
}

export function setIsEditingUserName(value: boolean): void {
  isEditingUserName = value;
}

export function getUserScores(): UserScores {
  return userScores;
}

export function setUserScores(scores: UserScores): void {
  userScores = scores;
}

// --- Functions ---

export function getUserId(): string {
  try {
    return _deps.getCurrentUserId();
  } catch {
    // Auth not yet initialized — fall back to cached profile id if available
    if (userProfile.id) return userProfile.id;
    throw new Error('getUserId: Firebase Auth not initialized and no cached id');
  }
}

export function loadUserProfile(): void {
  // Load from localStorage for session persistence
  const stored = localStorage.getItem('userProfile');
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      if (parsed.id) userProfile.id = parsed.id;
      if (parsed.name) userProfile.name = parsed.name;
      if (parsed.role) userProfile.role = parsed.role;
    } catch (error) {
      console.warn('Failed to load user profile from localStorage:', error);
    }
  }
}

export function saveUserProfile(): void {
  // Save to localStorage for session persistence
  try {
    localStorage.setItem('userProfile', JSON.stringify({
      id: userProfile.id,
      name: userProfile.name,
      role: userProfile.role
    }));
  } catch (error) {
    console.warn('Failed to save user profile to localStorage:', error);
  }
}

export function loadUserScores(): void {
  // Scores loading now handled by Firebase
}

export function saveUserScores(): void {
  // Scores saving now handled by Firebase
}

export async function recordScore(levelPath: string, score: number): Promise<void> {
  const userId = getUserId();
  if (!userId || !_deps.getFirebaseReady()) return;

  try {
    await _deps.getFirebaseManager().scores.saveScore(userId, levelPath, score);
    // Refresh best score after saving (only relevant in course mode)
    if (!_deps.getSingleLevelMode() && _deps.getCurrentLevelPath() === levelPath) {
      try {
        const best = await getBestScore(levelPath);
        _deps.setBestScoreForCurrentLevel(best);
  } catch (err: unknown) {
    // Log the failure so it is visible during development/production debugging.
    // Failing open (returning false = not disabled) is intentional UX: a transient
    // Firebase or JSON-parse error should not permanently lock out legitimate users.
    console.warn('[isNameDisabled] could not determine disabled status:', err);
  }
    }
  } catch (error) {
    console.error('Failed to record score:', error);
  }
}

export async function getBestScore(levelPath: string): Promise<number | null> {
  const userId = getUserId();
  if (!userId || !_deps.getFirebaseReady()) return null;

  try {
    return await _deps.getFirebaseManager().scores.getBestScore(userId, levelPath);
  } catch (error) {
    console.error('Failed to get best score:', error);
    return null;
  }
}

// Helper: is the typed name blocked due to a disabled user record?
export function isNameDisabled(name: string): boolean {
  const n = (name || '').trim();
  if (!n) return false;
  try {
    if (_deps.getFirebaseReady()) {
      const all = _deps.getFirebaseManager().users.getAll();
      const match = all.find((u: any) => (u.name || '').toLowerCase() === n.toLowerCase());
      return !!(match && match.enabled === false);
    } else {
      const raw = localStorage.getItem('vp.users');
      if (raw) {
        const doc = JSON.parse(raw);
        const arr = Array.isArray(doc?.users) ? doc.users : [];
        const match = arr.find((u: any) => (u?.name || '').toLowerCase() === n.toLowerCase());
        if (match && typeof match.enabled === 'boolean') return match.enabled === false;
      }
    }
  } catch {}
  return false;
}

export function isStartEnabled(): boolean {
  const n = (userProfile.name || '').trim();
  if (!n) return false;
  if (isNameDisabled(n)) return false;
  return true;
}
