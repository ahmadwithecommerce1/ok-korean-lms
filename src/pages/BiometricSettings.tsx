import React, { useState, useEffect } from 'react';
import {
  Save,
  CheckCircle2,
  RefreshCw,
  Fingerprint,
  ArrowLeftRight,
  Zap,
  Clock,
  ShieldCheck
} from 'lucide-react';
import { Student, ZKTecoDeviceConfig, ZKTecoPunchLog } from '../types';
import { StorageService } from '../services/storageService';
import { ZKTecoListenerService } from '../services/zktecoListenerService';
import { FingerprintEnroll } from '../components/FingerprintEnroll';
import { useAuth } from '../context/AuthContext';

export const BiometricSettings: React.FC = () => {
  const { user } = useAuth();
  const [deviceConfig, setDeviceConfig] = useState<ZKTecoDeviceConfig>(() =>
    StorageService.getDeviceConfig()
  );
  const [inOutModeEnabled, setInOutModeEnabled] = useState<boolean>(
    Boolean(deviceConfig.inOutModeEnabled)
  );
  const initialRules = StorageService.getAttendanceRules();
  const [morningLateTime, setMorningLateTime] = useState<string>(
    () => initialRules.morningLateTime || '08:00'
  );
  const [morningLateEnabled, setMorningLateEnabled] = useState<boolean>(
    () => Boolean(initialRules.morningLateEnabled)
  );
  const [eveningLateTime, setEveningLateTime] = useState<string>(
    () => initialRules.eveningLateTime || '17:00'
  );
  const [eveningLateEnabled, setEveningLateEnabled] = useState<boolean>(
    () => Boolean(initialRules.eveningLateEnabled)
  );
  const [isSavingLateRules, setIsSavingLateRules] = useState(false);

  const [students, setStudents] = useState<Student[]>(() => StorageService.getStudents());
  const [livePunches, setLivePunches] = useState<ZKTecoPunchLog[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  useEffect(() => {
    const unsubConfig = StorageService.subscribeDeviceConfig((cfg) => {
      setDeviceConfig(cfg);
      setInOutModeEnabled(Boolean(cfg.inOutModeEnabled));
    });
    const unsubStudents = StorageService.subscribeStudents(setStudents);
    const unsubPunches = ZKTecoListenerService.subscribeLivePunches(setLivePunches, 20);
    const unsubRules = StorageService.subscribeAttendanceRules((rules) => {
      setMorningLateTime(rules.morningLateTime || '08:00');
      setMorningLateEnabled(Boolean(rules.morningLateEnabled));
      setEveningLateTime(rules.eveningLateTime || '17:00');
      setEveningLateEnabled(Boolean(rules.eveningLateEnabled));
    });

    return () => {
      unsubConfig();
      unsubStudents();
      unsubPunches();
      unsubRules();
    };
  }, []);

  const handleToggleInOutMode = async () => {
    const nextValue = !inOutModeEnabled;
    setInOutModeEnabled(nextValue);
    try {
      await StorageService.updateHidAttendanceMode(nextValue, user?.name || 'Admin');
      showToast(
        nextValue
          ? 'HID IN/OUT Mode ENABLED — 1st Scan: Yellow (IN), 2nd Scan: Green (OUT)'
          : 'HID IN/OUT Mode DISABLED — Standard single-punch mode (Green)'
      );
    } catch (err) {
      console.error('Failed to update HID IN/OUT mode:', err);
      showToast('Failed to update HID IN/OUT mode setting.');
    }
  };

  const handleSaveLateRules = async () => {
    setIsSavingLateRules(true);
    try {
      await StorageService.updateAttendanceRules(
        {
          morningLateTime,
          morningLateEnabled,
          eveningLateTime,
          eveningLateEnabled,
        },
        user?.name || 'Admin'
      );
      showToast('Morning & Evening Late Rules saved to Firebase.');
    } catch (err) {
      console.error('Failed to save Late Arrival Rules:', err);
      showToast('Failed to save Late Arrival Rules.');
    } finally {
      setIsSavingLateRules(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-2xl border border-slate-700 flex items-center gap-2.5 text-xs font-semibold animate-bounce">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Attendance Timing Rule & Enable IN/OUT Mode Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Attendance Timing Rule Card (Morning & Evening + Neutral Mode) */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl border bg-amber-500/15 text-amber-500 border-amber-500/30">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Attendance Timing Rule
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Separate Morning &amp; Evening late cutoffs (OFF = Neutral Mode)
                  </p>
                </div>
              </div>
            </div>

            {/* Morning Late Time */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="morning-late-time-input"
                  className="text-xs font-bold text-slate-800 dark:text-slate-200"
                >
                  Morning Late Time
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Enable Late Rule
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={morningLateEnabled}
                    aria-label="Enable Morning Late Rule"
                    onClick={() => setMorningLateEnabled((prev) => !prev)}
                    className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-hidden ${
                      morningLateEnabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
                        morningLateEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </label>
              </div>

              <input
                id="morning-late-time-input"
                type="time"
                value={morningLateTime}
                disabled={!morningLateEnabled}
                onChange={(e) => setMorningLateTime(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-50 text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {morningLateEnabled ? (
                  <>Morning punches after <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{morningLateTime}</span> mark <strong>Late</strong>.</>
                ) : (
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    Neutral Mode (OFF) — All Morning punches marked Present regardless of time.
                  </span>
                )}
              </p>
            </div>

            {/* Evening Late Time */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="evening-late-time-input"
                  className="text-xs font-bold text-slate-800 dark:text-slate-200"
                >
                  Evening Late Time
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Enable Late Rule
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={eveningLateEnabled}
                    aria-label="Enable Evening Late Rule"
                    onClick={() => setEveningLateEnabled((prev) => !prev)}
                    className={`relative inline-flex h-5 w-10 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-hidden ${
                      eveningLateEnabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
                        eveningLateEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </label>
              </div>

              <input
                id="evening-late-time-input"
                type="time"
                value={eveningLateTime}
                disabled={!eveningLateEnabled}
                onChange={(e) => setEveningLateTime(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 disabled:opacity-50 text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {eveningLateEnabled ? (
                  <>Evening punches after <span className="font-mono font-bold text-amber-600 dark:text-amber-400">{eveningLateTime}</span> mark <strong>Late</strong>.</>
                ) : (
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    Neutral Mode (OFF) — All Evening punches marked Present regardless of time.
                  </span>
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={handleSaveLateRules}
              disabled={isSavingLateRules}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-bold text-xs shadow-sm transition-all cursor-pointer"
            >
              {isSavingLateRules ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>Save Attendance Timing Rules</span>
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div
                  className={`p-2 rounded-xl border ${
                    inOutModeEnabled
                      ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                      : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                  }`}
                >
                  <ArrowLeftRight className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    Enable IN/OUT Mode
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Two-punch check-in &amp; check-out tracking
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={inOutModeEnabled}
                onClick={handleToggleInOutMode}
                className={`relative inline-flex h-7 w-13 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                  inOutModeEnabled ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
                title="Toggle Enable IN/OUT Mode"
              >
                <span
                  className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                    inOutModeEnabled ? 'translate-x-6' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div
              className={`p-3.5 rounded-xl border text-xs leading-relaxed ${
                inOutModeEnabled
                  ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
                  : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
              }`}
            >
              {inOutModeEnabled ? (
                <div className="space-y-1.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-amber-500" />
                    <span>IN/OUT Mode is ON</span>
                  </div>
                  <p className="text-[11px] opacity-90">
                    First fingerprint punch marks the student as <strong>IN</strong> (Yellow icon). Second punch on the same day marks them <strong>OUT</strong> (Green icon).
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Standard Single-Punch Mode (OFF)</span>
                  </div>
                  <p className="text-[11px] opacity-90">
                    First fingerprint punch marks the student as <strong>Present</strong> and turns their Student Directory fingerprint icon <strong>Green</strong> immediately.
                  </p>
                </div>
              )}
            </div>

            {/* 3-Color Legend */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Student Directory Icon States
              </div>

              <div className="flex items-center gap-2.5 text-xs">
                <span className="p-1.5 rounded-lg bg-red-500/15 text-red-500 border border-red-500/25">
                  <Fingerprint className="w-4 h-4" />
                </span>
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">Red</span>
                  <span className="text-slate-500 dark:text-slate-400"> — Not punched in today</span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 text-xs">
                <span className="p-1.5 rounded-lg bg-yellow-500/15 text-yellow-500 border border-yellow-500/30">
                  <Fingerprint className="w-4 h-4" />
                </span>
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">Yellow</span>
                  <span className="text-slate-500 dark:text-slate-400"> — Punched IN (IN/OUT Mode ON)</span>
                </div>
              </div>

              <div className="flex items-center gap-2.5 text-xs">
                <span className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                  <Fingerprint className="w-4 h-4" />
                </span>
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">Green</span>
                  <span className="text-slate-500 dark:text-slate-400"> — Punched OUT (or Present if OFF)</span>
                </div>
              </div>
            </div>
          </div>
      </div>

      {/* HID DigitalPersona 4500 Fingerprint Enrollment Section */}
      <FingerprintEnroll
        students={students}
        backendApiUrl={deviceConfig.backendApiUrl || ''}
        enrolledBy={user?.name || 'Admin'}
        userRole={user?.role === 'teacher' ? 'teacher' : user?.role === 'staff' ? 'staff' : 'admin'}
        onSuccess={showToast}
      />

      {/* Enrolled Students Registry (HID DigitalPersona 4500) */}
      <div className="bg-slate-900 rounded-2xl border border-slate-800 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2.5">
            <Fingerprint className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold text-white">
              Enrolled Students (HID DigitalPersona 4500)
            </h3>
            <span className="text-xs font-semibold text-emerald-400 tabular-nums">
              · {students.filter((s) => s.digitalPersonaEnrolled || Boolean(s.fingerprintTemplateBase64)).length} records
            </span>
          </div>
          <span className="text-[11px] text-slate-400">
            Synced with local cache &amp; Firestore biometric_templates
          </span>
        </div>

        {students.filter((s) => s.digitalPersonaEnrolled || Boolean(s.fingerprintTemplateBase64)).length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No students have been enrolled with the DigitalPersona 4500 reader yet. Select a student or switch to New Student above to enroll a fingerprint.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/70 text-slate-400 uppercase text-[10px] font-bold border-b border-slate-800">
                <tr>
                  <th className="py-2.5 px-4">Roll No</th>
                  <th className="py-2.5 px-4">Student Name</th>
                  <th className="py-2.5 px-4">Class</th>
                  <th className="py-2.5 px-4">Finger Slot</th>
                  <th className="py-2.5 px-4">Template Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {students
                  .filter((s) => s.digitalPersonaEnrolled || Boolean(s.fingerprintTemplateBase64))
                  .slice(0, 15)
                  .map((s) => (
                    <tr key={s.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-2.5 px-4 font-mono text-cyan-400 font-semibold">
                        {s.rollNumber}
                      </td>
                      <td className="py-2.5 px-4 font-bold text-white">{s.fullName}</td>
                      <td className="py-2.5 px-4 text-slate-300">
                        {s.studentClass || 'Class 1'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-300">
                        {s.digitalPersonaFingerSlot || 'Right Index'}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Base64 Saved</span>
                        </span>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live Biometric Punch Log Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-500" />
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">
              Live HID Biometric Punch Stream
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/10 text-indigo-500 border border-indigo-500/20 tabular-nums">
              {livePunches.length} events
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            HID DigitalPersona 4500 · Synced via Firebase real-time listener
          </span>
        </div>

        {livePunches.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No biometric punches recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 uppercase text-[10px] font-bold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4">Student</th>
                  <th className="py-2.5 px-4">Roll No</th>
                  <th className="py-2.5 px-4">Date &amp; Time</th>
                  <th className="py-2.5 px-4">Punch Mode</th>
                  <th className="py-2.5 px-4">Device</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {livePunches.map((punch) => {
                  const isInYellow = punch.punchState === 'in' || punch.punchType === 'IN';
                  const isOutGreen = punch.punchState === 'out' || punch.punchType === 'OUT';
                  return (
                    <tr key={punch.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-white">
                        {punch.studentName || `PIN ${punch.userId}`}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-cyan-600 dark:text-cyan-400">
                        {punch.studentRoll || punch.userId}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-300">
                        {punch.date} {punch.time}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              isInYellow
                                ? 'bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 border-yellow-500/30'
                                : isOutGreen
                                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                            }`}
                          >
                            <Fingerprint className="w-3 h-3" />
                            <span>
                              {isInYellow ? 'Punch IN' : isOutGreen ? 'Punch OUT' : 'Present'}
                            </span>
                          </span>
                          {punch.status === 'Late' && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                              Late
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400">
                        {punch.deviceId || 'HID DigitalPersona 4500'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default BiometricSettings;
