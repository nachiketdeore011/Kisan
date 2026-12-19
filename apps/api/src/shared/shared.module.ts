import { Global, Module } from '@nestjs/common';
import { ACTOR_TOKEN_VERIFIER } from '../common/auth/actor-context';
import { HmacActorTokenVerifier } from '../common/auth/hmac-actor-token.verifier';
import { ActorContextGuard } from '../common/guards/actor-context.guard';
import { StructuredLoggerService } from './logger/structured-logger.service';
import { MinioObjectStorageService } from './storage/minio-object-storage.service';

@Global()
@Module({
  providers: [
    StructuredLoggerService,
    MinioObjectStorageService,
    HmacActorTokenVerifier,
    {
      provide: ACTOR_TOKEN_VERIFIER,
      useExisting: HmacActorTokenVerifier,
    },
    ActorContextGuard,
  ],
  exports: [
    StructuredLoggerService,
    MinioObjectStorageService,
    ACTOR_TOKEN_VERIFIER,
    ActorContextGuard,
  ],
})
export class SharedModule {}
