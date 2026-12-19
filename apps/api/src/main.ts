import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';
import { SWAGGER_PATH } from './config/swagger.config';
import { StructuredLoggerService } from './shared/logger/structured-logger.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    bodyParser: false,
  });

  const appCfg = configureApp(app);
  const logger = app.get(StructuredLoggerService);

  await app.listen(appCfg.port);
  logger.log(
    `API listening on port ${appCfg.port} (${appCfg.environment})${
      appCfg.swaggerEnabled && appCfg.environment !== 'production'
        ? ` | Swagger at /${SWAGGER_PATH}`
        : ''
    }`,
    'Bootstrap',
  );
}

void bootstrap();
