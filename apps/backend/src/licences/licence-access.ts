import { ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthUser, userHas } from '../common/auth';

/** Staff who may read licences and licence applications (L1–L4, regional and national supervisors, MoL). */
export const LICENCE_READERS: Role[] = [
  Role.LICENSING_OFFICER,
  Role.LICENSING_APPROVER,
  Role.CARD_PRINTER,
  Role.LEGACY_OFFICER,
  Role.REGIONAL_SUPERVISOR,
  Role.LICENSING_SUPERVISOR,
  Role.MOL_REVIEWER,
];

/** Regional staff act only within their own region (federated model, §1). MOL_ADMIN and national staff have no region. */
export function isRegional(u: AuthUser) {
  return !!u.region && !userHas(u, Role.MOL_ADMIN);
}

/** The region a list is limited to: the user's own for regional staff, else the requested one. */
export function scopedRegion(u: AuthUser, requested?: string) {
  return isRegional(u) ? u.region! : requested || undefined;
}

export function assertRegion(u: AuthUser, region: string | null | undefined, what: string) {
  if (isRegional(u) && region && region !== u.region) {
    throw new ForbiddenException(`This ${what} belongs to ${region}; you act only within ${u.region}`);
  }
}
