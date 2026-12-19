import { SupportException } from '../support-errors';
import { SupportRateLimitService } from '../support-rate-limit.service';
import {
  DEFAULT_ALLOWED_ATTACHMENT_MIMES,
  detectBinaryMimeSignature,
  sanitizeAttachmentFileName,
  sanitizeSupportText,
  validateAndInspectAttachment,
} from '../support-sanitizer';

describe('SupportAttachmentSanitizer & RateLimiter', () => {
  const allowed = [...DEFAULT_ALLOWED_ATTACHMENT_MIMES];

  it('sanitizes XSS vectors and normalizes unsafe filenames', () => {
    expect(sanitizeSupportText('  <script>alert(1)</script> Hello\u0000  ')).toBe(
      '&lt;script&gt;alert(1)&lt;/script&gt; Hello',
    );
    expect(sanitizeAttachmentFileName('../../etc/passwd<script>.png')).toBe('passwd_script_.png');
  });

  it('validates real PNG, JPEG, WebP, and PDF magic bytes', () => {
    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const pdfBuf = Buffer.from('%PDF-1.4 sample support receipt');
    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const webpBuf = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ');

    expect(detectBinaryMimeSignature(pngBuf)).toBe('image/png');
    expect(detectBinaryMimeSignature(pdfBuf)).toBe('application/pdf');
    expect(detectBinaryMimeSignature(jpgBuf)).toBe('image/jpeg');
    expect(detectBinaryMimeSignature(webpBuf)).toBe('image/webp');

    const prepared = validateAndInspectAttachment({
      buffer: pdfBuf,
      declaredMimeType: 'application/pdf',
      originalFileName: 'receipt.pdf',
      maxSizeBytes: 1024 * 1024,
      allowedMimeTypes: allowed,
    });
    expect(prepared.verifiedMimeType).toBe('application/pdf');
    expect(prepared.sha256Checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects unsupported executables, spoofed MIME headers, and oversized files', () => {
    const exeBuf = Buffer.from('MZ\x90\x00\x03\x00\x00\x00');
    expect(() =>
      validateAndInspectAttachment({
        buffer: exeBuf,
        declaredMimeType: 'image/png',
        originalFileName: 'payload.png',
        maxSizeBytes: 1024 * 1024,
        allowedMimeTypes: allowed,
      }),
    ).toThrow(SupportException);

    const pdfBuf = Buffer.from('%PDF-1.7 real pdf');
    expect(() =>
      validateAndInspectAttachment({
        buffer: pdfBuf,
        declaredMimeType: 'image/png',
        originalFileName: 'spoofed.png',
        maxSizeBytes: 1024 * 1024,
        allowedMimeTypes: allowed,
      }),
    ).toThrow(SupportException);

    const largeBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(2048),
    ]);
    expect(() =>
      validateAndInspectAttachment({
        buffer: largeBuf,
        declaredMimeType: 'image/png',
        originalFileName: 'big.png',
        maxSizeBytes: 512,
        allowedMimeTypes: allowed,
      }),
    ).toThrow(SupportException);
  });

  it('enforces per-actor sliding window rate limits', () => {
    const rl = new SupportRateLimitService();
    const key = `test-rl-${Date.now()}`;
    rl.consumeOrThrow(key, 2, 60_000);
    rl.consumeOrThrow(key, 2, 60_000);
    expect(() => rl.consumeOrThrow(key, 2, 60_000)).toThrow('Support request rate limit exceeded');
  });
});
