'use client';

import { ReactNode, useEffect } from 'react';
import { Icon } from './Icons';

/** Centred dialog. Closes with Esc or a click on the backdrop. */
export function Modal({ title, onClose, children, actions, tone = '' }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode; tone?: '' | 'bad' }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="dlg-scrim" onClick={onClose}>
      <div className={`dlg ${tone}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </header>
        <div className="dlg-body">{children}</div>
        {actions && <footer>{actions}</footer>}
      </div>
    </div>
  );
}
