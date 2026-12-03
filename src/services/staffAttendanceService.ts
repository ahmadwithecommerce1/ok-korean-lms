import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import {
  StaffAttendanceRecord,
  StaffMember,
  StaffPunchStatus,
} from '../types';

const LS_KEYS = {
  STAFF: 'ok_korean_staff_directory_v1',
  STAFF_ATTENDANCE: 'ok_korean_staff_attendance_v1',
  STAFF_INOUT_MODE: 'ok_korean_staff_inout_mode_v1',
};

const STAFF_SETTINGS_DOC_ID = 'staff_attendance_config';

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function cleanFirestoreObj<T extends Record<string, any>>(obj: T): Record<string, any> {
  const out: Record<string, any> = {};
  Object.keys(obj).forEach((key) => {
    if (obj[key] !== undefined) {
      out[key] = obj[key];
    }
  });
  return out;
}

function isPermissionDenied(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return code.includes('permission-denied') || msg.includes('missing or insufficient permissions');
}

export function getTodayDateStr(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a Date into clear 12-hour AM/PM string (e.g. "09:00 AM", "05:00 PM").
 */
export function formatTime12h(date = new Date()): string {
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatDurationFromTimestamps(
  startIso?: string,
  endIso?: string,
  dateStr?: string,
  inTime?: string,
  outTime?: string
): { totalHours: string; totalMinutes: number } {
  let startMs = startIso ? Date.parse(startIso) : NaN;
  let endMs = endIso ? Date.parse(endIso) : NaN;

  if ((Number.isNaN(startMs) || Number.isNaN(endMs)) && dateStr && inTime && outTime) {
    startMs = Date.parse(`${dateStr} ${inTime}`);
    endMs = Date.parse(`${dateStr} ${outTime}`);
  }

  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return { totalHours: '0h 00m', totalMinutes: 0 };
  }

  const diffMs = Math.max(0, endMs - startMs);
  const diffSeconds = Math.floor(diffMs / 1000);
  const totalMinutes = Math.floor(diffSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;

  if (totalMinutes === 0 && diffSeconds > 0) {
    return {
      totalHours: `0h 00m (${diffSeconds}s)`,
      totalMinutes: 0,
    };
  }

  return {
    totalHours: `${hours}h ${String(mins).padStart(2, '0')}m`,
    totalMinutes,
  };
}

let staffCache: StaffMember[] = safeRead<StaffMember[]>(LS_KEYS.STAFF, []);
let attendanceCache: StaffAttendanceRecord[] = safeRead<StaffAttendanceRecord[]>(
  LS_KEYS.STAFF_ATTENDANCE,
  []
);
let staffInOutModeCache: boolean = safeRead<boolean>(LS_KEYS.STAFF_INOUT_MODE, true);

const staffSubscribers = new Set<(list: StaffMember[]) => void>();
const attendanceSubscribers = new Set<(list: StaffAttendanceRecord[]) => void>();
const modeSubscribers = new Set<(enabled: boolean) => void>();
let firestoreSyncedOnce = false;

function emitStaff() {
  const snapshot = [...staffCache];
  safeWrite(LS_KEYS.STAFF, snapshot);
  staffSubscribers.forEach((cb) => cb(snapshot));
}

function emitAttendance() {
  const snapshot = [...attendanceCache];
  safeWrite(LS_KEYS.STAFF_ATTENDANCE, snapshot);
  attendanceSubscribers.forEach((cb) => cb(snapshot));
}

function emitMode() {
  safeWrite(LS_KEYS.STAFF_INOUT_MODE, staffInOutModeCache);
  modeSubscribers.forEach((cb) => cb(staffInOutModeCache));
}

function initListeners() {
  if (firestoreSyncedOnce || typeof window === 'undefined') return;
  firestoreSyncedOnce = true;

  onSnapshot(
    collection(db, 'staff'),
    (snap) => {
      const list: StaffMember[] = snap.docs.map((d) => ({
        ...(d.data() as StaffMember),
        id: d.id,
      }));
      list.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      if (list.length > 0 || staffCache.length === 0) {
        staffCache = list;
        emitStaff();
      }
    },
    (err) => {
      console.warn('Firestore listener notice (staff):', err.message);
    }
  );

  onSnapshot(
    collection(db, 'staff_attendance'),
    (snap) => {
      const list: StaffAttendanceRecord[] = snap.docs.map((d) => ({
        ...(d.data() as StaffAttendanceRecord),
        id: d.id,
      }));
      list.sort((a, b) =>
        String(b.updatedAt || `${b.date} ${b.outTime || b.inTime || ''}`).localeCompare(
          String(a.updatedAt || `${a.date} ${a.outTime || a.inTime || ''}`)
        )
      );
      if (list.length > 0 || attendanceCache.length === 0) {
        attendanceCache = list;
        emitAttendance();
      }
    },
    (err) => {
      console.warn('Firestore listener notice (staff_attendance):', err.message);
    }
  );

  onSnapshot(
    doc(db, 'settings', STAFF_SETTINGS_DOC_ID),
    (snap) => {
      if (snap.exists() && typeof snap.data()?.inOutModeEnabled === 'boolean') {
        staffInOutModeCache = Boolean(snap.data()?.inOutModeEnabled);
        emitMode();
      }
    },
    (err) => {
      console.warn('Firestore listener notice (staff_attendance_config):', err.message);
    }
  );
}

export const StaffAttendanceService = {
  getStaffMembers(): StaffMember[] {
    initListeners();
    return [...staffCache];
  },

  getStaffAttendanceRecords(): StaffAttendanceRecord[] {
    initListeners();
    return [...attendanceCache];
  },

  getStaffInOutMode(): boolean {
    initListeners();
    return staffInOutModeCache;
  },

  subscribeStaffMembers(callback: (list: StaffMember[]) => void): () => void {
    initListeners();
    staffSubscribers.add(callback);
    callback([...staffCache]);
    return () => staffSubscribers.delete(callback);
  },

  subscribeStaffAttendance(callback: (list: StaffAttendanceRecord[]) => void): () => void {
    initListeners();
    attendanceSubscribers.add(callback);
    callback([...attendanceCache]);
    return () => attendanceSubscribers.delete(callback);
  },

  subscribeStaffInOutMode(callback: (enabled: boolean) => void): () => void {
    initListeners();
    modeSubscribers.add(callback);
    callback(staffInOutModeCache);
    return () => modeSubscribers.delete(callback);
  },

  async setStaffInOutMode(enabled: boolean): Promise<void> {
    initListeners();
    staffInOutModeCache = enabled;
    emitMode();
    try {
      await setDoc(
        doc(db, 'settings', STAFF_SETTINGS_DOC_ID),
        {
          inOutModeEnabled: enabled,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
    } catch {
      // Local setting applied even without Firestore admin session
    }
  },

  getTodayStatusForStaff(staff: StaffMember, todayStr: string = getTodayDateStr()): StaffPunchStatus {
    const todayRec = attendanceCache.find(
      (rec) => rec.staffId === staff.id && rec.date === todayStr
    );
    if (todayRec) {
      if (todayRec.status === 'Present') return 'Present';
      return todayRec.status === 'OUT' ? 'OUT' : 'IN';
    }
    if (staff.lastPunchDate === todayStr) {
      if (staff.lastPunchState === 'present' || staff.punchStatus === 'Present') return 'Present';
      if (staff.lastPunchState === 'out' || staff.punchStatus === 'OUT') return 'OUT';
      if (staff.lastPunchState === 'in' || staff.punchStatus === 'IN') return 'IN';
    }
    return 'Not Punched';
  },

  async addStaffMember(input: {
    name: string;
    employeeId: string;
    role: string;
    department?: string;
    phone: string;
  }): Promise<{ member: StaffMember; warning?: string }> {
    initListeners();
    const cleanName = input.name.trim();
    const cleanEmpId = input.employeeId.trim();
    const cleanRole = input.role.trim();
    const cleanDept = (input.department || '').trim();
    const cleanPhone = input.phone.trim();

    if (!cleanName || !cleanEmpId || !cleanRole || !cleanPhone) {
      throw new Error('Please fill in Staff Name, Employee ID, Role/Department, and Phone.');
    }

    const duplicate = staffCache.find(
      (s) => s.employeeId.trim().toLowerCase() === cleanEmpId.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`Employee ID "${cleanEmpId}" already exists (${duplicate.name}).`);
    }

    const nextSeq = staffCache.length + 1;
    const serialNo = `STF-${String(nextSeq).padStart(3, '0')}`;
    const safeId = `staff_${cleanEmpId.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();

    const member: StaffMember = {
      id: safeId,
      serialNo,
      name: cleanName,
      employeeId: cleanEmpId,
      role: cleanRole,
      department: cleanDept || cleanRole,
      phone: cleanPhone,
      biometricEnrolled: false,
      punchStatus: 'Not Punched',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    staffCache = [...staffCache, member];
    emitStaff();

    let warning: string | undefined;
    try {
      await setDoc(doc(db, 'staff', member.id), cleanFirestoreObj(member), {
        merge: true,
      });
    } catch (err: any) {
      if (isPermissionDenied(err)) {
        warning = auth.currentUser
          ? 'Saved locally; Firestore write denied by security rules for /staff.'
          : 'Saved locally; sign in with Principal Admin Firebase Auth to sync /staff.';
      } else {
        warning = err?.message || 'Saved locally; cloud sync deferred.';
      }
    }

    return { member, warning };
  },

  async deleteStaffMember(staffId: string): Promise<void> {
    initListeners();
    staffCache = staffCache.filter((s) => s.id !== staffId);
    emitStaff();
    try {
      await deleteDoc(doc(db, 'staff', staffId));
    } catch {
      // Local removal already applied
    }
  },

  async enrollStaffFingerprint(params: {
    staffId: string;
    fingerSlot: string;
    templateBase64: string;
    templateFormat: string;
    qualityScore: number;
  }): Promise<{ member: StaffMember; warning?: string }> {
    initListeners();
    const target = staffCache.find((s) => s.id === params.staffId);
    if (!target) {
      throw new Error('Selected staff member was not found.');
    }

    const nowIso = new Date().toISOString();
    const updated: StaffMember = {
      ...target,
      fingerSlot: params.fingerSlot,
      biometricEnrolled: true,
      fingerprintTemplateBase64: params.templateBase64,
      templateFormat: params.templateFormat,
      qualityScore: params.qualityScore,
      enrolledAt: nowIso,
      updatedAt: nowIso,
    };

    staffCache = staffCache.map((s) => (s.id === target.id ? updated : s));
    emitStaff();

    let warning: string | undefined;
    try {
      await setDoc(doc(db, 'staff', target.id), cleanFirestoreObj(updated), {
        merge: true,
      });
    } catch (err: any) {
      if (isPermissionDenied(err)) {
        warning =
          'Template saved locally; Firestore cloud sync requires Principal Admin authentication & updated rules.';
      } else {
        warning = err?.message || 'Saved locally; cloud sync deferred.';
      }
    }

    return { member: updated, warning };
  },

  /**
   * Matches a captured Base64 template against enrolled staff members and executes
   * Staff Attendance stored in `/staff_attendance`:
   *
   * If `inOutModeEnabled` is ON:
   * - First Scan today: Marks `"IN"` (Check-in time), UI icon turns YELLOW.
   * - Second Scan same day: Marks `"OUT"` (Check-out time + Total Hours), UI icon turns GREEN.
   *
   * If `inOutModeEnabled` is OFF:
   * - Single Scan marks `"Present"` immediately, UI icon turns GREEN.
   */
  async processStaffAttendancePunch(params: {
    templateBase64: string;
    fallbackStaffId?: string;
    deviceId?: string;
    inOutModeEnabled?: boolean;
  }): Promise<{
    success: boolean;
    member?: StaffMember;
    record?: StaffAttendanceRecord;
    punchAction?: 'IN' | 'OUT' | 'Present';
    warning?: string;
    error?: string;
  }> {
    initListeners();
    const useInOutMode =
      typeof params.inOutModeEnabled === 'boolean'
        ? params.inOutModeEnabled
        : staffInOutModeCache;

    const cleanSample = String(params.templateBase64 || '').replace(
      /^data:image\/[^;]+;base64,/,
      ''
    );

    let matched = staffCache.find((s) => {
      const cleanStored = String(s.fingerprintTemplateBase64 || '').replace(
        /^data:image\/[^;]+;base64,/,
        ''
      );
      return Boolean(cleanStored) && cleanStored === cleanSample;
    });

    if (!matched && params.fallbackStaffId) {
      matched = staffCache.find((s) => s.id === params.fallbackStaffId);
    }

    if (!matched) {
      return {
        success: false,
        error:
          'Fingerprint does not match any enrolled staff member. Please select a staff member and enroll their fingerprint first.',
      };
    }

    const now = new Date();
    const dateStr = getTodayDateStr(now);
    const timeStr = formatTime12h(now);
    const nowIso = now.toISOString();
    const docId = `staff_att_${matched.id}_${dateStr}`;

    let existingRecord: StaffAttendanceRecord | undefined = attendanceCache.find(
      (r) => r.id === docId || (r.staffId === matched!.id && r.date === dateStr)
    );

    if (!existingRecord) {
      try {
        const snap = await getDoc(doc(db, 'staff_attendance', docId));
        if (snap.exists()) {
          existingRecord = { ...(snap.data() as StaffAttendanceRecord), id: snap.id };
        }
      } catch {
        // Fallback to cache
      }
    }

    let nextRecord: StaffAttendanceRecord;
    let punchAction: 'IN' | 'OUT' | 'Present';

    if (!useInOutMode) {
      // Standard Single-Punch Mode: Mark Present (Green) immediately
      punchAction = 'Present';
      nextRecord = {
        id: docId,
        staffId: matched.id,
        employeeId: matched.employeeId,
        staffName: matched.name,
        role: matched.role,
        department: matched.department,
        date: dateStr,
        inTime: existingRecord?.inTime || timeStr,
        outTime: existingRecord?.outTime || '-',
        inTimestamp: existingRecord?.inTimestamp || nowIso,
        totalHours: existingRecord?.totalHours || 'Single Punch (Present)',
        totalMinutes: existingRecord?.totalMinutes || 0,
        status: 'Present',
        punchCount: (existingRecord?.punchCount || 0) + 1,
        deviceId: params.deviceId || 'HID DigitalPersona 4500',
        updatedAt: nowIso,
      };
    } else if (!existingRecord || !existingRecord.inTime) {
      // IN/OUT Mode ON - First Scan today: Mark IN (Yellow)
      punchAction = 'IN';
      nextRecord = {
        id: docId,
        staffId: matched.id,
        employeeId: matched.employeeId,
        staffName: matched.name,
        role: matched.role,
        department: matched.department,
        date: dateStr,
        inTime: timeStr,
        inTimestamp: nowIso,
        totalHours: 'On Duty (Waiting OUT)',
        totalMinutes: 0,
        status: 'IN',
        punchCount: 1,
        deviceId: params.deviceId || 'HID DigitalPersona 4500',
        updatedAt: nowIso,
      };
    } else {
      // IN/OUT Mode ON - Second Scan same day: Mark OUT (Green) + Calculate Total Hours
      punchAction = 'OUT';
      const duration = formatDurationFromTimestamps(
        existingRecord.inTimestamp,
        nowIso,
        dateStr,
        existingRecord.inTime,
        timeStr
      );
      nextRecord = {
        ...existingRecord,
        id: docId,
        staffId: matched.id,
        employeeId: matched.employeeId,
        staffName: matched.name,
        role: matched.role,
        department: matched.department,
        date: dateStr,
        inTime: existingRecord.inTime,
        outTime: timeStr,
        outTimestamp: nowIso,
        totalHours: duration.totalHours,
        totalMinutes: duration.totalMinutes,
        status: 'OUT',
        punchCount: (existingRecord.punchCount || 1) + 1,
        deviceId: params.deviceId || 'HID DigitalPersona 4500',
        updatedAt: nowIso,
      };
    }

    const updatedMember: StaffMember = {
      ...matched,
      lastPunchDate: dateStr,
      lastPunchTime: timeStr,
      lastPunchState:
        punchAction === 'IN' ? 'in' : punchAction === 'OUT' ? 'out' : 'present',
      punchStatus: punchAction,
      updatedAt: nowIso,
    };

    attendanceCache = [
      nextRecord,
      ...attendanceCache.filter((r) => r.id !== docId),
    ];
    staffCache = staffCache.map((s) => (s.id === matched!.id ? updatedMember : s));
    emitAttendance();
    emitStaff();

    let warning: string | undefined;
    try {
      const batch = writeBatch(db);
      batch.set(
        doc(db, 'staff_attendance', docId),
        cleanFirestoreObj(nextRecord),
        { merge: true }
      );
      batch.set(
        doc(db, 'staff', matched.id),
        cleanFirestoreObj(updatedMember),
        { merge: true }
      );
      await batch.commit();
    } catch (err: any) {
      if (isPermissionDenied(err)) {
        warning =
          'Saved locally; Firebase write to /staff_attendance requires Principal Admin auth & rules.';
      } else {
        warning = err?.message || 'Saved locally; cloud sync deferred.';
      }
    }

    return {
      success: true,
      member: updatedMember,
      record: nextRecord,
      punchAction,
      warning,
    };
  },
};
