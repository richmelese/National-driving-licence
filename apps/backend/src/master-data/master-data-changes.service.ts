import { BadRequestException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ChangeStatus, MasterDataChange, Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertCanApprove,
  categorySnapshot,
  ChangeEntity,
  checkCategoryPayload,
  checkEffectiveFrom,
  CODE_PATTERN,
  FEE_CODE_PATTERN,
  isDue,
  parseConversionKey,
  validatePayload,
  versionBoundary,
} from './change-logic';
import { MasterDataService } from './master-data.service';

type Tx = Prisma.TransactionClient;

export interface ProposeInput {
  entity: ChangeEntity;
  key: string;
  payload: Record<string, unknown>;
  reason: string;
  effectiveFrom: string;
}

export interface ChangeFilter {
  status?: ChangeStatus;
  entity?: string;
  key?: string;
}

const json = (v: unknown) => (v === null || v === undefined ? Prisma.JsonNull : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));

/**
 * Master-data change control (W10.3): a master data manager proposes, a second manager or the licensing
 * supervisor approves with an effective date, and the change is applied from that date. Category rules keep
 * every version so past records are judged by the rule then in force.
 */
@Injectable()
export class MasterDataChangeService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MasterDataChangeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly master: MasterDataService,
  ) {}

  async onApplicationBootstrap() {
    // Catch up on changes that fell due while the service was down.
    try {
      await this.applyDue();
    } catch (e) {
      this.logger.warn(`Applying due master-data changes at start-up failed: ${(e as Error).message}`);
    }
  }

  /** Current value of the item a change targets, or null when the change creates it. */
  private async current(db: Tx | PrismaService, entity: ChangeEntity, key: string): Promise<Record<string, unknown> | null> {
    switch (entity) {
      case 'CATEGORY_RULE': {
        const r = await db.categoryRule.findUnique({ where: { category: key } });
        return r ? categorySnapshot(r as unknown as Record<string, unknown>) : null;
      }
      case 'LICENCE_CODE': {
        const r = await db.licenceCodeDef.findUnique({ where: { code: key } });
        return r ? { description: r.description, medical: r.medical, active: r.active } : null;
      }
      case 'FEE': {
        const r = await db.feeSchedule.findUnique({ where: { code: key } });
        return r ? { description: r.description, amount: r.amount, active: r.active } : null;
      }
      case 'LEGACY_CONVERSION_RULE': {
        const r = await db.legacyConversionRule.findUnique({ where: { legalBasis_legacyCategory_newCategory: parseConversionKey(key) } });
        return r ? { restrictionCode: r.restrictionCode, note: r.note } : null;
      }
    }
  }

  /** Entity-specific checks against the current state; shared by proposal and application. */
  private checkAgainst(entity: ChangeEntity, key: string, payload: Record<string, unknown>, current: Record<string, unknown> | null) {
    switch (entity) {
      case 'CATEGORY_RULE':
        checkCategoryPayload(key, payload as { requires?: string[] });
        if (!current) throw new NotFoundException(`Unknown category ${key}`);
        return;
      case 'LICENCE_CODE':
        if (!current) {
          if (!CODE_PATTERN.test(key)) throw new BadRequestException('Code must be 1–4 capital letters or digits');
          if (!payload.description) throw new BadRequestException(`New code ${key} needs a description`);
        }
        return;
      case 'FEE':
        if (!current) {
          if (!FEE_CODE_PATTERN.test(key)) throw new BadRequestException('Fee code must be 3–40 capital letters, digits or underscores');
          if (!payload.description || payload.amount === undefined) throw new BadRequestException(`New fee ${key} needs a description and an amount`);
        }
        return;
      case 'LEGACY_CONVERSION_RULE':
        parseConversionKey(key);
        if (payload.remove && !current) throw new NotFoundException(`No conversion rule ${key} to remove`);
        return;
    }
  }

  async propose(dto: ProposeInput, actor: AuthUser) {
    const payload = validatePayload(dto.entity, dto.payload);
    const key = dto.entity === 'LICENCE_CODE' || dto.entity === 'FEE' ? dto.key.trim().toUpperCase() : dto.key.trim();
    const effectiveFrom = checkEffectiveFrom(dto.effectiveFrom);
    const previous = await this.current(this.prisma, dto.entity, key);
    this.checkAgainst(dto.entity, key, payload, previous);
    const open = await this.prisma.masterDataChange.findFirst({
      where: { entity: dto.entity, key, status: { in: [ChangeStatus.PENDING, ChangeStatus.APPROVED] } },
    });
    if (open) throw new BadRequestException(`${dto.entity} ${key} already has an open change (${open.status}, ${open.id}); decide or withdraw it first`);
    const c = await this.prisma.masterDataChange.create({
      data: { entity: dto.entity, key, payload: json(payload), previous: json(previous), reason: dto.reason.trim(), effectiveFrom, proposedById: actor.id },
    });
    return (await this.withPeople([c]))[0];
  }

  async list(f: ChangeFilter) {
    const rows = await this.prisma.masterDataChange.findMany({
      where: { status: f.status, entity: f.entity, key: f.key },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return this.withPeople(rows);
  }

  async get(id: string) {
    const c = await this.prisma.masterDataChange.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Change not found');
    return (await this.withPeople([c]))[0];
  }

  /** Second-person approval; the approver may set (or confirm) the effective date. Due changes apply at once. */
  async approve(id: string, actor: AuthUser, opts: { note?: string; effectiveFrom?: string } = {}) {
    const c = await this.prisma.masterDataChange.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Change not found');
    assertCanApprove(c, actor);
    const effectiveFrom = opts.effectiveFrom ? checkEffectiveFrom(opts.effectiveFrom) : c.effectiveFrom;
    const done = await this.prisma.masterDataChange.updateMany({
      where: { id, status: ChangeStatus.PENDING },
      data: { status: ChangeStatus.APPROVED, decidedById: actor.id, decidedAt: new Date(), decisionNote: opts.note?.trim() || null, effectiveFrom },
    });
    if (!done.count) throw new BadRequestException('Change was decided by someone else in the meantime');
    const approved = await this.prisma.masterDataChange.findUniqueOrThrow({ where: { id } });
    if (isDue(approved)) await this.apply(approved);
    return this.get(id);
  }

  /** Rejects a pending change, or withdraws an approved change that has not yet taken effect. */
  async reject(id: string, actor: AuthUser, note: string) {
    const c = await this.prisma.masterDataChange.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Change not found');
    if (c.status !== ChangeStatus.PENDING && c.status !== ChangeStatus.APPROVED) throw new BadRequestException(`Change is already ${c.status}`);
    const done = await this.prisma.masterDataChange.updateMany({
      where: { id, status: c.status },
      data: { status: ChangeStatus.REJECTED, decidedById: actor.id, decidedAt: new Date(), decisionNote: note.trim() },
    });
    if (!done.count) throw new BadRequestException('Change was decided by someone else in the meantime');
    return this.get(id);
  }

  /** Daily job: applies every approved change whose effective date has arrived, oldest effective date first. */
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async applyDue(now = new Date()) {
    const due = await this.prisma.masterDataChange.findMany({
      where: { status: ChangeStatus.APPROVED, effectiveFrom: { lte: now } },
      orderBy: [{ effectiveFrom: 'asc' }, { decidedAt: 'asc' }],
    });
    const applied: string[] = [];
    const failed: { id: string; error: string }[] = [];
    for (const c of due) {
      try {
        if (await this.apply(c)) applied.push(c.id);
      } catch (e) {
        failed.push({ id: c.id, error: (e as Error).message });
        this.logger.error(`Master-data change ${c.id} (${c.entity} ${c.key}) could not be applied: ${(e as Error).message}`);
      }
    }
    if (applied.length) this.logger.log(`Applied ${applied.length} master-data change(s)`);
    return { applied, failed, checked: due.length };
  }

  /** Applies one approved change in a transaction. Returns false if another worker already applied it. */
  async apply(change: MasterDataChange): Promise<boolean> {
    const entity = change.entity as ChangeEntity;
    const payload = validatePayload(entity, change.payload);
    const now = new Date();
    const ok = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.masterDataChange.updateMany({ where: { id: change.id, status: ChangeStatus.APPROVED }, data: { status: ChangeStatus.APPLIED, appliedAt: now } });
      if (!claimed.count) return false;
      const previous = await this.current(tx, entity, change.key);
      this.checkAgainst(entity, change.key, payload, previous);
      await this.write(tx, change, entity, payload, previous);
      await tx.masterDataChange.update({ where: { id: change.id }, data: { previous: json(previous) } });
      return true;
    });
    if (ok) this.master.invalidate();
    return ok;
  }

  private async write(tx: Tx, change: MasterDataChange, entity: ChangeEntity, payload: Record<string, unknown>, previous: Record<string, unknown> | null) {
    const key = change.key;
    switch (entity) {
      case 'CATEGORY_RULE': {
        let open = await tx.categoryRuleVersion.findFirst({ where: { category: key, validTo: null }, orderBy: { validFrom: 'desc' } });
        if (!open) open = await tx.categoryRuleVersion.create({ data: { category: key, data: json(previous), validFrom: new Date(0) } });
        const boundary = versionBoundary(open, change.effectiveFrom);
        await tx.categoryRuleVersion.update({ where: { id: open.id }, data: { validTo: boundary } });
        const updated = await tx.categoryRule.update({ where: { category: key }, data: { ...(payload as Prisma.CategoryRuleUpdateInput), updatedById: change.decidedById ?? change.proposedById } });
        await tx.categoryRuleVersion.create({
          data: { category: key, data: json(categorySnapshot(updated as unknown as Record<string, unknown>)), validFrom: boundary, changeId: change.id },
        });
        return;
      }
      case 'LICENCE_CODE': {
        const p = payload as { description?: string; medical?: boolean; active?: boolean };
        if (previous) await tx.licenceCodeDef.update({ where: { code: key }, data: p });
        else await tx.licenceCodeDef.create({ data: { code: key, description: p.description!, medical: !!p.medical, active: p.active ?? true } });
        return;
      }
      case 'FEE': {
        const p = payload as { description?: string; amount?: number; active?: boolean };
        if (previous) await tx.feeSchedule.update({ where: { code: key }, data: p });
        else await tx.feeSchedule.create({ data: { code: key, description: p.description!, amount: p.amount!, active: p.active ?? true } });
        return;
      }
      case 'LEGACY_CONVERSION_RULE': {
        const where = { legalBasis_legacyCategory_newCategory: parseConversionKey(key) };
        const p = payload as { restrictionCode?: string; note?: string; remove?: boolean };
        if (p.remove) await tx.legacyConversionRule.delete({ where });
        else {
          const data = { restrictionCode: p.restrictionCode, note: p.note };
          await tx.legacyConversionRule.upsert({ where, update: data, create: { ...parseConversionKey(key), ...data } });
        }
        return;
      }
    }
  }

  private async withPeople(rows: MasterDataChange[]) {
    const ids = [...new Set(rows.flatMap((r) => [r.proposedById, r.decidedById]).filter((x): x is string => !!x))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, email: true } }) : [];
    const byId = new Map(users.map((u) => [u.id, u]));
    return rows.map((r) => ({ ...r, proposedBy: byId.get(r.proposedById) ?? null, decidedBy: r.decidedById ? byId.get(r.decidedById) ?? null : null }));
  }
}
