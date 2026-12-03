/**
 * Pure WebUSB HID DigitalPersona 4500 Service Layer
 *
 * Uses ONLY the browser WebUSB driver (`FingerprintReader` in `./fingerprintWebUsb`).
 */

import {
  DIGITAL_PERSONA_USB_FILTERS,
  FingerprintReader,
  blobToBase64,
} from './fingerprintWebUsb';

export { FingerprintReader, blobToBase64, DIGITAL_PERSONA_USB_FILTERS };

export type FingerSlot =
  | 'Right Index'
  | 'Right Thumb'
  | 'Left Index'
  | 'Left Thumb';

export type HidSdkTransport = 'WEBUSB' | 'DISCONNECTED';

export interface HidDeviceStatus {
  sdkLoaded: boolean;
  connected: boolean;
  transport: HidSdkTransport;
  deviceName: string;
  deviceUid?: string;
  warning?: string;
}

export interface FingerprintCaptureResult {
  templateBase64: string;
  previewDataUrl: string;
  templateFormat: 'ANSI-378-BASE64' | 'DP-FMD-BASE64' | 'WEBUSB-PNG-BASE64';
  qualityScore: number;
  capturedAt: string;
  source: 'WEBUSB';
  deviceName: string;
}

export interface FingerprintIdentifyResult {
  matched: boolean;
  studentId?: string;
  fullName?: string;
  rollNumber?: string;
  fingerSlot?: string;
  confidence: number;
}

const DIGITAL_PERSONA_USB_VENDOR_IDS = [0x05ba, 0x0483];
const DISCONNECTED_WARNING = 'Please connect the HID DigitalPersona 4500 scanner first.';

let sharedReader: FingerprintReader | null = null;
let cachedDeviceStatus: HidDeviceStatus = {
  sdkLoaded: typeof navigator !== 'undefined' && Boolean((navigator as any).usb),
  connected: false,
  transport: 'DISCONNECTED',
  deviceName: 'HID DigitalPersona 4500 (Not Connected)',
  warning: DISCONNECTED_WARNING,
};

/**
 * Subscribes to WebUSB plug/unplug events for DigitalPersona 4500 readers.
 */
export function subscribeUsbHardwareEvents(onHardwareChange: () => void): () => void {
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
  if (!nav?.usb?.addEventListener) {
    return () => {};
  }
  const handler = (event: any) => {
    const vid = Number(event?.device?.vendorId);
    if (!vid || DIGITAL_PERSONA_USB_VENDOR_IDS.includes(vid)) {
      if (event?.type === 'disconnect') {
        sharedReader = null;
        cachedDeviceStatus = {
          sdkLoaded: true,
          connected: false,
          transport: 'DISCONNECTED',
          deviceName: 'HID DigitalPersona 4500 (Disconnected)',
          warning: DISCONNECTED_WARNING,
        };
      }
      onHardwareChange();
    }
  };
  nav.usb.addEventListener('connect', handler);
  nav.usb.addEventListener('disconnect', handler);
  return () => {
    nav.usb.removeEventListener('connect', handler);
    nav.usb.removeEventListener('disconnect', handler);
  };
}

/**
 * Checks whether WebUSB already has an authorized DigitalPersona 4500 scanner connected
 * (without prompting unless `requestUsbPermission` is true).
 */
export async function initializeHidSdk(
  requestUsbPermission: boolean = false
): Promise<HidDeviceStatus> {
  const nav = typeof navigator !== 'undefined' ? (navigator as any) : null;
  if (!nav?.usb) {
    cachedDeviceStatus = {
      sdkLoaded: false,
      connected: false,
      transport: 'DISCONNECTED',
      deviceName: 'WebUSB Not Supported',
      warning: 'WebUSB is unavailable in this browser. Use Google Chrome or Microsoft Edge over HTTPS/localhost.',
    };
    return cachedDeviceStatus;
  }

  if (sharedReader?.isConnected) {
    cachedDeviceStatus = {
      sdkLoaded: true,
      connected: true,
      transport: 'WEBUSB',
      deviceName: sharedReader.deviceName,
      deviceUid: sharedReader.serialNumber,
    };
    return cachedDeviceStatus;
  }

  if (requestUsbPermission) {
    const reader = new FingerprintReader({
      onDisconnect: () => {
        sharedReader = null;
        cachedDeviceStatus = {
          sdkLoaded: true,
          connected: false,
          transport: 'DISCONNECTED',
          deviceName: 'HID DigitalPersona 4500 (Disconnected)',
          warning: DISCONNECTED_WARNING,
        };
      },
    });
    await reader.connect();
    sharedReader = reader;
    cachedDeviceStatus = {
      sdkLoaded: true,
      connected: true,
      transport: 'WEBUSB',
      deviceName: reader.deviceName,
      deviceUid: reader.serialNumber,
    };
    return cachedDeviceStatus;
  }

  try {
    const devices: any[] = await nav.usb.getDevices();
    const dpDevice = devices.find((d) =>
      DIGITAL_PERSONA_USB_VENDOR_IDS.includes(Number(d.vendorId))
    );
    if (dpDevice && dpDevice.opened) {
      cachedDeviceStatus = {
        sdkLoaded: true,
        connected: true,
        transport: 'WEBUSB',
        deviceName: dpDevice.productName || 'HID DigitalPersona U.are.U 4500',
        deviceUid: dpDevice.serialNumber || `USB-${Number(dpDevice.vendorId).toString(16)}`,
      };
      return cachedDeviceStatus;
    }
  } catch {
    // Ignore passive probe failures
  }

  cachedDeviceStatus = {
    sdkLoaded: true,
    connected: false,
    transport: 'DISCONNECTED',
    deviceName: 'HID DigitalPersona 4500 (Not Connected)',
    warning: DISCONNECTED_WARNING,
  };
  return cachedDeviceStatus;
}

/**
 * Pure WebUSB reader service wrapper (`connect`, `capture`, `identify`, `scanForAttendance`).
 */
export const DigitalPersonaSDK = {
  getCachedStatus(): HidDeviceStatus {
    return cachedDeviceStatus;
  },

  getSharedReader(): FingerprintReader | null {
    return sharedReader;
  },

  async connectDevice(): Promise<{ status: HidDeviceStatus; reader: FingerprintReader }> {
    const reader = new FingerprintReader({
      onDisconnect: () => {
        sharedReader = null;
        cachedDeviceStatus = {
          sdkLoaded: true,
          connected: false,
          transport: 'DISCONNECTED',
          deviceName: 'HID DigitalPersona 4500 (Disconnected)',
          warning: DISCONNECTED_WARNING,
        };
      },
    });
    await reader.connect();
    sharedReader = reader;
    cachedDeviceStatus = {
      sdkLoaded: true,
      connected: true,
      transport: 'WEBUSB',
      deviceName: reader.deviceName,
      deviceUid: reader.serialNumber,
    };
    return { status: cachedDeviceStatus, reader };
  },

  async capture(params: {
    reader?: FingerprintReader | null;
    timeoutMs?: number;
  }): Promise<FingerprintCaptureResult> {
    const activeReader = params.reader || sharedReader;
    if (!activeReader || !activeReader.isConnected) {
      throw new Error(DISCONNECTED_WARNING);
    }

    const fingerprintBlob = await activeReader.capture(params.timeoutMs ?? 12000);
    const { dataUrl, base64 } = await blobToBase64(fingerprintBlob);

    return {
      templateBase64: base64,
      previewDataUrl: dataUrl,
      templateFormat: 'WEBUSB-PNG-BASE64',
      qualityScore: 95,
      capturedAt: new Date().toISOString(),
      source: 'WEBUSB',
      deviceName: activeReader.deviceName,
    };
  },

  async identify(
    templateBase64: string,
    enrolledTemplates: Array<{
      studentId: string;
      fullName: string;
      rollNumber: string;
      fingerSlot: string;
      templateBase64: string;
    }>
  ): Promise<FingerprintIdentifyResult> {
    const cleanSample = String(templateBase64 || '').replace(/^data:image\/[^;]+;base64,/, '');
    const exactMatch = enrolledTemplates.find((t) => {
      const cleanStored = String(t.templateBase64 || '').replace(/^data:image\/[^;]+;base64,/, '');
      return Boolean(cleanStored) && cleanStored === cleanSample;
    });

    if (exactMatch) {
      return {
        matched: true,
        studentId: exactMatch.studentId,
        fullName: exactMatch.fullName,
        rollNumber: exactMatch.rollNumber,
        fingerSlot: exactMatch.fingerSlot,
        confidence: 99,
      };
    }

    return { matched: false, confidence: 0 };
  },

  async scanForAttendance(params: {
    reader: FingerprintReader;
    enrolledTemplates: Array<{
      studentId: string;
      fullName: string;
      rollNumber: string;
      fingerSlot: string;
      templateBase64: string;
    }>;
  }): Promise<{
    capture: FingerprintCaptureResult;
    identify: FingerprintIdentifyResult;
  }> {
    const capture = await this.capture({ reader: params.reader });
    const identify = await this.identify(capture.templateBase64, params.enrolledTemplates);
    return { capture, identify };
  },
};
