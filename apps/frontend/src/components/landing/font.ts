import { Poppins } from 'next/font/google';

/** Typeface of the public pages (landing, sign-in), as on the ministry's other licensing portals. Self-hosted by Next at build time. */
export const poppins = Poppins({ subsets: ['latin'], weight: ['400', '500', '600', '700', '800'], display: 'swap', variable: '--ld-font' });
