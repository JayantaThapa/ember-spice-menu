import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads');
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MB

const ALLOWED_TYPES: Record<string, { ext: string; mime: string }> = {
  'image/jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/png': { ext: 'png', mime: 'image/png' },
  'image/webp': { ext: 'webp', mime: 'image/webp' },
};

function ensureUploadsDir(): void {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
}

/**
 * Validates actual file header magic bytes to prevent disguised executable or SVG script uploads.
 */
function matchesMagicBytes(buffer: Buffer, mime: string): boolean {
  if (buffer.length < 12) return false;
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mime === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function saveUploadedImage(dataUrl: string): {
  url: string;
  filename: string;
  mime: string;
  size: number;
} {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    throw new Error('Invalid image upload format. Please select a JPEG, PNG, or WebP image.');
  }

  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Unsupported image encoding. Only JPEG, PNG, and WebP images are allowed.');
  }

  const declaredMime = match[1].toLowerCase();
  const typeInfo = ALLOWED_TYPES[declaredMime];
  if (!typeInfo) {
    throw new Error('Only JPEG, PNG, and WebP images are allowed (SVG files are blocked for security).');
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0) {
    throw new Error('Uploaded image file is empty.');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('Image is too large. Maximum allowed size is 3 MB.');
  }
  if (!matchesMagicBytes(buffer, typeInfo.mime)) {
    throw new Error('The uploaded file content does not match a valid JPEG, PNG, or WebP image.');
  }

  ensureUploadsDir();
  const filename = `${crypto.randomUUID()}.${typeInfo.ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, filename);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid upload destination path.');
  }

  fs.writeFileSync(targetPath, buffer, { mode: 0o600 });
  return {
    url: `/api/uploads/${filename}`,
    filename,
    mime: typeInfo.mime,
    size: buffer.length,
  };
}

export function resolveSafeUploadPath(filename: string): {
  filePath: string;
  mime: string;
} | null {
  if (!filename || typeof filename !== 'string') return null;
  if (!/^[a-zA-Z0-9-]+\.(jpg|png|webp)$/.test(filename)) return null;

  const filePath = path.resolve(UPLOADS_DIR, filename);
  if (!filePath.startsWith(UPLOADS_DIR + path.sep)) return null;
  if (!fs.existsSync(filePath)) return null;

  const ext = path.extname(filename).toLowerCase();
  const mime =
    ext === '.jpg'
      ? 'image/jpeg'
      : ext === '.png'
        ? 'image/png'
        : 'image/webp';

  return { filePath, mime };
}
