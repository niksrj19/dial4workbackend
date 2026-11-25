import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/errors/http-exception.filter';
import { AppConfig } from './config/configuration';
import { trustedClientIp } from './common/http/trusted-client-ip';

/**
 * Everything applied to the HTTP app, shared by main.ts and the e2e tests so tests run
 * against exactly the same pipeline as production.
 */
export function configureApp(app: INestApplication): void {
  const config = app.get(ConfigService<AppConfig, true>);

  app.setGlobalPrefix(config.get('apiPrefix', { infer: true }));
  app.use(trustedClientIp(config.get('internalApiSecret', { infer: true })));
  app.use(helmet());
  const origins = config.get('corsOrigins', { infer: true });
  app.enableCors({ origin: origins.length ? origins : false, credentials: true });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip unknown fields
      forbidNonWhitelisted: true, // ...and reject requests that send them
      transform: true,
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
}

export function setupSwagger(app: INestApplication): void {
  const config = app.get(ConfigService<AppConfig, true>);
  const doc = new DocumentBuilder()
    .setTitle('Skills Marketplace API')
    .setDescription('Bilingual (Hindi/English) marketplace connecting local workers with customers.')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup(`${config.get('apiPrefix', { infer: true })}/docs`, app, SwaggerModule.createDocument(app, doc));
}
