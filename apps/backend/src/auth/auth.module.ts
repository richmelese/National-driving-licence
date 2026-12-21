import { BadRequestException, Body, Controller, Get, Injectable, Module, Post, UnauthorizedException } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import * as bcrypt from 'bcryptjs';
import { IsEmail, IsString, Matches, MinLength } from 'class-validator';
import { AuthUser, CurrentUser, Public } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

class LoginDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(6) password!: string;
}

class ChangePasswordDto {
  @IsString() currentPassword!: string;
  @IsString() @MinLength(10) @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/, { message: 'Password needs upper and lower case letters, a digit and a symbol' }) newPassword!: string;
}

/** Account lockout policy (§5.11, ISO/IEC 27001 A.9). */
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService) {}

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException(`Account locked after repeated failed sign-ins. Try again after ${user.lockedUntil.toISOString().slice(11, 16)} UTC or contact the administrator.`);
    }
    if (!user || !user.active || !(await bcrypt.compare(password, user.passwordHash))) {
      if (user) {
        const failed = user.failedLogins + 1;
        await this.prisma.user.update({
          where: { id: user.id },
          data: { failedLogins: failed, lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null },
        });
      }
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role, region: user.region, org: user.organizationId });
    return {
      accessToken,
      user: { id: user.id, fullName: user.fullName, email: user.email, role: user.role, region: user.region, language: user.language },
    };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !(await bcrypt.compare(dto.currentPassword, user.passwordHash))) throw new BadRequestException('Current password is not correct');
    if (await bcrypt.compare(dto.newPassword, user.passwordHash)) throw new BadRequestException('Choose a password you have not used');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(dto.newPassword, 12), passwordChangedAt: new Date() } });
    return { changed: true };
  }
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly prisma: PrismaService) {}

  /** Per-IP limit; generous because a bureau shares one address. Per-account lockout is the main brute-force control. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Public()
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto.email, dto.password);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, fullName: true, email: true, role: true, region: true, language: true, organization: true, lastLoginAt: true, passwordChangedAt: true },
    });
  }

  @ApiBearerAuth()
  @Post('change-password')
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user.id, dto);
  }
}

@Module({ controllers: [AuthController], providers: [AuthService] })
export class AuthModule {}
