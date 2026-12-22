import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CredentialPayload } from '@dms/shared';
import { createPrivateKey, createPublicKey, generateKeyPairSync, KeyObject, randomBytes, sign, verify } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import * as QRCode from 'qrcode';

/**
 * Digital signature service (§5.10). Signs QR payloads and approval decisions with Ed25519.
 * In production the private key lives in an HSM; this service is the single place to swap that in.
 *
 * Token format: base64url(JSON payload) + "." + base64url(signature) — compact enough for a QR code
 * and verifiable offline by the police app using the published public key.
 */
interface KeyEntry {
  kid: string;
  publicKey: KeyObject;
  privateKey?: KeyObject;
  createdAt: string;
  retired: boolean;
}

@Injectable()
export class SigningService {
  private readonly logger = new Logger(SigningService.name);
  private readonly keys = new Map<string, KeyEntry>();
  private activeKid!: string;
  private readonly dir = join(process.cwd(), 'keys');
  private readonly fileBased: boolean;
  private readonly verifyBaseUrl: string;

  constructor(config: ConfigService) {
    this.verifyBaseUrl = config.get<string>('PUBLIC_VERIFY_BASE_URL') || 'http://localhost:3500/verify';
    const priv = config.get<string>('SIGNING_PRIVATE_KEY');
    const pub = config.get<string>('SIGNING_PUBLIC_KEY');
    const kid = config.get<string>('SIGNING_KEY_ID') || 'dev-1';
    this.fileBased = !(priv && pub);
    if (!this.fileBased) {
      // Production: one key from the HSM / secret store; rotation is done there.
      this.keys.set(kid, { kid, privateKey: createPrivateKey(priv!.replace(/\\n/g, '\n')), publicKey: createPublicKey(pub!.replace(/\\n/g, '\n')), createdAt: new Date().toISOString(), retired: false });
      this.activeKid = kid;
      return;
    }
    mkdirSync(this.dir, { recursive: true });
    // Development key pair from earlier versions becomes the first key in the ring.
    const legacyPriv = join(this.dir, 'signing-private.pem');
    if (existsSync(legacyPriv) && !existsSync(this.privPath(kid))) {
      writeFileSync(this.privPath(kid), readFileSync(legacyPriv));
      writeFileSync(this.pubPath(kid), readFileSync(join(this.dir, 'signing-public.pem')));
    }
    const state = this.readState();
    for (const k of state.keys) {
      if (!existsSync(this.pubPath(k.kid))) continue;
      this.keys.set(k.kid, {
        kid: k.kid,
        publicKey: createPublicKey(readFileSync(this.pubPath(k.kid))),
        privateKey: existsSync(this.privPath(k.kid)) ? createPrivateKey(readFileSync(this.privPath(k.kid))) : undefined,
        createdAt: k.createdAt,
        retired: k.retired,
      });
    }
    if (!this.keys.size && existsSync(this.privPath(kid))) {
      this.keys.set(kid, { kid, publicKey: createPublicKey(readFileSync(this.pubPath(kid))), privateKey: createPrivateKey(readFileSync(this.privPath(kid))), createdAt: new Date().toISOString(), retired: false });
      state.active = kid;
    }
    if (state.active && this.keys.get(state.active)?.privateKey) this.activeKid = state.active;
    else this.rotate();
    this.writeState();
  }

  private privPath(kid: string) {
    return join(this.dir, `${kid}.private.pem`);
  }
  private pubPath(kid: string) {
    return join(this.dir, `${kid}.public.pem`);
  }
  private readState(): { active?: string; keys: { kid: string; createdAt: string; retired: boolean }[] } {
    const f = join(this.dir, 'keyring.json');
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { keys: [] };
  }
  private writeState() {
    if (!this.fileBased) return;
    const keys = [...this.keys.values()].map((k) => ({ kid: k.kid, createdAt: k.createdAt, retired: k.retired }));
    writeFileSync(join(this.dir, 'keyring.json'), JSON.stringify({ active: this.activeKid, keys }, null, 2));
  }

  get keyId() {
    return this.activeKid;
  }

  /** Key rotation (§5.10): new credentials are signed with a new key; earlier keys still verify until retired. */
  rotate() {
    if (!this.fileBased) throw new BadRequestException('Keys are managed in the HSM; rotate them there');
    const kid = `k${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(2).toString('hex')}`;
    const kp = generateKeyPairSync('ed25519');
    writeFileSync(this.privPath(kid), kp.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    writeFileSync(this.pubPath(kid), kp.publicKey.export({ type: 'spki', format: 'pem' }));
    this.keys.set(kid, { kid, privateKey: kp.privateKey, publicKey: kp.publicKey, createdAt: new Date().toISOString(), retired: false });
    this.activeKid = kid;
    this.writeState();
    this.logger.warn(`Signing key rotated; active key is ${kid}`);
    return this.keyList();
  }

  /** Revokes a key: every credential signed with it stops verifying (compromise or end of life). */
  retire(kid: string) {
    const k = this.keys.get(kid);
    if (!k) throw new BadRequestException('Unknown key');
    if (kid === this.activeKid) throw new BadRequestException('Rotate to a new key before retiring the active one');
    k.retired = true;
    this.writeState();
    return this.keyList();
  }

  /** Key id claimed by a token, without trusting it. */
  peekKid(token: string): string | undefined {
    try {
      return JSON.parse(Buffer.from(token.trim().split('.')[0], 'base64url').toString('utf8')).kid;
    } catch {
      return undefined;
    }
  }

  isRetired(kid: string) {
    return !!this.keys.get(kid)?.retired;
  }

  keyList() {
    return [...this.keys.values()].map((k) => ({ kid: k.kid, alg: 'Ed25519', active: k.kid === this.activeKid, retired: k.retired, createdAt: k.createdAt, pem: k.publicKey.export({ type: 'spki', format: 'pem' }).toString() }));
  }

  signData(data: string): string {
    return sign(null, Buffer.from(data, 'utf8'), this.keys.get(this.activeKid)!.privateKey!).toString('base64url');
  }

  verifyData(data: string, signature: string, kid?: string): boolean {
    const candidates = kid ? [this.keys.get(kid)].filter(Boolean) : [...this.keys.values()];
    try {
      return candidates.some((k) => !k!.retired && verify(null, Buffer.from(data, 'utf8'), k!.publicKey, Buffer.from(signature, 'base64url')));
    } catch {
      return false;
    }
  }

  issueToken(kind: CredentialPayload['k'], reference: string, expiresAt: Date, extra?: Pick<CredentialPayload, 'n' | 'na' | 'c'>): string {
    const payload: CredentialPayload = {
      k: kind,
      r: reference,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(expiresAt.getTime() / 1000),
      kid: this.keyId,
      ...(extra?.n ? { n: extra.n } : {}),
      ...(extra?.na ? { na: extra.na } : {}),
      ...(extra?.c?.length ? { c: extra.c } : {}),
    };
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    return `${body}.${this.signData(body)}`;
  }

  /** Returns the payload when the signature is valid; expiry and record status are checked by the caller. */
  parseToken(token: string): CredentialPayload | null {
    const [body, sig] = token.trim().split('.');
    if (!body || !sig) return null;
    let payload: CredentialPayload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as CredentialPayload;
    } catch {
      return null;
    }
    return this.verifyData(body, sig, payload.kid) ? payload : null;
  }

  verificationUrl(token: string): string {
    return `${this.verifyBaseUrl}?t=${encodeURIComponent(token)}`;
  }

  qrDataUrl(token: string): Promise<string> {
    return QRCode.toDataURL(this.verificationUrl(token), { errorCorrectionLevel: 'M', margin: 1, width: 280 });
  }

  publicKeyPem(): string {
    return this.keys.get(this.activeKid)!.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  }
}
