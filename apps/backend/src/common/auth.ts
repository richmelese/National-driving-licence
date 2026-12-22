import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { STAFF_IDLE_TIMEOUT_MINUTES } from '@dms/shared';
import { PrismaService } from '../prisma/prisma.service';

export interface AuthUser {
  id: string;
  /** Primary role. */
  role: Role;
  /** Every role the person holds (primary first). */
  roles?: Role[];
  region?: string | null;
  organizationId?: string | null;
}

/** True when the user holds any of the roles (MOL_ADMIN holds all). */
export function userHas(user: AuthUser | undefined, ...roles: Role[]): boolean {
  if (!user) return false;
  const held = user.roles ?? [user.role];
  return held.includes(Role.MOL_ADMIN) || roles.some((r) => held.includes(r));
}

const IS_PUBLIC = 'isPublic';
const ROLES = 'roles';

/** Endpoint reachable without a token (public verification, login). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** Restrict an endpoint to the given roles. MOL_ADMIN is always allowed. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;

    if (token) {
      try {
        const p = await this.jwt.verifyAsync(token);
        if (p.purpose) throw new Error('not an access token');
        req.user = { id: p.sub, role: p.role, roles: p.roles ?? [p.role], region: p.region, organizationId: p.org } as AuthUser;
      } catch {
        throw new UnauthorizedException('Invalid or expired token');
      }
      await this.checkSession(req.user);
    }

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (!req.user) throw new UnauthorizedException();

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, targets);
    if (roles?.length && !userHas(req.user, ...roles)) {
      throw new ForbiddenException(`Role ${req.user.role} may not perform this action`);
    }
    return true;
  }

  /**
   * Disabled accounts lose access at once (W10.1), and staff sessions end after the idle timeout (§12).
   * Activity is recorded at most once a minute to keep writes low.
   */
  private async checkSession(user: AuthUser) {
    const u = await this.prisma.user.findUnique({ where: { id: user.id }, select: { active: true, lastSeenAt: true, role: true } });
    if (!u?.active) throw new UnauthorizedException('Account disabled');
    const now = Date.now();
    const idleMinutes = Number(process.env.STAFF_IDLE_TIMEOUT_MINUTES ?? STAFF_IDLE_TIMEOUT_MINUTES);
    if (u.role !== Role.APPLICANT && u.lastSeenAt && now - u.lastSeenAt.getTime() > idleMinutes * 60_000) {
      throw new UnauthorizedException(`Session ended after ${idleMinutes} minutes of inactivity — please sign in again`);
    }
    if (!u.lastSeenAt || now - u.lastSeenAt.getTime() > 60_000) {
      await this.prisma.user.update({ where: { id: user.id }, data: { lastSeenAt: new Date(now) } });
    }
  }
}
