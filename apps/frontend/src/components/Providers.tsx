'use client';

import { ReactNode } from 'react';
import { DialogHost } from './ConfirmDialog';
import { AuthProvider } from '@/lib/auth';
import { I18nProvider } from '@/lib/i18n';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <I18nProvider>
      <AuthProvider>
        {children}
        <DialogHost />
      </AuthProvider>
    </I18nProvider>
  );
}
