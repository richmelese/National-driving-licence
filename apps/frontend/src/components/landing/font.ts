import { Montserrat } from 'next/font/google';

/**
 * The system typeface: Montserrat, an open-licence (SIL OFL) geometric sans in the style of Gotham,
 * the face used on ethiotelecom.et. Gotham itself is a commercial font, so it is not bundled.
 * Self-hosted by Next at build time; Ethiopic text falls back to Noto Sans Ethiopic / Nyala.
 */
export const brandFont = Montserrat({ subsets: ['latin'], weight: ['400', '500', '600', '700', '800'], display: 'swap', variable: '--ld-font' });
