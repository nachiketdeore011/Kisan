import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { RequestWithCorrelationId } from '../middleware/correlation-id.middleware';

export const CorrelationId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const request = ctx.switchToHttp().getRequest<RequestWithCorrelationId>();
    return request.correlationId;
  },
);
