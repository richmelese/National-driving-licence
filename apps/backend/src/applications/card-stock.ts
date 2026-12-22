import { BadRequestException, Body, Controller, Get, Injectable, Module, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CardStockBatch, Prisma, Role } from '@prisma/client';
import { AuditService } from '../common/audit';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { AppException } from '../common/errors';
import { assertRegion, isRegional, scopedRegion } from '../licences/licence-access';
import { PrismaService } from '../prisma/prisma.service';
import { CardStockBatchDto } from './applications.dto';

type Db = PrismaService | Prisma.TransactionClient;

/** Running number of a serial inside a batch (prefix + digits), or null when it is not of that batch. */
export function serialNumberIn(batch: Pick<CardStockBatch, 'prefix' | 'serialFrom' | 'serialTo'>, serial: string): number | null {
  const s = serial.toUpperCase();
  const prefix = batch.prefix.toUpperCase();
  if (!s.startsWith(prefix)) return null;
  const rest = s.slice(prefix.length);
  if (!/^\d{1,12}$/.test(rest)) return null;
  const n = Number(rest);
  return n >= batch.serialFrom && n <= batch.serialTo ? n : null;
}

const fmt = (b: Pick<CardStockBatch, 'prefix'>, n: number) => `${b.prefix}${n}`;

/**
 * Blank card stock accounting: each region registers the pre-numbered batches it received, and
 * every serial is accounted for as printed (on an application), spoiled (reprint override) or
 * remaining. Printing refuses a serial outside the region's batches once the region has any.
 */
@Injectable()
export class CardStockService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async create(dto: CardStockBatchDto, actor: AuthUser) {
    const region = isRegional(actor) ? actor.region! : dto.region.trim();
    assertRegion(actor, dto.region.trim(), 'card stock batch');
    if (dto.serialTo < dto.serialFrom) throw new BadRequestException('serialTo must not be below serialFrom');
    const prefix = (dto.prefix ?? '').toUpperCase();
    const overlap = await this.prisma.cardStockBatch.findFirst({ where: { prefix, serialFrom: { lte: dto.serialTo }, serialTo: { gte: dto.serialFrom } } });
    if (overlap) {
      throw AppException.conflict('CARD_STOCK_OVERLAP', `Serials ${fmt(overlap, overlap.serialFrom)}–${fmt(overlap, overlap.serialTo)} are already registered (${overlap.region})`, { batchId: overlap.id, region: overlap.region });
    }
    const batch = await this.prisma.cardStockBatch.create({
      data: { region, prefix, serialFrom: dto.serialFrom, serialTo: dto.serialTo, receivedAt: dto.receivedAt ? new Date(dto.receivedAt) : new Date(), receivedById: actor.id, note: dto.note },
    });
    void this.audit.log({ actor, action: 'CARD_STOCK_RECEIVED', entity: 'CardStockBatch', entityId: batch.id, details: { region, prefix, serialFrom: dto.serialFrom, serialTo: dto.serialTo } });
    return (await this.count([batch]))[0];
  }

  async summary(region: string | undefined, actor: AuthUser) {
    const batches = await this.prisma.cardStockBatch.findMany({ where: { region: scopedRegion(actor, region) }, orderBy: [{ region: 'asc' }, { receivedAt: 'asc' }] });
    const items = await this.count(batches);
    const totals = items.reduce((t, b) => ({ total: t.total + b.total, used: t.used + b.used, spoiled: t.spoiled + b.spoiled, remaining: t.remaining + b.remaining }), { total: 0, used: 0, spoiled: 0, remaining: 0 });
    return { items, totals };
  }

  private async count(batches: CardStockBatch[]) {
    const prefixes = [...new Set(batches.map((b) => b.prefix))];
    const [printed, spoiled] = prefixes.length
      ? await Promise.all([
          this.prisma.licenceApplication.findMany({ where: { OR: prefixes.map((p) => ({ cardSerial: { startsWith: p } })) }, select: { cardSerial: true } }),
          this.prisma.cardReprint.findMany({ where: { OR: prefixes.map((p) => ({ oldSerial: { startsWith: p } })) }, select: { oldSerial: true } }),
        ])
      : [[], []];
    return batches.map((b) => {
      const used = printed.filter((a) => a.cardSerial && serialNumberIn(b, a.cardSerial) !== null).length;
      const spoilt = spoiled.filter((r) => serialNumberIn(b, r.oldSerial) !== null).length;
      const total = b.serialTo - b.serialFrom + 1;
      return {
        id: b.id,
        region: b.region,
        prefix: b.prefix,
        serialFrom: b.serialFrom,
        serialTo: b.serialTo,
        firstSerial: fmt(b, b.serialFrom),
        lastSerial: fmt(b, b.serialTo),
        receivedAt: b.receivedAt,
        note: b.note,
        total,
        used,
        spoiled: spoilt,
        remaining: Math.max(0, total - used - spoilt),
      };
    });
  }

  /**
   * Refuses a serial that is not in a registered batch of the region. Regions that have not
   * registered any batch yet are not checked (existing data, gradual roll-out).
   */
  async assertInStock(serial: string, region: string | null | undefined, db: Db = this.prisma) {
    if (!region) return;
    const batches = await db.cardStockBatch.findMany({ where: { region } });
    if (!batches.length) return;
    if (batches.some((b) => serialNumberIn(b, serial) !== null)) return;
    throw AppException.conflict('CARD_SERIAL_NOT_IN_STOCK', `Card serial ${serial} is not in a card stock batch registered for ${region}`, { serial, region });
  }
}

@ApiTags('card-stock')
@ApiBearerAuth()
@Controller('card-stock')
export class CardStockController {
  constructor(private readonly stock: CardStockService) {}

  @Roles(Role.LICENSING_SUPERVISOR, Role.REGIONAL_SUPERVISOR, Role.MOL_ADMIN)
  @Post('batches')
  create(@Body() dto: CardStockBatchDto, @CurrentUser() u: AuthUser) {
    return this.stock.create(dto, u);
  }

  @Roles(Role.LICENSING_SUPERVISOR, Role.REGIONAL_SUPERVISOR, Role.MOL_ADMIN, Role.CARD_PRINTER, Role.LICENSING_APPROVER)
  @Get('summary')
  summary(@Query('region') region: string | undefined, @CurrentUser() u: AuthUser) {
    return this.stock.summary(region, u);
  }
}

@Module({ controllers: [CardStockController], providers: [CardStockService], exports: [CardStockService] })
export class CardStockModule {}
