import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import sharp from "sharp";
import { getSession } from "@/lib/auth/session";
import { newEntityId } from "@/lib/db/ids";
import { putMediaObject } from "@/lib/storage/mediaStorage";
import {
  UPLOAD_PURPOSES,
  WEBP_UPLOAD_SETTINGS,
  type UploadPurpose,
} from "@/lib/uploads";

export const runtime = "nodejs";

const MAX_SIZE = 5 * 1024 * 1024; // 5MB
const MAX_PIXELS = 64 * 1024 * 1024;

type DetectedImageFormat = "jpeg" | "png" | "webp" | "heic";

function detectImageFormat(buffer: Buffer): DetectedImageFormat | null {
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "jpeg";
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    )
  ) {
    return "png";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  if (buffer.length >= 12) {
    const boxType = buffer.subarray(4, 8).toString("ascii");
    if (boxType === "ftyp") {
      const declaredSize = buffer.readUInt32BE(0);
      const ftypSize =
        declaredSize > 0
          ? Math.min(declaredSize, buffer.length, 256)
          : Math.min(buffer.length, 256);
      const brands = new Set<string>();
      brands.add(buffer.subarray(8, 12).toString("ascii"));
      for (let offset = 16; offset + 4 <= ftypSize; offset += 4) {
        brands.add(buffer.subarray(offset, offset + 4).toString("ascii"));
      }
      if (
        [...brands].some((brand) =>
          /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(
            brand,
          ),
        )
      ) {
        return "heic";
      }
    }
  }
  return null;
}

async function decodeHeic(buffer: Buffer): Promise<Buffer<ArrayBuffer>> {
  const heicModule = await import("heic-convert");
  const convert = (
    heicModule.default && typeof heicModule.default === "function"
      ? heicModule.default
      : heicModule
  ) as (options: {
    buffer: Buffer;
    format: "JPEG";
    quality: number;
  }) => Promise<ArrayBuffer | Uint8Array | Buffer>;
  const decoded = await convert({
    buffer,
    format: "JPEG",
    quality: 0.92,
  });
  if (decoded instanceof ArrayBuffer) {
    return Buffer.from(new Uint8Array(decoded));
  }
  const bytes = decoded instanceof Uint8Array ? decoded : new Uint8Array(decoded);
  const result = Buffer.alloc(bytes.byteLength);
  result.set(bytes);
  return result;
}

async function convertToWebp(
  file: File,
  purpose: UploadPurpose,
  detectedFormat: DetectedImageFormat,
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const input = Buffer.from(await file.arrayBuffer());
  let imageInput: Buffer<ArrayBuffer> = input;
  if (detectedFormat === "heic") {
    imageInput = await decodeHeic(input);
  }

  const settings = WEBP_UPLOAD_SETTINGS[purpose];
  const image = sharp(imageInput, { limitInputPixels: MAX_PIXELS });
  const metadata = await image.metadata();
  if (
    !metadata.width ||
    !metadata.height ||
    metadata.width * metadata.height > MAX_PIXELS
  ) {
    throw new ImageSizeError(
      "This image exceeds the 64 MP pixel limit.",
    );
  }

  const buffer = Buffer.from(await image
    .rotate()
    .resize({
      width: settings.longEdge,
      height: settings.longEdge,
      fit: "inside",
      withoutEnlargement: true,
    })
    .toFormat("webp", { quality: settings.quality })
    .toBuffer());

  const outputMetadata = await sharp(buffer).metadata();
  return {
    buffer,
    width: outputMetadata.width ?? metadata.width,
    height: outputMetadata.height ?? metadata.height,
  };
}

class ImageSizeError extends Error {}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      {
        error: "Unauthorized",
        errorAr: "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.",
      },
      { status: 401 },
    );

  try {
    const formData = await req.formData();
    const file = formData.get("file");
    const rawPurpose = formData.get("purpose");
    if (rawPurpose !== null && !(typeof rawPurpose === "string")) {
      return NextResponse.json(
        {
          error: "Invalid upload purpose.",
          errorAr: "غرض الرفع غير صالح.",
        },
        { status: 400 },
      );
    }
    const purpose: UploadPurpose =
      rawPurpose === null || rawPurpose === ""
        ? "document"
        : (rawPurpose as UploadPurpose);
    if (rawPurpose !== null && rawPurpose !== "" && !UPLOAD_PURPOSES.has(purpose)) {
      return NextResponse.json(
        {
          error: "Invalid upload purpose.",
          errorAr: "غرض الرفع غير صالح.",
        },
        { status: 400 },
      );
    }

    if (!(file instanceof File))
      return NextResponse.json(
        { error: "No file provided.", errorAr: "لم يتم اختيار ملف." },
        { status: 400 },
      );

    if (file.size > MAX_SIZE)
      return NextResponse.json(
        {
          error: "File too large. Max 5MB.",
          errorAr: "حجم الملف كبير جداً. الحد الأقصى 5 ميجابايت.",
        },
        { status: 413 },
      );

    const input = Buffer.from(await file.arrayBuffer());
    const detectedFormat = detectImageFormat(input);
    if (!detectedFormat) {
      return NextResponse.json(
        {
          error:
            "Unsupported or corrupt image format. Use JPEG, PNG, WebP or HEIC/HEIF.",
          errorAr:
            "تنسيق صورة غير مدعوم أو تالف. استخدم JPEG أو PNG أو WebP أو HEIC/HEIF.",
          debug: {
            mimeType: file.type || "empty",
            filename: file.name,
          },
        },
        { status: 422 },
      );
    }

    let converted;
    try {
      converted = await convertToWebp(file, purpose, detectedFormat);
    } catch (error) {
      if (
        error instanceof ImageSizeError ||
        (error instanceof Error &&
          /pixel|64 MP|limitInputPixels/i.test(error.message))
      ) {
        return NextResponse.json(
          {
            error: "This image exceeds the 64 MP pixel limit.",
            errorAr: "هذه الصورة تتجاوز حد 64 ميجابكسل.",
          },
          { status: 413 },
        );
      }
      return NextResponse.json(
        {
          error:
            "The image is corrupt or could not be decoded. Try a JPG, PNG, or smaller HEIC/HEIF file.",
          errorAr:
            "الصورة تالفة أو تعذر فك ترميزها. جرّب JPG أو PNG أو ملف HEIC/HEIF أصغر.",
        },
        { status: 422 },
      );
    }

    const filename = `${randomUUID()}.webp`;

    await putMediaObject({
      id: newEntityId(),
      filename,
      buffer: converted.buffer,
      contentType: "image/webp",
      originalName: file.name,
      uploadedById: session.userId,
    });

    const relativePath = `/api/upload/${filename}`;
    return NextResponse.json({ ok: true, path: relativePath }, { status: 201 });
  } catch {
    return NextResponse.json(
      {
        error: "Upload failed.",
        errorAr: "فشل رفع الملف. يرجى المحاولة مرة أخرى.",
      },
      { status: 500 },
    );
  }
}
