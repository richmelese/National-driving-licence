import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/auth';
import { SigningService } from '../credentials/signing.service';
import { PrismaService } from '../prisma/prisma.service';

/** Liveness and readiness probes for the load balancer and monitoring (§5.11 availability ≥ 99.5%). */
@ApiTags('health')
@SkipThrottle()
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService, private readonly signing: SigningService) {}

  @Get('live')
  live() {
    return { status: 'ok', uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get('ready')
  async ready() {
    const started = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'error', database: 'unreachable' });
    }
    return { status: 'ok', database: 'ok', dbLatencyMs: Date.now() - started, signingKey: this.signing.keyId, version: process.env.npm_package_version ?? '0.1.0' };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
