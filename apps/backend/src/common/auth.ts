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

export interface AuthUser {
  id: string;
  role: Role;
  region?: string | null;
  organizationId?: string | null;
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
  constructor(private readonly jwt: JwtService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;

    if (token) {
      try {
        const p = await this.jwt.verifyAsync(token);
        req.user = { id: p.sub, role: p.role, region: p.region, organizationId: p.org } as AuthUser;
      } catch {
        throw new UnauthorizedException('Invalid or expired token');
      }
    }

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (!req.user) throw new UnauthorizedException();

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, targets);
    if (roles?.length && req.user.role !== Role.MOL_ADMIN && !roles.includes(req.user.role)) {
      throw new ForbiddenException(`Role ${req.user.role} may not perform this action`);
    }
    return true;
  }
}
