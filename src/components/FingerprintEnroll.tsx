import React, { useEffect, useMemo, useState } from 'react';
import {
  Fingerprint,
  Usb,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Scan,
  ShieldCheck,
  UploadCloud,
  Search,
  UserCheck,
  Clock,
  Copy,
  Check,
  Info,
  UserPlus,
  Save,
  User,
  Hash,
  GraduationCap,
  Trash2,
  CloudOff,
  Lock,
} from 'lucide-react';
import { Student, StudentClass } from '../types';
import {
  StorageService,
  formatRollNumberFromSettings,
  getStudentSerialDisplay,
} from '../services/storageService';
import { HidAttendanceRuleEvaluation } from '../services/zktecoListenerService';
import {
  FingerprintReader,
  blobToBase64,
} from '../services/fingerprintWebUsb';
import {
  DigitalPersonaSDK,
  subscribeUsbHardwareEvents,
  FingerSlot,
  FingerprintCaptureResult,
  FingerprintIdentifyResult,
} from '../services/digitalPersonaSdk';
import {
  OfflineAttendanceQueue,
  OfflineSyncState,
} from '../services/offlineAttendanceQueue';
import {
  FingerprintLivePreview,
  FingerprintVisualState,
} from './biometric/FingerprintLivePreview';

interface FingerprintEnrollProps {
  students: Student[];
  backendApiUrl?: string;
  enrolledBy?: string;
  userRole?: 'admin' | 'teacher' | 'staff';
  onSuccess?: (message: string) => void;
}

type EnrollMode = 'existing' | 'new';

type EnrollStepStatus =
  | 'idle'
  | 'checking_device'
  | 'place_finger'
  | 'capturing'
  | 'captured_pending_save'
  | 'uploading'
  | 'enrolled'
  | 'error';

const FINGER_SLOTS: FingerSlot[] = [
  'Right Index',
  'Right Thumb',
  'Left Index',
  'Left Thumb',
];

const CLASS_OPTIONS: StudentClass[] = [
  'Class 1',
  'Class 2',
  'Class 3',
  'Class 4',
  'Class 5',
  'Class 6',
  'Class 7',
];

const CONNECT_FIRST_WARNING = 'Please connect the HID DigitalPersona 4500 scanner first.';

export const FingerprintEnroll: React.FC<FingerprintEnrollProps> = ({
  students,
  backendApiUrl,
  enrolledBy = 'Admin',
  userRole = 'admin',
  onSuccess,
}) => {
  const [enrollMode, setEnrollMode] = useState<EnrollMode>('existing');
  const [reader, setReader] = useState<FingerprintReader | null>(() =>
    DigitalPersonaSDK.getSharedReader()
  );
  const [syncState, setSyncState] = useState<OfflineSyncState>(() =>
    OfflineAttendanceQueue.getState()
  );

  // Existing student selection state
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [studentSearch, setStudentSearch] = useState<string>('');

  // New student enrollment form state
  const [newStudentName, setNewStudentName] = useState<string>('');
  const [newRollNumber, setNewRollNumber] = useState<string>('');
  const [newStudentClass, setNewStudentClass] = useState<string>('Class 1');

  const [fingerSlot, setFingerSlot] = useState<FingerSlot>('Right Index');

  const [stepStatus, setStepStatus] = useState<EnrollStepStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string>('Place finger on scanner');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cloudSyncNotice, setCloudSyncNotice] = useState<string | null>(null);
  const [captureResult, setCaptureResult] = useState<FingerprintCaptureResult | null>(null);
  const [lastEnrolledTemplateId, setLastEnrolledTemplateId] = useState<string | null>(null);
  const [copiedBase64, setCopiedBase64] = useState<boolean>(false);
  const [identifyResult, setIdentifyResult] = useState<FingerprintIdentifyResult | null>(null);
  const [isIdentifying, setIsIdentifying] = useState<boolean>(false);
  const [isScanningAttendance, setIsScanningAttendance] = useState<boolean>(false);
  const [isSavingNewStudent, setIsSavingNewStudent] = useState<boolean>(false);
  const [attendanceScanFeedback, setAttendanceScanFeedback] = useState<{
    studentName: string;
    rollNumber: string;
    scanTime: string;
    evaluation: HidAttendanceRuleEvaluation;
    inOutModeEnabled: boolean;
    savedOffline?: boolean;
  } | null>(null);

  // Listen to WebUSB disconnect/unplug events
  useEffect(() => {
    const unsubUsb = subscribeUsbHardwareEvents(() => {
      const shared = DigitalPersonaSDK.getSharedReader();
      if (!shared || !shared.isConnected) {
        setReader(null);
      }
    });
    return () => {
      unsubUsb();
    };
  }, []);

  // Subscribe to IndexedDB offline sync status & toast notifications
  useEffect(() => {
    const unsubState = OfflineAttendanceQueue.subscribeState(setSyncState);
    const unsubToast = OfflineAttendanceQueue.subscribeToasts((event) => {
      onSuccess?.(event.message);
    });
    return () => {
      unsubState();
      unsubToast();
    };
  }, [onSuccess]);

  // Auto-select first active student when list loads
  useEffect(() => {
    if (!selectedStudentId && students.length > 0) {
      const preferred = students.find((s) => s.status !== 'Inactive') || students[0];
      if (preferred) {
        setSelectedStudentId(preferred.id);
      }
    }
  }, [students, selectedStudentId]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    return q
      ? students.filter(
          (s) =>
            s.fullName.toLowerCase().includes(q) ||
            (s.rollNumber || '').toLowerCase().includes(q) ||
            getStudentSerialDisplay(s).toLowerCase().includes(q)
        )
      : students;
  }, [students, studentSearch]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || null,
    [students, selectedStudentId]
  );

  const matchedNewStudent = useMemo(() => {
    const cleanRoll = newRollNumber.trim().toLowerCase();
    if (!cleanRoll) return null;
    return (
      students.find((s) => (s.rollNumber || '').trim().toLowerCase() === cleanRoll) || null
    );
  }, [students, newRollNumber]);

  const enrolledCount = useMemo(
    () => students.filter((s) => s.digitalPersonaEnrolled).length,
    [students]
  );

  const isConnected = Boolean(reader && reader.isConnected);
  const isScanning =
    stepStatus === 'place_finger' ||
    stepStatus === 'capturing' ||
    stepStatus === 'uploading' ||
    isScanningAttendance ||
    isSavingNewStudent;
  const isBusy = stepStatus === 'checking_device' || isScanning;

  // Clean 3-state visual status:
  // State 1 (Idle / Disconnected) -> RED (#ef4444)
  // State 2 (Scanning) -> SCANNING (amber bar sweep)
  // State 3 (Success / Captured) -> GREEN (#22c55e) + actual captured Base64 image
  const visualState: 'idle_red' | 'scanning_yellow' | 'enrolled_green' =
    stepStatus === 'enrolled' ||
    stepStatus === 'captured_pending_save' ||
    Boolean(captureResult?.previewDataUrl && !isScanning)
      ? 'enrolled_green'
      : isScanning
      ? 'scanning_yellow'
      : 'idle_red';

  const handleModeSwitch = (mode: EnrollMode) => {
    setEnrollMode(mode);
    setErrorMessage(null);
    setCloudSyncNotice(null);
    setIdentifyResult(null);
    setCaptureResult(null);
    setLastEnrolledTemplateId(null);
    setStepStatus('idle');
    setStatusMessage('Place finger on scanner');
  };

  const handleAutoFillRoll = () => {
    const rollCfg = StorageService.getRollNumberSettings();
    const existingSet = new Set(
      students.map((s) => String(s.rollNumber || '').trim().toUpperCase())
    );
    let seq = Math.max(1, Number(rollCfg.nextSerialNumber) || students.length + 1);
    let candidate = formatRollNumberFromSettings(seq, rollCfg);
    while (existingSet.has(candidate.toUpperCase())) {
      seq += 1;
      candidate = formatRollNumberFromSettings(seq, rollCfg);
    }
    setNewRollNumber(candidate);
    setErrorMessage(null);
  };

  /**
   * Connects directly to the HID DigitalPersona 4500 via WebUSB (`FingerprintReader`).
   * Triggers the browser WebUSB device picker (`navigator.usb.requestDevice`).
   */
  const handleConnectDevice = async () => {
    setErrorMessage(null);
    setCloudSyncNotice(null);
    setStepStatus('checking_device');
    setStatusMessage('Waiting for WebUSB device selection...');

    try {
      const nextReader = new FingerprintReader({
        onDisconnect: (reason) => {
          setReader(null);
          setStepStatus('idle');
          setErrorMessage(reason || CONNECT_FIRST_WARNING);
          setStatusMessage('Place finger on scanner');
        },
      });
      await nextReader.connect();
      setReader(nextReader);
      setStepStatus('idle');
      const connectedMsg = `Connected to ${nextReader.deviceName} via WebUSB.`;
      setStatusMessage(connectedMsg);
      onSuccess?.(connectedMsg);
    } catch (err: any) {
      setReader(null);
      setStepStatus('error');
      setErrorMessage(
        err?.message || 'Failed to connect HID DigitalPersona 4500 via WebUSB.'
      );
      setStatusMessage('Place finger on scanner');
    }
  };

  const handleLockedScanClick = () => {
    setErrorMessage(CONNECT_FIRST_WARNING);
    setStepStatus('error');
  };

  /**
   * Strictly hardware-locked scan handler:
   * - Requires `reader && reader.isConnected`
   * - Calls `await reader.capture()` -> Blob -> Base64 dataUrl & base64
   * - Displays captured image inside Live Capture Preview
   */
  const handleScanFingerprint = async () => {
    if (!reader || !reader.isConnected) {
      setErrorMessage(CONNECT_FIRST_WARNING);
      setStepStatus('error');
      return;
    }

    if (enrollMode === 'existing' && !selectedStudent) {
      setErrorMessage('Please select a student before scanning a fingerprint.');
      setStepStatus('error');
      return;
    }

    setErrorMessage(null);
    setCloudSyncNotice(null);
    setIdentifyResult(null);
    setLastEnrolledTemplateId(null);

    try {
      setStepStatus('capturing');
      setStatusMessage('Capturing...');

      const fingerprintBlob = await reader.capture();
      const { dataUrl, base64 } = await blobToBase64(fingerprintBlob);

      const captured: FingerprintCaptureResult = {
        templateBase64: base64,
        previewDataUrl: dataUrl,
        templateFormat: 'WEBUSB-PNG-BASE64',
        qualityScore: 95,
        capturedAt: new Date().toISOString(),
        source: 'WEBUSB',
        deviceName: reader.deviceName,
      };

      setCaptureResult(captured);

      if (enrollMode === 'new') {
        setStepStatus('captured_pending_save');
        setStatusMessage('Captured — Click "Save Student" to finish enrollment.');
        return;
      }

      // Existing student: Save immediately locally & to Firestore
      setStepStatus('uploading');
      setStatusMessage('Saving biometric template...');

      const result = await StorageService.enrollDigitalPersonaFingerprint({
        studentId: selectedStudent!.id,
        fingerSlot,
        templateBase64: captured.templateBase64,
        templateFormat: captured.templateFormat,
        qualityScore: captured.qualityScore,
        captureSource: 'WEBUSB',
        deviceModel: captured.deviceName,
        customBackendApiUrl: backendApiUrl,
        enrolledBy,
      });

      setLastEnrolledTemplateId(result.templateId);
      setCloudSyncNotice(result.permissionWarning || null);
      setStepStatus('enrolled');
      setStatusMessage('Fingerprint Enrolled Successfully');
      onSuccess?.(
        `Enrolled ${fingerSlot} fingerprint for ${selectedStudent!.fullName} (${selectedStudent!.rollNumber}).`
      );
    } catch (err: any) {
      setStepStatus('error');
      setErrorMessage(
        err?.message || 'Fingerprint capture failed. Verify the DigitalPersona 4500 USB connection.'
      );
      setStatusMessage('Place finger on scanner');
    }
  };

  /**
   * Saves a new (or roll-matched) student record along with the captured Base64 template.
   */
  const handleSaveNewStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setCloudSyncNotice(null);

    const cleanName = newStudentName.trim();
    const cleanRoll = newRollNumber.trim();
    const cleanClass = newStudentClass.trim();

    if (!cleanName) {
      setErrorMessage('Please enter the Student Name.');
      setStepStatus('error');
      return;
    }
    if (!cleanRoll) {
      setErrorMessage('Please enter or auto-generate a Roll Number.');
      setStepStatus('error');
      return;
    }
    if (!cleanClass) {
      setErrorMessage('Please select a Class.');
      setStepStatus('error');
      return;
    }
    if (!captureResult?.templateBase64) {
      setErrorMessage('Please scan a fingerprint before saving the student.');
      setStepStatus('error');
      return;
    }

    setIsSavingNewStudent(true);
    setStepStatus('uploading');
    setStatusMessage('Saving student & fingerprint template...');

    try {
      const today = new Date().toISOString().split('T')[0];
      let targetStudent: Student;

      if (matchedNewStudent) {
        targetStudent = StorageService.updateStudent(
          {
            ...matchedNewStudent,
            fullName: cleanName,
            studentClass: cleanClass,
            fingerprintTemplateBase64: captureResult.templateBase64,
            digitalPersonaEnrolled: true,
            digitalPersonaFingerSlot: fingerSlot,
            biometricEnrolled: true,
          },
          enrolledBy,
          userRole === 'teacher' ? 'teacher' : 'admin'
        );
      } else {
        targetStudent = await StorageService.enrollStudentSafe(
          {
            rollNumber: cleanRoll,
            fullName: cleanName,
            fatherName: '-',
            contactNumber: '',
            parentWhatsApp: '',
            level: 'Level 1 - Beginner (TOPIK I)',
            batch: `Morning ${cleanClass} (08:30 AM)`,
            studentClass: cleanClass,
            timing: 'Morning',
            status: 'Active',
            enrollmentDate: today,
            biometricEnrolled: true,
            digitalPersonaEnrolled: true,
            digitalPersonaFingerSlot: fingerSlot,
            fingerprintTemplateBase64: captureResult.templateBase64,
            deviceSyncStatus: 'Enrolled',
            zkDeviceId: 'HID-DP-4500',
          },
          enrolledBy,
          userRole === 'teacher' ? 'teacher' : 'admin',
          { allowManualRoll: true }
        );
      }

      const enrollResult = await StorageService.enrollDigitalPersonaFingerprint({
        studentId: targetStudent.id,
        fingerSlot,
        templateBase64: captureResult.templateBase64,
        templateFormat: captureResult.templateFormat,
        qualityScore: captureResult.qualityScore,
        captureSource: 'WEBUSB',
        deviceModel: captureResult.deviceName,
        customBackendApiUrl: backendApiUrl,
        enrolledBy,
      });

      setSelectedStudentId(targetStudent.id);
      setLastEnrolledTemplateId(enrollResult.templateId);
      setCloudSyncNotice(enrollResult.permissionWarning || null);
      setStepStatus('enrolled');
      setStatusMessage('Fingerprint Enrolled Successfully');
      setNewStudentName('');
      setNewRollNumber('');
      onSuccess?.(
        `Fingerprint Enrolled Successfully for ${targetStudent.fullName} (${targetStudent.rollNumber}).`
      );
    } catch (err: any) {
      setStepStatus('error');
      setErrorMessage(err?.message || 'Failed to save student and fingerprint template.');
      setStatusMessage('Save failed.');
    } finally {
      setIsSavingNewStudent(false);
    }
  };

  const handleResetToIdle = () => {
    setCaptureResult(null);
    setLastEnrolledTemplateId(null);
    setCloudSyncNotice(null);
    setErrorMessage(null);
    setIdentifyResult(null);
    setStepStatus('idle');
    setStatusMessage('Place finger on scanner');
  };

  const handleCopyBase64 = async () => {
    if (!captureResult?.templateBase64) return;
    try {
      await navigator.clipboard.writeText(captureResult.templateBase64);
      setCopiedBase64(true);
      window.setTimeout(() => setCopiedBase64(false), 2000);
    } catch {
      try {
        const temp = document.createElement('textarea');
        temp.value = captureResult.templateBase64;
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        document.execCommand('copy');
        document.body.removeChild(temp);
        setCopiedBase64(true);
        window.setTimeout(() => setCopiedBase64(false), 2000);
      } catch {
        // Ignore clipboard errors
      }
    }
  };

  const handleVerifyIdentify = async () => {
    if (!reader || !reader.isConnected) {
      setErrorMessage(CONNECT_FIRST_WARNING);
      setStepStatus('error');
      return;
    }

    setErrorMessage(null);
    setIsIdentifying(true);
    setIdentifyResult(null);

    try {
      let sample = captureResult;
      if (!sample) {
        setStepStatus('capturing');
        setStatusMessage('Capturing...');
        const fingerprintBlob = await reader.capture();
        const { dataUrl, base64 } = await blobToBase64(fingerprintBlob);
        sample = {
          templateBase64: base64,
          previewDataUrl: dataUrl,
          templateFormat: 'WEBUSB-PNG-BASE64',
          qualityScore: 95,
          capturedAt: new Date().toISOString(),
          source: 'WEBUSB',
          deviceName: reader.deviceName,
        };
        setCaptureResult(sample);
        setStepStatus('enrolled');
      }

      const storedTemplates = await StorageService.getDigitalPersonaTemplates();
      const match = await DigitalPersonaSDK.identify(sample.templateBase64, storedTemplates);
      setIdentifyResult(match);
    } catch (err: any) {
      setStepStatus('error');
      setErrorMessage(err?.message || 'Unable to verify fingerprint template.');
    } finally {
      setIsIdentifying(false);
    }
  };

  /**
   * Captures a live fingerprint from the connected WebUSB DigitalPersona 4500 reader
   * and marks attendance (writing directly to Firebase when online, or queueing into IndexedDB offline).
   */
  const handleScanAttendance = async () => {
    if (!reader || !reader.isConnected) {
      setErrorMessage(CONNECT_FIRST_WARNING);
      setStepStatus('error');
      return;
    }

    setErrorMessage(null);
    setAttendanceScanFeedback(null);
    setIdentifyResult(null);
    setIsScanningAttendance(true);
    setStepStatus('capturing');
    setStatusMessage('Capturing...');

    try {
      const fingerprintBlob = await reader.capture();
      const { dataUrl, base64 } = await blobToBase64(fingerprintBlob);
      const capture: FingerprintCaptureResult = {
        templateBase64: base64,
        previewDataUrl: dataUrl,
        templateFormat: 'WEBUSB-PNG-BASE64',
        qualityScore: 95,
        capturedAt: new Date().toISOString(),
        source: 'WEBUSB',
        deviceName: reader.deviceName,
      };
      setCaptureResult(capture);

      const enrolledTemplates = await StorageService.getDigitalPersonaTemplates();
      const identify = await DigitalPersonaSDK.identify(
        capture.templateBase64,
        enrolledTemplates
      );
      if (identify.matched) {
        setIdentifyResult(identify);
      }

      const result = await StorageService.processHidFingerprintAttendance({
        templateBase64: capture.templateBase64,
        fingerSlot,
        matchedStudentId: identify.matched ? identify.studentId : selectedStudent?.id,
        deviceName: reader.deviceName,
        captureSource: 'WEBUSB',
        triggeredBy: enrolledBy,
      });

      if (!result.success || !result.student || !result.evaluation) {
        setStepStatus('error');
        setErrorMessage(result.error || 'Could not record HID attendance scan.');
        setStatusMessage('Place finger on scanner');
        return;
      }

      const { student, evaluation, record, inOutModeEnabled, savedOffline } = result;
      setAttendanceScanFeedback({
        studentName: student.fullName,
        rollNumber: student.rollNumber,
        scanTime: record?.time || evaluation.checkOutTime || evaluation.checkInTime,
        evaluation,
        inOutModeEnabled: Boolean(inOutModeEnabled),
        savedOffline,
      });

      const toastSummary = `${evaluation.punchType} (${evaluation.arrivalStatus}) — ${student.fullName} (${student.rollNumber})${
        savedOffline ? ' [Saved Offline to IndexedDB]' : ' via HID Scanner'
      }`;
      setStepStatus('enrolled');
      setStatusMessage(toastSummary);
      onSuccess?.(toastSummary);
    } catch (err: any) {
      setStepStatus('error');
      setErrorMessage(
        err?.message || 'HID scanner attendance capture failed. Check USB connection.'
      );
      setStatusMessage('Place finger on scanner');
    } finally {
      setIsScanningAttendance(false);
    }
  };

  const qualityScore = captureResult?.qualityScore ?? 0;

  const previewState: FingerprintVisualState =
    visualState === 'enrolled_green'
      ? 'success'
      : visualState === 'scanning_yellow'
      ? 'scanning'
      : 'idle';

  const previewHeadline =
    previewState === 'success'
      ? 'Captured!'
      : previewState === 'scanning'
      ? 'Scanning...'
      : 'Place finger on scanner';

  return (
    <section className="bg-slate-900 rounded-2xl border border-slate-800 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between flex-wrap gap-3 bg-gradient-to-r from-slate-900 via-slate-900 to-cyan-950/25">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-500/15 border border-cyan-500/25 text-cyan-400">
            <Fingerprint className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-bold text-base text-white">
                Fingerprint Enrollment — HID DigitalPersona 4500
              </h2>
              <span className="text-xs text-cyan-400 font-semibold">
                WebUSB Optical Reader
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Capture student fingerprints via WebUSB and save Base64 templates locally &amp; to Firestore
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="text-xs font-semibold text-slate-300 tabular-nums">
            {enrolledCount} / {students.length} Enrolled
          </span>

          {/* Offline / Online Sync Status Indicator near Scanner */}
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
              syncState.isSyncing
                ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40'
                : !syncState.isOnline
                ? 'bg-red-500/15 text-red-300 border-red-500/40'
                : syncState.pendingCount > 0
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
            }`}
            title="Firebase & IndexedDB offline queue sync status"
          >
            {syncState.isSyncing ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Syncing {syncState.pendingCount} records...</span>
              </>
            ) : !syncState.isOnline ? (
              <>
                <span className="w-2 h-2 rounded-full bg-red-500" />
                <span>
                  Offline (Saving Locally
                  {syncState.pendingCount > 0 ? ` · ${syncState.pendingCount}` : ''})
                </span>
              </>
            ) : syncState.pendingCount > 0 ? (
              <>
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                <span>Pending Sync ({syncState.pendingCount})</span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>Online (Synced)</span>
              </>
            )}
          </span>

          {/* WebUSB Scanner Connection Badge */}
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border transition-all ${
              isConnected
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                : 'bg-red-500/15 text-red-400 border-red-500/30'
            }`}
          >
            <Usb className="w-3.5 h-3.5" />
            <span>
              {isConnected ? 'WebUSB Connected' : 'Scanner Disconnected'}
            </span>
          </span>
        </div>
      </div>

      <div className="p-6 space-y-5">
        {/* Strict Hardware Lock Alert when DigitalPersona 4500 is NOT connected */}
        {!isConnected && (
          <div className="flex items-start justify-between gap-4 flex-wrap p-4 rounded-xl border border-amber-700/50 bg-amber-950/25">
            <div className="flex items-start gap-3">
              <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <p className="font-bold text-amber-200">
                  {CONNECT_FIRST_WARNING}
                </p>
                <p className="text-amber-300/80">
                  Plug in your HID DigitalPersona U.are.U 4500 optical reader and click{' '}
                  <strong>Connect Device</strong> to authorize WebUSB (VID{' '}
                  <code className="font-mono text-amber-200">0x05BA</code>). Scanning remains locked until connected.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Main 2-column enrollment grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Panel (Enrollment Controls) */}
          <div
            className={`lg:col-span-7 relative rounded-2xl p-5 space-y-4 transition-all duration-300 border ${
              isConnected
                ? 'bg-gradient-to-br from-slate-900/95 via-slate-900 to-cyan-950/20 border-cyan-500/50 shadow-[0_0_24px_rgba(34,211,238,0.12)]'
                : 'bg-slate-950/50 border-slate-800'
            }`}
          >
            {/* Header row + Mode Toggle (Existing Student vs New Student Enrollment) */}
            <div className="flex items-center justify-between gap-3 flex-wrap pb-3 border-b border-slate-800">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Enrollment Controls
              </span>

              <div className="inline-flex items-center p-1 rounded-xl bg-slate-950 border border-slate-800 gap-1">
                <button
                  type="button"
                  onClick={() => handleModeSwitch('existing')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    enrollMode === 'existing'
                      ? 'bg-cyan-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Existing Student
                </button>
                <button
                  type="button"
                  onClick={() => handleModeSwitch('new')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    enrollMode === 'new'
                      ? 'bg-cyan-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>New Student</span>
                </button>
              </div>
            </div>

            {enrollMode === 'existing' ? (
              /* Existing Student Controls */
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Select Student for Biometric Enrollment
                  </label>
                  <div className="relative mb-2">
                    <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={studentSearch}
                      onChange={(e) => setStudentSearch(e.target.value)}
                      placeholder="Filter by name, roll number, or serial..."
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-slate-950 border border-slate-800 text-white placeholder:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-cyan-500/40"
                    />
                  </div>
                  <select
                    value={selectedStudentId}
                    onChange={(e) => {
                      setSelectedStudentId(e.target.value);
                      handleResetToIdle();
                    }}
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-950 border border-slate-800 text-white focus:outline-hidden focus:ring-2 focus:ring-cyan-500/40"
                  >
                    {filteredStudents.length === 0 ? (
                      <option value="">No matching students found</option>
                    ) : (
                      filteredStudents.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName} · {s.rollNumber} · {getStudentSerialDisplay(s)}
                          {s.digitalPersonaEnrolled ? ' ✓ Enrolled' : ''}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {/* Finger Slot Selector */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                    Finger Slot
                  </label>
                  <select
                    value={fingerSlot}
                    onChange={(e) => setFingerSlot(e.target.value as FingerSlot)}
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-950 border border-slate-800 text-white focus:outline-hidden focus:ring-2 focus:ring-cyan-500/40"
                  >
                    {FINGER_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Selected Student Summary */}
                <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 flex flex-col justify-center">
                  {selectedStudent ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white truncate">
                          {selectedStudent.fullName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${
                            selectedStudent.digitalPersonaEnrolled
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {selectedStudent.digitalPersonaEnrolled
                            ? `DP4500 (${selectedStudent.digitalPersonaFingerSlot || 'Enrolled'})`
                            : 'Not Enrolled'}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 mt-1">
                        Roll: {selectedStudent.rollNumber} · Serial:{' '}
                        {getStudentSerialDisplay(selectedStudent)}
                      </div>
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">No student selected</span>
                  )}
                </div>
              </div>
            ) : (
              /* New Student Enrollment Form */
              <form id="new-student-hid-form" onSubmit={handleSaveNewStudent} className="space-y-4">
                <div>
                  <label
                    htmlFor="merged-enroll-name"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5"
                  >
                    Student Name <span className="text-rose-400">*</span>
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="merged-enroll-name"
                      type="text"
                      value={newStudentName}
                      onChange={(e) => setNewStudentName(e.target.value)}
                      placeholder="Enter full name (e.g. Muhammad Ali)"
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-cyan-500/40"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="merged-enroll-roll"
                      className="block text-xs font-bold uppercase tracking-wider text-slate-400"
                    >
                      Roll Number <span className="text-rose-400">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleAutoFillRoll}
                      className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300 cursor-pointer"
                    >
                      Auto-Generate Roll No
                    </button>
                  </div>
                  <div className="relative">
                    <Hash className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="merged-enroll-roll"
                      type="text"
                      value={newRollNumber}
                      onChange={(e) => setNewRollNumber(e.target.value)}
                      placeholder="e.g. OK-2026-001"
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono text-white placeholder:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-cyan-500/40"
                    />
                  </div>
                  {matchedNewStudent && (
                    <p className="mt-1.5 text-[11px] text-amber-400 font-medium">
                      Matched existing student ({matchedNewStudent.fullName}) — saving will attach this template to their profile.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="merged-enroll-class"
                      className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5"
                    >
                      Class <span className="text-rose-400">*</span>
                    </label>
                    <div className="relative">
                      <GraduationCap className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <select
                        id="merged-enroll-class"
                        value={newStudentClass}
                        onChange={(e) => setNewStudentClass(e.target.value)}
                        className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-hidden focus:ring-2 focus:ring-cyan-500/40"
                      >
                        {CLASS_OPTIONS.map((cls) => (
                          <option key={cls} value={cls}>
                            {cls}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="merged-finger-slot"
                      className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5"
                    >
                      Finger Slot
                    </label>
                    <select
                      id="merged-finger-slot"
                      value={fingerSlot}
                      onChange={(e) => setFingerSlot(e.target.value as FingerSlot)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-hidden focus:ring-2 focus:ring-cyan-500/40"
                    >
                      {FINGER_SLOTS.map((slot) => (
                        <option key={slot} value={slot}>
                          {slot}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </form>
            )}

            {/* Action Buttons (Strict Hardware Lock on Scan Fingerprint) */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleConnectDevice}
                disabled={isBusy}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                  isConnected
                    ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/40'
                    : 'bg-cyan-600 hover:bg-cyan-500 text-white border-cyan-500/60 shadow-sm shadow-cyan-600/25'
                }`}
              >
                {stepStatus === 'checking_device' ? (
                  <RefreshCw className="w-4 h-4 animate-spin text-white" />
                ) : (
                  <Usb
                    className={`w-4 h-4 ${
                      isConnected ? 'text-emerald-400' : 'text-white'
                    }`}
                  />
                )}
                <span>
                  {stepStatus === 'checking_device'
                    ? 'Connecting...'
                    : isConnected
                    ? 'Device Connected'
                    : 'Connect Device'}
                </span>
              </button>

              {/* Strictly Hardware-Locked Scan Fingerprint Button */}
              <div className="relative inline-flex">
                <button
                  type="button"
                  onClick={handleScanFingerprint}
                  disabled={!isConnected || isBusy || (enrollMode === 'existing' && !selectedStudent)}
                  className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-extrabold tracking-wide border transition-all whitespace-nowrap ${
                    isConnected
                      ? 'bg-gradient-to-r from-blue-600 via-blue-500 to-indigo-600 hover:from-blue-500 hover:via-blue-400 hover:to-indigo-500 text-white border-blue-400/50 shadow-lg shadow-blue-600/30 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
                      : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60 cursor-not-allowed shadow-none'
                  }`}
                >
                  {isScanning && !isSavingNewStudent && !isScanningAttendance ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : !isConnected ? (
                    <Lock className="w-4 h-4" />
                  ) : (
                    <Scan className="w-4 h-4" />
                  )}
                  <span>
                    {stepStatus === 'capturing'
                      ? 'Capturing...'
                      : stepStatus === 'uploading' && enrollMode === 'existing'
                      ? 'Saving Template...'
                      : captureResult && enrollMode === 'new'
                      ? 'Re-Scan Fingerprint'
                      : 'Scan Fingerprint'}
                  </span>
                </button>
                {!isConnected && (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={CONNECT_FIRST_WARNING}
                    onClick={handleLockedScanClick}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleLockedScanClick();
                      }
                    }}
                    className="absolute inset-0 z-10 cursor-not-allowed rounded-xl"
                    title={CONNECT_FIRST_WARNING}
                  />
                )}
              </div>

              {enrollMode === 'new' && captureResult && (
                <button
                  type="submit"
                  form="new-student-hid-form"
                  disabled={isBusy}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/25 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {isSavingNewStudent ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{isSavingNewStudent ? 'Saving Student...' : 'Save Student'}</span>
                </button>
              )}

              {enrollMode === 'existing' && (
                <>
                  <div className="relative inline-flex">
                    <button
                      type="button"
                      onClick={handleVerifyIdentify}
                      disabled={!isConnected || isBusy || isIdentifying}
                      className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                        isConnected
                          ? 'bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border-indigo-500/35 cursor-pointer disabled:opacity-50'
                          : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      {isIdentifying ? (
                        <RefreshCw className="w-4 h-4 animate-spin" />
                      ) : (
                        <UserCheck className="w-4 h-4" />
                      )}
                      <span>Identify / Verify</span>
                    </button>
                    {!isConnected && (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label={CONNECT_FIRST_WARNING}
                        onClick={handleLockedScanClick}
                        className="absolute inset-0 z-10 cursor-not-allowed rounded-xl"
                        title={CONNECT_FIRST_WARNING}
                      />
                    )}
                  </div>

                  <div className="relative inline-flex">
                    <button
                      type="button"
                      onClick={handleScanAttendance}
                      disabled={!isConnected || isBusy || isIdentifying}
                      className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition whitespace-nowrap ${
                        isConnected
                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500/50 shadow-sm shadow-emerald-500/20 cursor-pointer disabled:opacity-50'
                          : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      {isScanningAttendance ? (
                        <RefreshCw className="w-4 h-4 animate-spin" />
                      ) : (
                        <Clock className="w-4 h-4" />
                      )}
                      <span>Scan Attendance (HID)</span>
                    </button>
                    {!isConnected && (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label={CONNECT_FIRST_WARNING}
                        onClick={handleLockedScanClick}
                        className="absolute inset-0 z-10 cursor-not-allowed rounded-xl"
                        title={CONNECT_FIRST_WARNING}
                      />
                    )}
                  </div>
                </>
              )}

              {(captureResult || stepStatus === 'enrolled') && (
                <button
                  type="button"
                  onClick={handleResetToIdle}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>

            {/* Status Feedback Bar */}
            <div
              className={`p-3.5 rounded-xl border text-xs flex items-center gap-3 ${
                stepStatus === 'enrolled' || stepStatus === 'captured_pending_save'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : stepStatus === 'error'
                  ? 'bg-red-500/10 border-red-500/30 text-red-300'
                  : visualState === 'scanning_yellow'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : 'bg-slate-900/80 border-slate-800 text-slate-300'
              }`}
            >
              {stepStatus === 'enrolled' || stepStatus === 'captured_pending_save' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              ) : stepStatus === 'uploading' ? (
                <UploadCloud className="w-4 h-4 shrink-0 text-amber-400 animate-pulse" />
              ) : visualState === 'scanning_yellow' ? (
                <Fingerprint className="w-4 h-4 shrink-0 text-amber-400 animate-pulse" />
              ) : stepStatus === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
              ) : (
                <ShieldCheck className="w-4 h-4 shrink-0 text-red-400" />
              )}

              <div className="flex-1 min-w-0">
                <div className="font-bold">
                  {errorMessage ? errorMessage : statusMessage}
                </div>
                {lastEnrolledTemplateId && stepStatus === 'enrolled' && (
                  <div className="text-[11px] font-mono opacity-85 mt-0.5 truncate">
                    Template ID: {lastEnrolledTemplateId}
                  </div>
                )}
                {cloudSyncNotice && stepStatus === 'enrolled' && (
                  <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-amber-300">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{cloudSyncNotice}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Identify Test Result Banner */}
            {identifyResult && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-center gap-2.5 ${
                  identifyResult.matched
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300'
                }`}
              >
                <UserCheck className="w-4 h-4 shrink-0" />
                {identifyResult.matched ? (
                  <span>
                    <strong>Match Found ({identifyResult.confidence}% confidence):</strong>{' '}
                    {identifyResult.fullName} ({identifyResult.rollNumber}) ·{' '}
                    {identifyResult.fingerSlot}
                  </span>
                ) : (
                  <span>No matching enrolled template found in biometric registry.</span>
                )}
              </div>
            )}

            {/* HID Attendance Scan Evaluation Result */}
            {attendanceScanFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                  attendanceScanFeedback.evaluation.punchState === 'in'
                    ? 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="font-bold flex items-center gap-2">
                    <Fingerprint className="w-4 h-4 shrink-0" />
                    <span>
                      {attendanceScanFeedback.studentName} ({attendanceScanFeedback.rollNumber})
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {attendanceScanFeedback.savedOffline && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-500/15 text-red-300 border border-red-500/30">
                        <CloudOff className="w-3 h-3" />
                        Saved Locally (IndexedDB)
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        attendanceScanFeedback.evaluation.punchState === 'in'
                          ? 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30'
                          : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      }`}
                    >
                      {attendanceScanFeedback.evaluation.punchState === 'in'
                        ? 'Punch IN (Yellow)'
                        : attendanceScanFeedback.evaluation.punchState === 'out'
                        ? 'Punch OUT (Green)'
                        : 'Present (Green)'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        attendanceScanFeedback.evaluation.arrivalStatus === 'Late'
                          ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                          : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      }`}
                    >
                      {attendanceScanFeedback.evaluation.arrivalStatus}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] opacity-90 font-mono">
                  Batch: {attendanceScanFeedback.evaluation.batchType} · Scan Time:{' '}
                  {attendanceScanFeedback.scanTime}
                  {attendanceScanFeedback.evaluation.ruleEnabled &&
                  attendanceScanFeedback.evaluation.cutoffUsed
                    ? ` · Late Cutoff: ${attendanceScanFeedback.evaluation.cutoffUsed}`
                    : ' · Neutral Mode (Late Rule OFF)'}
                </div>
              </div>
            )}
          </div>

          {/* Right Panel: Red -> Yellow (Scanning) -> Green (Success) Live Capture Preview */}
          <div className="lg:col-span-5">
            <div className="h-full rounded-2xl border border-slate-800 bg-slate-950 p-4 flex flex-col justify-between gap-3.5">
              <FingerprintLivePreview
                state={previewState}
                capturedImageUrl={captureResult?.previewDataUrl}
                statusLabel={previewHeadline}
                deviceBadge={isConnected ? 'DP4500 · WebUSB' : 'DP4500 · Locked'}
              />

              {/* Quality Score Badge + Progress Bar */}
              <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Biometric Quality
                  </span>
                  <span
                    className={`text-xs font-extrabold tabular-nums ${
                      visualState === 'enrolled_green'
                        ? 'text-emerald-400'
                        : captureResult
                        ? 'text-amber-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {captureResult ? `Quality ${qualityScore}%` : 'Quality --%'}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      visualState === 'enrolled_green'
                        ? 'bg-emerald-500'
                        : captureResult
                        ? 'bg-amber-400'
                        : 'bg-red-500/30'
                    }`}
                    style={{ width: `${captureResult ? qualityScore : 0}%` }}
                  />
                </div>
              </div>

              {/* Captured Base64 Template with Copy Button */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                  <span>Captured Base64 Template</span>
                  <span className="font-mono text-cyan-400">
                    {captureResult ? captureResult.templateFormat : 'WEBUSB-PNG-BASE64'}
                  </span>
                </div>
                <div className="flex items-stretch gap-2">
                  <div className="flex-1 min-w-0 p-2.5 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[10px] text-slate-300 break-all max-h-16 overflow-y-auto">
                    {captureResult
                      ? `${captureResult.templateBase64.slice(0, 110)}${
                          captureResult.templateBase64.length > 110 ? '...' : ''
                        }`
                      : 'No biometric template captured yet.'}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyBase64}
                    disabled={!captureResult?.templateBase64}
                    title="Copy full Base64 template"
                    className={`px-3 rounded-lg border text-[11px] font-bold inline-flex flex-col items-center justify-center gap-1 shrink-0 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      copiedBase64
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                        : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                    }`}
                  >
                    {copiedBase64 ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default FingerprintEnroll;
