import React, { useEffect, useState } from 'react';
import {
  Fingerprint,
  X,
  Usb,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Save,
  Scan,
  ShieldCheck,
  Lock,
} from 'lucide-react';
import { Student } from '../../types';
import { StorageService, getStudentSerialDisplay } from '../../services/storageService';
import { FingerprintReader, blobToBase64 } from '../../services/fingerprintWebUsb';
import {
  DigitalPersonaSDK,
  FingerSlot,
  FingerprintCaptureResult,
} from '../../services/digitalPersonaSdk';

interface DigitalPersonaEnrollModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: Student | null;
  enrolledBy?: string;
  onEnrolled: (updatedStudent: Student) => void;
}

type CaptureStage = 'place_finger' | 'scanning' | 'captured' | 'error';

const FINGER_SLOTS: FingerSlot[] = [
  'Right Index',
  'Right Thumb',
  'Left Index',
  'Left Thumb',
];

const CONNECT_FIRST_WARNING = 'Please connect the HID DigitalPersona 4500 scanner first.';

export const DigitalPersonaEnrollModal: React.FC<DigitalPersonaEnrollModalProps> = ({
  isOpen,
  onClose,
  student,
  enrolledBy = 'Admin',
  onEnrolled,
}) => {
  const [reader, setReader] = useState<FingerprintReader | null>(() =>
    DigitalPersonaSDK.getSharedReader()
  );
  const [isConnecting, setIsConnecting] = useState<boolean>(false);
  const [fingerSlot, setFingerSlot] = useState<FingerSlot>('Right Index');
  const [captureStage, setCaptureStage] = useState<CaptureStage>('place_finger');
  const [captureResult, setCaptureResult] = useState<FingerprintCaptureResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen || !student) return;

    setCaptureStage('place_finger');
    setCaptureResult(null);
    setErrorMessage(null);
    setIsSaving(false);
    setFingerSlot((student.digitalPersonaFingerSlot as FingerSlot) || 'Right Index');
    const shared = DigitalPersonaSDK.getSharedReader();
    setReader(shared?.isConnected ? shared : null);
  }, [isOpen, student]);

  if (!isOpen || !student) return null;

  const isConnected = Boolean(reader && reader.isConnected);

  const handleConnectScanner = async () => {
    setErrorMessage(null);
    setIsConnecting(true);
    try {
      const nextReader = new FingerprintReader({
        onDisconnect: (reason) => {
          setReader(null);
          setErrorMessage(reason || CONNECT_FIRST_WARNING);
        },
      });
      await nextReader.connect();
      setReader(nextReader);
    } catch (err: any) {
      setReader(null);
      setErrorMessage(err?.message || 'Unable to connect HID DigitalPersona 4500 via WebUSB.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleLockedClick = () => {
    setCaptureStage('error');
    setErrorMessage(CONNECT_FIRST_WARNING);
  };

  const handleCaptureFingerprint = async () => {
    if (!reader || !reader.isConnected) {
      handleLockedClick();
      return;
    }

    setErrorMessage(null);
    setCaptureResult(null);
    setCaptureStage('scanning');

    try {
      const fingerprintBlob = await reader.capture();
      const { dataUrl, base64 } = await blobToBase64(fingerprintBlob);
      setCaptureResult({
        templateBase64: base64,
        previewDataUrl: dataUrl,
        templateFormat: 'WEBUSB-PNG-BASE64',
        qualityScore: 95,
        capturedAt: new Date().toISOString(),
        source: 'WEBUSB',
        deviceName: reader.deviceName,
      });
      setCaptureStage('captured');
    } catch (err: any) {
      setCaptureStage('error');
      setErrorMessage(
        err?.message || 'Failed to capture fingerprint from HID DigitalPersona 4500.'
      );
    }
  };

  const handleSaveAndRegister = async () => {
    if (!captureResult?.templateBase64) return;
    setErrorMessage(null);
    setIsSaving(true);

    try {
      await StorageService.enrollDigitalPersonaFingerprint({
        studentId: student.id,
        fingerSlot,
        templateBase64: captureResult.templateBase64,
        templateFormat: captureResult.templateFormat,
        qualityScore: captureResult.qualityScore,
        captureSource: 'WEBUSB',
        deviceModel: captureResult.deviceName,
        enrolledBy,
      });

      const refreshed = StorageService.getStudentById(student.id) || {
        ...student,
        status: student.status === 'Pending Verification' ? 'Active' : student.status,
        biometricEnrolled: true,
        digitalPersonaEnrolled: true,
        digitalPersonaFingerSlot: fingerSlot,
        fingerprintTemplateBase64: captureResult.templateBase64,
        deviceSyncStatus: 'Enrolled',
      };

      onEnrolled(refreshed);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to save fingerprint template to Firestore.');
    } finally {
      setIsSaving(false);
    }
  };

  const statusText =
    captureStage === 'scanning'
      ? 'Capturing...'
      : captureStage === 'captured'
      ? 'Captured Successfully'
      : captureStage === 'error'
      ? errorMessage || 'Capture Error'
      : 'Place finger on the scanner';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg bg-slate-900 rounded-2xl shadow-2xl border border-slate-800 overflow-hidden text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-purple-500/15 text-purple-400 border border-purple-500/30 shrink-0">
              <Fingerprint className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white truncate">
                Enroll Fingerprint for {student.fullName}
              </h3>
              <p className="text-xs font-mono text-slate-400 truncate">
                Roll: <span className="text-cyan-400 font-semibold">{student.rollNumber}</span> · Serial:{' '}
                <span className="text-emerald-400 font-semibold">{getStudentSerialDisplay(student)}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            aria-label="Close enrollment modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5">
          {/* Connect HID Scanner Status Indicator */}
          <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isConnected ? 'bg-emerald-500' : 'bg-red-500'
                }`}
              />
              <div>
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <span>HID DigitalPersona 4500</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      isConnected
                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                        : 'bg-red-500/15 text-red-400 border-red-500/30'
                    }`}
                  >
                    {isConnecting
                      ? 'Connecting...'
                      : isConnected
                      ? 'Connected (WebUSB)'
                      : 'Disconnected'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {isConnected
                    ? reader?.deviceName
                    : CONNECT_FIRST_WARNING}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleConnectScanner}
              disabled={isConnecting || captureStage === 'scanning' || isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-white border border-cyan-500/60 transition-colors cursor-pointer disabled:opacity-50"
            >
              {isConnecting ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Usb className="w-3.5 h-3.5" />
              )}
              <span>{isConnected ? 'Reconnect' : 'Connect Device'}</span>
            </button>
          </div>

          {/* Finger Slot Selector */}
          <div className="flex items-center justify-between gap-3">
            <label
              htmlFor="dp-modal-finger-slot"
              className="text-xs font-bold uppercase tracking-wider text-slate-400"
            >
              Finger Slot
            </label>
            <select
              id="dp-modal-finger-slot"
              value={fingerSlot}
              onChange={(e) => setFingerSlot(e.target.value as FingerSlot)}
              disabled={captureStage === 'scanning' || isSaving}
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold text-white focus:outline-hidden focus:ring-2 focus:ring-purple-500/50"
            >
              {FINGER_SLOTS.map((slot) => (
                <option key={slot} value={slot}>
                  {slot}
                </option>
              ))}
            </select>
          </div>

          {/* Scanner Visual & Status Area */}
          <div
            className={`rounded-2xl border-2 p-5 flex flex-col items-center justify-center text-center gap-3 transition-all ${
              captureStage === 'captured'
                ? 'bg-emerald-950/20 border-emerald-500'
                : captureStage === 'scanning'
                ? 'bg-amber-950/20 border-amber-400'
                : 'bg-slate-950 border-red-500/70'
            }`}
          >
            {captureResult?.previewDataUrl ? (
              <img
                src={captureResult.previewDataUrl}
                alt="Captured Fingerprint Preview"
                className="h-32 w-auto object-contain rounded-xl border border-emerald-500/60 bg-black"
              />
            ) : (
              <div
                className={`w-20 h-20 rounded-full border flex items-center justify-center ${
                  captureStage === 'scanning'
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-400'
                    : 'bg-red-500/15 border-red-500/40 text-red-500'
                }`}
              >
                <Fingerprint className="w-10 h-10" />
              </div>
            )}

            <div className="space-y-1">
              <div
                className={`text-sm font-bold flex items-center justify-center gap-1.5 ${
                  captureStage === 'captured'
                    ? 'text-emerald-400'
                    : captureStage === 'scanning'
                    ? 'text-amber-300'
                    : 'text-red-400'
                }`}
              >
                {captureStage === 'captured' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                {captureStage === 'scanning' && <RefreshCw className="w-4 h-4 animate-spin text-amber-400" />}
                {captureStage === 'error' && <AlertCircle className="w-4 h-4 text-red-400" />}
                {captureStage === 'place_finger' && <ShieldCheck className="w-4 h-4 text-red-400" />}
                <span>{statusText}</span>
              </div>

              {captureResult && (
                <div className="text-[11px] font-mono text-slate-400 max-w-sm truncate">
                  Base64 Template ({captureResult.qualityScore}% quality): {captureResult.templateBase64.slice(0, 42)}...
                </div>
              )}
            </div>
          </div>

          {errorMessage && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Hardware-Locked Scan Button + Save & Register Button */}
          <div className="space-y-3 pt-1">
            <div className="relative w-full">
              <button
                type="button"
                onClick={handleCaptureFingerprint}
                disabled={!isConnected || captureStage === 'scanning' || isSaving}
                className={`w-full inline-flex items-center justify-center gap-2.5 px-5 py-3.5 rounded-xl text-sm font-bold border transition-all ${
                  isConnected
                    ? 'text-white bg-gradient-to-r from-blue-600 via-indigo-600 to-violet-600 hover:from-blue-500 hover:via-indigo-500 hover:to-violet-500 border-blue-400/30 shadow-lg cursor-pointer disabled:opacity-60'
                    : 'bg-slate-800 text-slate-500 border-slate-700 opacity-60 cursor-not-allowed'
                }`}
              >
                {captureStage === 'scanning' ? (
                  <>
                    <RefreshCw className="w-5 h-5 animate-spin" />
                    <span>Capturing...</span>
                  </>
                ) : !isConnected ? (
                  <>
                    <Lock className="w-5 h-5" />
                    <span>Scan Fingerprint (Locked)</span>
                  </>
                ) : (
                  <>
                    <Scan className="w-5 h-5" />
                    <span>{captureResult ? 'Re-Scan Fingerprint' : 'Scan Fingerprint'}</span>
                  </>
                )}
              </button>
              {!isConnected && (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={CONNECT_FIRST_WARNING}
                  onClick={handleLockedClick}
                  className="absolute inset-0 z-10 cursor-not-allowed rounded-xl"
                  title={CONNECT_FIRST_WARNING}
                />
              )}
            </div>

            {captureStage === 'captured' && captureResult && (
              <button
                type="button"
                onClick={handleSaveAndRegister}
                disabled={isSaving}
                className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-500 shadow-lg shadow-emerald-600/25 border border-emerald-400/30 transition-all cursor-pointer disabled:opacity-60"
              >
                {isSaving ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Saving to Firestore...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Save &amp; Register</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default DigitalPersonaEnrollModal;
