import { api } from './api';

/** Minimal shape of a licence application as the list and detail endpoints return it. */
export interface AppLite {
  id: string;
  applicationNumber: string;
  type: string;
  status: string;
  categories: string[];
  feeAmount: number;
  paidAt: string | null;
  paymentRef: string | null;
  openedById: string;
  createdAt: string;
  eligibility?: { eligible: boolean; reasons: string[] };
  driver?: { id: string; fullName: string; ndin: string } | null;
}

export const TYPE_NAME: Record<string, string> = {
  NEW_CATEGORY: 'New licence / category',
  RENEWAL: 'Renewal',
  REPLACEMENT: 'Replacement card',
  LEGACY_CONVERSION: 'Legacy conversion',
  FOREIGN_CONVERSION: 'Foreign conversion',
};

export const OPEN_STATUSES = ['APPLIED', 'ELIGIBLE'];

export const needsPayment = (a: Pick<AppLite, 'status' | 'feeAmount' | 'paidAt'>) => OPEN_STATUSES.includes(a.status) && a.feeAmount > 0 && !a.paidAt;

/**
 * One-step counter payment: creates the payment reference if there is none yet, then records it as
 * paid. Same two server calls as before (payment order + counter receipt), one click for the officer.
 */
export async function markPaid(a: Pick<AppLite, 'id' | 'paymentRef'>) {
  let ref = a.paymentRef;
  if (!ref) ref = (await api<{ reference: string }>(`/applications/${a.id}/payment-order`, { method: 'POST' })).reference;
  return api(`/applications/${a.id}/payment-confirmation`, { body: { reference: ref } });
}

export type NextStep = { who: string; role: 'L1' | 'L2' | 'L3' | 'done' | 'closed'; text: string };

/** Plain-language "what happens next" for an application. */
export function nextStep(a: Pick<AppLite, 'status' | 'feeAmount' | 'paidAt' | 'eligibility'>): NextStep {
  switch (a.status) {
    case 'APPLIED':
      return { who: 'Licensing officer', role: 'L1', text: `Fix what the check says is missing (${a.eligibility?.reasons?.[0] ?? 'see Eligibility'}), then press “Re-run eligibility check”.` };
    case 'ELIGIBLE':
      return needsPayment(a)
        ? { who: 'Licensing officer', role: 'L1', text: `Collect the fee of ${a.feeAmount} ETB and press “Mark as paid”.` }
        : { who: 'Licensing approver', role: 'L2', text: 'Everything is ready. Another person (the approver) checks it and presses “Approve”.' };
    case 'APPROVED':
      return { who: 'Card printer', role: 'L3', text: 'Print the card: enter the card stock serial and press “Print card”.' };
    case 'PRINTED':
      return { who: 'Card printer', role: 'L3', text: 'When the driver comes, check their ID and press “Hand over”.' };
    case 'COLLECTED':
      return { who: '', role: 'done', text: 'Finished — the driver has the new card.' };
    default:
      return { who: '', role: 'closed', text: a.status === 'REJECTED' ? 'Closed — the application was rejected.' : 'Closed — the application was cancelled.' };
  }
}

export const ago = (d: string) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
};
