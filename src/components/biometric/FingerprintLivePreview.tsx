import React, { useId } from 'react';
import {
  CheckCircle2,
  Fingerprint,
  RefreshCw,
} from 'lucide-react';

export type FingerprintVisualState = 'idle' | 'scanning' | 'success';

export interface FingerprintLivePreviewProps {
  /**
   * State 1 ('idle'): Full Red->Yellow->Green optical gradient (dimmed waiting opacity)
   * State 2 ('scanning'): Top-to-bottom glowing laser line + Yellow color focus
   * State 3 ('success'): Brightly pulsing Solid Green
   */
  state: FingerprintVisualState;
  /** Optional captured Base64 data URL thumbnail shown cleanly beside the captured preview */
  capturedImageUrl?: string | null;
  /** Optional override headline text below scanner */
  statusLabel?: string;
  /** Right-hand platen badge */
  deviceBadge?: string;
  /** Optional tone override ONLY when displaying staff IN (yellow) vs OUT (green) confirmation */
  attendanceStateTone?: 'in_yellow' | 'out_green' | null;
}

/**
 * High-detail realistic optical biometric fingerprint SVG with continuous
 * concentric whorl, core loop, bifurcation, and outer arch ridges.
 * Renders continuous Red (top/outer) -> Yellow/Orange (middle) -> Green (bottom/inner)
 * gradient in Idle, shifts to Yellow focus while Scanning, and pulses Solid Green on Capture.
 */
export const OpticalGradientFingerprintSvg: React.FC<{
  state: FingerprintVisualState;
  attendanceStateTone?: 'in_yellow' | 'out_green' | null;
  className?: string;
}> = ({ state, attendanceStateTone = null, className = 'w-44 h-52' }) => {
  const uid = useId().replace(/:/g, '');
  const rygOuterId = `fp-ryg-outer-${uid}`;
  const rygInnerId = `fp-ryg-inner-${uid}`;
  const yellowId = `fp-yellow-${uid}`;
  const greenId = `fp-green-${uid}`;

  const isSuccessYellow = state === 'success' && attendanceStateTone === 'in_yellow';
  const outerStroke =
    state === 'success'
      ? isSuccessYellow
        ? `url(#${yellowId})`
        : `url(#${greenId})`
      : state === 'scanning'
      ? `url(#${yellowId})`
      : `url(#${rygOuterId})`;

  const innerStroke =
    state === 'success'
      ? isSuccessYellow
        ? `url(#${yellowId})`
        : `url(#${greenId})`
      : state === 'scanning'
      ? `url(#${yellowId})`
      : `url(#${rygInnerId})`;

  const glowStyle: React.CSSProperties | undefined =
    state === 'success'
      ? isSuccessYellow
        ? { filter: 'drop-shadow(0 0 14px rgba(245, 158, 11, 0.72))' }
        : undefined
      : state === 'scanning'
      ? { filter: 'drop-shadow(0 0 12px rgba(250, 204, 21, 0.65))' }
      : { filter: 'drop-shadow(0 0 10px rgba(239, 68, 68, 0.25)) drop-shadow(0 0 8px rgba(34, 197, 94, 0.22))' };

  return (
    <svg
      viewBox="0 0 200 240"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      style={glowStyle}
      className={`${className} transition-all duration-300 ${
        state === 'idle'
          ? 'opacity-75'
          : state === 'scanning'
          ? 'opacity-95'
          : isSuccessYellow
          ? 'opacity-100'
          : 'opacity-100 animate-fingerprint-success-pulse'
      }`}
      aria-hidden="true"
    >
      <defs>
        {/* Outer / Top-to-Bottom Continuous Red -> Orange -> Yellow -> Green Gradient */}
        <linearGradient id={rygOuterId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ef4444" />
          <stop offset="28%" stopColor="#f97316" />
          <stop offset="52%" stopColor="#facc15" />
          <stop offset="76%" stopColor="#84cc16" />
          <stop offset="100%" stopColor="#22c55e" />
        </linearGradient>

        {/* Inner Core Accent Gradient (Yellow-Orange blending into bright Green core) */}
        <radialGradient id={rygInnerId} cx="50%" cy="56%" r="55%">
          <stop offset="0%" stopColor="#22c55e" />
          <stop offset="45%" stopColor="#84cc16" />
          <stop offset="75%" stopColor="#facc15" />
          <stop offset="100%" stopColor="#ef4444" />
        </radialGradient>

        {/* Scanning Focus Gradient (Yellow / Amber Optical Glow) */}
        <linearGradient id={yellowId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="50%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#fbbf24" />
        </linearGradient>

        {/* Success Captured Solid Green Gradient */}
        <linearGradient id={greenId} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#22c55e" />
          <stop offset="50%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#22c55e" />
        </linearGradient>
      </defs>

      {/* Outer Arch & Upper Crown Ridges (Red -> Orange zone) */}
      <g
        stroke={outerStroke}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M56 26C70 16 85 12 100 12C115 12 130 16 144 26" />
        <path d="M40 42C56 26 77 20 100 20C123 20 144 26 160 42" />
        <path d="M29 61C42 38 69 28 100 28C131 28 158 38 171 61" />
        <path d="M21 84C28 53 60 36 100 36C125 36 147 43 163 58" />
        <path d="M172 72C178 84 181 98 180 114" />

        {/* Left & Right Flanking Ridges with Realistic Ridge Breaks */}
        <path d="M18 112C18 96 20 82 26 70" />
        <path d="M18 128C19 148 25 168 35 186" />
        <path d="M181 128C179 152 172 174 160 192" />

        {/* Second & Third Concentric Ridge Rings */}
        <path d="M27 108C27 65 58 45 100 45C142 45 172 67 172 114C172 140 166 165 153 188" />
        <path d="M28 124C29 148 35 170 46 190" />
        <path d="M36 112C36 74 63 54 100 54C137 54 163 75 163 116C163 142 156 167 144 190" />
        <path d="M37 128C39 152 46 174 58 194" />

        {/* Middle Transitional Ridges (Yellow/Orange zone) */}
        <path d="M45 116C45 82 68 63 100 63C132 63 154 83 154 118C154 146 147 171 134 195" />
        <path d="M47 132C50 156 58 178 70 198" />
        <path d="M54 120C54 90 73 72 100 72C127 72 145 91 145 121C145 148 138 174 125 198" />
        <path d="M56 138C60 162 69 183 82 203" />

        {/* Outer Base Ridges (Green lower arch) */}
        <path d="M44 202C60 215 80 222 100 222C119 222 138 215 154 202" />
        <path d="M58 210C73 219 87 224 102 224" />
        <path d="M68 202C79 208 90 212 102 212C115 212 126 207 137 200" />
      </g>

      {/* Inner Core Whorl, Bifurcations & Loop Ridges (Green Core Focus) */}
      <g
        stroke={innerStroke}
        strokeWidth="3.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M63 122C63 97 78 81 100 81C122 81 136 97 136 123C136 148 129 172 117 195" />
        <path d="M66 140C70 163 79 184 92 203" />
        <path d="M72 124C72 104 84 90 100 90C116 90 127 104 127 125C127 148 121 171 109 193" />
        <path d="M75 143C80 163 88 182 100 201" />
        <path d="M81 126C81 111 89 99 100 99C111 99 118 110 118 126C118 147 112 168 101 189" />
        <path d="M84 146C88 162 93 176 99 190" />

        {/* Central Optical Core Loop + Minutiae Spur */}
        <path d="M90 127C90 117 94 108 100 108C106 108 109 116 109 128C109 145 103 162 94 178" />
        <path d="M98 118C99 126 99 136 95 149C92 158 88 167 84 175" />
        <path d="M100 156C101 168 98 179 92 189" />
      </g>
    </svg>
  );
};

export const FingerprintLivePreview: React.FC<FingerprintLivePreviewProps> = ({
  state,
  capturedImageUrl,
  statusLabel,
  deviceBadge = 'DP4500 · WebUSB',
  attendanceStateTone = null,
}) => {
  const effectiveTone: 'red' | 'yellow' | 'green' =
    state === 'scanning'
      ? 'yellow'
      : state === 'success'
      ? attendanceStateTone === 'in_yellow'
        ? 'yellow'
        : 'green'
      : 'red';

  const headline =
    statusLabel ||
    (state === 'success'
      ? 'Captured!'
      : state === 'scanning'
      ? 'Scanning...'
      : 'Place finger on scanner');

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Live Capture Preview
        </span>
        <span className="text-[11px] font-mono text-slate-400">
          {deviceBadge}
        </span>
      </div>

      {/* Optical Scanner Dark Platen Frame with Red Border Corners */}
      <div
        className={`relative flex items-center justify-center gap-4 min-h-[252px] rounded-2xl bg-[#050814] border transition-colors duration-300 overflow-hidden p-5 ${
          effectiveTone === 'green'
            ? 'border-emerald-500/45 shadow-[inset_0_0_32px_rgba(34,197,94,0.12)]'
            : effectiveTone === 'yellow'
            ? 'border-amber-400/50 shadow-[inset_0_0_32px_rgba(245,158,11,0.14)]'
            : 'border-red-500/35 shadow-[inset_0_0_28px_rgba(239,68,68,0.10)]'
        }`}
      >
        {/* Subtle Optical Sensor Grid Overlay */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07] bg-[linear-gradient(to_right,#94a3b8_1px,transparent_1px),linear-gradient(to_bottom,#94a3b8_1px,transparent_1px)] bg-[size:18px_18px]"
        />

        {/* Crisp Red Border Corners (Scanner Reticle Frame) */}
        <span aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 w-5 h-5 border-t-2 border-l-2 border-red-500 rounded-tl-md" />
        <span aria-hidden="true" className="pointer-events-none absolute top-2.5 right-2.5 w-5 h-5 border-t-2 border-r-2 border-red-500 rounded-tr-md" />
        <span aria-hidden="true" className="pointer-events-none absolute bottom-2.5 left-2.5 w-5 h-5 border-b-2 border-l-2 border-red-500 rounded-bl-md" />
        <span aria-hidden="true" className="pointer-events-none absolute bottom-2.5 right-2.5 w-5 h-5 border-b-2 border-r-2 border-red-500 rounded-br-md" />

        {/* Dynamic Multi-Color Optical Fingerprint SVG */}
        <div className="relative z-10 flex flex-col items-center justify-center">
          <OpticalGradientFingerprintSvg
            state={state}
            attendanceStateTone={attendanceStateTone}
            className="w-40 h-48"
          />
        </div>

        {/* Captured Hardware Frame Preview (when WebUSB returns raw sensor PNG) */}
        {state === 'success' && capturedImageUrl && (
          <div className="relative z-10 flex flex-col items-center gap-1.5">
            <img
              src={capturedImageUrl}
              alt="Captured HID DigitalPersona 4500 Sensor Output"
              className="h-36 w-auto object-contain rounded-lg border border-emerald-500/55 bg-black select-none shadow-[0_0_18px_rgba(34,197,94,0.28)]"
            />
            <span className="text-[10px] font-mono text-emerald-400">
              Optical Frame
            </span>
          </div>
        )}

        {/* State 2: Glowing Yellow Optical Scanner Sweep Line (Top -> Bottom) */}
        {state === 'scanning' && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-4 right-4 z-20 animate-optical-scanner-line"
          >
            <div className="h-[3px] w-full bg-gradient-to-r from-amber-500/40 via-yellow-300 to-amber-500/40 rounded-full shadow-[0_0_16px_4px_rgba(250,204,21,0.7)]" />
          </div>
        )}
      </div>

      {/* Explicit State Text Below Preview */}
      <div
        className={`px-3 py-2.5 rounded-xl border text-center text-xs font-bold flex items-center justify-center gap-2 transition-colors duration-200 ${
          effectiveTone === 'green'
            ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
            : effectiveTone === 'yellow'
            ? 'bg-amber-500/15 border-amber-400/50 text-amber-300'
            : 'bg-red-500/15 border-red-500/45 text-red-300'
        }`}
      >
        {effectiveTone === 'green' ? (
          <CheckCircle2 className="w-4 h-4 text-[#22c55e] shrink-0" />
        ) : state === 'scanning' ? (
          <RefreshCw className="w-4 h-4 animate-spin text-[#f59e0b] shrink-0" />
        ) : effectiveTone === 'yellow' ? (
          <Fingerprint className="w-4 h-4 text-[#f59e0b] shrink-0" />
        ) : (
          <Fingerprint className="w-4 h-4 text-[#ef4444] shrink-0" />
        )}
        <span>{headline}</span>
      </div>
    </div>
  );
};

export default FingerprintLivePreview;
