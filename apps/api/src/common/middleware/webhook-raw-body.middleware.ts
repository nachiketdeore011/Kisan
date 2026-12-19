import type { NextFunction, Request, Response } from 'express';

export interface WebhookRequestWithRawBody extends Request {
  rawBody?: Buffer;
  _body?: boolean;
}

function sendWebhookPreParseError(
  res: Response,
  statusCode: number,
  code: string,
  message: string,
): void {
  res.status(statusCode).json({
    statusCode,
    code,
    message,
  });
}

/**
 * Captures the exact raw UTF-8/binary payload for payment webhook signature verification
 * before Express JSON parsing runs, while enforcing Content-Type and payload size limits
 * only on the webhook ingress route prefix.
 */
export function createWebhookRawBodyMiddleware(maxBytes: number) {
  return (req: WebhookRequestWithRawBody, res: Response, next: NextFunction): void => {
    if (req.method !== 'POST') {
      next();
      return;
    }

    const contentTypeHeader = req.headers['content-type'];
    const rawContentType = Array.isArray(contentTypeHeader)
      ? contentTypeHeader[0]
      : contentTypeHeader;
    const mediaType = rawContentType?.split(';')[0]?.trim().toLowerCase();

    if (mediaType !== 'application/json') {
      req.resume();
      sendWebhookPreParseError(
        res,
        415,
        'WEBHOOK_CONTENT_TYPE_UNSUPPORTED',
        'Unsupported webhook content type',
      );
      return;
    }

    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader) {
      const declaredLength = Number(contentLengthHeader);
      if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
        req.resume();
        sendWebhookPreParseError(
          res,
          413,
          'WEBHOOK_PAYLOAD_TOO_LARGE',
          'Webhook payload exceeds the permitted size',
        );
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
    };

    const onData = (chunk: Buffer | string) => {
      if (settled) {
        return;
      }

      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        settled = true;
        cleanup();
        req.resume();
        sendWebhookPreParseError(
          res,
          413,
          'WEBHOOK_PAYLOAD_TOO_LARGE',
          'Webhook payload exceeds the permitted size',
        );
        return;
      }

      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      req.rawBody = Buffer.concat(chunks);
      req._body = true;
      next();
    };

    const onError = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      sendWebhookPreParseError(res, 400, 'WEBHOOK_PAYLOAD_INVALID', 'Webhook payload is invalid');
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  };
}
