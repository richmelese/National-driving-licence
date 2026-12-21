'use client';

import { useEffect } from 'react';
import { ErrorBox, useApi } from '@/components/ui';

export interface TrainingStatus {
  category: string;
  theory: number;
  practical: number;
  minTheoryHours: number;
  minPracticalHours: number;
  complete: boolean;
}

/** Progress of hours against the master-data minimum. */
function HoursBar({ label, value, min }: { label: string; value: number; min: number }) {
  const pct = min > 0 ? Math.min(100, Math.round((value / min) * 100)) : 100;
  const ok = value >= min;
  return (
    <div style={{ flex: 1, minWidth: 140 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
        <span>{label}</span>
        <strong>
          {value} / {min} h
        </strong>
      </div>
      <div style={{ height: 8, borderRadius: 6, background: 'var(--line)', overflow: 'hidden', marginTop: 4 }}>
        <div style={{ width: `${pct}%`, height: '100%', background: ok ? '#16a34a' : '#d97706' }} />
      </div>
    </div>
  );
}

/** Theory / practical hours completed for a category vs. the minimum (GET /licences/training/status). */
export function TrainingStatusBar({ driverId, category, refreshKey = 0 }: { driverId: string; category: string; refreshKey?: number }) {
  const { data, error, reload } = useApi<TrainingStatus>(`/licences/training/status?driverId=${encodeURIComponent(driverId)}&category=${encodeURIComponent(category)}`);
  useEffect(() => {
    if (refreshKey) reload();
  }, [refreshKey, reload]);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <p className="muted">Loading training status…</p>;
  return (
    <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', margin: '8px 0 12px' }}>
      <strong style={{ minWidth: 28 }}>{data.category}</strong>
      <HoursBar label="Theory" value={data.theory} min={data.minTheoryHours} />
      <HoursBar label="Practical" value={data.practical} min={data.minPracticalHours} />
      {data.complete ? <span className="badge ok">training complete</span> : <span className="badge warn">incomplete</span>}
    </div>
  );
}
