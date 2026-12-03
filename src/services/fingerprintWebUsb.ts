/**
 * Pure WebUSB (`navigator.usb`) FingerprintReader driver for HID DigitalPersona U.are.U 4500.
 *
 * Uses ONLY the browser WebUSB API (`navigator.usb`).
 */

export const DIGITAL_PERSONA_USB_FILTERS: Array<{ vendorId: number; productId?: number }> = [
  { vendorId: 0x05ba, productId: 0x000a }, // DigitalPersona U.are.U 4500
  { vendorId: 0x05ba, productId: 0x0007 }, // DigitalPersona U.are.U 4000
  { vendorId: 0x05ba, productId: 0x0008 }, // DigitalPersona U.are.U 4000B
  { vendorId: 0x05ba, productId: 0x000b }, // DigitalPersona U.are.U 5100
  { vendorId: 0x05ba },                    // All DigitalPersona / Crossmatch VIDs
  { vendorId: 0x0483 },                    // HID STMicro bridge variants
];

const DP4500_FRAME_WIDTH = 355;
const DP4500_FRAME_HEIGHT = 390;

export interface FingerprintReaderOptions {
  onDisconnect?: (reason?: string) => void;
}

/**
 * Converts a Blob or ArrayBuffer returned by `reader.capture()` into
 * both a `data:image/...;base64,...` URL for <img> preview and a raw Base64 string.
 */
export async function blobToBase64(
  input: Blob | ArrayBuffer | Uint8Array
): Promise<{ dataUrl: string; base64: string }> {
  const blob =
    input instanceof Blob
      ? input
      : new Blob(
          [
            input instanceof Uint8Array
              ? Uint8Array.from(input)
              : new Uint8Array(input),
          ],
          {
            type: 'image/png',
          }
        );

  if (typeof FileReader !== 'undefined') {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const fileReader = new FileReader();
      fileReader.onload = () => {
        if (typeof fileReader.result === 'string') {
          resolve(fileReader.result);
        } else {
          reject(new Error('Failed to read fingerprint Blob as Base64 data URL.'));
        }
      };
      fileReader.onerror = () =>
        reject(fileReader.error || new Error('FileReader failed reading fingerprint Blob.'));
      fileReader.readAsDataURL(blob);
    });
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    return { dataUrl, base64 };
  }

  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buffer.length; i++) {
    binary += String.fromCharCode(buffer[i]);
  }
  const base64 = btoa(binary);
  return {
    dataUrl: `data:${blob.type || 'image/png'};base64,${base64}`,
    base64,
  };
}

/**
 * Encodes raw 8-bit grayscale optical sensor frame bytes into a PNG Blob.
 */
async function grayscaleFrameToPngBlob(
  rawPixels: Uint8Array,
  width: number,
  height: number
): Promise<Blob> {
  if (typeof document === 'undefined') {
    return new Blob([Uint8Array.from(rawPixels)], { type: 'application/octet-stream' });
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for WebUSB frame decoding.');
  }

  const imgData = ctx.createImageData(width, height);
  const rgba = imgData.data;
  const total = Math.min(width * height, rawPixels.length);
  for (let i = 0; i < total; i++) {
    const v = rawPixels[i];
    const p = i * 4;
    rgba[p] = v;
    rgba[p + 1] = v;
    rgba[p + 2] = v;
    rgba[p + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to encode WebUSB optical sensor frame to PNG Blob.'));
      }
    }, 'image/png');
  });
}

function getUsbApi(): any {
  if (typeof navigator === 'undefined') return null;
  return (navigator as any).usb || null;
}

export class FingerprintReader {
  public isConnected: boolean = false;
  public deviceName: string = 'HID DigitalPersona 4500 (Not Connected)';
  public serialNumber: string = '';
  public vendorId?: number;
  public productId?: number;

  private usbDevice: any = null;
  private interfaceNumber: number = 0;
  private bulkInEndpoint: number = 1;
  private interruptInEndpoint: number = 2;
  private disconnectListener: ((event: any) => void) | null = null;
  private options: FingerprintReaderOptions;

  constructor(options: FingerprintReaderOptions = {}) {
    this.options = options;
  }

  /**
   * Opens the browser WebUSB device picker (`navigator.usb.requestDevice`),
   * opens the selected HID DigitalPersona 4500 device, and claims its USB interface.
   */
  public async connect(): Promise<this> {
    const usb = getUsbApi();
    if (!usb) {
      throw new Error(
        'WebUSB is not supported in this browser. Please use Google Chrome or Microsoft Edge over HTTPS or localhost.'
      );
    }

    let selectedDevice: any;
    try {
      selectedDevice = await usb.requestDevice({
        filters: DIGITAL_PERSONA_USB_FILTERS,
      });
    } catch (err: any) {
      if (err?.name === 'NotFoundError') {
        throw new Error(
          'Device selection cancelled or no HID DigitalPersona 4500 USB scanner was found.'
        );
      }
      throw new Error(err?.message || 'WebUSB device request failed.');
    }

    if (!selectedDevice) {
      throw new Error('No HID DigitalPersona 4500 device was selected.');
    }

    try {
      if (!selectedDevice.opened) {
        await selectedDevice.open();
      }
      if (!selectedDevice.configuration && selectedDevice.configurations?.length > 0) {
        await selectedDevice.selectConfiguration(
          selectedDevice.configurations[0].configurationValue ?? 1
        );
      }

      const interfaces = selectedDevice.configuration?.interfaces || [];
      const targetInterface = interfaces[0];
      if (!targetInterface) {
        throw new Error('Selected USB scanner exposes no active configuration interface.');
      }

      this.interfaceNumber = Number(targetInterface.interfaceNumber ?? 0);
      await selectedDevice.claimInterface(this.interfaceNumber);

      // Locate bulk IN and interrupt IN endpoints from the active alternate
      const endpoints = targetInterface.alternate?.endpoints || [];
      const bulkIn = endpoints.find(
        (ep: any) => ep.direction === 'in' && ep.type === 'bulk'
      );
      const interruptIn = endpoints.find(
        (ep: any) => ep.direction === 'in' && ep.type === 'interrupt'
      );
      if (bulkIn) this.bulkInEndpoint = Number(bulkIn.endpointNumber);
      if (interruptIn) this.interruptInEndpoint = Number(interruptIn.endpointNumber);

      this.usbDevice = selectedDevice;
      this.isConnected = true;
      this.vendorId = Number(selectedDevice.vendorId);
      this.productId = Number(selectedDevice.productId);
      this.deviceName =
        selectedDevice.productName || 'HID DigitalPersona U.are.U 4500';
      this.serialNumber =
        selectedDevice.serialNumber ||
        `USB-${this.vendorId.toString(16)}:${this.productId.toString(16)}`;

      this.attachDisconnectHandler(usb);
      return this;
    } catch (err: any) {
      try {
        if (selectedDevice.opened) {
          await selectedDevice.close();
        }
      } catch {
        // ignore close failure
      }
      this.usbDevice = null;
      this.isConnected = false;

      if (
        err?.name === 'SecurityError' ||
        err?.name === 'NetworkError' ||
        String(err?.message || '').toLowerCase().includes('unable to claim interface')
      ) {
        throw new Error(
          'Unable to claim DigitalPersona 4500 USB interface via WebUSB. On Windows, ensure the WinUSB driver is bound to the scanner (via Zadig) and no other service locks the USB port.'
        );
      }
      throw new Error(
        err?.message || 'Failed to open and claim the HID DigitalPersona 4500 WebUSB interface.'
      );
    }
  }

  private attachDisconnectHandler(usb: any): void {
    this.detachDisconnectHandler(usb);
    this.disconnectListener = (event: any) => {
      if (event?.device && this.usbDevice && event.device === this.usbDevice) {
        this.isConnected = false;
        this.usbDevice = null;
        this.deviceName = 'HID DigitalPersona 4500 (Disconnected)';
        this.options.onDisconnect?.('DigitalPersona 4500 USB scanner was unplugged.');
      }
    };
    usb.addEventListener?.('disconnect', this.disconnectListener);
  }

  private detachDisconnectHandler(usb: any): void {
    if (this.disconnectListener && usb?.removeEventListener) {
      usb.removeEventListener('disconnect', this.disconnectListener);
      this.disconnectListener = null;
    }
  }

  /**
   * Captures a live optical fingerprint frame from the claimed DigitalPersona 4500
   * WebUSB device and returns it as an image Blob.
   */
  public async capture(timeoutMs: number = 12000): Promise<Blob> {
    if (!this.isConnected || !this.usbDevice || !this.usbDevice.opened) {
      throw new Error('Please connect the HID DigitalPersona 4500 scanner first.');
    }

    try {
      // Enable optical sensor illumination / acquisition mode on U.are.U 4500 (command 0x04 / reg 0x4e)
      await this.usbDevice
        .controlTransferOut(
          {
            requestType: 'vendor',
            recipient: 'device',
            request: 0x04,
            value: 0x004e,
            index: 0x0000,
          },
          new Uint8Array([0x05])
        )
        .catch(() => {
          // Some firmware revisions accept interrupt/bulk directly without explicit LED setup
        });

      const frameSize = DP4500_FRAME_WIDTH * DP4500_FRAME_HEIGHT;
      const transferPromise = (async (): Promise<Uint8Array> => {
        // Wait briefly on interrupt IN if available for finger-present event
        if (this.interruptInEndpoint) {
          await this.usbDevice.transferIn(this.interruptInEndpoint, 64).catch(() => null);
        }

        const result = await this.usbDevice.transferIn(this.bulkInEndpoint, frameSize + 64);
        if (!result || result.status !== 'ok' || !result.data || result.data.byteLength === 0) {
          throw new Error(
            'WebUSB bulk transfer returned an empty frame from DigitalPersona 4500.'
          );
        }
        return new Uint8Array(
          result.data.buffer,
          result.data.byteOffset,
          result.data.byteLength
        );
      })();

      const timeoutPromise = new Promise<never>((_, reject) => {
        window.setTimeout(() => {
          reject(
            new Error(
              'Scanner timed out waiting for fingerprint placement on the DigitalPersona 4500 glass platen.'
            )
          );
        }, timeoutMs);
      });

      const rawBytes = await Promise.race([transferPromise, timeoutPromise]);

      // Turn off acquisition illumination after capture
      await this.usbDevice
        .controlTransferOut(
          {
            requestType: 'vendor',
            recipient: 'device',
            request: 0x04,
            value: 0x004e,
            index: 0x0000,
          },
          new Uint8Array([0x00])
        )
        .catch(() => {});

      // If hardware already wrapped output as PNG, return directly as image/png Blob
      const isPng =
        rawBytes.length > 8 &&
        rawBytes[0] === 0x89 &&
        rawBytes[1] === 0x50 &&
        rawBytes[2] === 0x4e &&
        rawBytes[3] === 0x47;
      if (isPng) {
        return new Blob([Uint8Array.from(rawBytes)], { type: 'image/png' });
      }

      // Skip 64-byte U.are.U packet header if frame includes header prefix
      const pixelOffset = rawBytes.length > frameSize ? rawBytes.length - frameSize : 0;
      const pixels = rawBytes.subarray(pixelOffset);
      return await grayscaleFrameToPngBlob(pixels, DP4500_FRAME_WIDTH, DP4500_FRAME_HEIGHT);
    } catch (err: any) {
      throw new Error(
        err?.message ||
          'Failed to capture fingerprint image from HID DigitalPersona 4500 via WebUSB.'
      );
    }
  }

  public async disconnect(): Promise<void> {
    const usb = getUsbApi();
    this.detachDisconnectHandler(usb);
    const dev = this.usbDevice;
    this.isConnected = false;
    this.usbDevice = null;
    this.deviceName = 'HID DigitalPersona 4500 (Disconnected)';
    if (dev?.opened) {
      try {
        await dev.releaseInterface(this.interfaceNumber).catch(() => {});
        await dev.close();
      } catch {
        // ignore close errors
      }
    }
  }
}

export default FingerprintReader;
