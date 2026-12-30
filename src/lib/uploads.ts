export const ALLOWED_UPLOAD_EXTENSIONS = [
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".heic",
  ".heif",
  ".pdf",
] as const;

export type AllowedUploadExtension = (typeof ALLOWED_UPLOAD_EXTENSIONS)[number];

export const UPLOAD_CONTENT_TYPES: Record<AllowedUploadExtension, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".pdf": "application/pdf",
};

export type UploadPurpose = "profile" | "car" | "document";

export const UPLOAD_PURPOSES = new Set<UploadPurpose>([
  "profile",
  "car",
  "document",
]);

export interface WebpUploadSettings {
  longEdge: number;
  quality: number;
}

export const WEBP_UPLOAD_SETTINGS: Record<
  UploadPurpose,
  WebpUploadSettings
> = {
  profile: { longEdge: 800, quality: 80 },
  car: { longEdge: 1600, quality: 80 },
  document: { longEdge: 2000, quality: 85 },
};
