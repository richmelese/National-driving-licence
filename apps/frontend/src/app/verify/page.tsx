'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Icon } from '@/components/Icons';
import { ErrorBox, useAction } from '@/components/ui';
import { VerificationResult } from '@/components/VerificationResult';
import { api } from '@/lib/api';
import { useI18n } from '@/lib/i18n';

/** Public verification page opened by scanning the soft QR on a licence or windscreen sticker (§5.9). */
function VerifyInner() {
  const params = useSearchParams();
  const { t } = useI18n();
  const [token, setToken] = useState(params.get('t') ?? '');
  const [result, setResult] = useState<any>(null);
  const { busy, error, run } = useAction();

  const check = (tk: string) => run(async () => setResult(await api('/verify', { body: { token: tk } })));

  useEffect(() => {
    const tk = params.get('t');
    if (tk) void check(tk);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="public">
      <header className="public-head">
        <div className="brandline">
          <span className="emblem-mark" style={{ width: 40, height: 40 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/Emblem_of_Ethiopia.svg.webp" alt="" />
          </span>
          <div>
            {t('ministry')}
            <small>National Driver Licensing & Tint Permit System</small>
          </div>
        </div>
        <Link href="/login" className="btn" style={{ padding: '8px 16px' }}>
          {t('login')}
        </Link>
      </header>
      <div className="flag-stripe" style={{ margin: 0 }} />
      <div className="public-body">
        <div className="intro">
          <div className="badge-ico">
            <Icon name="qr" size={30} />
          </div>
          <h1>{t('verify')}</h1>
          <p className="muted" style={{ margin: 0 }}>
            Scan the QR code on a driver licence or windscreen sticker, or paste its content below. Every credential is digitally signed by the Ministry.
          </p>
        </div>
        <div className="card">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void check(token);
            }}
            className="row"
          >
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="token">QR token</label>
              <div className="input-icon">
                <Icon name="qr" size={17} />
                <input id="token" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Scan or paste the QR content" />
              </div>
            </div>
            <button disabled={busy || !token} style={{ height: 46 }}>
              <Icon name="shield" size={17} />
              {busy ? 'Checking…' : t('verify')}
            </button>
          </form>
        </div>
        <ErrorBox error={error} />
        <VerificationResult r={result} />
      </div>
    </div>
  );
}

export default function VerifyPage() {
  return (
    <Suspense>
      <VerifyInner />
    </Suspense>
  );
}
