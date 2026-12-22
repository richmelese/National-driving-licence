/**
 * Window Tint Manual — rules (Annex 1), permit types, workflow and sanctions (Annex 3).
 * Source: Concept Note §5.5.
 */

export const GLASS_POSITIONS = ['WINDSCREEN', 'FRONT_SIDE', 'REAR_SIDE', 'REAR_WINDOW'] as const;
export type GlassPosition = (typeof GLASS_POSITIONS)[number];

export const VLT_TOLERANCE_POINTS = 3;
/** Windscreen top strip that may be tinted, in cm. */
export const WINDSCREEN_TOP_STRIP_CM = 15;

/** Minimum visible light transmission (%) by glass position. */
export const VLT_LIMITS: Record<GlassPosition, { withoutPermit: number; withPermit: number }> = {
  WINDSCREEN: { withoutPermit: 75, withPermit: 75 },
  FRONT_SIDE: { withoutPermit: 70, withPermit: 70 },
  REAR_SIDE: { withoutPermit: 70, withPermit: 35 },
  REAR_WINDOW: { withoutPermit: 70, withPermit: 35 },
};

export interface VltEvaluation {
  position: GlassPosition;
  measured: number;
  required: number;
  pass: boolean;
}

export function evaluateVlt(position: GlassPosition, measured: number, hasPermit: boolean): VltEvaluation {
  const limit = VLT_LIMITS[position];
  const required = hasPermit ? limit.withPermit : limit.withoutPermit;
  return { position, measured, required, pass: measured >= required - VLT_TOLERANCE_POINTS };
}

export const TINT_PERMIT_TYPES = ['APPOINTEE', 'DIPLOMATIC', 'MEDICAL', 'SECURITY', 'SPECIAL_CASE'] as const;
export type TintPermitType = (typeof TINT_PERMIT_TYPES)[number];

export const TINT_PERMIT_TYPE_INFO: Record<
  TintPermitType,
  { label: string; labelAm: string; submittedBy: string; approverRole: 'LEAD_EXECUTIVE' | 'MINISTER' }
> = {
  APPOINTEE: { label: 'Appointee', labelAm: 'ሹመኛ', submittedBy: 'Appointing federal or regional institution', approverRole: 'LEAD_EXECUTIVE' },
  DIPLOMATIC: { label: 'Diplomatic and international organization', labelAm: 'ዲፕሎማቲክ', submittedBy: 'Ministry of Foreign Affairs protocol', approverRole: 'LEAD_EXECUTIVE' },
  MEDICAL: { label: 'Medical', labelAm: 'ሕክምና', submittedBy: 'Owner or family through the regional bureau', approverRole: 'LEAD_EXECUTIVE' },
  SECURITY: { label: 'Security', labelAm: 'ደህንነት', submittedBy: 'Federal or regional police commission', approverRole: 'LEAD_EXECUTIVE' },
  SPECIAL_CASE: { label: 'Special case', labelAm: 'ልዩ ሁኔታ', submittedBy: 'Institution or individual through the regional bureau', approverRole: 'MINISTER' },
};

/** Vehicle uses that can never receive a tint permit. */
export const TINT_INELIGIBLE_VEHICLE_USES = ['PUBLIC_TRANSPORT', 'TAXI', 'CONTRACT'] as const;

export const PERMIT_VALIDITY_MONTHS = 12;
export const EXPIRY_REMINDER_DAYS = 30;

export const TINT_STATUSES = [
  'RETURNED_FOR_CORRECTION',
  'AWAITING_MEDICAL_BOARD',
  'PENDING_SCREENING',
  'PENDING_REVIEW',
  'PENDING_DECISION',
  'AWAITING_PAYMENT',
  'AWAITING_MEASUREMENT',
  'ACTIVE',
  'REJECTED',
  'EXPIRED',
  'TERMINATED',
] as const;
export type TintStatus = (typeof TINT_STATUSES)[number];

/** Service standards (§5.5.2). `working` = working days, otherwise calendar days. */
export const TINT_SLA: Partial<Record<TintStatus, { days: number; working: boolean; specialCaseDays?: number }>> = {
  AWAITING_MEDICAL_BOARD: { days: 10, working: true },
  PENDING_SCREENING: { days: 3, working: true },
  PENDING_REVIEW: { days: 2, working: true },
  PENDING_DECISION: { days: 3, working: true, specialCaseDays: 10 },
  AWAITING_PAYMENT: { days: 7, working: false },
  AWAITING_MEASUREMENT: { days: 30, working: false },
  /** The applicant corrects and resubmits; afterwards the application lapses. */
  RETURNED_FOR_CORRECTION: { days: 30, working: false },
};

/** Staff steps that raise an overdue alert (§11), with the responsible and supervising roles. */
export const TINT_OVERDUE_STEPS: Partial<Record<TintStatus, { responsible: string; supervisor: string | null; scopedToRegion: boolean }>> = {
  AWAITING_MEDICAL_BOARD: { responsible: 'MEDICAL_BOARD', supervisor: 'MOL_REVIEWER', scopedToRegion: false },
  PENDING_SCREENING: { responsible: 'REGIONAL_SCREENER', supervisor: 'REGIONAL_SUPERVISOR', scopedToRegion: true },
  PENDING_REVIEW: { responsible: 'MOL_REVIEWER', supervisor: 'LEAD_EXECUTIVE', scopedToRegion: false },
  /** Decision: LEAD_EXECUTIVE (escalates to the Minister); special cases are decided by the MINISTER. */
  PENDING_DECISION: { responsible: 'LEAD_EXECUTIVE', supervisor: 'MINISTER', scopedToRegion: false },
};

/** VLT meters are calibrated annually by the National Metrology Institute (W10.2). */
export const METER_CALIBRATION_MONTHS = 12;

/** Offline police records are accepted for this many days after capture. */
export const OFFLINE_SYNC_MAX_DAYS = 7;

export function addWorkingDays(from: Date, days: number): Date {
  const d = new Date(from);
  let added = 0;
  while (added < days) {
    d.setDate(d.getDate() + 1);
    const wd = d.getDay();
    if (wd !== 0 && wd !== 6) added++;
  }
  return d;
}

export function slaDueDate(status: TintStatus, type: TintPermitType, from: Date): Date | null {
  const sla = TINT_SLA[status];
  if (!sla) return null;
  const days = type === 'SPECIAL_CASE' && sla.specialCaseDays ? sla.specialCaseDays : sla.days;
  if (sla.working) return addWorkingDays(from, days);
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  return d;
}

export const SANCTION_WINDOW_MONTHS = 24;

/** Sanction step (1, 2 or 3) from the number of earlier violations in the last 24 months. */
export function sanctionStep(previousViolationDates: Date[], at: Date): 1 | 2 | 3 {
  const windowStart = new Date(at);
  windowStart.setMonth(windowStart.getMonth() - SANCTION_WINDOW_MONTHS);
  const n = previousViolationDates.filter((d) => d >= windowStart && d <= at).length;
  return Math.min(n + 1, 3) as 1 | 2 | 3;
}
