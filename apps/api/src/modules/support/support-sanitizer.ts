import { HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { SUPPORT_ERROR_CODES, SupportException } from './support-errors';

export const DEFAULT_ALLOWED_ATTACHMENT_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export function sanitizeSupportText(input: string): string {
  // Remove ASCII control characters except tab, LF, CR and escape HTML angle brackets
  let cleaned = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127
    ) {
      continue;
    }
    const ch = input[i]!;
    if (ch === '<') {
      cleaned += '&lt;';
    } else if (ch === '>') {
      cleaned += '&gt;';
    } else {
      cleaned += ch;
    }
  }
  return cleaned.trim();
}

export function sanitizeAttachmentFileName(rawName: string): string {
  const base = path.basename(rawName || 'attachment').replace(/[^A-Za-z0-9._-]/g, '_');
  const trimmed = base.replace(/^\.+/, '');
  return (trimmed || 'attachment').slice(0, 200);
}

export function detectBinaryMimeSignature(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }

  return null;
}

export function scanAttachmentForMalware(buffer: Buffer): 'CLEAN' | 'INFECTED' {
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096)).toString('ascii');
  if (sample.includes(EICAR_SIGNATURE)) {
    return 'INFECTED';
  }
  return 'CLEAN';
}

export function validateAndInspectAttachment(params: {
  buffer: Buffer;
  declaredMimeType: string;
  originalFileName: string;
  maxSizeBytes: number;
  allowedMimeTypes: string[];
}): {
  safeFileName: string;
  verifiedMimeType: string;
  fileSizeBytes: number;
  sha256Checksum: string;
  malwareScanStatus: 'CLEAN';
} {
  if (!params.buffer || params.buffer.length === 0) {
    throw new SupportException(
      HttpStatus.BAD_REQUEST,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_INVALID,
      'Attachment file cannot be empty',
    );
  }

  if (params.buffer.length > params.maxSizeBytes) {
    throw new SupportException(
      HttpStatus.PAYLOAD_TOO_LARGE,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_TOO_LARGE,
      `Attachment file exceeds maximum size of ${params.maxSizeBytes} bytes`,
    );
  }

  const normalizedMime = params.declaredMimeType.trim().toLowerCase().split(';')[0] ?? '';
  const canonicalMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;

  if (!params.allowedMimeTypes.includes(canonicalMime)) {
    throw new SupportException(
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_TYPE_UNSUPPORTED,
      `Attachment MIME type ${params.declaredMimeType} is not supported`,
    );
  }

  const safeFileName = sanitizeAttachmentFileName(params.originalFileName);
  const ext = path.extname(safeFileName).toLowerCase();
  if (
    ['.exe', '.bat', '.cmd', '.sh', '.js', '.mjs', '.ps1', '.html', '.svg', '.php'].includes(ext)
  ) {
    throw new SupportException(
      HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_TYPE_UNSUPPORTED,
      'Executable or script file extensions are not allowed',
    );
  }

  const detectedSignature = detectBinaryMimeSignature(params.buffer);
  if (!detectedSignature || detectedSignature !== canonicalMime) {
    throw new SupportException(
      HttpStatus.BAD_REQUEST,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_INVALID,
      'Attachment content signature does not match the declared file type',
    );
  }

  if (scanAttachmentForMalware(params.buffer) === 'INFECTED') {
    throw new SupportException(
      HttpStatus.BAD_REQUEST,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_INVALID,
      'Attachment failed malware inspection',
    );
  }

  const sha256Checksum = createHash('sha256').update(params.buffer).digest('hex');

  return {
    safeFileName,
    verifiedMimeType: detectedSignature,
    fileSizeBytes: params.buffer.length,
    sha256Checksum,
    malwareScanStatus: 'CLEAN',
  };
}
