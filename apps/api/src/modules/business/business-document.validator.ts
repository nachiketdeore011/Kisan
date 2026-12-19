import { HttpStatus } from '@nestjs/common';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { BUSINESS_ERROR_CODES, BusinessException } from './business-errors';

export const DEFAULT_BUSINESS_ALLOWED_MIMES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export function sanitizeBusinessFileName(rawName: string): string {
  const base = path.basename(rawName || 'business-document').replace(/[^A-Za-z0-9._-]/g, '_');
  const trimmed = base.replace(/^\.+/, '');
  return (trimmed || 'business-document').slice(0, 200);
}

export function detectBusinessDocSignature(buffer: Buffer): string | null {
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

export function validateAndInspectBusinessDocument(params: {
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
} {
  if (!params.buffer || params.buffer.length === 0) {
    throw new BusinessException(
      HttpStatus.BAD_REQUEST,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
      'Uploaded document cannot be empty',
    );
  }

  if (params.buffer.length > params.maxSizeBytes) {
    throw new BusinessException(
      HttpStatus.BAD_REQUEST,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
      `Uploaded document exceeds maximum size of ${params.maxSizeBytes} bytes`,
    );
  }

  const normalizedMime = params.declaredMimeType.trim().toLowerCase().split(';')[0] ?? '';
  const canonicalMime = normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime;

  if (!params.allowedMimeTypes.includes(canonicalMime)) {
    throw new BusinessException(
      HttpStatus.BAD_REQUEST,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
      `Document MIME type ${params.declaredMimeType} is not permitted`,
    );
  }

  const safeFileName = sanitizeBusinessFileName(params.originalFileName);
  const ext = path.extname(safeFileName).toLowerCase();
  if (
    ['.exe', '.bat', '.cmd', '.sh', '.js', '.mjs', '.ps1', '.html', '.svg', '.php'].includes(ext)
  ) {
    throw new BusinessException(
      HttpStatus.BAD_REQUEST,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
      'Executable or script document extensions are not permitted',
    );
  }

  const detectedSignature = detectBusinessDocSignature(params.buffer);
  if (!detectedSignature || detectedSignature !== canonicalMime) {
    throw new BusinessException(
      HttpStatus.BAD_REQUEST,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
      'Document binary signature does not match the declared file type',
    );
  }

  const sample = params.buffer.subarray(0, Math.min(params.buffer.length, 4096)).toString('ascii');
  if (sample.includes(EICAR_SIGNATURE)) {
    throw new BusinessException(
      HttpStatus.BAD_REQUEST,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
      'Document failed security malware scan',
    );
  }

  const sha256Checksum = createHash('sha256').update(params.buffer).digest('hex');

  return {
    safeFileName,
    verifiedMimeType: canonicalMime,
    fileSizeBytes: params.buffer.length,
    sha256Checksum,
  };
}
