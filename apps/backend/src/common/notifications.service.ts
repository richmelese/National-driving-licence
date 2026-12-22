import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { COMMON_VARS, emailHtml, fill, NotificationStyle, TEMPLATE_BY_KEY, TemplateDef } from './notification-catalog';

export interface Recipient {
  phone?: string | null;
  email?: string | null;
  name?: string | null;
}
type Ref = { entity?: string; entityId?: string };
type Vars = Record<string, string | number | null | undefined>;

export interface ResolvedTemplate {
  def: TemplateDef;
  smsEnabled: boolean;
  emailEnabled: boolean;
  smsBody: string;
  emailSubject: string;
  emailBody: string;
  style: NotificationStyle;
  customized: boolean;
  updatedAt: Date | null;
  updatedById: string | null;
}

export interface Settings {
  senderName: string;
  smsSignature: string;
  supportPhone: string;
  emailFooter: string;
}

const DEFAULT_SETTINGS: Settings = {
  senderName: 'Ministry of Logistics',
  smsSignature: 'MoL',
  supportPhone: '',
  emailFooter: 'This is an automatic message from the National Driver Licensing & Window Tint Permit System. Please do not reply.',
};

/**
 * SMS and e-mail notifications (§4 Shared platform services). Messages are built from templates the
 * administrator can edit (Administration → Message templates). Every message is stored in the
 * Notification outbox so it can be audited and resent; plug the SMS gateway / mail provider into
 * `deliver` once selected.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');
  private cache: { at: number; templates: Map<string, ResolvedTemplate>; settings: Settings } | null = null;
  constructor(private readonly prisma: PrismaService) {}

  /** Sends the event's message on every channel the template has switched on and the recipient can receive. */
  async notify(key: string, to: Recipient, vars: Vars, ref?: Ref) {
    try {
      const { templates, settings } = await this.load();
      const t = templates.get(key);
      if (!t) {
        this.logger.error(`Unknown notification template ${key}`);
        return;
      }
      const all = this.vars(settings, to, vars);
      if (t.smsEnabled && to.phone) await this.deliver('SMS', to.phone, this.smsText(t.smsBody, all, settings), { ...ref, template: key });
      if (t.emailEnabled && to.email) {
        const subject = fill(t.emailSubject, all);
        const body = fill(t.emailBody, all);
        await this.deliver('EMAIL', to.email, body, { ...ref, template: key, subject, html: emailHtml(t.style, subject, body, settings) });
      }
    } catch (e) {
      // A message must never break the business action that triggered it.
      this.logger.error(`Notification ${key} failed: ${e}`);
    }
  }

  /** Plain SMS without a template (kept for callers outside the catalogue). */
  async sms(phone: string | null | undefined, message: string, ref?: Ref) {
    if (!phone) return;
    await this.deliver('SMS', phone, message, ref);
  }

  /** Plain e-mail without a template (kept for callers outside the catalogue). */
  async email(address: string | null | undefined, message: string, ref?: Ref) {
    if (!address) return;
    await this.deliver('EMAIL', address, message, ref);
  }

  /** Sends a stored message again (e.g. after a gateway failure); the outbox keeps both entries. */
  async resend(id: string) {
    const n = await this.prisma.notification.findUnique({ where: { id } });
    if (!n) return null;
    await this.deliver(n.channel === 'SMS' ? 'SMS' : 'EMAIL', n.recipient, n.message, {
      entity: n.entity ?? undefined,
      entityId: n.entityId ?? undefined,
      template: n.template ?? undefined,
      subject: n.subject ?? undefined,
    });
    return { resent: true, channel: n.channel, recipient: n.recipient };
  }

  // ─────────── Templates (used by the admin screens) ───────────

  async templates() {
    return (await this.load()).templates;
  }

  async settings() {
    return (await this.load()).settings;
  }

  /** Call after an admin edit so the next message uses the new text. */
  invalidate() {
    this.cache = null;
  }

  /** Renders a template with sample (or given) values, without sending anything. */
  render(t: Pick<ResolvedTemplate, 'smsBody' | 'emailSubject' | 'emailBody' | 'style'> & { def: TemplateDef }, settings: Settings, vars?: Vars) {
    const all = this.vars(settings, { name: COMMON_VARS.name }, { ...t.def.vars, ...(vars ?? {}) });
    const subject = fill(t.emailSubject, all);
    const body = fill(t.emailBody, all);
    return { sms: this.smsText(t.smsBody, all, settings), emailSubject: subject, emailBody: body, emailHtml: emailHtml(t.style, subject, body, settings) };
  }

  /** Sends the sample message of a template to a test phone / address (marked TEST in the outbox). */
  async sendTest(key: string, to: Recipient) {
    const { templates, settings } = await this.load();
    const t = templates.get(key);
    if (!t) return null;
    const r = this.render(t, settings);
    const sent: string[] = [];
    if (to.phone) {
      await this.deliver('SMS', to.phone, r.sms, { template: key, entity: 'TEST' });
      sent.push('SMS');
    }
    if (to.email) {
      await this.deliver('EMAIL', to.email, r.emailBody, { template: key, entity: 'TEST', subject: `[TEST] ${r.emailSubject}`, html: r.emailHtml });
      sent.push('EMAIL');
    }
    return { sent };
  }

  // ─────────── Internals ───────────

  private vars(settings: Settings, to: Recipient, vars: Vars): Vars {
    return {
      ...COMMON_VARS,
      today: new Date().toISOString().slice(0, 10),
      senderName: settings.senderName,
      supportPhone: settings.supportPhone,
      name: to.name || 'Sir/Madam',
      ...vars,
    };
  }

  private smsText(body: string, vars: Vars, settings: Settings) {
    const text = fill(body, vars).replace(/\s{2,}/g, ' ').trim();
    // Plain "-" keeps Latin-script SMS in the GSM alphabet (160 characters per part, not 70).
    return settings.smsSignature ? `${text} - ${settings.smsSignature}` : text;
  }

  private async load() {
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache;
    const [rows, s] = await Promise.all([this.prisma.notificationTemplate.findMany(), this.prisma.notificationSetting.findUnique({ where: { id: 1 } })]);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const templates = new Map<string, ResolvedTemplate>();
    for (const def of TEMPLATE_BY_KEY.values()) {
      const r = byKey.get(def.key);
      templates.set(def.key, {
        def,
        smsEnabled: def.required ? def.channels.sms : r ? r.smsEnabled : def.channels.sms,
        emailEnabled: def.required ? def.channels.email : r ? r.emailEnabled : def.channels.email,
        smsBody: r?.smsBody ?? def.sms,
        emailSubject: r?.emailSubject ?? def.emailSubject,
        emailBody: r?.emailBody ?? def.email,
        style: (r?.style as NotificationStyle) ?? def.style,
        customized: !!r,
        updatedAt: r?.updatedAt ?? null,
        updatedById: r?.updatedById ?? null,
      });
    }
    const settings: Settings = s ? { senderName: s.senderName, smsSignature: s.smsSignature, supportPhone: s.supportPhone, emailFooter: s.emailFooter } : DEFAULT_SETTINGS;
    this.cache = { at: Date.now(), templates, settings };
    return this.cache;
  }

  private async deliver(channel: 'SMS' | 'EMAIL', recipient: string, message: string, ref?: Ref & { template?: string; subject?: string; html?: string }) {
    // ref.html is the formatted e-mail for the mail provider; the outbox keeps the plain text.
    this.logger.log(`${channel} → ${recipient}: ${ref?.subject ? `[${ref.subject}] ` : ''}${message}`);
    await this.prisma.notification
      .create({ data: { channel, recipient, message, subject: ref?.subject, template: ref?.template, entity: ref?.entity, entityId: ref?.entityId } })
      .catch((e) => this.logger.error(`Could not store notification: ${e}`));
  }
}
