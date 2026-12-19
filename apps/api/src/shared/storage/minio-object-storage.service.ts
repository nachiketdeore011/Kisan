import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client as MinioClient } from 'minio';
import { createHash } from 'node:crypto';
import { AppException } from '../../common/exceptions/app.exception';
import type { AppConfig } from '../../config/app.config';
import { StructuredLoggerService } from '../logger/structured-logger.service';

export interface PutPrivatePdfParams {
  bucketName: string;
  objectKey: string;
  buffer: Buffer;
  sha256Checksum: string;
}

export interface GetPrivatePdfParams {
  bucketName: string;
  objectKey: string;
  expectedSha256?: string;
}

export interface PutPrivateBinaryParams {
  bucketName: string;
  objectKey: string;
  buffer: Buffer;
  contentType: string;
  sha256Checksum: string;
  errorCode?: string;
}

export interface GetPrivateBinaryParams {
  bucketName: string;
  objectKey: string;
  expectedSha256?: string;
  errorCode?: string;
}

@Injectable()
export class MinioObjectStorageService {
  private readonly ensuredBuckets = new Set<string>();

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: StructuredLoggerService,
  ) {}

  getDefaultInvoicesBucket(): string {
    const appCfg = this.configService.get<AppConfig>('app');
    return appCfg?.minio.invoicesBucket ?? 'kisan-invoices-private';
  }

  getDefaultSupportBucket(): string {
    const appCfg = this.configService.get<AppConfig>('app');
    return appCfg?.minio.supportBucket ?? 'kisan-support-private';
  }

  async putPrivateBinaryObject(params: PutPrivateBinaryParams): Promise<void> {
    const errorCode = params.errorCode ?? 'SUPPORT_STORAGE_UNAVAILABLE';
    if (!params.buffer || params.buffer.length === 0) {
      throw new AppException(
        'Cannot store an empty attachment file',
        HttpStatus.SERVICE_UNAVAILABLE,
        errorCode,
      );
    }

    const actualSha256 = createHash('sha256').update(params.buffer).digest('hex');
    if (actualSha256 !== params.sha256Checksum) {
      throw new AppException(
        'Attachment checksum verification failed before storage',
        HttpStatus.SERVICE_UNAVAILABLE,
        errorCode,
      );
    }

    const client = this.createClient(errorCode);
    try {
      await this.ensurePrivateBucket(client, params.bucketName);
      await client.putObject(
        params.bucketName,
        params.objectKey,
        params.buffer,
        params.buffer.length,
        {
          'Content-Type': params.contentType,
          'x-amz-meta-sha256': params.sha256Checksum,
        },
      );
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.logStructured('error', {
        context: 'MinioObjectStorageService',
        action: 'put_private_binary_failed',
        objectKey: params.objectKey,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      throw new AppException(
        'Private attachment storage is temporarily unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
        errorCode,
      );
    }
  }

  async getPrivateBinaryObject(params: GetPrivateBinaryParams): Promise<{
    buffer: Buffer;
    contentType: string;
    sha256Checksum: string;
  }> {
    const errorCode = params.errorCode ?? 'SUPPORT_STORAGE_UNAVAILABLE';
    const client = this.createClient(errorCode);
    try {
      const stat = await client.statObject(params.bucketName, params.objectKey);
      const rawContentType =
        (stat.metaData?.['content-type'] as string | undefined) ??
        (stat.metaData?.['Content-Type'] as string | undefined) ??
        'application/octet-stream';

      if (stat.size <= 0) {
        throw new AppException(
          'Stored attachment metadata is invalid',
          HttpStatus.SERVICE_UNAVAILABLE,
          errorCode,
        );
      }

      const stream = await client.getObject(params.bucketName, params.objectKey);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buffer = Buffer.concat(chunks);
      if (buffer.length === 0) {
        throw new AppException(
          'Stored attachment file is empty',
          HttpStatus.SERVICE_UNAVAILABLE,
          errorCode,
        );
      }

      const sha256Checksum = createHash('sha256').update(buffer).digest('hex');
      if (params.expectedSha256 && sha256Checksum !== params.expectedSha256) {
        throw new AppException(
          'Stored attachment failed checksum verification',
          HttpStatus.SERVICE_UNAVAILABLE,
          errorCode,
        );
      }

      return {
        buffer,
        contentType: rawContentType,
        sha256Checksum,
      };
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.logStructured('error', {
        context: 'MinioObjectStorageService',
        action: 'get_private_binary_failed',
        objectKey: params.objectKey,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      throw new AppException(
        'Private attachment storage is temporarily unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
        errorCode,
      );
    }
  }

  async putPrivatePdfObject(params: PutPrivatePdfParams): Promise<void> {
    if (!params.buffer || params.buffer.length === 0) {
      throw new AppException(
        'Cannot store an empty invoice document',
        HttpStatus.SERVICE_UNAVAILABLE,
        'INVOICE_DOCUMENT_UNAVAILABLE',
      );
    }

    if (params.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new AppException(
        'Invoice document failed PDF format validation',
        HttpStatus.SERVICE_UNAVAILABLE,
        'INVOICE_DOCUMENT_UNAVAILABLE',
      );
    }

    const actualSha256 = createHash('sha256').update(params.buffer).digest('hex');
    if (actualSha256 !== params.sha256Checksum) {
      throw new AppException(
        'Invoice document checksum verification failed before storage',
        HttpStatus.SERVICE_UNAVAILABLE,
        'INVOICE_DOCUMENT_UNAVAILABLE',
      );
    }

    const client = this.createClient();
    try {
      await this.ensurePrivateBucket(client, params.bucketName);
      await client.putObject(
        params.bucketName,
        params.objectKey,
        params.buffer,
        params.buffer.length,
        {
          'Content-Type': 'application/pdf',
          'x-amz-meta-sha256': params.sha256Checksum,
        },
      );
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.logStructured('error', {
        context: 'MinioObjectStorageService',
        action: 'put_private_pdf_failed',
        objectKey: params.objectKey,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      throw new AppException(
        'Invoice document storage is temporarily unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
        'INVOICE_DOCUMENT_UNAVAILABLE',
      );
    }
  }

  async getPrivatePdfObject(params: GetPrivatePdfParams): Promise<{
    buffer: Buffer;
    contentType: string;
    sha256Checksum: string;
  }> {
    const client = this.createClient();
    try {
      const stat = await client.statObject(params.bucketName, params.objectKey);
      const rawContentType =
        (stat.metaData?.['content-type'] as string | undefined) ??
        (stat.metaData?.['Content-Type'] as string | undefined) ??
        'application/pdf';

      if (!rawContentType.toLowerCase().includes('application/pdf') || stat.size <= 0) {
        throw new AppException(
          'Stored invoice document metadata is invalid',
          HttpStatus.SERVICE_UNAVAILABLE,
          'INVOICE_DOCUMENT_UNAVAILABLE',
        );
      }

      const stream = await client.getObject(params.bucketName, params.objectKey);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buffer = Buffer.concat(chunks);

      if (buffer.length === 0 || buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        throw new AppException(
          'Stored invoice document failed PDF validation',
          HttpStatus.SERVICE_UNAVAILABLE,
          'INVOICE_DOCUMENT_UNAVAILABLE',
        );
      }

      const sha256Checksum = createHash('sha256').update(buffer).digest('hex');
      if (params.expectedSha256 && sha256Checksum !== params.expectedSha256) {
        throw new AppException(
          'Stored invoice document failed checksum verification',
          HttpStatus.SERVICE_UNAVAILABLE,
          'INVOICE_DOCUMENT_UNAVAILABLE',
        );
      }

      return {
        buffer,
        contentType: 'application/pdf',
        sha256Checksum,
      };
    } catch (error) {
      if (error instanceof AppException) {
        throw error;
      }
      this.logger.logStructured('error', {
        context: 'MinioObjectStorageService',
        action: 'get_private_pdf_failed',
        objectKey: params.objectKey,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      throw new AppException(
        'Invoice document storage is temporarily unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
        'INVOICE_DOCUMENT_UNAVAILABLE',
      );
    }
  }

  async getOptionalObjectBuffer(bucketName: string, objectKey: string): Promise<Buffer | null> {
    try {
      const client = this.createClient();
      const stream = await client.getObject(bucketName, objectKey);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buf = Buffer.concat(chunks);
      return buf.length > 0 ? buf : null;
    } catch {
      return null;
    }
  }

  private async ensurePrivateBucket(client: MinioClient, bucketName: string): Promise<void> {
    if (this.ensuredBuckets.has(bucketName)) {
      return;
    }

    const exists = await client.bucketExists(bucketName);
    if (!exists) {
      await client.makeBucket(bucketName);
    }
    this.ensuredBuckets.add(bucketName);
  }

  private createClient(errorCode = 'INVOICE_DOCUMENT_UNAVAILABLE'): MinioClient {
    const appCfg = this.configService.get<AppConfig>('app');
    const minioCfg = appCfg?.minio;

    if (!minioCfg?.endpoint || !minioCfg.accessKey || !minioCfg.secretKey) {
      throw new AppException(
        'Object storage is not configured',
        HttpStatus.SERVICE_UNAVAILABLE,
        errorCode,
      );
    }

    return new MinioClient({
      endPoint: minioCfg.endpoint,
      port: minioCfg.port,
      useSSL: minioCfg.useSsl,
      accessKey: minioCfg.accessKey,
      secretKey: minioCfg.secretKey,
    });
  }
}
