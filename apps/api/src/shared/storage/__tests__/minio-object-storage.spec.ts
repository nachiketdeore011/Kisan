import type { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import type { StructuredLoggerService } from '../../../shared/logger/structured-logger.service';
import { MinioObjectStorageService } from '../minio-object-storage.service';

describe('MinioObjectStorageService (unit)', () => {
  const logger = { logStructured: jest.fn() } as unknown as StructuredLoggerService;

  function makeService(port = 59999) {
    const configService = {
      get: jest.fn().mockReturnValue({
        minio: {
          endpoint: '127.0.0.1',
          port,
          useSsl: false,
          accessKey: 'kisan_minio_dev',
          secretKey: 'kisan_minio_dev_password',
          invoicesBucket: 'kisan-invoices-private',
        },
      }),
    } as unknown as ConfigService;

    return new MinioObjectStorageService(configService, logger);
  }

  it('rejects empty buffers, non-PDF files, and checksum mismatches before contacting MinIO', async () => {
    const service = makeService();
    await expect(
      service.putPrivatePdfObject({
        bucketName: 'kisan-invoices-private',
        objectKey: 'test/empty.pdf',
        buffer: Buffer.alloc(0),
        sha256Checksum: createHash('sha256').update(Buffer.alloc(0)).digest('hex'),
      }),
    ).rejects.toMatchObject({ errorCode: 'INVOICE_DOCUMENT_UNAVAILABLE' });

    const invalidBuf = Buffer.from('not-a-pdf');
    await expect(
      service.putPrivatePdfObject({
        bucketName: 'kisan-invoices-private',
        objectKey: 'test/bad.pdf',
        buffer: invalidBuf,
        sha256Checksum: createHash('sha256').update(invalidBuf).digest('hex'),
      }),
    ).rejects.toMatchObject({ errorCode: 'INVOICE_DOCUMENT_UNAVAILABLE' });

    const validPdf = Buffer.from('%PDF-1.4\n%%EOF');
    await expect(
      service.putPrivatePdfObject({
        bucketName: 'kisan-invoices-private',
        objectKey: 'test/badsum.pdf',
        buffer: validPdf,
        sha256Checksum: '0'.repeat(64),
      }),
    ).rejects.toMatchObject({ errorCode: 'INVOICE_DOCUMENT_UNAVAILABLE' });
  });

  it('maps unreachable MinIO endpoint to INVOICE_DOCUMENT_UNAVAILABLE (503)', async () => {
    const service = makeService(59999);
    const validPdf = Buffer.from('%PDF-1.4\n%%EOF');
    const sha = createHash('sha256').update(validPdf).digest('hex');

    await expect(
      service.putPrivatePdfObject({
        bucketName: 'kisan-invoices-private',
        objectKey: 'test/unreachable.pdf',
        buffer: validPdf,
        sha256Checksum: sha,
      }),
    ).rejects.toMatchObject({ errorCode: 'INVOICE_DOCUMENT_UNAVAILABLE' });
  });
});
