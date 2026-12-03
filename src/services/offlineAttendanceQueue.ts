import { doc, writeBatch } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { db, auth } from '../firebase';
import { AttendanceRecord, Student } from '../types';

const IDB_NAME = 'ok_lms_offline_attendance_db';
const IDB_VERSION = 1;
const STORE_NAME = 'pending_attendance';

export interface OfflineAttendanceQueueItem {
  /** Deterministic idempotency key preventing duplicate records across retries */
  queueId: string;
  studentId: string;
  studentName: string;
  studentRoll: string;
  timestamp: string;
  date: string;
  time: string;
  status: 'Present' | 'Late';
  deviceId: string;
  attendanceDocId: string;
  punchDocId: string;
  attendanceRecord: Record<string, any>;
  studentUpdate: Record<string, any>;
  punchLog: Record<string, any>;
  createdAt: string;
}

export type OfflineSyncPhase = 'synced' | 'offline' | 'syncing' | 'pending' | 'auth_required';

export interface OfflineSyncState {
  isOnline: boolean;
  phase: OfflineSyncPhase;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt?: string;
  lastError?: string;
}

export interface OfflineSyncToastEvent {
  type: 'offline_saved' | 'sync_started' | 'sync_completed' | 'sync_error';
  message: string;
  count: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let autoSyncInitialized = false;
let isSyncInFlight = false;

const stateSubscribers = new Set<(state: OfflineSyncState) => void>();
const toastSubscribers = new Set<(event: OfflineSyncToastEvent) => void>();

let currentState: OfflineSyncState = {
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  phase: typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'synced',
  pendingCount: 0,
  isSyncing: false,
};

function emitState(patch: Partial<OfflineSyncState>): void {
  currentState = { ...currentState, ...patch };
  if (!currentState.isOnline) {
    currentState.phase = 'offline';
  } else if (currentState.isSyncing) {
    currentState.phase = 'syncing';
  } else if (currentState.pendingCount > 0) {
    currentState.phase =
      currentState.lastError && !auth.currentUser ? 'auth_required' : 'pending';
  } else {
    currentState.phase = 'synced';
  }
  stateSubscribers.forEach((cb) => cb({ ...currentState }));
}

function emitToast(event: OfflineSyncToastEvent): void {
  toastSubscribers.forEach((cb) => cb(event));
}

function openOfflineDb(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'queueId' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Failed to open offline attendance IndexedDB.'));
    };
  });

  return dbPromise;
}

function cleanFirestoreObject<T extends Record<string, any>>(obj: T): Record<string, any> {
  const cleaned: Record<string, any> = {};
  Object.keys(obj).forEach((k) => {
    if (obj[k] !== undefined) {
      cleaned[k] = obj[k];
    }
  });
  return cleaned;
}

export function isOfflineOrNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('network') ||
    code.includes('failed-precondition') ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('could not reach cloud firestore')
  );
}

export const OfflineAttendanceQueue = {
  getState(): OfflineSyncState {
    return { ...currentState };
  },

  subscribeState(callback: (state: OfflineSyncState) => void): () => void {
    stateSubscribers.add(callback);
    callback({ ...currentState });
    return () => stateSubscribers.delete(callback);
  },

  subscribeToasts(callback: (event: OfflineSyncToastEvent) => void): () => void {
    toastSubscribers.add(callback);
    return () => toastSubscribers.delete(callback);
  },

  async getPendingRecords(): Promise<OfflineAttendanceQueueItem[]> {
    try {
      const database = await openOfflineDb();
      return await new Promise<OfflineAttendanceQueueItem[]>((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const items = Array.isArray(req.result) ? req.result : [];
          items.sort((a, b) =>
            String(a.createdAt || '').localeCompare(String(b.createdAt || ''))
          );
          resolve(items);
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  },

  async refreshPendingCount(): Promise<number> {
    const items = await this.getPendingRecords();
    emitState({
      isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
      pendingCount: items.length,
    });
    return items.length;
  },

  /**
   * Saves an attendance scan into the IndexedDB offline queue.
   * Uses a deterministic `queueId` so re-scanning or partial retry never creates duplicates.
   */
  async enqueue(item: OfflineAttendanceQueueItem): Promise<number> {
    const database = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });

    const count = await this.refreshPendingCount();
    emitToast({
      type: 'offline_saved',
      message: `Offline (Saving Locally): Attendance for ${item.studentName} saved to IndexedDB (${count} queued).`,
      count,
    });
    return count;
  },

  /**
   * Removes ONLY the records confirmed as committed by Firebase.
   */
  async removeCommittedIds(queueIds: string[]): Promise<number> {
    if (queueIds.length === 0) return this.refreshPendingCount();
    const database = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      queueIds.forEach((id) => store.delete(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    return this.refreshPendingCount();
  },

  /**
   * Reads queued records from IndexedDB and pushes them to Firebase in atomic batches.
   * Only clears each batch from IndexedDB AFTER Firestore `batch.commit()` succeeds.
   */
  async syncPendingRecords(): Promise<{
    syncedCount: number;
    remainingCount: number;
    error?: string;
  }> {
    if (isSyncInFlight) {
      return { syncedCount: 0, remainingCount: currentState.pendingCount };
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      emitState({ isOnline: false, isSyncing: false });
      return { syncedCount: 0, remainingCount: currentState.pendingCount };
    }

    const pending = await this.getPendingRecords();
    if (pending.length === 0) {
      emitState({ isOnline: true, isSyncing: false, pendingCount: 0, lastError: undefined });
      return { syncedCount: 0, remainingCount: 0 };
    }

    isSyncInFlight = true;
    emitState({
      isOnline: true,
      isSyncing: true,
      pendingCount: pending.length,
      lastError: undefined,
    });
    emitToast({
      type: 'sync_started',
      message: `Syncing ${pending.length} offline attendance record${pending.length === 1 ? '' : 's'}...`,
      count: pending.length,
    });

    let syncedCount = 0;

    try {
      // 4 Firestore writes per queued scan -> max 100 items per batch (400 < 500 ops limit)
      const CHUNK_SIZE = 100;
      for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
        const chunk = pending.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);

        chunk.forEach((item) => {
          batch.set(
            doc(db, 'attendance', item.attendanceDocId),
            cleanFirestoreObject(item.attendanceRecord),
            { merge: true }
          );
          batch.set(
            doc(db, 'students', item.studentId),
            cleanFirestoreObject(item.studentUpdate),
            { merge: true }
          );
          batch.set(
            doc(db, 'hid_punches', item.punchDocId),
            cleanFirestoreObject(item.punchLog),
            { merge: true }
          );
          batch.set(
            doc(db, 'zkteco_punches', item.punchDocId),
            cleanFirestoreObject(item.punchLog),
            { merge: true }
          );
        });

        // Wait for Firestore confirmation BEFORE removing from IndexedDB
        await batch.commit();
        await this.removeCommittedIds(chunk.map((c) => c.queueId));
        syncedCount += chunk.length;
      }

      const remainingCount = await this.refreshPendingCount();
      emitState({
        isOnline: true,
        isSyncing: false,
        pendingCount: remainingCount,
        lastSyncedAt: new Date().toISOString(),
        lastError: undefined,
      });
      if (syncedCount > 0) {
        emitToast({
          type: 'sync_completed',
          message: `Online (Synced): Pushed ${syncedCount} offline attendance record${syncedCount === 1 ? '' : 's'} to Firebase.`,
          count: syncedCount,
        });
      }
      return { syncedCount, remainingCount };
    } catch (err: any) {
      const msg = err?.message || 'Failed to sync queued attendance records to Firebase.';
      const remainingCount = await this.refreshPendingCount();
      emitState({
        isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
        isSyncing: false,
        pendingCount: remainingCount,
        lastError: msg,
      });
      emitToast({
        type: 'sync_error',
        message: `Sync paused (${remainingCount} kept safely in IndexedDB): ${msg}`,
        count: remainingCount,
      });
      return { syncedCount, remainingCount, error: msg };
    } finally {
      isSyncInFlight = false;
    }
  },

  /**
   * Builds a deterministic, duplicate-safe queue item from an attendance scan.
   */
  buildQueueItem(params: {
    student: Student;
    attendanceRecord: AttendanceRecord;
    studentUpdate: Student;
    punchDocId: string;
    punchLog: Record<string, any>;
    deviceId: string;
  }): OfflineAttendanceQueueItem {
    const punchKey = String(params.attendanceRecord.punchState || 'single');
    return {
      // Deterministic key: re-syncing the same punch idempotently updates the same doc IDs
      queueId: `${params.attendanceRecord.id}__${punchKey}__${params.punchDocId}`,
      studentId: params.student.id,
      studentName: params.student.fullName,
      studentRoll: params.student.rollNumber,
      timestamp:
        params.attendanceRecord.timestamp ||
        `${params.attendanceRecord.date} ${params.attendanceRecord.time || ''}`.trim(),
      date: params.attendanceRecord.date,
      time: params.attendanceRecord.time || '',
      status: params.attendanceRecord.status === 'Late' ? 'Late' : 'Present',
      deviceId: params.deviceId,
      attendanceDocId: params.attendanceRecord.id,
      punchDocId: params.punchDocId,
      attendanceRecord: params.attendanceRecord as Record<string, any>,
      studentUpdate: params.studentUpdate as Record<string, any>,
      punchLog: params.punchLog,
      createdAt: new Date().toISOString(),
    };
  },
};

/**
 * Registers browser `online` / `offline` listeners + Firebase Auth listener to auto-sync
 * IndexedDB attendance records immediately whenever connectivity returns.
 */
export function initOfflineAttendanceSync(): void {
  if (autoSyncInitialized || typeof window === 'undefined') return;
  autoSyncInitialized = true;

  OfflineAttendanceQueue.refreshPendingCount().then((count) => {
    if (navigator.onLine && count > 0) {
      OfflineAttendanceQueue.syncPendingRecords().catch(() => {});
    }
  });

  window.addEventListener('online', () => {
    emitState({ isOnline: true });
    OfflineAttendanceQueue.syncPendingRecords().catch(() => {});
  });

  window.addEventListener('offline', () => {
    emitState({ isOnline: false, isSyncing: false });
  });

  onAuthStateChanged(auth, (firebaseUser) => {
    if (firebaseUser && navigator.onLine && currentState.pendingCount > 0) {
      OfflineAttendanceQueue.syncPendingRecords().catch(() => {});
    }
  });
}
