import { validateAndInspectBusinessDocument } from '../business-document.validator';

describe('BusinessDocumentValidator', () => {
  const allowedMimes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

  it('accepts valid PDF with matching magic bytes and computes SHA-256 checksum', () => {
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii');
    const result = validateAndInspectBusinessDocument({
      buffer: pdfBuf,
      declaredMimeType: 'application/pdf',
      originalFileName: '../gst-cert (1).pdf',
      maxSizeBytes: 5 * 1024 * 1024,
      allowedMimeTypes: allowedMimes,
    });
    expect(result.verifiedMimeType).toBe('application/pdf');
    expect(result.safeFileName).toBe('gst-cert__1_.pdf');
    expect(result.sha256Checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects mismatched magic bytes, script extensions, and EICAR test signatures', () => {
    expect(() =>
      validateAndInspectBusinessDocument({
        buffer: Buffer.from('not-a-real-pdf-body', 'ascii'),
        declaredMimeType: 'application/pdf',
        originalFileName: 'fake.pdf',
        maxSizeBytes: 1024 * 1024,
        allowedMimeTypes: allowedMimes,
      }),
    ).toThrow('binary signature');

    expect(() =>
      validateAndInspectBusinessDocument({
        buffer: Buffer.from('%PDF-1.4 test', 'ascii'),
        declaredMimeType: 'application/pdf',
        originalFileName: 'payload.exe',
        maxSizeBytes: 1024 * 1024,
        allowedMimeTypes: allowedMimes,
      }),
    ).toThrow('extensions are not permitted');

    const eicar = Buffer.from(
      '%PDF-1.4 X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
      'ascii',
    );
    expect(() =>
      validateAndInspectBusinessDocument({
        buffer: eicar,
        declaredMimeType: 'application/pdf',
        originalFileName: 'eicar.pdf',
        maxSizeBytes: 1024 * 1024,
        allowedMimeTypes: allowedMimes,
      }),
    ).toThrow('malware scan');
  });
});
