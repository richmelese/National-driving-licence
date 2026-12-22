import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, Module, Post, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Throttle } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Role, User } from '@prisma/client';
import { ACCOUNT_INACTIVITY_DAYS } from '@dms/shared';
import * as bcrypt from 'bcryptjs';
import { createHmac, randomInt, timingSafeEqual } from 'crypto';
import { IsEmail, IsString, Length, Matches, MinLength } from 'class-validator';
import { AuditService } from '../common/audit';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { NotificationsService } from '../common/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

class LoginDto {
  @IsEmail() email!: string;
  @IsString() @MinLength(6) password!: string;
}

class OtpDto {
  @IsString() challenge!: string;
  @IsString() @Matches(/^\d{6}$/, { message: 'The code has 6 digits' }) code!: string;
}

class OfficerLoginDto {
  @IsString() @MinLength(3) officerId!: string;
  @IsString() @Matches(/^\d{6}$/, { message: 'The PIN has 6 digits' }) pin!: string;
}

class SetPinDto {
  @IsString() @MinLength(3) officerId!: string;
  @IsString() @Matches(/^\d{6}$/, { message: 'The PIN has 6 digits' }) pin!: string;
  @IsString() currentPassword!: string;
}

class ChangePasswordDto {
  @IsString() currentPassword!: string;
  @IsString() @MinLength(10) @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/, { message: 'Password needs upper and lower case letters, a digit and a symbol' }) newPassword!: string;
}

/** Account lockout policy (§5.11, ISO/IEC 27001 A.9). */
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const OTP_MINUTES = 5;
const MAX_OTP_ATTEMPTS = 5;
/** Weak PINs refused for the police app. */
const WEAK_PINS = /^(\d)\1{5}$|^(012345|123456|234567|345678|456789|987654|654321|121212|112233)$/;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  /** One-time code at every staff sign-in (§12). On by default in production; AUTH_STAFF_OTP overrides. */
  get otpEnabled(): boolean {
    const v = this.config.get<string>('AUTH_STAFF_OTP');
    return v ? v === 'true' : this.config.get<string>('NODE_ENV') === 'production';
  }

  private otpDigest(userId: string, code: string) {
    return createHmac('sha256', this.config.get<string>('JWT_SECRET') ?? 'dev').update(`${userId}:${code}`).digest('hex');
  }

  private async failed(user: User | null) {
    if (!user) return;
    const failed = user.failedLogins + 1;
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: failed, lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null },
    });
  }

  private assertNotLocked(user: User | null) {
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException(`Account locked after repeated failed sign-ins. Try again after ${user.lockedUntil.toISOString().slice(11, 16)} UTC or contact the administrator.`);
    }
  }

  /** Issues the access token and records the sign-in. */
  private async session(user: User) {
    const now = new Date();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: now, lastSeenAt: now, otpHash: null, otpExpiresAt: null, otpAttempts: 0 },
    });
    const roles = [user.role, ...user.extraRoles.filter((r) => r !== user.role)];
    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role, roles, region: user.region, org: user.organizationId });
    return {
      accessToken,
      user: { id: user.id, fullName: user.fullName, email: user.email, role: user.role, roles, region: user.region, language: user.language, driverId: user.driverId },
    };
  }

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    this.assertNotLocked(user);
    if (!user || !user.active || !(await bcrypt.compare(password, user.passwordHash))) {
      await this.failed(user);
      throw new UnauthorizedException('Invalid email or password');
    }
    if (user.role === Role.APPLICANT || !this.otpEnabled) return this.session(user);

    // Staff: password is right; a one-time code completes the sign-in.
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.user.update({
      where: { id: user.id },
      data: { otpHash: this.otpDigest(user.id, code), otpExpiresAt: new Date(Date.now() + OTP_MINUTES * 60_000), otpAttempts: 0 },
    });
    await this.notifications.notify('security.signin_code', { name: user.fullName, email: user.email }, { code, minutes: OTP_MINUTES }, { entity: 'User', entityId: user.id });
    const challenge = await this.jwt.signAsync({ sub: user.id, purpose: 'otp' }, { expiresIn: `${OTP_MINUTES}m` });
    return { otpRequired: true, challenge, sentTo: user.email.replace(/^(.).*(@.*)$/, '$1•••$2') };
  }

  async verifyOtp(dto: OtpDto) {
    let sub: string;
    try {
      const p = await this.jwt.verifyAsync(dto.challenge);
      if (p.purpose !== 'otp') throw new Error();
      sub = p.sub;
    } catch {
      throw new UnauthorizedException('The sign-in attempt has expired — enter your password again');
    }
    const user = await this.prisma.user.findUnique({ where: { id: sub } });
    this.assertNotLocked(user);
    if (!user?.active || !user.otpHash || !user.otpExpiresAt || user.otpExpiresAt < new Date()) {
      throw new UnauthorizedException('The code has expired — enter your password again');
    }
    const expected = Buffer.from(user.otpHash, 'hex');
    const given = Buffer.from(this.otpDigest(user.id, dto.code), 'hex');
    if (!timingSafeEqual(expected, given)) {
      const attempts = user.otpAttempts + 1;
      await this.prisma.user.update({ where: { id: user.id }, data: { otpAttempts: attempts, ...(attempts >= MAX_OTP_ATTEMPTS ? { otpHash: null } : {}) } });
      await this.failed(user);
      throw new UnauthorizedException(attempts >= MAX_OTP_ATTEMPTS ? 'Too many wrong codes — enter your password again' : 'Wrong code');
    }
    return this.session(user);
  }

  /** Traffic police app: officer ID + PIN (W9.1). The PIN is set once after a full sign-in. */
  async officerLogin(dto: OfficerLoginDto) {
    const user = await this.prisma.user.findUnique({ where: { officerId: dto.officerId.trim().toUpperCase() } });
    this.assertNotLocked(user);
    const policeRoles: Role[] = [Role.TRAFFIC_POLICE, Role.POLICE_SUPERVISOR];
    if (!user || !user.active || !user.pinHash || !policeRoles.includes(user.role) || !(await bcrypt.compare(dto.pin, user.pinHash))) {
      await this.failed(user);
      throw new UnauthorizedException('Invalid officer ID or PIN');
    }
    return this.session(user);
  }

  async setPin(actor: AuthUser, dto: SetPinDto) {
    const user = await this.prisma.user.findUnique({ where: { id: actor.id } });
    if (!user || (user.role !== Role.TRAFFIC_POLICE && user.role !== Role.POLICE_SUPERVISOR)) throw new ForbiddenException('Only traffic police officers use an app PIN');
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash))) throw new BadRequestException('Current password is not correct');
    if (WEAK_PINS.test(dto.pin)) throw new BadRequestException('Choose a PIN that is not a sequence or a repeated digit');
    const officerId = dto.officerId.trim().toUpperCase();
    const clash = await this.prisma.user.findFirst({ where: { officerId, id: { not: user.id } } });
    if (clash) throw new BadRequestException('This officer ID belongs to another account');
    await this.prisma.user.update({ where: { id: user.id }, data: { officerId, pinHash: await bcrypt.hash(dto.pin, 12) } });
    return { officerId, pinSet: true };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !(await bcrypt.compare(dto.currentPassword, user.passwordHash))) throw new BadRequestException('Current password is not correct');
    if (await bcrypt.compare(dto.newPassword, user.passwordHash)) throw new BadRequestException('Choose a password you have not used');
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(dto.newPassword, 12), passwordChangedAt: new Date() } });
    return { changed: true };
  }

  /** Disables staff accounts unused for ACCOUNT_INACTIVITY_DAYS (W10.1). Applicant accounts are kept. */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async disableInactive() {
    const days = Number(this.config.get('ACCOUNT_INACTIVITY_DAYS') ?? ACCOUNT_INACTIVITY_DAYS);
    const cutoff = new Date(Date.now() - days * 864e5);
    const stale = await this.prisma.user.findMany({
      where: {
        active: true,
        role: { notIn: [Role.APPLICANT, Role.MOL_ADMIN] },
        OR: [{ lastLoginAt: { lt: cutoff } }, { lastLoginAt: null, createdAt: { lt: cutoff } }],
      },
      select: { id: true, email: true },
    });
    for (const u of stale) {
      await this.prisma.user.update({ where: { id: u.id }, data: { active: false } });
      await this.audit.log({ action: 'ACCOUNT_DISABLED_INACTIVE', entity: 'User', entityId: u.id, details: { days } });
    }
    if (stale.length) this.logger.log(`Disabled ${stale.length} account(s) unused for ${days} days`);
    return { disabled: stale.length, days };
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

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Public()
  @Post('verify-otp')
  verifyOtp(@Body() dto: OtpDto) {
    return this.auth.verifyOtp(dto);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Public()
  @Post('officer-login')
  officerLogin(@Body() dto: OfficerLoginDto) {
    return this.auth.officerLogin(dto);
  }

  @ApiBearerAuth()
  @Roles(Role.TRAFFIC_POLICE, Role.POLICE_SUPERVISOR)
  @Post('pin')
  setPin(@CurrentUser() user: AuthUser, @Body() dto: SetPinDto) {
    return this.auth.setPin(user, dto);
  }

  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const u = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true, fullName: true, email: true, role: true, extraRoles: true, region: true, language: true, organization: true,
        lastLoginAt: true, passwordChangedAt: true, driverId: true, officerId: true,
      },
    });
    return u && { ...u, roles: [u.role, ...u.extraRoles.filter((r) => r !== u.role)] };
  }

  @ApiBearerAuth()
  @Post('change-password')
  changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(user.id, dto);
  }

  @ApiBearerAuth()
  @Roles(Role.MOL_ADMIN)
  @Post('jobs/disable-inactive')
  disableInactive() {
    return this.auth.disableInactive();
  }
}

@Module({ controllers: [AuthController], providers: [AuthService], exports: [AuthService] })
export class AuthModule {}
