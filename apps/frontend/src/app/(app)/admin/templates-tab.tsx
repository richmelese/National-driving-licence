'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { confirmDialog } from '@/components/ConfirmDialog';
import { Icon, IconName } from '@/components/Icons';
import { ErrorBox, useAction, useApi } from '@/components/ui';
import { api } from '@/lib/api';
import { Search, ago } from './admin-ui';

type Act = ReturnType<typeof useAction>;
type Style = 'OFFICIAL' | 'FRIENDLY' | 'URGENT' | 'MINIMAL';

interface Template {
  key: string;
  group: string;
  name: string;
  trigger: string;
  audience: string;
  required: boolean;
  vars: Record<string, string>;
  smsEnabled: boolean;
  emailEnabled: boolean;
  smsBody: string;
  emailSubject: string;
  emailBody: string;
  style: Style;
  customized: boolean;
  updatedAt: string | null;
  defaults: { smsEnabled: boolean; emailEnabled: boolean; smsBody: string; emailSubject: string; emailBody: string; style: Style };
  sent: number;
  lastSentAt: string | null;
}
interface Settings { senderName: string; smsSignature: string; supportPhone: string; emailFooter: string }
interface Data { settings: Settings; styles: Style[]; commonVars: Record<string, string>; templates: Template[] }
interface Preview { sms: string; emailSubject: string; emailBody: string; emailHtml: string; unknown: string[] }

const STYLE_INFO: Record<Style, { label: string; hint: string; color: string; icon: IconName }> = {
  OFFICIAL: { label: 'Official', hint: 'Green header, formal notice', color: '#0f4c3a', icon: 'shield' },
  FRIENDLY: { label: 'Friendly', hint: 'Warm, good news', color: '#2f9e75', icon: 'star' },
  URGENT: { label: 'Urgent', hint: 'Red header, action required', color: '#b42318', icon: 'alert' },
  MINIMAL: { label: 'Minimal', hint: 'Plain, no header', color: '#344054', icon: 'mail' },
};

const AUDIENCE_ICON: Record<string, IconName> = { Driver: 'user', 'Permit holder': 'car', Complainant: 'message', Staff: 'users' };

/** GSM-7 SMS: 160 characters in one part, 153 per part after that; other scripts (Amharic…) 70 / 67. */
function smsParts(text: string) {
  const unicode = /[^\x00-\x7F£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà]/.test(text);
  const [one, many] = unicode ? [70, 67] : [160, 153];
  return { chars: text.length, parts: text.length <= one ? 1 : Math.ceil(text.length / many), unicode };
}

export function TemplatesTab({ act }: { act: Act }) {
  const data = useApi<Data>('/admin/notification-templates');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'edited' | 'off'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const all = data.data?.templates ?? [];
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return all.filter(
      (t) =>
        (!term || `${t.name} ${t.key} ${t.trigger} ${t.audience}`.toLowerCase().includes(term)) &&
        (filter === 'all' || (filter === 'edited' && t.customized) || (filter === 'off' && !t.smsEnabled && !t.emailEnabled)),
    );
  }, [all, q, filter]);
  const groups = useMemo(() => {
    const m = new Map<string, Template[]>();
    for (const t of list) m.set(t.group, [...(m.get(t.group) ?? []), t]);
    return [...m.entries()];
  }, [list]);

  useEffect(() => {
    if (!selected && all.length) setSelected(all[0]!.key);
  }, [all, selected]);
  const current = all.find((t) => t.key === selected) ?? null;

  const edited = all.filter((t) => t.customized).length;
  const totalSent = all.reduce((a, t) => a + t.sent, 0);

  return (
    <>
      <div className="tpl-intro card">
        <div className="tpl-intro-icon"><Icon name="bell" size={22} /></div>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h2 style={{ margin: 0 }}>Message templates</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            Every SMS and e-mail the system sends — to drivers, permit holders, complainants and staff. Change the wording, the e-mail style and which channels are used. Changes apply to the next message.
          </p>
        </div>
        <div className="tpl-intro-stats">
          <div><b>{all.length}</b><span>messages</span></div>
          <div><b>{edited}</b><span>edited</span></div>
          <div><b>{totalSent}</b><span>sent</span></div>
        </div>
        <button type="button" className="secondary" onClick={() => setShowSettings((s) => !s)}>
          <Icon name="settings" size={16} /> Sender settings
        </button>
      </div>

      {showSettings && data.data && <SettingsCard settings={data.data.settings} act={act} onSaved={() => data.reload()} />}
      <ErrorBox error={data.error} />

      <div className="tpl-layout">
        <aside className="card tpl-list">
          <Search value={q} onChange={setQ} placeholder="Search messages" />
          <div className="seg" style={{ margin: '10px 0' }}>
            {(
              [
                ['all', 'All'],
                ['edited', 'Edited'],
                ['off', 'Switched off'],
              ] as const
            ).map(([v, l]) => (
              <button key={v} type="button" className={filter === v ? 'on' : ''} onClick={() => setFilter(v)}>{l}</button>
            ))}
          </div>
          {data.data && list.length === 0 && <div className="empty">No messages match.</div>}
          {groups.map(([g, items]) => (
            <div key={g} className="tpl-group">
              <div className="tpl-group-title">{g}</div>
              {items.map((t) => (
                <button key={t.key} type="button" className={`tpl-item${t.key === selected ? ' on' : ''}`} onClick={() => setSelected(t.key)}>
                  <span className="tpl-item-dot" style={{ background: STYLE_INFO[t.style].color }} />
                  <span className="tpl-item-main">
                    <span className="tpl-item-name">{t.name}</span>
                    <span className="tpl-item-meta">
                      <Icon name={AUDIENCE_ICON[t.audience] ?? 'user'} size={12} /> {t.audience}
                      {t.customized && <span className="tpl-tag edited">Edited</span>}
                    </span>
                  </span>
                  <span className="tpl-chans">
                    <span className={`tpl-chan${t.smsEnabled ? ' on' : ''}`} title={t.smsEnabled ? 'SMS on' : 'SMS off'}><Icon name="message" size={12} /></span>
                    <span className={`tpl-chan${t.emailEnabled ? ' on' : ''}`} title={t.emailEnabled ? 'E-mail on' : 'E-mail off'}><Icon name="mail" size={12} /></span>
                  </span>
                </button>
              ))}
            </div>
          ))}
        </aside>

        {current ? <Editor key={current.key + (current.updatedAt ?? '')} t={current} styles={data.data?.styles ?? []} commonVars={data.data?.commonVars ?? {}} act={act} onSaved={() => data.reload()} /> : <div className="card empty">Choose a message on the left.</div>}
      </div>
    </>
  );
}

function SettingsCard({ settings, act, onSaved }: { settings: Settings; act: Act; onSaved: () => void }) {
  const [s, setS] = useState(settings);
  const set = (k: keyof Settings) => (e: { target: { value: string } }) => setS({ ...s, [k]: e.target.value });
  return (
    <div className="card tpl-settings">
      <h2>Sender settings</h2>
      <p className="muted" style={{ marginTop: 0 }}>Shared by every message. The SMS signature is added at the end of each SMS; the footer and help line appear at the bottom of each e-mail.</p>
      <div className="row">
        <label className="field"><span>Sender name</span><input value={s.senderName} onChange={set('senderName')} maxLength={80} /></label>
        <label className="field"><span>SMS signature</span><input value={s.smsSignature} onChange={set('smsSignature')} maxLength={20} placeholder="e.g. MoL" /></label>
        <label className="field"><span>Help line</span><input value={s.supportPhone} onChange={set('supportPhone')} maxLength={30} placeholder="+251 …" /></label>
      </div>
      <label className="field"><span>E-mail footer</span><textarea value={s.emailFooter} onChange={set('emailFooter')} rows={2} maxLength={400} /></label>
      <div className="actions">
        <button type="button" disabled={act.busy} onClick={() => void act.run(async () => { await api('/admin/notification-settings', { method: 'PUT', body: s }); onSaved(); }, 'Sender settings saved')}>
          <Icon name="check" size={16} /> Save settings
        </button>
      </div>
    </div>
  );
}

type Field = 'smsBody' | 'emailSubject' | 'emailBody';

function Editor({ t, styles, commonVars, act, onSaved }: { t: Template; styles: Style[]; commonVars: Record<string, string>; act: Act; onSaved: () => void }) {
  const [form, setForm] = useState({ smsEnabled: t.smsEnabled, emailEnabled: t.emailEnabled, smsBody: t.smsBody, emailSubject: t.emailSubject, emailBody: t.emailBody, style: t.style });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [view, setView] = useState<'sms' | 'email'>(t.emailEnabled && !t.smsEnabled ? 'email' : 'sms');
  const [testTo, setTestTo] = useState({ phone: '', email: '' });
  const lastField = useRef<Field>('smsBody');
  const refs = { smsBody: useRef<HTMLTextAreaElement>(null), emailSubject: useRef<HTMLInputElement>(null), emailBody: useRef<HTMLTextAreaElement>(null) };

  const dirty = (Object.keys(form) as (keyof typeof form)[]).some((k) => form[k] !== t[k]);

  // Live preview: re-render on the server 350 ms after the last keystroke.
  useEffect(() => {
    const h = setTimeout(() => {
      void api<Preview>(`/admin/notification-templates/${t.key}/preview`, { body: { smsBody: form.smsBody, emailSubject: form.emailSubject, emailBody: form.emailBody, style: form.style } })
        .then(setPreview)
        .catch(() => undefined);
    }, 350);
    return () => clearTimeout(h);
  }, [t.key, form.smsBody, form.emailSubject, form.emailBody, form.style]);

  const insert = (v: string) => {
    const f = lastField.current;
    const el = refs[f].current;
    const token = `{{${v}}}`;
    const text = form[f];
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    setForm({ ...form, [f]: text.slice(0, start) + token + text.slice(end) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const sms = smsParts(preview?.sms ?? form.smsBody);
  const vars = { ...t.vars, ...commonVars };

  return (
    <section className="card tpl-editor">
      <header className="tpl-head">
        <div>
          <div className="eyebrow" style={{ color: 'var(--muted)' }}>{t.group} · <span className="mono">{t.key}</span></div>
          <h2 style={{ margin: '2px 0 4px' }}>{t.name}</h2>
          <p className="muted" style={{ margin: 0 }}><Icon name="zap" size={14} /> {t.trigger}</p>
        </div>
        <div className="tpl-head-meta">
          <span className="badge"><Icon name={AUDIENCE_ICON[t.audience] ?? 'user'} size={12} /> To: {t.audience}</span>
          {t.required && <span className="badge warn"><Icon name="lock" size={12} /> Security — always on</span>}
          {t.customized ? <span className="badge ok">Edited {ago(t.updatedAt)}</span> : <span className="badge">Default text</span>}
          <span className="muted" style={{ fontSize: 12 }}>{t.sent} sent{t.lastSentAt ? ` · last ${ago(t.lastSentAt)}` : ''}</span>
        </div>
      </header>

      <div className="tpl-body">
        <div className="tpl-form">
          <div className="tpl-toggles">
            <Toggle icon="message" label="SMS" on={form.smsEnabled} disabled={t.required} onChange={(v) => setForm({ ...form, smsEnabled: v })} />
            <Toggle icon="mail" label="E-mail" on={form.emailEnabled} disabled={t.required} onChange={(v) => setForm({ ...form, emailEnabled: v })} />
          </div>

          <div className="tpl-section-title">E-mail style</div>
          <div className="tpl-styles">
            {styles.map((s) => (
              <button key={s} type="button" className={`tpl-style${form.style === s ? ' on' : ''}`} onClick={() => setForm({ ...form, style: s })} style={{ ['--c' as string]: STYLE_INFO[s].color }}>
                <span className="tpl-style-swatch"><Icon name={STYLE_INFO[s].icon} size={14} /></span>
                <b>{STYLE_INFO[s].label}</b>
                <small>{STYLE_INFO[s].hint}</small>
              </button>
            ))}
          </div>

          <div className="tpl-section-title">Variables <small className="muted">— click to insert where the cursor is</small></div>
          <div className="tpl-vars">
            {Object.entries(vars).map(([k, sample]) => (
              <button key={k} type="button" className={`tpl-var${k in commonVars ? ' common' : ''}`} title={`Example: ${sample || '(empty)'}`} onClick={() => insert(k)}>
                {`{{${k}}}`}
              </button>
            ))}
          </div>

          <label className={`field${form.smsEnabled ? '' : ' tpl-off'}`}>
            <span className="tpl-label-row">
              <span><Icon name="message" size={14} /> SMS text</span>
              <small className={sms.parts > 2 ? 'tpl-warn' : 'muted'}>{sms.chars} chars · {sms.parts} SMS{sms.unicode ? ' (Unicode)' : ''}</small>
            </span>
            <textarea ref={refs.smsBody} rows={4} value={form.smsBody} maxLength={480} onFocus={() => (lastField.current = 'smsBody')} onChange={(e) => setForm({ ...form, smsBody: e.target.value })} />
          </label>
          <label className={`field${form.emailEnabled ? '' : ' tpl-off'}`}>
            <span><Icon name="mail" size={14} /> E-mail subject</span>
            <input ref={refs.emailSubject} value={form.emailSubject} maxLength={200} onFocus={() => (lastField.current = 'emailSubject')} onChange={(e) => setForm({ ...form, emailSubject: e.target.value })} />
          </label>
          <label className={`field${form.emailEnabled ? '' : ' tpl-off'}`}>
            <span>E-mail text <small className="muted">— an empty line starts a new paragraph</small></span>
            <textarea ref={refs.emailBody} rows={9} value={form.emailBody} maxLength={5000} onFocus={() => (lastField.current = 'emailBody')} onChange={(e) => setForm({ ...form, emailBody: e.target.value })} />
          </label>

          {preview && preview.unknown.length > 0 && (
            <div className="alert">Unknown variable(s): {preview.unknown.map((v) => `{{${v}}}`).join(', ')} — they would be left empty. Use only the chips above.</div>
          )}

          <div className="actions tpl-actions">
            <button
              type="button"
              disabled={act.busy || !dirty || (preview?.unknown.length ?? 0) > 0}
              onClick={() => void act.run(async () => { await api(`/admin/notification-templates/${t.key}`, { method: 'PUT', body: form }); onSaved(); }, `“${t.name}” saved — the next message uses the new text`)}
            >
              <Icon name="check" size={16} /> Save changes
            </button>
            <button type="button" className="secondary" disabled={!dirty} onClick={() => setForm({ smsEnabled: t.smsEnabled, emailEnabled: t.emailEnabled, smsBody: t.smsBody, emailSubject: t.emailSubject, emailBody: t.emailBody, style: t.style })}>
              Undo
            </button>
            <span className="grow" />
            {t.customized && (
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  if (await confirmDialog(`Reset “${t.name}” to the built-in text?`, { detail: 'Your edited wording, style and channel choices for this message are removed.', tone: 'warn', confirmLabel: 'Reset to default' }))
                    void act.run(async () => { await api(`/admin/notification-templates/${t.key}`, { method: 'DELETE' }); onSaved(); }, 'Back to the built-in text');
                }}
              >
                <Icon name="history" size={16} /> Reset to default
              </button>
            )}
          </div>

          <details className="tpl-test">
            <summary><Icon name="zap" size={14} /> Send a test message</summary>
            <p className="muted" style={{ margin: '6px 0 10px', fontSize: 13 }}>Sends the <b>saved</b> text with the example values, marked TEST in the notification outbox.</p>
            <div className="row">
              <label className="field"><span>Phone</span><input type="tel" value={testTo.phone} onChange={(e) => setTestTo({ ...testTo, phone: e.target.value })} placeholder="+251 9…" /></label>
              <label className="field"><span>E-mail</span><input type="email" value={testTo.email} onChange={(e) => setTestTo({ ...testTo, email: e.target.value })} placeholder="you@example.com" /></label>
            </div>
            <button
              type="button"
              className="secondary"
              disabled={act.busy || (!testTo.phone.trim() && !testTo.email.trim())}
              onClick={() =>
                void act.run(async () => {
                  const r = await api<{ sent: string[] }>(`/admin/notification-templates/${t.key}/test`, { body: { phone: testTo.phone.trim() || undefined, email: testTo.email.trim() || undefined } });
                  return r;
                }, 'Test sent — see Notification outbox')
              }
            >
              Send test
            </button>
          </details>
        </div>

        <div className="tpl-preview">
          <div className="seg" style={{ marginBottom: 12 }}>
            <button type="button" className={view === 'sms' ? 'on' : ''} onClick={() => setView('sms')}><Icon name="message" size={14} /> SMS preview</button>
            <button type="button" className={view === 'email' ? 'on' : ''} onClick={() => setView('email')}><Icon name="mail" size={14} /> E-mail preview</button>
          </div>
          {view === 'sms' ? (
            <div className={`tpl-phone${form.smsEnabled ? '' : ' off'}`}>
              <div className="tpl-phone-top"><span className="tpl-phone-avatar">{(preview ? 'MoL' : '…').slice(0, 3)}</span><b>DMS · {t.audience}</b></div>
              <div className="tpl-phone-screen">
                <div className="tpl-bubble">{preview?.sms ?? '…'}</div>
                <div className="tpl-bubble-time">now</div>
              </div>
              {!form.smsEnabled && <div className="tpl-off-note">SMS is switched off for this message</div>}
            </div>
          ) : (
            <div className={`tpl-mail${form.emailEnabled ? '' : ' off'}`}>
              <div className="tpl-mail-head">
                <div><span className="muted">Subject</span> <b>{preview?.emailSubject ?? '…'}</b></div>
              </div>
              {preview ? <iframe title="E-mail preview" srcDoc={preview.emailHtml} sandbox="" /> : <div className="empty">Loading…</div>}
              {!form.emailEnabled && <div className="tpl-off-note">E-mail is switched off for this message</div>}
            </div>
          )}
          <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>The preview uses example values. Real messages fill in the driver’s own details.</p>
        </div>
      </div>
    </section>
  );
}

function Toggle({ icon, label, on, disabled, onChange }: { icon: IconName; label: string; on: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} className={`tpl-toggle${on ? ' on' : ''}`} onClick={() => onChange(!on)}>
      <Icon name={icon} size={16} />
      <span>{label}</span>
      <span className="tpl-switch"><span /></span>
      <small>{on ? 'On' : 'Off'}</small>
    </button>
  );
}
