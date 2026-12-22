import { BadRequestException, Global, Injectable, Logger, Module, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from 'crypto';
import { REGIONS } from '@dms/shared';
import { NotificationsService } from '../common/notifications.service';

// ───────────── Fayda (national digital ID) ─────────────

export interface FaydaIdentity {
  verified: boolean;
  fullName?: string;
  dateOfBirth?: string;
  sex?: 'MALE' | 'FEMALE';
  reason?: string;
}

/** Demographics released by Fayda after the holder approves with the one-time code (eKYC). */
export interface FaydaKyc {
  fullName: string;
  fullNameAm?: string;
  sex: 'MALE' | 'FEMALE';
  dateOfBirth: string;
  phone?: string;
  region?: string;
}

interface OtpTransaction {
  digits: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
  maskedPhone: string;
}

const OTP_TTL_MS = 5 * 60_000;
const MAX_OTP_ATTEMPTS = 5;

/** Mock demographics, derived deterministically from the number so the same FIN always returns the same person. */
const MOCK_PEOPLE: { en: string; am: string; sex: 'MALE' | 'FEMALE' }[] = [
  { en: 'Abebe Kebede Tesfaye', am: 'አበበ ከበደ ተስፋዬ', sex: 'MALE' },
  { en: 'Hirut Alemu Bekele', am: 'ሕሩት አለሙ በቀለ', sex: 'FEMALE' },
  { en: 'Dawit Haile Gebre', am: 'ዳዊት ኃይሌ ገብሬ', sex: 'MALE' },
  { en: 'Meron Tadesse Ayele', am: 'ሜሮን ታደሰ አየለ', sex: 'FEMALE' },
  { en: 'Chaltu Gudina Bayisa', am: 'ጫልቱ ጉዲና ባይሳ', sex: 'FEMALE' },
  { en: 'Yonas Mekonnen Wolde', am: 'ዮናስ መኮንን ወልዴ', sex: 'MALE' },
  { en: 'Selam Girma Desta', am: 'ሰላም ግርማ ደስታ', sex: 'FEMALE' },
  { en: 'Tolosa Fikadu Abdisa', am: 'ቶሎሳ ፍቃዱ አብዲሳ', sex: 'MALE' },
];

/**
 * Fayda identity verification (§5.7). FAYDA_MODE=mock accepts any 12- or 16-digit number
 * and echoes the supplied demographics. Replace `verifyLive` with the NIDP API once the
 * Ministry's authorization and credentials are issued.
 */
@Injectable()
export class FaydaService {
  private readonly logger = new Logger(FaydaService.name);
  /** Open OTP transactions. Single-node store; with several API nodes use Redis (the live API keeps its own transaction id). */
  private readonly otps = new Map<string, OtpTransaction>();

  constructor(
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
  ) {}

  get mock() {
    return (this.config.get('FAYDA_MODE') ?? 'mock') === 'mock';
  }

  /** FIN (12 digits) or FAN / card number (16 digits). */
  static digits(faydaNumber: string) {
    const d = faydaNumber.replace(/\D/g, '');
    if (!/^(\d{12}|\d{16})$/.test(d)) throw new BadRequestException('Enter the 16-digit Fayda number (or the 12-digit FIN) exactly as printed');
    return d;
  }

  async verify(faydaNumber: string, claimed: { fullName: string; dateOfBirth: string }): Promise<FaydaIdentity> {
    const digits = faydaNumber.replace(/\D/g, '');
    if (!/^(\d{12}|\d{16})$/.test(digits)) return { verified: false, reason: 'Fayda number must be 12 or 16 digits' };
    if (this.mock) {
      return { verified: true, fullName: claimed.fullName, dateOfBirth: claimed.dateOfBirth };
    }
    return this.verifyLive(digits);
  }

  /**
   * Step 1 of eKYC: Fayda sends a one-time code to the phone registered with the ID.
   * In mock mode the code goes to the notification outbox and is returned as `devOtp` for testing.
   */
  async requestOtp(faydaNumber: string) {
    const digits = FaydaService.digits(faydaNumber);
    this.sweep();
    if (!this.mock) {
      this.logger.error('Live Fayda OTP is not configured');
      throw new ServiceUnavailableException('The Fayda service is not available. Try again later or use the manual identity exception.');
    }
    const person = this.mockPerson(digits);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const transactionId = randomUUID();
    const maskedPhone = `${person.phone!.slice(0, 4)}•••••${person.phone!.slice(-2)}`;
    this.otps.set(transactionId, { digits, otpHash: this.hash(transactionId, code), expiresAt: Date.now() + OTP_TTL_MS, attempts: 0, maskedPhone });
    await this.notifications.sms(person.phone, `Fayda: your one-time code is ${code}. It expires in 5 minutes. Share it only with the licensing officer registering you.`, { entity: 'Fayda' });
    return { transactionId, maskedPhone, expiresInSeconds: OTP_TTL_MS / 1000, devOtp: code };
  }

  /** Step 2: the holder's code releases their demographics. Returns the number too, for hashing by the caller. */
  async confirmOtp(transactionId: string, otp: string): Promise<{ digits: string; kyc: FaydaKyc }> {
    const t = this.otps.get(transactionId);
    if (!t || t.expiresAt < Date.now()) {
      this.otps.delete(transactionId);
      throw new UnauthorizedException('The code has expired. Request a new code.');
    }
    const ok = timingSafeEqual(Buffer.from(t.otpHash, 'hex'), Buffer.from(this.hash(transactionId, otp.trim()), 'hex'));
    if (!ok) {
      t.attempts += 1;
      if (t.attempts >= MAX_OTP_ATTEMPTS) this.otps.delete(transactionId);
      throw new UnauthorizedException(t.attempts >= MAX_OTP_ATTEMPTS ? 'Too many wrong codes. Request a new code.' : `Wrong code (${MAX_OTP_ATTEMPTS - t.attempts} tries left)`);
    }
    this.otps.delete(transactionId);
    const p = this.mockPerson(t.digits);
    return { digits: t.digits, kyc: { fullName: p.fullName, fullNameAm: p.fullNameAm, sex: p.sex, dateOfBirth: p.dateOfBirth, phone: p.phone, region: p.region } };
  }

  private hash(transactionId: string, code: string) {
    return createHmac('sha256', this.config.get<string>('JWT_SECRET') ?? 'dev').update(`fayda:${transactionId}:${code}`).digest('hex');
  }

  private sweep() {
    const now = Date.now();
    for (const [k, v] of this.otps) if (v.expiresAt < now) this.otps.delete(k);
  }

  private mockPerson(digits: string): FaydaKyc {
    const h = createHash('sha256').update(digits).digest();
    const person = MOCK_PEOPLE[h[0]! % MOCK_PEOPLE.length]!;
    const year = 1965 + (h[1]! % 40);
    const month = 1 + (h[2]! % 12);
    const day = 1 + (h[3]! % 28);
    const phone = `+2519${String(h.readUInt32BE(4) % 100_000_000).padStart(8, '0')}`;
    return {
      fullName: person.en,
      fullNameAm: person.am,
      sex: person.sex,
      dateOfBirth: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      phone,
      region: REGIONS[h[8]! % REGIONS.length],
    };
  }

  private async verifyLive(_digits: string): Promise<FaydaIdentity> {
    this.logger.error('Live Fayda integration is not configured');
    return { verified: false, reason: 'Fayda service unavailable' };
  }
}

// ───────────── Vehicle registration and annual inspection (ቦሎ) ─────────────

/**
 * Vehicle reference service (§5.1). VEHICLE_REGISTRY_MODE=local treats the Vehicle table as
 * the reference copy; swap in the national vehicle registration API here.
 */
@Injectable()
export class VehicleRegistryService {
  constructor(private readonly config: ConfigService) {}
  get mode() {
    return this.config.get<string>('VEHICLE_REGISTRY_MODE') ?? 'local';
  }
}

// ───────────── Payments (telebirr and banks) ─────────────

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  /** Creates a payment order. Stub: returns a reference that the applicant "pays" via confirm. */
  async createOrder(amount: number, description: string) {
    const ref = `PAY-${randomUUID().slice(0, 8).toUpperCase()}`;
    this.logger.log(`Payment order ${ref}: ${amount} ETB — ${description}`);
    return { reference: ref, amount, channels: ['telebirr', 'bank'] };
  }

  /** Called by the payment gateway callback in production. */
  async confirm(reference: string) {
    return { reference, paid: true, paidAt: new Date() };
  }
}

@Global()
@Module({
  providers: [FaydaService, VehicleRegistryService, PaymentsService],
  exports: [FaydaService, VehicleRegistryService, PaymentsService],
})
export class IntegrationsModule {}
