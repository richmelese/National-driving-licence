import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/**
 * SMS and e-mail notifications (§4 Shared platform services). Every message is stored in the
 * Notification outbox so it can be audited and retried; plug the SMS gateway / mail provider
 * into `deliver` once selected.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');
  constructor(private readonly prisma: PrismaService) {}

  async sms(phone: string | null | undefined, message: string, ref?: { entity?: string; entityId?: string }) {
    if (!phone) return;
    await this.deliver('SMS', phone, message, ref);
  }

  async email(address: string | null | undefined, message: string, ref?: { entity?: string; entityId?: string }) {
    if (!address) return;
    await this.deliver('EMAIL', address, message, ref);
  }

  private async deliver(channel: 'SMS' | 'EMAIL', recipient: string, message: string, ref?: { entity?: string; entityId?: string }) {
    this.logger.log(`${channel} → ${recipient}: ${message}`);
    await this.prisma.notification
      .create({ data: { channel, recipient, message, entity: ref?.entity, entityId: ref?.entityId } })
      .catch((e) => this.logger.error(`Could not store notification: ${e}`));
  }
}
