import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import type { RequestWithCorrelationId } from '../middleware/correlation-id.middleware';

export interface RefundParsedRequest extends RequestWithCorrelationId {
  _body?: boolean;
}

const VALID_HEADER_CORRELATION_ID = /^[A-Za-z0-9._-]{1,128}$/;

function resolveRequestId(req: RequestWithCorrelationId): string {
  if (req.correlationId) {
    return req.correlationId;
  }
  const headerVal = req.headers['x-request-id'] ?? req.headers['x-correlation-id'];
  const raw = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  if (raw && VALID_HEADER_CORRELATION_ID.test(raw.trim())) {
    return raw.trim();
  }
  return randomUUID();
}

function sendRefundMiddlewareError(
  req: RequestWithCorrelationId,
  res: Response,
  statusCode: number,
  code: string,
  message: string,
): void {
  const requestId = resolveRequestId(req);
  res.setHeader('x-request-id', requestId);
  res.status(statusCode).json({
    statusCode,
    code,
    message,
    details: [],
    requestId,
    timestamp: new Date().toISOString(),
  });
}

function isRefundMutationPath(path: string): boolean {
  const cleanPath = path.split('?')[0] ?? path;
  return (
    /^\/api\/v1\/admin\/orders\/[^/]+\/refunds\/?$/.test(cleanPath) ||
    /^\/api\/v1\/admin\/refunds\/[^/]+\/(approve|reject)\/?$/.test(cleanPath)
  );
}

/**
 * Enforces Content-Type, request size limits, and malformed JSON error formatting
 * strictly on refund POST routes before the global body parser runs.
 * Preserves authentication precedence: unauthenticated callers without non-JSON payloads
 * fall through to ActorContextGuard for 401 AUTHENTICATION_REQUIRED.
 */
export function createRefundIntakeMiddleware(maxBytes: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.method !== 'POST' || !isRefundMutationPath(req.originalUrl ?? req.url)) {
      next();
      return;
    }

    const parsedReq = req as RefundParsedRequest;
    const rawAuth = req.headers.authorization;
    const hasAuthHeader = typeof rawAuth === 'string' && rawAuth.trim().length > 0;
    const rawGuest = req.headers['x-guest-order-token'];
    const hasGuestHeader = typeof rawGuest === 'string' && rawGuest.trim().length > 0;

    const rawContentType = Array.isArray(req.headers['content-type'])
      ? req.headers['content-type'][0]
      : req.headers['content-type'];
    const mediaType = rawContentType?.split(';')[0]?.trim().toLowerCase();

    const contentLengthHeader = req.headers['content-length'];
    const declaredLength = contentLengthHeader ? Number(contentLengthHeader) : undefined;
    const hasBody =
      (declaredLength !== undefined && Number.isFinite(declaredLength) && declaredLength > 0) ||
      typeof req.headers['transfer-encoding'] === 'string';

    // Let unauthenticated callers hit ActorContextGuard first (401 AUTHENTICATION_REQUIRED)
    if (!hasAuthHeader && !hasGuestHeader && mediaType !== 'application/json') {
      next();
      return;
    }

    if (mediaType && mediaType !== 'application/json') {
      req.resume();
      sendRefundMiddlewareError(
        parsedReq,
        res,
        415,
        'REFUND_CONTENT_TYPE_UNSUPPORTED',
        'Unsupported content type',
      );
      return;
    }

    if (!mediaType && hasBody) {
      req.resume();
      sendRefundMiddlewareError(
        parsedReq,
        res,
        415,
        'REFUND_CONTENT_TYPE_UNSUPPORTED',
        'Unsupported content type',
      );
      return;
    }

    if (
      declaredLength !== undefined &&
      Number.isFinite(declaredLength) &&
      declaredLength > maxBytes
    ) {
      req.resume();
      sendRefundMiddlewareError(
        parsedReq,
        res,
        413,
        'REFUND_REQUEST_TOO_LARGE',
        'Request payload exceeds permitted size limit',
      );
      return;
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
        sendRefundMiddlewareError(
          parsedReq,
          res,
          413,
          'REFUND_REQUEST_TOO_LARGE',
          'Request payload exceeds permitted size limit',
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
      const rawText = Buffer.concat(chunks).toString('utf8').trim();
      if (!rawText) {
        parsedReq.body = {};
        parsedReq._body = true;
        next();
        return;
      }

      try {
        const json: unknown = JSON.parse(rawText);
        if (!json || typeof json !== 'object' || Array.isArray(json)) {
          sendRefundMiddlewareError(
            parsedReq,
            res,
            400,
            'REFUND_REQUEST_INVALID',
            'Request body is invalid',
          );
          return;
        }
        parsedReq.body = json;
        parsedReq._body = true;
        next();
      } catch {
        sendRefundMiddlewareError(
          parsedReq,
          res,
          400,
          'REFUND_REQUEST_INVALID',
          'Request body is malformed JSON',
        );
      }
    };

    const onError = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      sendRefundMiddlewareError(
        parsedReq,
        res,
        400,
        'REFUND_REQUEST_INVALID',
        'Request body is invalid',
      );
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
  };
}
