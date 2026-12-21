'use client';

import { LICENCE_CATEGORIES, TINT_PERMIT_TYPE_INFO, TintPermitType } from '@dms/shared';
import { Icon, IconName, Logo } from '@/components/Icons';
import { ErrorBox, useApi } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

interface Dashboard {
  scope: string;
  generatedAt: string;
  drivers: number;
  licences: { byStatus: Record<string, number>; byRegion: Record<string, number>; activeByCategory: Record<string, number> };
  tint: { byStatus: Record<string, number>; activeByType: Record<string, number>; overdueApplications: number; violationsLast6Months: number };
  legacy: Record<string, number>;
}

type Tone = '' | 'gold' | 'blue' | 'red';

function Stat({ label, value, icon, tone = '' }: { label: string; value: number | string; icon: IconName; tone?: Tone }) {
  return (
    <div className={`card stat ${tone}`}>
      <div className="ico">
        <Icon name={icon} size={22} />
      </div>
      <div>
        <div className="label">{label}</div>
        <div className="value">{typeof value === 'number' ? value.toLocaleString() : value}</div>
      </div>
    </div>
  );
}

const sum = (o?: Record<string, number>) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);

function Chart({ title, data, labels, tone = '', footer }: { title: string; data: Record<string, number>; labels?: string[]; tone?: Tone; footer?: string }) {
  const keys = labels ?? Object.keys(data);
  const max = Math.max(1, ...keys.map((k) => data[k] ?? 0));
  const total = sum(data);
  return (
    <div className="card">
      <div className="card-head">
        <h2>{title}</h2>
        <span className="total">Total {total.toLocaleString()}</span>
      </div>
      {keys.length === 0 ? (
        <div className="empty">No data yet</div>
      ) : (
        <div className="bars">
          {keys.map((k) => {
            const v = data[k] ?? 0;
            return (
              <div className="bar-row" key={k} title={`${k}: ${v}`}>
                <span className="k">{k.replaceAll('_', ' ').toLowerCase()}</span>
                <div className="bar-track">
                  <div className={`bar-fill ${tone}`} style={{ width: `${(v / max) * 100}%`, minWidth: v ? 6 : 0 }} />
                </div>
                <span className="v">{v}</span>
              </div>
            );
          })}
        </div>
      )}
      {footer && (
        <p className="muted" style={{ margin: '16px 0 0', fontSize: 13 }}>
          {footer}
        </p>
      )}
    </div>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export default function DashboardPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { data, error } = useApi<Dashboard>('/reports/dashboard');

  return (
    <>
      <div className="hero">
        <div className="hero-pattern">
          <Logo size={150} />
        </div>
        <p style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '.1em', marginBottom: 6 }}>{t('dashboard')}</p>
        <h1>
          {greeting()}, {user?.fullName.split(' ')[0]}
        </h1>
        <p>{data ? `${data.scope} overview · updated ${new Date(data.generatedAt).toLocaleString()}` : 'Loading the latest figures…'}</p>
      </div>
      <ErrorBox error={error} />
      {!data && !error && (
        <div className="card" style={{ textAlign: 'center', padding: 40 }}>
          <div className="spinner" />
          <span className="muted">Loading dashboard…</span>
        </div>
      )}
      {data && (
        <>
          <div className="grid cols-4">
            <Stat icon="users" label="Registered drivers" value={data.drivers} />
            <Stat icon="card" tone="blue" label="Active licences" value={data.licences.byStatus.ACTIVE ?? 0} />
            <Stat icon="car" tone="gold" label="Active tint permits" value={sum(data.tint.activeByType)} />
            <Stat icon="alert" tone="red" label="Overdue tint applications" value={data.tint.overdueApplications} />
          </div>
          <div className="grid cols-2">
            <Chart title="Valid licences by category" data={data.licences.activeByCategory} labels={[...LICENCE_CATEGORIES]} />
            <Chart
              title="Active tint permits by type"
              tone="gold"
              data={data.tint.activeByType}
              labels={Object.keys(TINT_PERMIT_TYPE_INFO) as TintPermitType[]}
              footer={`Violations recorded in the last 6 months: ${data.tint.violationsLast6Months}`}
            />
            <Chart title="Licences by status" tone="blue" data={data.licences.byStatus} labels={['ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED']} />
            <Chart title="Legacy licence conversion" tone="red" data={data.legacy} labels={['PENDING', 'VERIFIED', 'SUSPICIOUS', 'FORGED', 'CONVERTED']} />
            <Chart title="Tint applications by status" tone="gold" data={data.tint.byStatus} />
            <Chart title="Licences by region" data={data.licences.byRegion} />
          </div>
        </>
      )}
    </>
  );
}
