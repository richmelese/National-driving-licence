import type { Metadata } from 'next';
import { Providers } from '@/components/Providers';
import 'flag-icons/css/flag-icons.min.css';
import './globals.css';
import { brandFont } from '@/components/landing/font';

export const metadata: Metadata = {
  title: 'National Driver Licensing & Window Tint Permit System',
  description: 'Ministry of Logistics — integrated national driver licensing and window tint permit information management system',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={brandFont.variable}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
