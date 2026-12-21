import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Observable, tap } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from './auth';

const REDACT = new Set(['password', 'faydaNumber', 'findings', 'token']);

function redact(body: unknown): Prisma.InputJsonValue | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) out[k] = REDACT.has(k) ? '[redacted]' : v;
  return out as Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  log(entry: { actor?: AuthUser; action: string; entity?: string; entityId?: string; details?: Prisma.InputJsonValue; ip?: string }) {
    return this.prisma.auditLog
      .create({
        data: {
          actorId: entry.actor?.id,
          role: entry.actor?.role,
          action: entry.action,
          entity: entry.entity,
          entityId: entry.entityId,
          details: entry.details,
          ip: entry.ip,
        },
      })
      .catch(() => undefined);
  }
}

/** Records every state-changing request (§6 Audit: full audit trail of issuance, approval, changes). */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest();
    if (req.method === 'GET') return next.handle();
    return next.handle().pipe(
      tap((result: any) => {
        void this.audit.log({
          actor: req.user,
          action: `${req.method} ${req.route?.path ?? req.url}`,
          entity: ctx.getClass().name.replace('Controller', ''),
          entityId: (result && typeof result === 'object' && 'id' in result ? String(result.id) : undefined) ?? req.params?.id,
          details: redact(req.body),
          ip: req.ip,
        });
      }),
    );
  }
}
