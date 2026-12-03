import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Briefcase,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Fingerprint,
  Hash,
  Lock,
  Phone,
  Plus,
  RefreshCw,
  Scan,
  Search,
  Trash2,
  Usb,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  StaffAttendanceRecord,
  StaffMember,
  StaffPunchStatus,
} from '../types';
import {
  getTodayDateStr,
  StaffAttendanceService,
} from '../services/staffAttendanceService';
import {
  blobToBase64,
  FingerprintReader,
} from '../services/fingerprintWebUsb';
import {
  FingerSlot,
  subscribeUsbHardwareEvents,
} from '../services/digitalPersonaSdk';
import {
  FingerprintLivePreview,
  FingerprintVisualState,
} from '../components/biometric/FingerprintLivePreview';

const FINGER_SLOTS: FingerSlot[] = [
  'Right Index',
  'Right Thumb',
  'Left Index',
  'Left Thumb',
];

const STAFF_ROLES = [
  'Korean Instructor',
  'Senior Teacher',
  'TOPIK Coordinator',
  'Academic Coordinator',
  'Front Desk / Reception',
  'Administrative Staff',
];

const CONNECT_FIRST_WARNING =
  'Please connect the HID DigitalPersona 4500 scanner first.';

interface StaffCapturePreview {
  templateBase64: string;
  previewDataUrl: string;
  templateFormat: string;
  qualityScore: number;
  deviceName: string;
}

export const StaffDirectoryPage: React.FC = () => {
  const [staffList, setStaffList] = useState<StaffMember[]>(() =>
    StaffAttendanceService.getStaffMembers()
  );
  const [attendanceLogs, setAttendanceLogs] = useState<StaffAttendanceRecord[]>(
    () => StaffAttendanceService.getStaffAttendanceRecords()
  );
  const [inOutModeEnabled, setInOutModeEnabled] = useState<boolean>(() =>
    StaffAttendanceService.getStaffInOutMode()
  );

  // Add New Staff Modal State
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [role, setRole] = useState(STAFF_ROLES[0]);
  const [department, setDepartment] = useState('Korean Language Faculty');
  const [phone, setPhone] = useState('');
  const [isAddingStaff, setIsAddingStaff] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Directory Search & Filters (mirrors Student Directory)
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>('All');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<string>('All');
  const [selectedStaffId, setSelectedStaffId] = useState<string>('');
  const [fingerSlot, setFingerSlot] = useState<FingerSlot>('Right Index');

  // Attendance Log Table Filters
  const [logSearch, setLogSearch] = useState('');
  const [dateFilter, setDateFilter] = useState<string>(getTodayDateStr());
  const [showAllDates, setShowAllDates] = useState<boolean>(false);

  // WebUSB Scanner State (HID DigitalPersona 4500)
  const [reader, setReader] = useState<FingerprintReader | null>(null);
  const [scannerPhase, setScannerPhase] = useState<
    'idle' | 'connecting' | 'scanning' | 'captured' | 'error'
  >('idle');
  const [capturePreview, setCapturePreview] =
    useState<StaffCapturePreview | null>(null);
  const [attendanceTone, setAttendanceTone] = useState<
    'in_yellow' | 'out_green' | null
  >(null);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Place finger on scanner'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedBase64, setCopiedBase64] = useState<boolean>(false);
  const [lastPunchResult, setLastPunchResult] = useState<{
    staffName: string;
    employeeId: string;
    action: 'IN' | 'OUT' | 'Present';
    time: string;
    totalHours: string;
  } | null>(null);

  const todayStr = getTodayDateStr();

  const showToast = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => setToastMessage(null), 4000);
  };

  useEffect(() => {
    const unsubStaff = StaffAttendanceService.subscribeStaffMembers((list) => {
      setStaffList(list);
      setSelectedStaffId((prev) => {
        if (prev && list.some((m) => m.id === prev)) return prev;
        return list[0]?.id || '';
      });
    });

    const unsubAtt =
      StaffAttendanceService.subscribeStaffAttendance(setAttendanceLogs);
    const unsubMode =
      StaffAttendanceService.subscribeStaffInOutMode(setInOutModeEnabled);

    const unsubUsb = subscribeUsbHardwareEvents(() => {
      setReader((prev) => (prev && prev.isConnected ? prev : null));
    });

    return () => {
      unsubStaff();
      unsubAtt();
      unsubMode();
      unsubUsb();
    };
  }, []);

  const isConnected = Boolean(reader && reader.isConnected);
  const isBusy =
    scannerPhase === 'connecting' || scannerPhase === 'scanning';

  const selectedStaff = useMemo(
    () => staffList.find((s) => s.id === selectedStaffId) || null,
    [staffList, selectedStaffId]
  );

  const todayRecordByStaffId = useMemo(() => {
    const map = new Map<string, StaffAttendanceRecord>();
    attendanceLogs.forEach((rec) => {
      if (rec.date === todayStr) {
        map.set(rec.staffId, rec);
      }
    });
    return map;
  }, [attendanceLogs, todayStr]);

  const getStaffTodayStatus = (member: StaffMember): StaffPunchStatus => {
    const rec = todayRecordByStaffId.get(member.id);
    if (rec) {
      if (rec.status === 'Present') return 'Present';
      return rec.status === 'OUT' ? 'OUT' : 'IN';
    }
    return StaffAttendanceService.getTodayStatusForStaff(member, todayStr);
  };

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return staffList.filter((member) => {
      const status = getStaffTodayStatus(member);
      const matchesSearch =
        !q ||
        member.name.toLowerCase().includes(q) ||
        member.employeeId.toLowerCase().includes(q) ||
        (member.serialNo || '').toLowerCase().includes(q) ||
        member.role.toLowerCase().includes(q) ||
        (member.department || '').toLowerCase().includes(q) ||
        member.phone.toLowerCase().includes(q);

      const matchesRole =
        selectedRoleFilter === 'All' || member.role === selectedRoleFilter;

      const matchesStatus =
        selectedStatusFilter === 'All' ||
        (selectedStatusFilter === 'Red' && status === 'Not Punched') ||
        (selectedStatusFilter === 'Yellow' && status === 'IN') ||
        (selectedStatusFilter === 'Green' &&
          (status === 'OUT' || status === 'Present'));

      return matchesSearch && matchesRole && matchesStatus;
    });
  }, [
    staffList,
    searchQuery,
    selectedRoleFilter,
    selectedStatusFilter,
    todayRecordByStaffId,
  ]);

  const filteredAttendanceLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return attendanceLogs.filter((rec) => {
      if (!showAllDates && dateFilter && rec.date !== dateFilter) {
        return false;
      }
      if (!q) return true;
      return (
        rec.staffName.toLowerCase().includes(q) ||
        rec.employeeId.toLowerCase().includes(q) ||
        rec.role.toLowerCase().includes(q) ||
        rec.status.toLowerCase().includes(q)
      );
    });
  }, [attendanceLogs, showAllDates, dateFilter, logSearch]);

  const previewState: FingerprintVisualState =
    scannerPhase === 'scanning'
      ? 'scanning'
      : scannerPhase === 'captured'
      ? 'success'
      : 'idle';

  const previewLabel =
    previewState === 'scanning'
      ? 'Scanning...'
      : previewState === 'success'
      ? 'Captured!'
      : 'Place finger on scanner';

  const handleToggleInOutMode = async () => {
    const next = !inOutModeEnabled;
    setInOutModeEnabled(next);
    await StaffAttendanceService.setStaffInOutMode(next);
    showToast(
      next
        ? 'Staff IN/OUT Mode ENABLED — 1st Scan: Yellow (IN), 2nd Scan: Green (OUT)'
        : 'Staff IN/OUT Mode DISABLED — Single scan marks Present (Green) immediately'
    );
  };

  const handleAutoEmployeeId = () => {
    const nextNum = staffList.length + 1;
    setEmployeeId(`EMP-${String(nextNum).padStart(3, '0')}`);
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setIsAddingStaff(true);
    try {
      const { member, warning } = await StaffAttendanceService.addStaffMember({
        name,
        employeeId,
        role,
        department,
        phone,
      });
      setSelectedStaffId(member.id);
      setName('');
      setEmployeeId('');
      setPhone('');
      setIsAddModalOpen(false);
      showToast(
        warning
          ? `${member.name} added (${warning})`
          : `Added ${member.name} (${member.employeeId}) to Staff Directory.`
      );
    } catch (err: any) {
      setFormError(err?.message || 'Failed to add staff member.');
    } finally {
      setIsAddingStaff(false);
    }
  };

  const handleDeleteStaff = async (member: StaffMember) => {
    await StaffAttendanceService.deleteStaffMember(member.id);
    showToast(`Removed ${member.name} (${member.employeeId}) from Staff Directory.`);
  };

  const handleConnectDevice = async () => {
    setErrorMessage(null);
    setScannerPhase('connecting');
    setStatusMessage('Waiting for WebUSB device selection...');
    try {
      const nextReader = new FingerprintReader({
        onDisconnect: (reason) => {
          setReader(null);
          setScannerPhase('idle');
          setStatusMessage('Place finger on scanner');
          setErrorMessage(reason || CONNECT_FIRST_WARNING);
        },
      });
      await nextReader.connect();
      setReader(nextReader);
      setScannerPhase('idle');
      setStatusMessage('Place finger on scanner');
      showToast(`Connected to ${nextReader.deviceName} via WebUSB.`);
    } catch (err: any) {
      setReader(null);
      setScannerPhase('error');
      setErrorMessage(
        err?.message || 'Failed to connect HID DigitalPersona 4500 via WebUSB.'
      );
      setStatusMessage('Place finger on scanner');
    }
  };

  const handleLockedScanClick = () => {
    setErrorMessage(CONNECT_FIRST_WARNING);
    setScannerPhase('error');
  };

  const handleEnrollStaffFingerprint = async () => {
    if (!reader || !reader.isConnected) {
      handleLockedScanClick();
      return;
    }
    if (!selectedStaff) {
      setErrorMessage('Please select a staff member before scanning.');
      setScannerPhase('error');
      return;
    }

    setErrorMessage(null);
    setAttendanceTone(null);
    setLastPunchResult(null);
    setScannerPhase('scanning');
    setStatusMessage('Scanning...');

    try {
      const blob = await reader.capture();
      const { dataUrl, base64 } = await blobToBase64(blob);

      const captured: StaffCapturePreview = {
        templateBase64: base64,
        previewDataUrl: dataUrl,
        templateFormat: 'WEBUSB-PNG-BASE64',
        qualityScore: 95,
        deviceName: reader.deviceName,
      };
      setCapturePreview(captured);

      const { member, warning } =
        await StaffAttendanceService.enrollStaffFingerprint({
          staffId: selectedStaff.id,
          fingerSlot,
          templateBase64: captured.templateBase64,
          templateFormat: captured.templateFormat,
          qualityScore: captured.qualityScore,
        });

      setScannerPhase('captured');
      setStatusMessage('Captured!');
      showToast(
        warning
          ? `Enrolled ${member.name} (${warning})`
          : `Enrolled ${fingerSlot} fingerprint for ${member.name} (${member.employeeId}).`
      );
    } catch (err: any) {
      setScannerPhase('error');
      setErrorMessage(
        err?.message || 'Staff biometric scan failed. Verify scanner connection.'
      );
      setStatusMessage('Place finger on scanner');
    }
  };

  const handleScanStaffAttendance = async () => {
    if (!reader || !reader.isConnected) {
      handleLockedScanClick();
      return;
    }
    if (staffList.length === 0) {
      setErrorMessage('Please add a staff member first.');
      setScannerPhase('error');
      return;
    }

    setErrorMessage(null);
    setAttendanceTone(null);
    setScannerPhase('scanning');
    setStatusMessage('Scanning...');

    try {
      const blob = await reader.capture();
      const { dataUrl, base64 } = await blobToBase64(blob);

      setCapturePreview({
        templateBase64: base64,
        previewDataUrl: dataUrl,
        templateFormat: 'WEBUSB-PNG-BASE64',
        qualityScore: 95,
        deviceName: reader.deviceName,
      });

      const res = await StaffAttendanceService.processStaffAttendancePunch({
        templateBase64: base64,
        fallbackStaffId: selectedStaff?.id,
        deviceId: reader.deviceName,
        inOutModeEnabled,
      });

      if (!res.success || !res.member || !res.record || !res.punchAction) {
        setScannerPhase('error');
        setErrorMessage(res.error || 'Could not process staff attendance punch.');
        setStatusMessage('Place finger on scanner');
        return;
      }

      setSelectedStaffId(res.member.id);
      setAttendanceTone(res.punchAction === 'IN' ? 'in_yellow' : 'out_green');
      setScannerPhase('captured');
      setStatusMessage('Captured!');

      const recordedTime =
        (res.punchAction === 'IN'
          ? res.record.inTime
          : res.punchAction === 'OUT'
          ? res.record.outTime || res.record.inTime
          : res.record.inTime) || '--:--';
      const totalHoursLabel = res.record.totalHours || 'On Duty';

      setLastPunchResult({
        staffName: res.member.name,
        employeeId: res.member.employeeId,
        action: res.punchAction,
        time: recordedTime,
        totalHours: totalHoursLabel,
      });

      showToast(
        res.punchAction === 'IN'
          ? `${res.member.name} scanned IN at ${recordedTime} (Yellow)`
          : res.punchAction === 'OUT'
          ? `${res.member.name} scanned OUT at ${recordedTime} — Total Hours: ${totalHoursLabel} (Green)`
          : `${res.member.name} marked Present at ${recordedTime} (Green)`
      );
    } catch (err: any) {
      setScannerPhase('error');
      setErrorMessage(
        err?.message || 'Staff attendance scan failed. Check USB connection.'
      );
      setStatusMessage('Place finger on scanner');
    }
  };

  const handleCopyBase64 = async () => {
    if (!capturePreview?.templateBase64) return;
    try {
      await navigator.clipboard.writeText(capturePreview.templateBase64);
      setCopiedBase64(true);
      window.setTimeout(() => setCopiedBase64(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const renderBiometricCircleAndLabel = (
    member: StaffMember,
    status: StaffPunchStatus
  ) => {
    const isYellow = status === 'IN';
    const isGreen = status === 'OUT' || status === 'Present';
    const todayRec = todayRecordByStaffId.get(member.id);

    return (
      <div className="flex items-center gap-2.5">
        <div
          className={`w-10 h-10 rounded-full border flex items-center justify-center shrink-0 transition-all duration-300 ${
            isGreen
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
              : isYellow
              ? 'bg-amber-500/15 border-amber-400/50 text-amber-400'
              : 'bg-red-500/10 border-red-500/35 text-red-500'
          }`}
          title={
            isGreen
              ? status === 'Present'
                ? 'Present (Green)'
                : 'Scanned OUT (Green)'
              : isYellow
              ? 'Scanned IN — Waiting for OUT (Yellow)'
              : 'Not scanned today (Red)'
          }
        >
          <Fingerprint
            className={`w-5 h-5 ${
              isGreen
                ? 'text-[#22c55e]'
                : isYellow
                ? 'text-[#f59e0b]'
                : 'text-[#ef4444]'
            }`}
          />
        </div>

        <div className="min-w-0">
          <div
            className={`text-[11px] font-bold ${
              isGreen
                ? 'text-emerald-600 dark:text-emerald-400'
                : isYellow
                ? 'text-amber-600 dark:text-amber-300'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {isGreen
              ? status === 'Present'
                ? 'Present'
                : 'Scanned OUT'
              : isYellow
              ? 'Scanned IN'
              : 'Not Scanned'}
          </div>
          <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
            {todayRec?.inTime
              ? `${todayRec.inTime}${
                  todayRec.outTime && todayRec.outTime !== '-'
                    ? ` → ${todayRec.outTime}`
                    : ''
                }`
              : member.biometricEnrolled
              ? `Enrolled (${member.fingerSlot || 'DP4500'})`
              : 'Template Pending'}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-xl border border-slate-700 flex items-center gap-2.5 text-xs font-semibold">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Action Header (Mirrors Student Management Directory) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Users className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
            <span>Staff Management Directory</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 font-medium">
            Registered teachers and academy staff, HID biometric verification, and IN/OUT attendance tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
          {/* Staff IN/OUT Mode Toggle */}
          <div className="inline-flex items-center gap-3 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-indigo-500" />
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-white leading-none">
                  Enable IN/OUT Mode
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {inOutModeEnabled
                    ? '1st Scan: Yellow (IN) · 2nd: Green (OUT)'
                    : 'Standard: Single Scan Present (Green)'}
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={inOutModeEnabled}
              onClick={handleToggleInOutMode}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                inOutModeEnabled ? 'bg-indigo-600' : 'bg-slate-400 dark:bg-slate-700'
              }`}
              title="Toggle Staff Double-Punch IN/OUT Mode"
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                  inOutModeEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Add New Staff Button */}
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              if (!employeeId) handleAutoEmployeeId();
              setIsAddModalOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs sm:text-sm shadow-md shadow-indigo-600/30 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Staff</span>
          </button>
        </div>
      </div>

      {/* Search & Filter Bar (Mirrors Student Directory) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <div className="relative flex-1">
            <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
              <Search className="w-4 h-4" />
            </div>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by staff name, Employee ID, serial no, role, department, or phone..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500 transition-colors shadow-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedRoleFilter}
              onChange={(e) => setSelectedRoleFilter(e.target.value)}
              className="px-3.5 py-2.5 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 cursor-pointer shadow-xs"
            >
              <option value="All">All Roles</option>
              {STAFF_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>

            <select
              value={selectedStatusFilter}
              onChange={(e) => setSelectedStatusFilter(e.target.value)}
              className="px-3.5 py-2.5 text-xs font-semibold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 cursor-pointer shadow-xs"
            >
              <option value="All">All Visual States</option>
              <option value="Red">Red — Not Scanned Today</option>
              <option value="Yellow">Yellow — Scanned IN</option>
              <option value="Green">Green — Scanned OUT / Present</option>
            </select>
          </div>
        </div>

        {/* Counter Strip & Icon Legend */}
        <div className="flex items-center justify-between flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-800">
          <span>
            Showing{' '}
            <strong className="text-slate-900 dark:text-white tabular-nums font-bold">
              {filteredStaff.length}
            </strong>{' '}
            of {staffList.length} registered staff members
          </span>
          <span className="text-slate-500 dark:text-slate-400 font-medium flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#ef4444]" />
              Red: Not scanned today
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#f59e0b]" />
              Yellow: Scanned IN (waiting for OUT)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-[#22c55e]" />
              Green: Scanned OUT / Present
            </span>
          </span>
        </div>
      </div>

      {/* Staff Directory Table (Exact Mirror of Student Directory) */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        {filteredStaff.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="w-12 h-12 text-slate-400 dark:text-slate-600 mx-auto mb-3" />
            <h4 className="text-base font-bold text-slate-800 dark:text-slate-300">
              {staffList.length === 0
                ? 'Staff directory is empty'
                : 'No matching staff found'}
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
              {staffList.length === 0
                ? 'Click "Add New Staff" to register teachers and administrative staff.'
                : 'Adjust your search query or filters.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs min-w-[860px]">
              <thead className="bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[10px] font-bold border-b border-slate-200 dark:border-slate-700/80">
                <tr>
                  <th className="py-3 px-4 whitespace-nowrap">Serial No</th>
                  <th className="py-3 px-4 whitespace-nowrap">Employee ID</th>
                  <th className="py-3 px-4">Staff Name</th>
                  <th className="py-3 px-4">Biometric Status</th>
                  <th className="py-3 px-4">Role / Department</th>
                  <th className="py-3 px-4">Phone</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
                {filteredStaff.map((member, idx) => {
                  const status = getStaffTodayStatus(member);
                  const isSelected = member.id === selectedStaffId;
                  const initials =
                    member.name
                      .split(' ')
                      .filter(Boolean)
                      .map((n) => n[0])
                      .slice(0, 2)
                      .join('') || 'ST';
                  const serialLabel =
                    member.serialNo || `STF-${String(idx + 1).padStart(3, '0')}`;

                  return (
                    <tr
                      key={member.id}
                      onClick={() => setSelectedStaffId(member.id)}
                      className={`transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-50/70 dark:bg-cyan-950/20'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      {/* Serial No */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-300 dark:border-slate-700 text-emerald-600 dark:text-emerald-300 font-mono text-xs font-bold tabular-nums">
                          {serialLabel}
                        </span>
                      </td>

                      {/* Employee ID */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center px-3 py-1 rounded-full bg-gradient-to-r from-blue-950/90 via-slate-900 to-slate-900 border border-cyan-500/30 text-cyan-300 font-mono text-xs font-semibold tracking-wider tabular-nums whitespace-nowrap">
                          {member.employeeId}
                        </span>
                      </td>

                      {/* Staff Name + Circular Initials Avatar */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-indigo-600 to-purple-600 text-white font-bold text-xs flex items-center justify-center shrink-0 shadow-xs ring-1 ring-white/10 uppercase">
                            {initials}
                          </div>
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 dark:text-white">
                              {member.name}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                              {isSelected ? 'Selected for HID Scanner' : 'Click to select'}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Biometric Status (Red / Yellow / Green Fingerprint Icon) */}
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {renderBiometricCircleAndLabel(member, status)}
                      </td>

                      {/* Role / Department */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {member.role}
                        </div>
                        <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-medium">
                          {member.department || 'Academy Faculty'}
                        </div>
                      </td>

                      {/* Phone */}
                      <td className="py-3.5 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {member.phone}
                      </td>

                      {/* Actions */}
                      <td
                        className="py-3.5 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedStaffId(member.id)}
                            className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                              isSelected
                                ? 'bg-indigo-600 text-white border-indigo-500'
                                : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {isSelected ? 'Selected' : 'Enroll / Scan'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStaff(member)}
                            title={`Remove ${member.name}`}
                            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-500 dark:text-slate-400 hover:text-rose-500 border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Staff HID DigitalPersona 4500 Biometric Enrollment & Attendance Scanner */}
      <section className="bg-slate-900 rounded-2xl border border-slate-800 shadow-sm overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between flex-wrap gap-3 bg-gradient-to-r from-slate-900 via-slate-900 to-cyan-950/25">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-cyan-500/15 border border-cyan-500/25 text-cyan-400">
              <Fingerprint className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-bold text-base text-white">
                  Staff Biometric Enrollment &amp; Attendance — HID DigitalPersona 4500
                </h2>
                <span className="text-xs text-cyan-400 font-semibold">
                  WebUSB Optical Reader
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {inOutModeEnabled
                  ? 'IN/OUT Mode ON: 1st Scan marks IN (Yellow) · 2nd Scan same day marks OUT (Green)'
                  : 'Standard Mode ON: Single scan marks staff Present (Green) immediately'}
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
              isConnected
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                : 'bg-red-500/15 text-red-400 border-red-500/30'
            }`}
          >
            <Usb className="w-3.5 h-3.5" />
            <span>{isConnected ? 'WebUSB Connected' : 'Scanner Disconnected'}</span>
          </span>
        </div>

        <div className="p-6 space-y-5">
          {!isConnected && (
            <div className="flex items-start gap-3 p-4 rounded-xl border border-amber-700/50 bg-amber-950/25 text-xs">
              <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-bold text-amber-200">{CONNECT_FIRST_WARNING}</p>
                <p className="text-amber-300/80">
                  Click <strong>Connect Device</strong> to select your HID DigitalPersona 4500 reader over WebUSB before enrolling or scanning staff attendance.
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div
              className={`lg:col-span-7 rounded-2xl p-5 space-y-4 border transition-all ${
                isConnected
                  ? 'bg-gradient-to-br from-slate-900/95 via-slate-900 to-cyan-950/20 border-cyan-500/50 shadow-[0_0_24px_rgba(34,211,238,0.12)]'
                  : 'bg-slate-950/50 border-slate-800'
              }`}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="staff-enroll-select"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5"
                  >
                    Select Staff Member
                  </label>
                  <select
                    id="staff-enroll-select"
                    value={selectedStaffId}
                    onChange={(e) => {
                      setSelectedStaffId(e.target.value);
                      setErrorMessage(null);
                    }}
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-slate-950 border border-slate-800 text-white focus:outline-hidden focus:ring-2 focus:ring-cyan-500/40"
                  >
                    {staffList.length === 0 ? (
                      <option value="">No staff members available</option>
                    ) : (
                      staffList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {s.employeeId} ({s.role})
                          {s.biometricEnrolled ? ' ✓' : ''}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="staff-finger-slot"
                    className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-1.5"
                  >
                    Finger Slot
                  </label>
                  <select
                    id="staff-finger-slot"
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
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleConnectDevice}
                  disabled={isBusy}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition cursor-pointer disabled:opacity-50 ${
                    isConnected
                      ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/40'
                      : 'bg-cyan-600 hover:bg-cyan-500 text-white border-cyan-500/60'
                  }`}
                >
                  {scannerPhase === 'connecting' ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Usb className="w-4 h-4" />
                  )}
                  <span>
                    {scannerPhase === 'connecting'
                      ? 'Connecting...'
                      : isConnected
                      ? 'Device Connected'
                      : 'Connect Device'}
                  </span>
                </button>

                <div className="relative inline-flex">
                  <button
                    type="button"
                    onClick={handleEnrollStaffFingerprint}
                    disabled={!isConnected || isBusy || !selectedStaff}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold border transition ${
                      isConnected
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white border-blue-400/50 shadow-lg shadow-blue-600/25 cursor-pointer disabled:opacity-50'
                        : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60 cursor-not-allowed'
                    }`}
                  >
                    {scannerPhase === 'scanning' ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : !isConnected ? (
                      <Lock className="w-4 h-4" />
                    ) : (
                      <Scan className="w-4 h-4" />
                    )}
                    <span>Enroll Staff Fingerprint</span>
                  </button>
                  {!isConnected && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={handleLockedScanClick}
                      className="absolute inset-0 z-10 cursor-not-allowed rounded-xl"
                      title={CONNECT_FIRST_WARNING}
                    />
                  )}
                </div>

                <div className="relative inline-flex">
                  <button
                    type="button"
                    onClick={handleScanStaffAttendance}
                    disabled={!isConnected || isBusy || staffList.length === 0}
                    className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold border transition ${
                      isConnected
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500/50 cursor-pointer disabled:opacity-50'
                        : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60 cursor-not-allowed'
                    }`}
                  >
                    {scannerPhase === 'scanning' ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : !isConnected ? (
                      <Lock className="w-4 h-4" />
                    ) : (
                      <Clock className="w-4 h-4" />
                    )}
                    <span>
                      {inOutModeEnabled
                        ? 'Scan Staff Attendance (IN / OUT)'
                        : 'Scan Staff Attendance (Present)'}
                    </span>
                  </button>
                  {!isConnected && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={handleLockedScanClick}
                      className="absolute inset-0 z-10 cursor-not-allowed rounded-xl"
                      title={CONNECT_FIRST_WARNING}
                    />
                  )}
                </div>
              </div>

              <div
                className={`p-3.5 rounded-xl border text-xs flex items-center gap-2.5 ${
                  errorMessage
                    ? 'bg-red-500/10 border-red-500/30 text-red-300'
                    : scannerPhase === 'scanning'
                    ? 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                    : scannerPhase === 'captured'
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                    : 'bg-slate-900/80 border-slate-800 text-slate-300'
                }`}
              >
                {errorMessage ? (
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                ) : scannerPhase === 'scanning' ? (
                  <RefreshCw className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
                ) : scannerPhase === 'captured' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <Fingerprint className="w-4 h-4 text-red-400 shrink-0" />
                )}
                <span className="font-bold">
                  {errorMessage || statusMessage}
                </span>
              </div>

              {lastPunchResult && (
                <div
                  className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 flex-wrap ${
                    lastPunchResult.action === 'IN'
                      ? 'bg-amber-500/15 border-amber-400/45 text-amber-200'
                      : 'bg-emerald-500/15 border-emerald-500/45 text-emerald-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Fingerprint
                      className={`w-5 h-5 ${
                        lastPunchResult.action === 'IN'
                          ? 'text-[#f59e0b]'
                          : 'text-[#22c55e]'
                      }`}
                    />
                    <div>
                      <div className="font-bold">
                        {lastPunchResult.staffName} ({lastPunchResult.employeeId}) —
                        Marked {lastPunchResult.action}
                      </div>
                      <div className="text-[11px] font-mono opacity-90 tabular-nums">
                        Time: {lastPunchResult.time} · Total Hours:{' '}
                        {lastPunchResult.totalHours}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold ${
                      lastPunchResult.action === 'IN'
                        ? 'bg-amber-400/20 text-amber-300'
                        : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {lastPunchResult.action === 'IN'
                      ? 'IN (Yellow)'
                      : lastPunchResult.action === 'OUT'
                      ? 'OUT (Green)'
                      : 'Present (Green)'}
                  </span>
                </div>
              )}
            </div>

            {/* Right Panel: Redesigned Red-Yellow-Green Optical Live Capture Preview */}
            <div className="lg:col-span-5">
              <div className="h-full rounded-2xl border border-slate-800 bg-slate-950 p-4 flex flex-col justify-between gap-3.5">
                <FingerprintLivePreview
                  state={previewState}
                  capturedImageUrl={capturePreview?.previewDataUrl}
                  statusLabel={previewLabel}
                  deviceBadge={isConnected ? 'DP4500 · WebUSB' : 'DP4500 · Locked'}
                  attendanceStateTone={attendanceTone}
                />

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                    <span>Staff Base64 Template</span>
                    <span className="font-mono text-cyan-400">
                      {capturePreview
                        ? capturePreview.templateFormat
                        : 'WEBUSB-PNG-BASE64'}
                    </span>
                  </div>
                  <div className="flex items-stretch gap-2">
                    <div className="flex-1 min-w-0 p-2.5 rounded-lg bg-slate-900 border border-slate-800 font-mono text-[10px] text-slate-300 break-all max-h-16 overflow-y-auto">
                      {capturePreview
                        ? `${capturePreview.templateBase64.slice(0, 100)}${
                            capturePreview.templateBase64.length > 100
                              ? '...'
                              : ''
                          }`
                        : 'No staff fingerprint template captured yet.'}
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyBase64}
                      disabled={!capturePreview?.templateBase64}
                      className="px-3 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-[11px] font-bold inline-flex flex-col items-center justify-center gap-1 shrink-0 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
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

      {/* Attendance Log Table (/staff_attendance) */}
      <section className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between gap-3 flex-wrap pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Attendance Log
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Firebase /staff_attendance records showing IN Time, OUT Time, and Total Hours
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter by staff name or ID..."
                className="pl-8 pr-3 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/40"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              <input
                type="date"
                value={dateFilter}
                disabled={showAllDates}
                onChange={(e) => setDateFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-white disabled:opacity-40"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowAllDates((prev) => !prev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                showAllDates
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {showAllDates ? 'Showing All Dates' : 'All Dates'}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                <th className="py-2.5 px-3">Staff Name</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">IN Time</th>
                <th className="py-2.5 px-3">OUT Time</th>
                <th className="py-2.5 px-3">Total Hours</th>
                <th className="py-2.5 px-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filteredAttendanceLogs.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-10 text-center text-slate-500 dark:text-slate-400 text-xs"
                  >
                    No staff attendance records logged for this filter yet.
                  </td>
                </tr>
              ) : (
                filteredAttendanceLogs.map((rec) => (
                  <tr
                    key={rec.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-3 px-3">
                      <div className="font-bold text-slate-900 dark:text-white">
                        {rec.staffName}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {rec.employeeId} · {rec.role}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {rec.date}
                    </td>
                    <td className="py-3 px-3 font-mono text-amber-600 dark:text-amber-300 font-bold tabular-nums whitespace-nowrap">
                      {rec.inTime || '--:--'}
                    </td>
                    <td className="py-3 px-3 font-mono text-emerald-600 dark:text-emerald-300 font-bold tabular-nums whitespace-nowrap">
                      {rec.outTime || '--:--'}
                    </td>
                    <td className="py-3 px-3 font-mono font-extrabold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">
                      {rec.totalHours || '--'}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                          rec.status === 'IN'
                            ? 'bg-amber-500/15 text-amber-500 dark:text-amber-300 border-amber-400/40'
                            : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35'
                        }`}
                      >
                        <Fingerprint
                          className={`w-3.5 h-3.5 ${
                            rec.status === 'IN'
                              ? 'text-[#f59e0b]'
                              : 'text-[#22c55e]'
                          }`}
                        />
                        <span>{rec.status}</span>
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Add New Staff Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-400 border border-indigo-500/25">
                  <Plus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Add New Staff Member</h3>
                  <p className="text-xs text-slate-400">
                    Saves directly to Firebase /staff collection
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddStaff} className="p-6 space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs font-semibold">
                  {formError}
                </div>
              )}

              <div>
                <label
                  htmlFor="modal-staff-name"
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                >
                  Staff Name <span className="text-rose-400">*</span>
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="modal-staff-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Kim Min-Jun / Ayesha Khan"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="modal-staff-empid"
                    className="block text-[11px] font-bold uppercase tracking-wider text-slate-400"
                  >
                    Employee ID <span className="text-rose-400">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleAutoEmployeeId}
                    className="text-[11px] font-bold text-cyan-400 hover:text-cyan-300 cursor-pointer"
                  >
                    Auto-Generate ID
                  </button>
                </div>
                <div className="relative">
                  <Hash className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="modal-staff-empid"
                    type="text"
                    required
                    value={employeeId}
                    onChange={(e) => setEmployeeId(e.target.value)}
                    placeholder="e.g. EMP-001"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono text-white placeholder:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="modal-staff-role"
                    className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Role <span className="text-rose-400">*</span>
                  </label>
                  <div className="relative">
                    <Briefcase className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <select
                      id="modal-staff-role"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500/40"
                    >
                      {STAFF_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="modal-staff-dept"
                    className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Department
                  </label>
                  <input
                    id="modal-staff-dept"
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    placeholder="e.g. Korean Language Faculty"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="modal-staff-phone"
                  className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                >
                  Phone <span className="text-rose-400">*</span>
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="modal-staff-phone"
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g. +92 300 1234567"
                    className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white placeholder:text-slate-600 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/40"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAddingStaff}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {isAddingStaff ? (
                    <RefreshCw className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                  <span>{isAddingStaff ? 'Saving...' : 'Save Staff Member'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default StaffDirectoryPage;
