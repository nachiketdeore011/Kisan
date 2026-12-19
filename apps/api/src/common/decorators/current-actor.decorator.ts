import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthenticatedActor } from '../auth/actor-context';

export interface RequestWithActor extends Request {
  actor?: AuthenticatedActor;
  authSessionId?: string;
}

export const CurrentActor = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedActor => {
    const request = ctx.switchToHttp().getRequest<RequestWithActor>();
    if (!request.actor) {
      throw new Error('CurrentActor accessed on a route without ActorContextGuard.');
    }
    return request.actor;
  },
);
