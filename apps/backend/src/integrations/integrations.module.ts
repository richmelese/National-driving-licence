import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';

// ───────────── Fayda (national digital ID) ─────────────

export interface FaydaIdentity {
  verified: boolean;
  fullName?: string;
  dateOfBirth?: string;
  sex?: 'MALE' | 'FEMALE';
  reason?: string;
}

/**
 * Fayda identity verification (§5.7). FAYDA_MODE=mock accepts any 12- or 16-digit number
 * and echoes the supplied demographics. Replace `verifyLive` with the NIDP API once the
 * Ministry's authorization and credentials are issued.
 */
@Injectable()
export class FaydaService {
  private readonly logger = new Logger(FaydaService.name);
  constructor(private readonly config: ConfigService) {}

  async verify(faydaNumber: string, claimed: { fullName: string; dateOfBirth: string }): Promise<FaydaIdentity> {
    const digits = faydaNumber.replace(/\D/g, '');
    if (!/^(\d{12}|\d{16})$/.test(digits)) return { verified: false, reason: 'Fayda number must be 12 or 16 digits' };
    if ((this.config.get('FAYDA_MODE') ?? 'mock') === 'mock') {
      return { verified: true, fullName: claimed.fullName, dateOfBirth: claimed.dateOfBirth };
    }
    return this.verifyLive(digits);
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
