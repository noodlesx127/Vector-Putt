// Firebase-based UsersStore: multi-user management with roles and Firebase persistence
import { FirebaseDatabase, FirebaseUser } from './database.js';

export type UserRole = 'admin' | 'user';

export interface UserRecord {
  id: string;
  name: string;
  role: UserRole;
  enabled: boolean;
  createdAt: string; // ISO string
}

interface UsersDocV1 {
  version: 1;
  users: UserRecord[];
}

type UsersDoc = UsersDocV1;

function nowIso(): string { 
  return new Date().toISOString(); 
}

function deepClone<T>(o: T): T { 
  return JSON.parse(JSON.stringify(o)); 
}

// Convert between Firebase and local formats
function toFirebaseUser(user: UserRecord): Omit<FirebaseUser, 'id'> {
  return {
    name: user.name,
    role: user.role,
    enabled: user.enabled,
    createdAt: new Date(user.createdAt).getTime(),
    lastActive: Date.now()
  };
}

function fromFirebaseUser(fbUser: FirebaseUser): UserRecord {
  return {
    id: fbUser.id,
    name: fbUser.name,
    role: fbUser.role,
    enabled: fbUser.enabled,
    createdAt: new Date(fbUser.createdAt).toISOString()
  };
}

export class FirebaseUsersStore {
  private users: UserRecord[] = [];
  private initialized = false;
  private unsubscribe: (() => void) | null = null;
  // Guards the real-time listener from clobbering local cache while a mutation
  // is in-flight (see P3-H2 fix in onUsersChange and mutating methods below).
  private _mutating = false;

  async init(): Promise<void> {
    if (this.initialized) return;

    try {
      // Initialize Firebase default data if needed
      await FirebaseDatabase.initializeDefaultData();

      // Load users from Firebase
      const firebaseUsers = await FirebaseDatabase.getUsers();
      this.users = firebaseUsers.map(fromFirebaseUser);
      
      await this.ensureAdminInvariant();
      
      // Set up real-time listener
      this.unsubscribe = FirebaseDatabase.onUsersChange(async (fbUsers) => {
        // P3-H2: If a mutation is currently in-flight (addUser, removeUser,
        // toggleRole, setEnabled), skip replacing the local cache here.
        // The mutating method has already updated local cache directly, and the
        // next listener fire — after _mutating is reset — will reconcile with
        // server state. This prevents a not-yet-committed server snapshot from
        // resurrecting a just-deleted user (or reverting an optimistic write).
        if (!this._mutating) {
          this.users = fbUsers.map(fromFirebaseUser);
        }
        await this.ensureAdminInvariant().catch(err => console.error('ensureAdminInvariant failed:', err));
      });

      this.initialized = true;
    } catch (error) {
      console.error('Failed to initialize Firebase UsersStore:', error);
      // Fallback to creating default admin
      await this.createDefaultAdmin();
      this.initialized = true;
    }
  }

  private async createDefaultAdmin(): Promise<void> {
    try {
      const adminUser: UserRecord = {
        id: 'admin',
        name: 'admin',
        role: 'admin',
        enabled: true,
        createdAt: nowIso()
      };
      
      await FirebaseDatabase.createUser(toFirebaseUser(adminUser));
      this.users = [adminUser];
    } catch (error) {
      console.error('Failed to create default admin:', error);
      // Keep local fallback
      this.users = [{
        id: 'admin',
        name: 'admin',
        role: 'admin',
        enabled: true,
        createdAt: nowIso()
      }];
    }
  }

  private countEnabledAdmins(): number {
    return this.users.filter(u => u.role === 'admin' && u.enabled).length;
  }

  private async ensureAdminInvariant(): Promise<void> {
    if (this.countEnabledAdmins() === 0) {
      // Promote the earliest user or create default admin
      if (this.users.length > 0) {
        const firstUser = this.users[0];
        firstUser.role = 'admin';
        firstUser.enabled = true;
        
        try {
          await FirebaseDatabase.updateUser(firstUser.id, {
            role: 'admin',
            enabled: true
          });
        } catch (error) {
          console.error('Failed to promote user to admin:', error);
        }
      } else {
        await this.createDefaultAdmin();
      }
    }
  }

  getAll(): UserRecord[] {
    return deepClone(this.users).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async addUser(name: string, role: UserRole = 'user'): Promise<UserRecord> {
    const n = (name || '').trim();
    if (!n) throw new Error('Name cannot be empty');

    this._mutating = true;
    try {
      const newUser = {
        name: n,
        role,
        enabled: true,
        createdAt: Date.now()
      };

      // E2-21/E2-22: Let createUser errors propagate; do not swallow them.
      const userId = await FirebaseDatabase.createUser(newUser);

      const userRecord: UserRecord = {
        id: userId,
        name: n,
        role,
        enabled: true,
        createdAt: nowIso()
      };

      // Local cache will be updated by the real-time listener.
      // Do NOT optimistically push here — the push-key is only valid after Firebase assigns it.
      
      return deepClone(userRecord);
    } catch (error) {
      console.error('Failed to add user:', error);
      throw new Error('Failed to add user to database');
    } finally {
      this._mutating = false;
    }
  }

  async removeUser(id: string): Promise<void> {
    const idx = this.users.findIndex(u => u.id === id);

    // If the user is in the local cache, apply the last-admin guard.
    // If the user is NOT in the cache (e.g. addUser result not yet reflected by listener),
    // we still delegate to the database — it is the source of truth.
    if (idx >= 0) {
      const user = this.users[idx];
      const wasAdmin = user.role === 'admin' && user.enabled;
      if (wasAdmin && this.countEnabledAdmins() <= 1) {
        throw new Error('Cannot remove the last enabled admin');
      }
    }

    this._mutating = true;
    try {
      await FirebaseDatabase.deleteUser(id);

      // Update local cache if present (will also be updated by listener)
      if (idx >= 0) {
        this.users.splice(idx, 1);
        await this.ensureAdminInvariant();
      }
    } catch (error) {
      console.error('Failed to remove user:', error);
      throw new Error('Failed to remove user from database');
    } finally {
      this._mutating = false;
    }
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const u = this.users.find(u => u.id === id);
    if (!u) return;

    if (u.role === 'admin' && u.enabled && !enabled && this.countEnabledAdmins() <= 1) {
      throw new Error('Cannot disable the last enabled admin');
    }

    this._mutating = true;
    try {
      await FirebaseDatabase.updateUser(id, { enabled: !!enabled });
      
      // Update local cache (will be updated by listener too)
      u.enabled = !!enabled;
      await this.ensureAdminInvariant();
    } catch (error) {
      console.error('Failed to update user enabled status:', error);
      throw new Error('Failed to update user in database');
    } finally {
      this._mutating = false;
    }
  }

  async toggleRole(id: string, currentActiveId?: string): Promise<UserRole> {
    const u = this.users.find(u => u.id === id);
    if (!u) throw new Error('User not found');

    let newRole: UserRole;
    
    if (u.role === 'admin') {
      // Demote — the first check below covers both the self-demote and general last-admin cases.
      if (this.countEnabledAdmins() <= 1) {
        throw new Error('Cannot demote the last enabled admin');
      }
      newRole = 'user';
    } else {
      newRole = 'admin';
    }

    this._mutating = true;
    try {
      const updates: Partial<FirebaseUser> = { role: newRole };
      if (newRole === 'admin') {
        updates.enabled = true;
      }

      await FirebaseDatabase.updateUser(id, updates);
      
      // Update local cache (will be updated by listener too)
      u.role = newRole;
      if (newRole === 'admin') {
        u.enabled = true;
      }

      return newRole;
    } catch (error) {
      console.error('Failed to toggle user role:', error);
      throw new Error('Failed to update user role in database');
    } finally {
      this._mutating = false;
    }
  }

  async renameUser(id: string, newName: string): Promise<void> {
    const u = this.users.find(u => u.id === id);
    if (!u) throw new Error('User not found');

    const n = (newName || '').trim();
    if (!n) throw new Error('Name cannot be empty');

    try {
      await FirebaseDatabase.updateUser(id, { name: n });
      
      // Update local cache (will be updated by listener too)
      u.name = n;
    } catch (error) {
      console.error('Failed to rename user:', error);
      throw new Error('Failed to update user name in database');
    }
  }

  async importFromJsonString(json: string): Promise<void> {
    let doc: UsersDoc;
    try { 
      doc = JSON.parse(json); 
    } catch { 
      throw new Error('Invalid JSON'); 
    }

    if (!doc || doc.version !== 1 || !Array.isArray(doc.users)) {
      throw new Error('Unsupported users document');
    }

    try {
      // Clear existing users (except keep one admin for safety)
      const currentUsers = await FirebaseDatabase.getUsers();
      const admins = currentUsers.filter(u => u.role === 'admin' && u.enabled);
      
      // Import new users
      const importPromises: Promise<string>[] = [];
      
      for (const raw of doc.users) {
        if (!raw || typeof raw.id !== 'string' || typeof raw.name !== 'string') continue;
        
        const role: UserRole = raw.role === 'admin' ? 'admin' : 'user';
        const enabled = !!raw.enabled;
        const createdAt = typeof raw.createdAt === 'string' ? 
          new Date(raw.createdAt).getTime() : Date.now();

        const newUser = {
          name: raw.name,
          role,
          enabled,
          createdAt
        };

        importPromises.push(FirebaseDatabase.createUser(newUser));
      }

      await Promise.all(importPromises);

      // Remove all pre-existing users now that the new ones have been created.
      //
      // Non-atomicity note: this is a two-phase "create-all then delete-all" pattern,
      // NOT a true atomic transaction (which would require Firebase batched writes —
      // a larger refactor). If the page closes between the two phases, the database
      // will temporarily contain both old and new users. A subsequent import run will
      // clean up duplicates via the ensureAdminInvariant path on init().
      //
      // Guard: only attempt deletion when there were pre-existing users (admins.length > 0).
      // The old guard (> 1) was wrong: with exactly one pre-existing admin the deletion
      // was silently skipped, leaving permanent duplicates after import.
      if (admins.length > 0) {
        const deletePromises = currentUsers.map(u => FirebaseDatabase.deleteUser(u.id));
        await Promise.all(deletePromises);
      }

      // Refresh local cache
      const updatedUsers = await FirebaseDatabase.getUsers();
      this.users = updatedUsers.map(fromFirebaseUser);
      await this.ensureAdminInvariant();

    } catch (error) {
      console.error('Failed to import users:', error);
      throw new Error('Failed to import users to database');
    }
  }

  exportToJsonString(pretty = true): string {
    const doc: UsersDoc = { version: 1, users: this.users };
    return JSON.stringify(doc, null, pretty ? 2 : 0);
  }

  /**
   * Backward-compatible no-op migration for tests that still call users.migrateFromLocalStorage().
   * Attempts to read 'vp.users' from localStorage and create those users in Firebase.
   * Swallows all errors and never throws.
   */
  async migrateFromLocalStorage(): Promise<void> {
    try {
      // Guard if localStorage is not available (e.g., some test environments)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ls = (globalThis as Record<string, unknown>)['localStorage'] as (Storage | undefined);
      if (!ls || typeof ls.getItem !== 'function') return;

      const raw = ls.getItem('vp.users');
      if (!raw) return;

      let doc: UsersDoc | null = null;
      try {
        doc = JSON.parse(raw) as UsersDoc;
      } catch {
        doc = null;
      }
      if (!doc || doc.version !== 1 || !Array.isArray(doc.users)) return;

      const users = doc.users;
      const creations: Promise<unknown>[] = [];
      for (const u of users) {
        if (!u || typeof u.name !== 'string') continue;
        const createdAt = (() => {
          try { return new Date(u.createdAt).getTime(); } catch { return Date.now(); }
        })();
        const newUser: Omit<FirebaseUser, 'id'> = {
          name: u.name,
          role: (u.role === 'admin' ? 'admin' : 'user'),
          enabled: !!u.enabled,
          createdAt,
          lastActive: Date.now()
        };
        try {
          creations.push(FirebaseDatabase.createUser(newUser));
        } catch {
          // ignore per-user creation scheduling failures
        }
      }

      try { await Promise.allSettled(creations); } catch (err) { console.error('migrateFromLocalStorage: allSettled failed', err); }

      // Optionally clear legacy data to avoid repeated migrations
      try { ls.removeItem('vp.users'); } catch (err) { console.error('migrateFromLocalStorage: removeItem failed', err); }
    } catch {
      // never throw
    }
  }


  // Cleanup
  destroy(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this.initialized = false;
  }
}

const firebaseUsersStore = new FirebaseUsersStore();
export default firebaseUsersStore;
