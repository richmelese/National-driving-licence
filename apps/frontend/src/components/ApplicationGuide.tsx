'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from './Icons';

export type GuideType = 'NEW_CATEGORY' | 'RENEWAL' | 'REPLACEMENT';

type Step = {
  /** Role code and name, or "System". */
  who: { code?: string; name: string }[];
  title: string;
  body: React.ReactNode;
  /** Where in the system the step is done. */
  where?: { label: string; href?: string };
};

const L1 = { code: 'L1', name: 'Registration officer' };
const L2 = { code: 'L2', name: 'Licensing approver' };
const L3 = { code: 'L3', name: 'Card printing operator' };
const L5 = { code: 'L5', name: 'Training institution' };
const L7 = { code: 'L7', name: 'Invigilator' };
const L8 = { code: 'L8', name: 'Practical examiner' };
const L9 = { code: 'L9', name: 'Health facility' };
const P1 = { code: 'P1', name: 'Applicant (online)' };
const SYS = { name: 'System' };

/** The three last steps every type shares: payment, decision, card. */
const finish = (what: string): Step[] => [
  {
    who: [L1, P1],
    title: 'Pay the fee',
    body: (
      <>
        When a fee applies, a payment order is created on the application. The officer records the counter receipt, or the
        payment gateway (telebirr / bank) confirms it. <b>An unpaid application cannot be approved.</b>
      </>
    ),
    where: { label: 'Application page → Payment' },
  },
  {
    who: [L2],
    title: 'Approve or reject',
    body: (
      <>
        A licensing approver who did <b>not</b> open the application reviews it. The system re-runs the eligibility check at
        that moment, so a medical result that expired in the meantime blocks approval. On approval {what}, the decision is
        digitally signed and the holder gets an SMS. A rejection needs a written reason.
      </>
    ),
    where: { label: 'Applications → 2. Approval queue' },
  },
  {
    who: [L3],
    title: 'Print the card',
    body: (
      <>
        The card printing operator checks readiness (photo, signature, Amharic name), then prints the CR80 card once on a
        registered card-stock serial. The new card carries every category and code the holder has, and a signed QR code. A
        second print needs a supervisor&apos;s reprint authorisation.
      </>
    ),
    where: { label: 'Applications → Print queue' },
  },
  {
    who: [L3],
    title: 'Hand over the card',
    body: (
      <>
        At the counter the operator confirms the collector&apos;s identity (Fayda, passport or other ID) and records the
        hand-over. The application is then <b>Collected</b>.
      </>
    ),
    where: { label: 'Print queue → Ready for collection' },
  },
];

const GUIDES: Record<GuideType, { label: string; intro: string; steps: Step[] }> = {
  NEW_CATEGORY: {
    label: 'Add a category',
    intro:
      'A holder adds a category to their licence (for example B2 → C1), or a first-time driver gets a licence. Training, tests and medical come first; the application is opened only when they are done.',
    steps: [
      {
        who: [L5],
        title: 'Record the training',
        body: (
          <>
            The accredited training institution enrols the driver for the new category and records the theory and practical
            hours as they are completed. The system knows the minimum hours for each category.
          </>
        ),
        where: { label: 'Training', href: '/training' },
      },
      {
        who: [L9],
        title: 'Medical fitness result (health group 2)',
        body: (
          <>
            C1, C2 and D1–D3 are <b>health group 2</b> and need a group-2 medical result. A1–A3, B1 and B2 are group 1. The
            health facility submits fit / unfit, the health group, the expiry date and any medical codes (e.g. glasses).
          </>
        ),
        where: { label: 'Drivers → driver page → Submit medical fitness result', href: '/drivers' },
      },
      {
        who: [L7, L8],
        title: 'Written and practical tests',
        body: (
          <>
            The invigilator runs the written test on the kiosk: pass mark <b>80 %</b> (set per category). After a pass, the
            practical examiner scores the road test: <b>70 %</b> with no critical fault. Staff cannot proctor or grade
            their own test.
          </>
        ),
        where: { label: 'Testing', href: '/testing' },
      },
      {
        who: [L1],
        title: 'Open the application',
        body: (
          <>
            The registration officer opens <b>New licence / added category</b> for one category. The system checks
            everything at once: identity, minimum age, education, <b>prerequisites</b> (C1, C2 and D1–D3 need B2 held first,
            with the required years of experience), training hours, both tests and the medical result. If something is
            missing the application waits in <b>1. Awaiting eligibility</b> with the reasons listed; a re-check moves it on once
            they are fixed.
          </>
        ),
        where: { label: 'This page → Open an application' },
      },
      ...finish('the category is added to the licence'),
    ],
  },
  RENEWAL: {
    label: 'Renewal',
    intro: 'The holder renews before or after expiry. Renewal keeps the same licence number and gives the categories a new expiry date.',
    steps: [
      {
        who: [SYS],
        title: 'Expiry reminder (nightly job)',
        body: (
          <>
            Every night at 02:00 the system sends an SMS <b>30 days before</b> a category expires, marks expired categories
            EXPIRED, and marks the licence EXPIRED when no category is left active.
          </>
        ),
      },
      {
        who: [L1, P1],
        title: 'Open the renewal',
        body: (
          <>
            The registration officer clicks <b>Renew</b> on the licence page (or opens <b>Renewal</b> here). The holder can
            also apply online on <b>My services</b>. By default every held category is renewed. A suspended or revoked licence
            cannot be renewed.
          </>
        ),
        where: { label: 'Driver licences → licence page, or My services', href: '/licences' },
      },
      {
        who: [L9],
        title: 'Valid medical result',
        body: (
          <>
            Every category being renewed needs a <b>valid fit medical result</b> of its health group. If none is on file, the
            application waits in Awaiting eligibility until the health facility submits one.
          </>
        ),
        where: { label: 'Drivers → driver page → Submit medical fitness result', href: '/drivers' },
      },
      {
        who: [L7, L8],
        title: 'Late renewal tests (only when late)',
        body: (
          <>
            More than <b>1 year</b> after expiry: a new written test is required. More than <b>5 years</b>: the practical
            test too. On time, no test is needed.
          </>
        ),
        where: { label: 'Testing', href: '/testing' },
      },
      ...finish(
        'the new expiry is set: health group 1 → 5 years (2 years from age 65); health group 2 → 2 years (1 year from age 60)',
      ),
    ],
  },
  REPLACEMENT: {
    label: 'Replacement card',
    intro: 'A new card for a lost, stolen or damaged one. Licence data and expiry do not change; only the card version does.',
    steps: [
      {
        who: [L1, P1],
        title: 'Open the replacement',
        body: (
          <>
            The registration officer opens <b>Replacement of a lost, stolen or damaged card</b> with the reason, or the holder
            requests it on <b>My services</b>. The holder must make the <b>loss declaration</b>; no police letter is needed.
          </>
        ),
        where: { label: 'This page → Open an application, or My services' },
      },
      {
        who: [SYS],
        title: 'Fayda identity re-check',
        body: (
          <>
            Replacement is a sensitive transaction, so the holder&apos;s Fayda number is checked again against the driver
            record. A wrong number stops the application.
          </>
        ),
      },
      {
        who: [SYS],
        title: 'Old card cancelled at once',
        body: (
          <>
            As soon as the application is opened the old card version is cancelled. Scanning its QR code at the roadside or on
            the verification page now shows <b>“card replaced”</b>, so a found or stolen card cannot be used.
          </>
        ),
        where: { label: 'Verify a licence or permit', href: '/verify' },
      },
      ...finish('the licence moves to the new card version'),
    ],
  },
};

const ORDER: GuideType[] = ['NEW_CATEGORY', 'RENEWAL', 'REPLACEMENT'];
const KEY = 'dms.appGuide.open';

/** Step-by-step explanation of each application type, with who does what and where. */
export function ApplicationGuide({ type, onType }: { type: GuideType; onType: (t: GuideType) => void }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (window.localStorage.getItem(KEY) === '0') setOpen(false);
  }, []);
  const toggle = () => {
    setOpen((o) => {
      window.localStorage.setItem(KEY, o ? '0' : '1');
      return !o;
    });
  };
  const g = GUIDES[type];

  return (
    <section className="card app-guide">
      <div className="card-head">
        <h2>
          <Icon name="info" /> How each application works
        </h2>
        <button type="button" className="secondary" onClick={toggle} aria-expanded={open}>
          {open ? 'Hide steps' : 'Show steps'}
        </button>
      </div>
      {open && (
        <>
          <div className="seg" role="tablist" aria-label="Application type">
            {ORDER.map((t) => (
              <button key={t} type="button" role="tab" aria-selected={t === type} className={t === type ? 'on' : ''} onClick={() => onType(t)}>
                {GUIDES[t].label}
              </button>
            ))}
          </div>
          <p className="app-guide-intro">{g.intro}</p>
          <ol className="app-guide-steps">
            {g.steps.map((s, i) => (
              <li key={s.title}>
                <span className="app-guide-num">{i + 1}</span>
                <div className="app-guide-body">
                  <div className="app-guide-head">
                    <strong>{s.title}</strong>
                    <span className="app-guide-who">
                      {s.who.map((w) => (
                        <span key={w.name} className={`app-guide-role${w.code ? '' : ' sys'}`}>
                          {w.code && <b>{w.code}</b>} {w.name}
                        </span>
                      ))}
                    </span>
                  </div>
                  <p>{s.body}</p>
                  {s.where && (
                    <span className="app-guide-where">
                      <Icon name="arrow" size={14} /> Where:{' '}
                      {s.where.href ? <Link href={s.where.href}>{s.where.label}</Link> : s.where.label}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
