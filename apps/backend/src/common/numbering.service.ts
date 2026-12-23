import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Ethiopian calendar year (new year on Meskerem 1 ≈ 11 September). */
export function ethiopianYear(d = new Date()): number {
  const y = d.getFullYear();
  const afterNewYear = d.getMonth() > 8 || (d.getMonth() === 8 && d.getDate() >= 11);
  return afterNewYear ? y - 7 : y - 8;
}

/** Luhn check digit so mistyped NDINs are caught at the counter. */
export function luhnDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return (10 - (sum % 10)) % 10;
}

export function isValidNdin(ndin: string): boolean {
  const m = /^ETH(\d{9})(\d)$/.exec(ndin);
  return !!m && luhnDigit(m[1]) === Number(m[2]);
}

@Injectable()
export class NumberingService {
  constructor(private readonly prisma: PrismaService) {}

  private async next(name: string): Promise<number> {
    const c = await this.prisma.counter.upsert({
      where: { name },
      create: { name, value: 1 },
      update: { value: { increment: 1 } },
    });
    return c.value;
  }

  /** National Driver Identification Number: ETH + 9 digits + Luhn check digit, e.g. ETH0000001024. */
  async ndin(): Promise<string> {
    const body = String(await this.next('ndin')).padStart(9, '0');
    return `ETH${body}${luhnDigit(body)}`;
  }

  async licenceNumber(): Promise<string> {
    const y = ethiopianYear();
    return `DL-${y}-${String(await this.next(`licence-${y}`)).padStart(7, '0')}`;
  }

  async tintApplicationNumber(): Promise<string> {
    const y = ethiopianYear();
    return `TA-${y}-${String(await this.next(`tint-app-${y}`)).padStart(6, '0')}`;
  }

  /** Licence application (issuance, renewal, replacement, conversion), e.g. APP-2019-000123. */
  async applicationNumber(): Promise<string> {
    const y = ethiopianYear();
    return `APP-${y}-${String(await this.next(`application-${y}`)).padStart(6, '0')}`;
  }

  async complaintNumber(): Promise<string> {
    const y = ethiopianYear();
    return `CMP-${y}-${String(await this.next(`complaint-${y}`)).padStart(6, '0')}`;
  }

  async idpNumber(): Promise<string> {
    const y = ethiopianYear();
    return `IDP-${y}-${String(await this.next(`idp-${y}`)).padStart(6, '0')}`;
  }

  /** Tint permit number, e.g. ኢ.መ-2019-000123 (§5.3). */
  async tintPermitNumber(): Promise<string> {
    const y = ethiopianYear();
    return `ኢ.መ-${y}-${String(await this.next(`tint-permit-${y}`)).padStart(6, '0')}`;
  }
}
