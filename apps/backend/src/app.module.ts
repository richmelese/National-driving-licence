import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ComplaintsModule } from './complaints/complaints.module';
import { validateConfig } from './config.validation';
import { ForeignModule } from './foreign/foreign.module';
import { HealthModule } from './health/health.module';
import { InstitutionsModule } from './institutions/institutions.module';
import { MasterDataModule } from './master-data/master-data.module';
import { IntegrationModule } from './integration/integration.module';
import { PenaltiesModule } from './penalties/penalties.module';
import { TestingModule } from './testing/testing.module';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { AuditInterceptor } from './common/audit';
import { AuthGuard } from './common/auth';
import { CommonModule } from './common/common.module';
import { CredentialsModule } from './credentials/credentials.module';
import { DriversModule } from './drivers/drivers.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { LegacyModule } from './legacy/legacy.module';
import { LicencesModule } from './licences/licences.module';
import { ApplicationsModule } from './applications/applications.module';
import { MeModule } from './me/me.module';
import { PrismaModule } from './prisma/prisma.service';
import { ReportsModule } from './reports/reports.module';
import { TintModule } from './tint/tint.module';
import { VehiclesModule } from './vehicles/vehicles.module';
import { VerificationModule } from './verification/verification.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateConfig }),
    // Default rate limit per client; stricter limits are set on sign-in.
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 600 }]),
    ScheduleModule.forRoot(),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (c: ConfigService) => ({
        secret: c.get<string>('JWT_SECRET') ?? 'dev-secret',
        signOptions: { expiresIn: (c.get<string>('JWT_EXPIRES_IN') ?? '8h') as any },
      }),
    }),
    PrismaModule,
    CommonModule,
    CredentialsModule,
    IntegrationsModule,
    AuthModule,
    AdminModule,
    MeModule,
    DriversModule,
    LicencesModule,
    ApplicationsModule,
    LegacyModule,
    VehiclesModule,
    TintModule,
    VerificationModule,
    ReportsModule,
    PenaltiesModule,
    ComplaintsModule,
    ForeignModule,
    TestingModule,
    IntegrationModule,
    HealthModule,
    MasterDataModule,
    InstitutionsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
