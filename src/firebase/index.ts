// Firebase integration module - centralized Firebase services
import { getAuth, signInAnonymously } from 'firebase/auth';
import { FirebaseUsersStore } from './FirebaseUsersStore.js';
import { FirebaseLevelStore } from './FirebaseLevelStore.js';
import { FirebaseSettingsStore } from './FirebaseSettingsStore.js';
import { FirebaseScoreStore } from './FirebaseScoreStore.js';
import { FirebaseDatabase } from './database.js';
import { FirebaseCourseStore } from './FirebaseCourseStore.js';
import { FirebaseLeaderboardStore } from './FirebaseLeaderboardStore.js';

// Create store instances
export const firebaseUsersStore = new FirebaseUsersStore();
export const firebaseLevelStore = new FirebaseLevelStore();
export const firebaseSettingsStore = new FirebaseSettingsStore();
export const firebaseScoreStore = new FirebaseScoreStore();
export const firebaseCourseStore = new FirebaseCourseStore();
export const firebaseLeaderboardStore = new FirebaseLeaderboardStore();

export class FirebaseManager {
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;

    try {
      console.log('Initializing Firebase services...');
      // Preflight: verify database connectivity (mocks may force rejection in tests)
      await Promise.all([
        FirebaseDatabase.getLevels(),
        FirebaseDatabase.getUsers()
      ]);
      
      // Initialize all stores
      await Promise.all([
        firebaseUsersStore.init(),
        firebaseLevelStore.init(),
        firebaseSettingsStore.init(),
        firebaseScoreStore.init(),
        firebaseCourseStore.init(),
        firebaseLeaderboardStore.init()
      ]);

      this.initialized = true;
      console.log('Firebase services initialized successfully');

    } catch (error) {
      console.error('Failed to initialize Firebase services:', error);
      throw error;
    }
  }

  // Note: per policy, user data migration has been removed.

  // Getters for stores
  get users() { return firebaseUsersStore; }
  get levels() { return firebaseLevelStore; }
  get settings() { return firebaseSettingsStore; }
  get scores() { return firebaseScoreStore; }
  get courses() { return firebaseCourseStore; }
  get leaderboards() { return firebaseLeaderboardStore; }

  // Cleanup
  destroy(): void {
    firebaseUsersStore.destroy();
    firebaseLevelStore.clearCache();
    firebaseSettingsStore.clearCache();
    firebaseScoreStore.clearCache();
    firebaseCourseStore.clearCache();
    firebaseLeaderboardStore.clearCache();
    this.initialized = false;
  }
}

export const firebaseManager = new FirebaseManager();
export default firebaseManager;

// Stores are already exported above

export async function initAuth(): Promise<string> {
  const auth = getAuth();
  const result = await signInAnonymously(auth);
  return result.user.uid;
}

export function getCurrentUserId(): string {
  const auth = getAuth();
  if (!auth.currentUser) throw new Error('Auth not initialized');
  return auth.currentUser.uid;
}
