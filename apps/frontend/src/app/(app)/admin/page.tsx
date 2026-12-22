'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Icon, IconName } from '@/components/Icons';
import { Feedback, useAction, useApi } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { AuditTab, HealthTab, JobsTab, KeysTab, OutboxTab } from './ops-tabs';
import { OrgsTab } from './orgs-tab';
import { TemplatesTab } from './templates-tab';
import { UsersTab } from './users-tab';

const TABS: { key: string; label: string; icon: IconName; hint: string }[] = [
  { key: 'users', label: 'Users', icon: 'users', hint: 'Accounts, roles, passwords and lockouts' },
  { key: 'orgs', label: 'Organizations', icon: 'grid', hint: 'Ministry, bureaus, authorities and partners' },
  { key: 'keys', label: 'QR signing keys', icon: 'key', hint: 'Key ring for signed credentials' },
  { key: 'jobs', label: 'Scheduled jobs', icon: 'calendar', hint: 'Nightly and hourly maintenance' },
  { key: 'templates', label: 'Message templates', icon: 'bell', hint: 'SMS and e-mail wording, style and channels for every event' },
  { key: 'outbox', label: 'Notification outbox', icon: 'message', hint: 'SMS and e-mail sent by the system' },
  { key: 'health', label: 'System health', icon: 'chart', hint: 'Integrations, sign-ins and lockouts (S1)' },
  { key: 'audit', label: 'Audit trail', icon: 'history', hint: 'Who did what, and when' },
];

function AdminConsole() {
  const { t } = useI18n();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = TABS.find((x) => x.key === params.get('tab')) ?? TABS[0]!;
  const users = useApi<any[]>('/admin/users');
  const orgs = useApi<any[]>('/admin/organizations');
  const act = useAction();

  const locked = (users.data ?? []).filter((u) => u.lockedUntil && new Date(u.lockedUntil) > new Date()).length;
  const counts: Record<string, number | undefined> = { users: users.data?.length, orgs: orgs.data?.length, health: locked || undefined };

  return (
    <>
      <div className="page-hero">
        <div>
          <div className="eyebrow">S1 · National system administrator</div>
          <h1>{t('admin')}</h1>
          <p className="sub" style={{ margin: 0 }}>{tab.hint}</p>
        </div>
      </div>

      <nav className="tabs" role="tablist" aria-label="Administration sections">
        {TABS.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={x.key === tab.key}
            className={x.key === tab.key ? 'active' : ''}
            onClick={() => router.replace(`${pathname}?tab=${x.key}`, { scroll: false })}
          >
            <Icon name={x.icon} size={16} />
            {x.label}
            {counts[x.key] !== undefined && <span className={`count${x.key === 'health' ? ' alert' : ''}`}>{counts[x.key]}</span>}
          </button>
        ))}
      </nav>

      <Feedback error={act.error} message={act.message} />

      <section role="tabpanel" key={tab.key} className="tab-panel">
        {tab.key === 'users' && <UsersTab users={users} orgs={orgs.data ?? []} act={act} />}
        {tab.key === 'orgs' && <OrgsTab orgs={orgs} act={act} />}
        {tab.key === 'keys' && <KeysTab act={act} />}
        {tab.key === 'jobs' && <JobsTab act={act} />}
        {tab.key === 'templates' && <TemplatesTab act={act} />}
        {tab.key === 'outbox' && <OutboxTab act={act} />}
        {tab.key === 'health' && <HealthTab users={users.data ?? []} act={act} />}
        {tab.key === 'audit' && <AuditTab users={users.data ?? []} />}
      </section>
    </>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={null}>
      <AdminConsole />
    </Suspense>
  );
}
