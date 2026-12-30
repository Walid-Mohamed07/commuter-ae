import imageCompression from "browser-image-compression";

import type { UploadPurpose } from "@/lib/uploads";

export const BROWSER_REQUEST_MAX_BYTES = 4 * 1024 * 1024;

export function browserCompressionSettings(purpose: UploadPurpose) {
  return {
    profile: { maxWidthOrHeight: 800, quality: 0.8 },
    car: { maxWidthOrHeight: 1600, quality: 0.8 },
    document: { maxWidthOrHeight: 2000, quality: 0.85 },
  }[purpose];
}

export function isHeicFile(file: File): boolean {
  return (
    file.type === "image/heic" ||
    file.type === "image/heif" ||
    /\.(heic|heif)$/i.test(file.name)
  );
}

export async function compressImageForUpload(
  file: File,
  purpose: UploadPurpose,
): Promise<File> {
  if (file.size <= BROWSER_REQUEST_MAX_BYTES) {
    return file;
  }

  const settings = browserCompressionSettings(purpose);

  try {
    if (isHeicFile(file)) {
      throw new Error("HEIC");
    }
    const compressed = await imageCompression(file, {
      maxSizeMB: 3.75,
      maxWidthOrHeight: settings.maxWidthOrHeight,
      useWebWorker: true,
      fileType: "image/jpeg",
      initialQuality: settings.quality,
    });

    if (compressed.size <= BROWSER_REQUEST_MAX_BYTES) {
      const dot = file.name.lastIndexOf(".");
      const baseName =
        dot > 0 ? file.name.slice(0, dot) : file.name;
      return new File([compressed], `${baseName}.jpg`, {
        type: "image/jpeg",
        lastModified: file.lastModified,
      });
    }
  } catch {
    // HEIC and other browser-unsupported formats fall through to server decoding.
  }

  throw new ClientCompressionError();
}

export class ClientCompressionError extends Error {
  readonly errorAr =
    "هذه الصورة أكبر من 4 ميجابايت ولم يستطع المتصفح ضغطها. قم بتحويلها إلى JPG أو PNG، أو اختر صورة أصغر.";
  readonly error =
    "This image is over 4 MB and your browser could not compress it. Convert it to JPG or PNG, or choose a smaller image.";

  constructor() {
    super(
      "This image is over 4 MB and your browser could not compress it.",
    );
  }
}
