import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { AppConfig } from './app.config';

export const SWAGGER_PATH = 'api/v1/docs';

export function setupSwagger(app: INestApplication, config: AppConfig): boolean {
  if (!config.swaggerEnabled || config.environment === 'production') {
    return false;
  }

  const documentConfig = new DocumentBuilder()
    .setTitle(config.name)
    .setDescription(
      'REST API documentation for the single-company Indian natural foods e-commerce platform.',
    )
    .setVersion(config.version)
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Bearer access token for authenticated customers and staff',
      },
      'bearer',
    )
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'x-guest-order-token',
        description: 'Signed guest-order verification token for verified guest checkout orders',
      },
      'guest-order-token',
    )
    .build();

  const document = SwaggerModule.createDocument(app, documentConfig);
  SwaggerModule.setup(SWAGGER_PATH, app, document, {
    swaggerOptions: {
      persistAuthorization: false,
    },
  });

  return true;
}
