import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: true });
  app.setGlobalPrefix('api/v1');
  app.use(helmet());
  // Behind the government data-centre load balancer: use the client address for audit and rate limits.
  // TRUST_PROXY = number of proxies in front of the API (load balancer + nginx = 2).
  (app.getHttpAdapter().getInstance() as { set: (k: string, v: unknown) => void }).set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  app.enableShutdownHooks();
  app.enableCors({ origin: (process.env.CORS_ORIGIN ?? 'http://localhost:3500').split(','), credentials: true, exposedHeaders: ['Content-Disposition', 'X-Card-Serial', 'X-Card-Version'] });
  // Photo and signature uploads arrive as base64 data URIs (≤ 600 KB decoded).
  app.useBodyParser('json', { limit: '1mb' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));

  const doc = new DocumentBuilder()
    .setTitle('National Driver Licensing & Window Tint Permit IMS')
    .setDescription('Ministry of Logistics — national registry, licence lifecycle, tint permit workflow, QR verification')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_API_DOCS === 'true') {
    SwaggerModule.setup('api/docs', app, SwaggerModule.createDocument(app, doc));
  }

  const port = Number(process.env.PORT ?? 4500);
  await app.listen(port);
  Logger.log(`API on http://localhost:${port}/api/v1 — docs at /api/docs`, 'Bootstrap');
}
void bootstrap();
