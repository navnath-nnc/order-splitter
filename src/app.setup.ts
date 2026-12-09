import { INestApplication, ValidationPipe } from '@nestjs/common';
import { responseTimeMiddleware } from './common/response-time.middleware';

export const API_PREFIX = 'api/v1';

/** Shared bootstrap config so the e2e tests exercise the same pipeline as production. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix(API_PREFIX);
  app.use(responseTimeMiddleware);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  return app;
}
