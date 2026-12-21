import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'crypto';

/**
 * Field-level encryption for medical and security information (§5.11) and
 * keyed hashing of Fayda numbers (data minimization, §5.7).
 */
@Injectable()
export class DataCryptoService {
  private readonly key: Buffer;
  private readonly faydaSecret: string;
  private readonly logger = new Logger(DataCryptoService.name);

  constructor(config: ConfigService) {
    const hex = config.get<string>('DATA_ENCRYPTION_KEY');
    if (hex && /^[0-9a-fA-F]{64}$/.test(hex)) {
      this.key = Buffer.from(hex, 'hex');
    } else {
      this.logger.warn('DATA_ENCRYPTION_KEY not set — using a development key. Do not use in production.');
      this.key = createHash('sha256').update(`dev-${config.get('JWT_SECRET') ?? 'dms'}`).digest();
    }
    this.faydaSecret = config.get<string>('FAYDA_HASH_SECRET') ?? 'dev-fayda-secret';
  }

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
  }

  decrypt(payload: string): string {
    const [iv, tag, enc] = payload.split('.').map((p) => Buffer.from(p, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', this.key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
  }

  hashFayda(faydaNumber: string): string {
    return createHmac('sha256', this.faydaSecret).update(faydaNumber.replace(/\D/g, '')).digest('hex');
  }
}
