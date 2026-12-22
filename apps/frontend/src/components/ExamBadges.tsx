'use client';

import { Icon } from '@/components/Icons';

const OUTCOME_TONE: Record<string, string> = { PASS: 'ok', FAIL: 'bad', INCOMPLETE: 'warn', PENDING: '', IN_PROGRESS: 'warn' };
const OUTCOME_LABEL: Record<string, string> = { PASS: 'Passed', FAIL: 'Failed', INCOMPLETE: 'Incomplete', PENDING: 'Pending', IN_PROGRESS: 'In progress' };

export function OutcomeBadge({ value }: { value?: string | null }) {
  if (!value) return <span className="muted">—</span>;
  return <span className={`badge ${OUTCOME_TONE[value] ?? ''}`}>{OUTCOME_LABEL[value] ?? value}</span>;
}

/** Amber "Attempt N" pill, shown from the second attempt on. */
export function AttemptBadge({ attempt }: { attempt?: number | null }) {
  if (!attempt || attempt < 2) return null;
  return (
    <span className="attempt-badge" title={`${attempt - 1} previous attempt(s) on record`}>
      <Icon name="history" size={12} /> Attempt {attempt}
    </span>
  );
}

