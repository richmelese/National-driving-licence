import { Controller, Get, Global, Module, Param, Post } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ApiTags } from '@nestjs/swagger';
import { Public, Roles } from '../common/auth';
import { SigningService } from './signing.service';

@ApiTags('credentials')
@Controller('credentials')
export class CredentialsController {
  constructor(private readonly signing: SigningService) {}

  /** Public key for offline QR verification by the police app and authorized institutions. */
  @Public()
  @Get('keys')
  keys() {
    // Retired keys are listed so offline verifiers can reject them explicitly.
    return { active: this.signing.keyId, keys: this.signing.keyList().map(({ kid, alg, pem, retired, active }) => ({ kid, alg, pem, retired, active })) };
  }

  @Roles(Role.MOL_ADMIN)
  @Post('keys/rotate')
  rotate() {
    return this.signing.rotate();
  }

  @Roles(Role.MOL_ADMIN)
  @Post('keys/:kid/retire')
  retire(@Param('kid') kid: string) {
    return this.signing.retire(kid);
  }
}

@Global()
@Module({ controllers: [CredentialsController], providers: [SigningService], exports: [SigningService] })
export class CredentialsModule {}
