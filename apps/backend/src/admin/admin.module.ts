import { Body, Controller, Get, Module, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OrganizationType, Role } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { IsBoolean, IsDateString, IsEmail, IsEnum, IsOptional, IsString, Matches, MinLength } from 'class-validator';
import { Roles } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';

class CreateUserDto {
  @IsEmail() email!: string;
  /** Password policy: 10+ characters with upper and lower case letters, a digit and a symbol. */
  @IsString() @MinLength(10) @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9])/, { message: 'Password needs upper and lower case letters, a digit and a symbol' }) password!: string;
  @IsString() fullName!: string;
  @IsEnum(Role) role!: Role;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() organizationId?: string;
  @IsOptional() @IsString() language?: string;
  @IsOptional() @IsString() professionalLicenceNo?: string;
  @IsOptional() @IsDateString() professionalLicenceExpiresAt?: string;
}

class UpdateUserDto {
  @IsOptional() @IsBoolean() active?: boolean;
  @IsOptional() @IsEnum(Role) role?: Role;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() organizationId?: string;
  /** Examiner licence (§5.4.2). */
  @IsOptional() @IsString() professionalLicenceNo?: string;
  @IsOptional() @IsDateString() professionalLicenceExpiresAt?: string;
}

class CreateOrgDto {
  @IsString() name!: string;
  @IsEnum(OrganizationType) type!: OrganizationType;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() registrationNumber?: string;
}

const USER_SELECT = { id: true, email: true, fullName: true, role: true, region: true, active: true, professionalLicenceNo: true, professionalLicenceExpiresAt: true, failedLogins: true, lockedUntil: true, lastLoginAt: true, organization: { select: { id: true, name: true, type: true } } };

@ApiTags('admin')
@ApiBearerAuth()
@Roles(Role.MOL_ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('users')
  users() {
    return this.prisma.user.findMany({ select: USER_SELECT, orderBy: { createdAt: 'desc' } });
  }

  @Post('users')
  async createUser(@Body() dto: CreateUserDto) {
    const { password, ...rest } = dto;
    return this.prisma.user.create({
      data: { ...rest, professionalLicenceExpiresAt: dto.professionalLicenceExpiresAt ? new Date(dto.professionalLicenceExpiresAt) : undefined, email: dto.email.toLowerCase(), passwordHash: await bcrypt.hash(password, 12) },
      select: USER_SELECT,
    });
  }

  @Patch('users/:id')
  updateUser(@Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.prisma.user.update({
      where: { id },
      data: { ...dto, professionalLicenceExpiresAt: dto.professionalLicenceExpiresAt ? new Date(dto.professionalLicenceExpiresAt) : undefined },
      select: USER_SELECT,
    });
  }

  /** Clears a lockout after repeated failed sign-ins. */
  @Post('users/:id/unlock')
  unlock(@Param('id') id: string) {
    return this.prisma.user.update({ where: { id }, data: { failedLogins: 0, lockedUntil: null }, select: USER_SELECT });
  }

  /** Outbox of SMS and e-mail notifications. */
  @Get('notifications')
  notifications(@Query('channel') channel?: string, @Query('take') take = '100') {
    return this.prisma.notification.findMany({ where: { channel: channel || undefined }, orderBy: { at: 'desc' }, take: Math.min(Number(take) || 100, 500) });
  }

  @Get('organizations')
  organizations(@Query('type') type?: OrganizationType) {
    return this.prisma.organization.findMany({ where: type ? { type } : undefined, orderBy: { name: 'asc' } });
  }

  @Post('organizations')
  createOrganization(@Body() dto: CreateOrgDto) {
    return this.prisma.organization.create({ data: dto });
  }

  @Get('audit')
  audit(@Query('entity') entity?: string, @Query('entityId') entityId?: string, @Query('take') take = '100') {
    return this.prisma.auditLog.findMany({
      where: { entity: entity || undefined, entityId: entityId || undefined },
      orderBy: { at: 'desc' },
      take: Math.min(Number(take) || 100, 500),
    });
  }
}

@Module({ controllers: [AdminController] })
export class AdminModule {}
