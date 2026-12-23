'use client';

import Link from 'next/link';
import { ReactNode } from 'react';
import { confirmDialog, promptDialog } from '@/components/ConfirmDialog';
import { Icon, IconName } from '@/components/Icons';
import { ErrorBox, Feedback, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { AppLite, ago, markPaid, needsPayment, TYPE_NAME } from '@/lib/application-steps';
import { hasRole, useAuth } from '@/lib/auth';

/**
 * "My tasks": the licensing desk's to-do list. Each person sees only the work waiting for them, with
 * the action button right on the row — no hunting through menus, tabs or filters.
 */
export default function TasksPage() {
  const { user } = useAuth();
  const apps = useApi<AppLite[]>('/applications?take=200');
  const act = useAction();
  const L1 = hasRole(user, 'LICENSING_OFFICER');
  const L2 = hasRole(user, 'LICENSING_APPROVER');
  const L3 = hasRole(user, 'CARD_PRINTER');

  const all = apps.data ?? [];
  const toPay = all.filter(needsPayment);
  const toFix = all.filter((a) => a.status === 'APPLIED');
  const toApprove = all.filter((a) => a.status === 'ELIGIBLE' && !needsPayment(a) && a.openedById !== user?.id);
  const toPrint = all.filter((a) => a.status === 'APPROVED');
  const toHandOver = all.filter((a) => a.status === 'PRINTED');

  const run = (fn: () => Promise<unknown>, msg: string) => void act.run(async () => { await fn(); apps.reload(); }, msg);
  const total = (L1 ? toPay.length + toFix.length : 0) + (L2 ? toApprove.length : 0) + (L3 ? toPrint.length + toHandOver.length : 0);

  if (!L1 && !L2 && !L3) {
    return <div className="card empty">My tasks is for the licensing desk (officer, approver and card printer).</div>;
  }

  return (
    <>
      <div className="tasks-hero no-band">
        <div>
          <div className="eyebrow">My tasks</div>
          <h1>Hello, {user?.fullName} 👋</h1>
          <p className="sub" style={{ margin: 0 }}>
            {apps.data ? (total ? <>You have <b>{total}</b> {total === 1 ? 'thing' : 'things'} to do. Start at the top.</> : 'Nothing is waiting for you right now. 🎉') : 'Loading your work…'}
          </p>
        </div>
        {L1 && (
          <Link href="/applications" className="btn tasks-new">
            <Icon name="check" size={18} /> Start a new application
          </Link>
        )}
      </div>

      <Feedback error={act.error} message={act.message} />
      <ErrorBox error={apps.error} />

      {L1 && (
        <TaskList
          icon="card"
          tone="gold"
          title="Collect payment"
          hint="The driver pays the fee at the counter (cash, telebirr or bank). When you have the receipt, press Mark as paid."
          items={toPay}
          empty="No fees waiting."
          action={(a) => (
            <button
              disabled={act.busy}
              onClick={async () => {
                if (await confirmDialog(`Mark ${a.applicationNumber} as paid?`, { detail: `${a.feeAmount} ETB received from ${a.driver?.fullName ?? 'the driver'}.`, tone: 'ok', confirmLabel: 'Yes, mark as paid' }))
                  run(() => markPaid(a), `${a.applicationNumber}: payment recorded — it now goes to the approver`);
              }}
            >
              <Icon name="check" size={16} /> Mark as paid · {a.feeAmount} ETB
            </button>
          )}
        />
      )}

      {L1 && toFix.length > 0 && (
        <TaskList
          icon="alert"
          tone="red"
          title="Something is missing"
          hint="The system check found a problem. Open the application to see what, fix it, then re-check."
          items={toFix}
          empty=""
          detail={(a) => <span className="tasks-reason"><Icon name="info" size={13} /> {a.eligibility?.reasons?.[0] ?? 'Not yet checked'}</span>}
          action={(a) => (
            <>
              <button className="secondary" disabled={act.busy} onClick={() => run(() => api(`/applications/${a.id}/check`, { method: 'POST', body: {} }), `${a.applicationNumber} re-checked`)}>
                Re-check
              </button>
              <Link className="btn" href={`/applications/${a.id}`}>Open</Link>
            </>
          )}
        />
      )}

      {L2 && (
        <TaskList
          icon="shield"
          tone="blue"
          title="Approve"
          hint="Checked and paid. Look at the details, then approve or reject. Applications you opened yourself go to another approver."
          items={toApprove}
          empty="Nothing to approve."
          action={(a) => (
            <>
              <button
                className="secondary danger-ghost"
                disabled={act.busy}
                onClick={async () => {
                  const reason = await promptDialog(`Reject ${a.applicationNumber}?`, { detail: 'The driver is told the reason by SMS.', label: 'Reason for rejection', minLength: 3, confirmLabel: 'Reject', tone: 'danger' });
                  if (reason) run(() => api(`/applications/${a.id}/reject`, { body: { reason } }), `${a.applicationNumber} rejected`);
                }}
              >
                Reject
              </button>
              <Link className="btn secondary" href={`/applications/${a.id}`}>Details</Link>
              <button
                disabled={act.busy}
                onClick={async () => {
                  if (await confirmDialog(`Approve ${a.applicationNumber}?`, { detail: `${TYPE_NAME[a.type] ?? a.type} for ${a.driver?.fullName ?? 'the driver'} (${a.categories.join(', ') || '—'}). The licence is updated and the card goes to printing.`, tone: 'ok', confirmLabel: 'Yes, approve' }))
                    run(() => api(`/applications/${a.id}/approve`, { method: 'POST', body: {} }), `${a.applicationNumber} approved — sent to the card printer`);
                }}
              >
                <Icon name="check" size={16} /> Approve
              </button>
            </>
          )}
        />
      )}

      {L3 && (
        <TaskList
          icon="card"
          tone="blue"
          title="Print the card"
          hint="Approved licences waiting for their card. Open one, enter the serial printed on the blank card and print."
          items={toPrint}
          empty="No cards to print."
          action={(a) => <Link className="btn" href={`/applications/${a.id}#card`}><Icon name="card" size={16} /> Print card</Link>}
        />
      )}

      {L3 && (
        <TaskList
          icon="user"
          tone="green"
          title="Hand over the card"
          hint="Printed cards waiting for the driver. When they come, check their ID and hand over."
          items={toHandOver}
          empty="No cards waiting for collection."
          action={(a) => <Link className="btn" href={`/applications/${a.id}#card`}><Icon name="user" size={16} /> Hand over</Link>}
        />
      )}
    </>
  );
}

function TaskList({ icon, tone, title, hint, items, empty, action, detail }: { icon: IconName; tone: 'gold' | 'red' | 'blue' | 'green'; title: string; hint: string; items: AppLite[]; empty: string; action: (a: AppLite) => ReactNode; detail?: (a: AppLite) => ReactNode }) {
  return (
    <section className={`card tasks-list tone-${tone}`}>
      <header>
        <span className="tasks-icon"><Icon name={icon} size={18} /></span>
        <div style={{ flex: 1 }}>
          <h2>{title} <span className="tasks-count">{items.length}</span></h2>
          <p className="muted">{hint}</p>
        </div>
      </header>
      {items.length === 0 ? (
        <div className="tasks-empty"><Icon name="checkCircle" size={16} /> {empty}</div>
      ) : (
        <ul>
          {items.map((a) => (
            <li key={a.id}>
              <div className="tasks-who">
                <b>{a.driver?.fullName ?? '—'}</b>
                <span className="muted">
                  {TYPE_NAME[a.type] ?? a.type} · {a.categories.join(', ') || '—'} · <Link href={`/applications/${a.id}`} className="mono">{a.applicationNumber}</Link> · {ago(a.createdAt)}
                </span>
                {detail?.(a)}
              </div>
              <div className="tasks-actions">{action(a)}</div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
