import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configureApp, setupSwagger } from './app.setup';
import { AppConfig } from './config/configuration';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.set('trust proxy', 1); // behind Cloudflare / Nginx: real client IP for rate limits
  app.enableShutdownHooks();
  configureApp(app);

  const config = app.get(ConfigService<AppConfig, true>);
  if (config.get('env', { infer: true }) !== 'production') setupSwagger(app);

  const port = config.get('port', { infer: true });
  await app.listen(port);
  Logger.log(`API listening on :${port}/${config.get('apiPrefix', { infer: true })}`, 'Bootstrap');
}

void bootstrap();
