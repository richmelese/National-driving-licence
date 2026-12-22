'use client';

import type { LanguageCode } from '@dms/shared';
import { useI18n } from '@/lib/i18n';

/**
 * Landing-page dictionary. It plugs into the app language from `useI18n()` (same switcher, same
 * localStorage key) and falls back to English, exactly like `t()` in lib/i18n.tsx. It lives
 * beside the landing components so the public page's copy can change without touching the
 * shared app dictionary. Amharic, Afaan Oromoo and Tigrinya reuse the sister project's
 * landing translations where the meaning carries over; the rest is new for this platform.
 */
const en = {
  'top.country': 'Federal Democratic Republic of Ethiopia',
  'top.motto': 'Safe roads · Trusted credentials',
  'top.contact': 'Contact Us',
  'top.help': 'Help & Support',
  'top.language': 'Language',

  'nav.home': 'Home',
  'nav.services': 'Services',
  'nav.features': 'Features',
  'nav.about': 'About',
  'nav.verify': 'Verify Licence',
  'nav.contact': 'Contact',
  'nav.login': 'Login',
  'nav.dashboard': 'My workspace',
  'nav.menu': 'Menu',

  'hero.badge': 'SECURE · DIGITAL · VERIFIED',
  'hero.title1': 'National Driver Licensing',
  'hero.title2': '& Window Tint Permit System',
  'hero.tagline': 'One national platform for driver licences and vehicle window tint permits: secure, auditable and verifiable anywhere.',
  'hero.getStarted': 'Get Started',
  'hero.verify': 'Verify a Licence',

  'services.title': 'Our Services',
  'services.subtitle': 'Digital, secure and efficient services for drivers, applicants and licensing staff',
  'services.quickAccess': 'Quick Access',
  'services.my': 'Applicant Self-Service',
  'services.testing': 'Training & Theory Tests',
  'services.tint': 'Window Tint Permits',
  'services.verify': 'Licence & Permit QR Verification',
  'services.complaints': 'Complaints & Feedback',
  'services.reports': 'National Reports & Analytics',
  'services.staffTitle': 'Staff & Partner Portal',
  'services.staffBody': 'Role-based access for licensing offices, test centres, health facilities, tint installers and traffic police. Applicants sign in to track their services.',
  'services.loginToPortal': 'Login to Portal',

  'impact.title': 'Our Impact',
  'impact.drivers': 'Registered Drivers',
  'impact.licences': 'Active Licences',
  'impact.secure': 'Secure Verification',
  'impact.languagesValue': '6',
  'impact.languages': 'Languages',
  'impact.verifyValue': '24/7',
  'impact.verify': 'QR Verification',
  'impact.faydaValue': 'Fayda',
  'impact.fayda': 'Verified Identity',
  'impact.note': 'Every licence and permit carries a digitally signed QR code that anyone can check, any time, in any of these languages:',

  'features.title': 'Key Features',
  'features.licensing': 'End-to-end driver licence lifecycle, from application to renewal',
  'features.registry': 'One driver, one NDIN: Fayda-verified national driver registry',
  'features.testing': 'Training, theory (CBT) and practical test management',
  'features.tint': 'Window tint permit screening, decisions and e-certificates',
  'features.qr': 'Digitally signed QR credentials for roadside and public checks',

  'about.title': 'About the System',
  'about.body': 'The National Driver Licensing & Window Tint Permit System is the Ministry of Logistics platform for the national driver registry, licence issuance and renewal, testing, penalties and window tint permits, with digitally signed credentials that anyone can verify.',
  'about.learnMore': 'Learn More',

  'footer.verify': 'Verify a credential',
  'footer.complaints': 'Complaints & feedback',
  'footer.login': 'Staff sign-in',
  'footer.rights': '© {year} Ministry of Logistics, FDRE. All rights reserved.',

  'card.aria': 'Sample Ethiopian national driving licence card',
  'card.country': 'FEDERAL DEMOCRATIC REPUBLIC OF ETHIOPIA',
  'card.licence': 'NATIONAL DRIVING LICENCE',
  'card.class': 'SAMPLE',
  'card.fullName': 'FULL NAME',
  'card.ndin': 'NDIN',
  'card.category': 'CATEGORY',
  'card.validUntil': 'VALID UNTIL',
  'card.scan': 'SCAN TO VERIFY',
};

export type LandingKey = keyof typeof en;

const am: Partial<Record<LandingKey, string>> = {
  'top.country': 'የኢትዮጵያ ፌዴራላዊ ዴሞክራሲያዊ ሪፐብሊክ',
  'top.motto': 'ደኅንነቱ የተጠበቀ መንገድ · የታመነ ፈቃድ',
  'top.contact': 'ያግኙን',
  'top.help': 'እገዛ እና ድጋፍ',
  'top.language': 'ቋንቋ',

  'nav.home': 'መነሻ',
  'nav.services': 'አገልግሎቶች',
  'nav.features': 'ገጽታዎች',
  'nav.about': 'ስለ ሥርዓቱ',
  'nav.verify': 'ፈቃድ አረጋግጥ',
  'nav.contact': 'አድራሻ',
  'nav.login': 'ግባ',
  'nav.dashboard': 'የሥራ ቦታዬ',
  'nav.menu': 'ማውጫ',

  'hero.badge': 'ደኅንነቱ የተጠበቀ · ዲጂታል · የተረጋገጠ',
  'hero.title1': 'የአሽከርካሪ ብቃት ማረጋገጫ ፈቃድና',
  'hero.title2': 'የመስታወት እይታ መከለያ ፈቃድ ሥርዓት',
  'hero.tagline': 'ለአሽከርካሪ ብቃት ማረጋገጫ ፈቃድና ለተሽከርካሪ መስታወት እይታ መከለያ ፈቃድ አንድ ብሔራዊ መድረክ፤ ደኅንነቱ የተጠበቀ፣ ተጠያቂነት ያለውና በየትኛውም ቦታ የሚረጋገጥ።',
  'hero.getStarted': 'ይጀምሩ',
  'hero.verify': 'ፈቃድ ያረጋግጡ',

  'services.title': 'አገልግሎቶቻችን',
  'services.subtitle': 'ለአሽከርካሪዎች፣ ለአመልካቾችና ለፈቃድ ሰጪ ሠራተኞች ዲጂታል፣ ደኅንነቱ የተጠበቀና ቀልጣፋ አገልግሎቶች',
  'services.quickAccess': 'ፈጣን መዳረሻ',
  'services.my': 'የአመልካች የራስ አገልግሎት',
  'services.testing': 'ሥልጠና እና ፈተናዎች',
  'services.tint': 'የመስታወት እይታ መከለያ ፈቃድ',
  'services.verify': 'የፈቃድ የQR ማረጋገጫ',
  'services.complaints': 'ቅሬታዎችና አስተያየቶች',
  'services.reports': 'ብሔራዊ ሪፖርቶችና ትንታኔዎች',
  'services.staffTitle': 'የሠራተኞችና የአጋሮች መግቢያ',
  'services.staffBody': 'ለፈቃድ ጽሕፈት ቤቶች፣ ለፈተና ማዕከላት፣ ለጤና ተቋማት፣ ለመስታወት መከለያ ገጣሚዎችና ለትራፊክ ፖሊስ በሚና ላይ የተመሠረተ መዳረሻ። አመልካቾች አገልግሎታቸውን ለመከታተል ይግቡ።',
  'services.loginToPortal': 'ወደ መግቢያው ግባ',

  'impact.title': 'የእኛ ተጽዕኖ',
  'impact.drivers': 'የተመዘገቡ አሽከርካሪዎች',
  'impact.licences': 'ንቁ መንጃ ፈቃዶች',
  'impact.secure': 'ደኅንነቱ የተጠበቀ ማረጋገጫ',
  'impact.languages': 'ቋንቋዎች',
  'impact.verify': 'የQR ማረጋገጫ',
  'impact.faydaValue': 'ፋይዳ',
  'impact.fayda': 'የተረጋገጠ ማንነት',
  'impact.note': 'እያንዳንዱ ፈቃድ ማንኛውም ሰው በማንኛውም ጊዜ ሊያረጋግጠው የሚችል በዲጂታል የተፈረመ የQR ኮድ አለው፤ በእነዚህ ቋንቋዎች ይገኛል፦',

  'features.title': 'ዋና ዋና ገጽታዎች',
  'features.licensing': 'ከማመልከቻ እስከ እድሳት ከጅምር እስከ ፍጻሜ የመንጃ ፈቃድ አስተዳደር',
  'features.registry': 'አንድ አሽከርካሪ፣ አንድ NDIN፤ በፋይዳ የተረጋገጠ ብሔራዊ የአሽከርካሪ መረጃ ቋት',
  'features.testing': 'የሥልጠና፣ የጽሑፍ (CBT) እና የተግባር ፈተና አስተዳደር',
  'features.tint': 'የመስታወት እይታ መከለያ ፈቃድ ማጣራት፣ ውሳኔና ኤሌክትሮኒክ ሰርተፊኬት',
  'features.qr': 'ለመንገድ ላይና ለሕዝብ ማረጋገጫ በዲጂታል የተፈረሙ የQR ማስረጃዎች',

  'about.title': 'ስለ ሥርዓቱ',
  'about.body': 'የአሽከርካሪ ብቃት ማረጋገጫ ፈቃድና የመስታወት እይታ መከለያ ፈቃድ ሥርዓት የሎጂስቲክስ ሚኒስቴር ብሔራዊ የአሽከርካሪ መረጃ ቋትን፣ የፈቃድ አሰጣጥና እድሳትን፣ ፈተናዎችን፣ ቅጣቶችንና የመስታወት መከለያ ፈቃዶችን የሚያስተዳድርበት መድረክ ሲሆን ማንኛውም ሰው ሊያረጋግጣቸው የሚችሉ በዲጂታል የተፈረሙ ማስረጃዎችን ይሰጣል።',
  'about.learnMore': 'ተጨማሪ ይወቁ',

  'footer.verify': 'ማስረጃ ያረጋግጡ',
  'footer.complaints': 'ቅሬታዎችና አስተያየቶች',
  'footer.login': 'የሠራተኞች መግቢያ',
  'footer.rights': '© {year} የኢ.ፌ.ዴ.ሪ የሎጂስቲክስ ሚኒስቴር። መብቱ በሕግ የተጠበቀ ነው።',

  'card.aria': 'የኢትዮጵያ ብሔራዊ መንጃ ፈቃድ ካርድ ናሙና',
  'card.country': 'የኢትዮጵያ ፌዴራላዊ ዴሞክራሲያዊ ሪፐብሊክ',
  'card.licence': 'ብሔራዊ መንጃ ፈቃድ',
  'card.class': 'ናሙና',
  'card.fullName': 'ሙሉ ስም',
  'card.category': 'ደረጃ',
  'card.validUntil': 'የሚያገለግለው እስከ',
  'card.scan': 'ለማረጋገጥ ይቃኙ',
};

const om: Partial<Record<LandingKey, string>> = {
  'top.country': 'Rippabliika Dimokiraatawaa Federaalawaa Itoophiyaa',
  'top.contact': 'Nu Quunnamaa',
  'top.language': 'Afaan',

  'nav.home': 'Mana',
  'nav.services': 'Tajaajiloota',
  'nav.features': 'Amaloota',
  'nav.about': "Waa'ee Keenya",
  'nav.verify': 'Hayyama Mirkaneessi',
  'nav.contact': 'Quunnamaa',
  'nav.login': 'Seeni',

  'hero.badge': "EGGAMA · DIJITAALAA · MIRKANAA'E",
  'hero.getStarted': 'Jalqabi',
  'hero.verify': 'Hayyama Mirkaneessi',

  'services.title': 'Tajaajiloota Keenya',
  'services.quickAccess': 'Seensa Ariifataa',
  'services.testing': 'Leenjii fi Qormaatawwan',
  'services.tint': 'Hayyama Haguuggii Foddaa',
  'services.verify': 'Mirkaneessa QR Hayyamaa',
  'services.complaints': 'Komiiwwan',
  'services.reports': 'Gabaasa biyyaalessaa',
  'services.loginToPortal': 'Gara Kellaatti Seeni',

  'features.title': 'Amaloota Ijoo',
  'about.title': "Waa'ee Sirnichaa",
  'about.learnMore': 'Dabalata Bari',

  'card.country': 'RIPPABLIIKA DIMOKIRAATAWAA FEDERAALAWAA ITOOPHIYAA',
  'card.licence': 'HAYYAMA KONKOLAACHISUMMAA',
  'card.fullName': 'MAQAA GUUTUU',
  'card.validUntil': 'KAN HOJJETU HANGA',
  'card.scan': "MIRKANEESSUUF SAKATTA'I",
};

const ti: Partial<Record<LandingKey, string>> = {
  'top.country': 'ፌዴራላዊ ዲሞክራሲያዊ ሪፓብሊክ ኢትዮጵያ',
  'top.contact': 'ርኸቡና',
  'top.language': 'ቋንቋ',

  'nav.home': 'መበገሲ',
  'nav.services': 'ኣገልግሎታት',
  'nav.features': 'ገጽታታት',
  'nav.about': 'ብዛዕባና',
  'nav.verify': 'ፍቓድ ኣረጋግጽ',
  'nav.contact': 'ርኸቡና',
  'nav.login': 'እቶ',

  'hero.badge': 'ውሑስ · ዲጂታል · ዝተረጋገጸ',
  'hero.getStarted': 'ጀምር',
  'hero.verify': 'ፍቓድ ኣረጋግጽ',

  'services.title': 'ኣገልግሎታትና',
  'services.quickAccess': 'ቀሊል እትወት',
  'services.testing': 'ስልጠናን ፈተናታትን',
  'services.tint': 'ፍቓድ መሸፈኒ መስትያት',
  'services.verify': 'ናይ QR ምርመራ ፍቓድ',
  'services.complaints': 'ጥርዓናት',
  'services.reports': 'ሃገራዊ ጸብጻባት',
  'services.loginToPortal': 'ናብ መድረኽ እቶ',

  'features.title': 'ቀንድታት ገጽታታት',
  'about.title': 'ብዛዕባ እቲ ስርዓት',
  'about.learnMore': 'ተወሳኺ ፍለጥ',

  'card.country': 'ፌ.ዲ.ሪ ኢትዮጵያ',
  'card.licence': 'ፍቓድ መዋርነት',
  'card.class': 'ናሙና',
  'card.fullName': 'ምሉእ ስም',
  'card.category': 'ደረጃ',
  'card.validUntil': 'ዘገልግለሉ ክሳብ',
  'card.scan': 'ንምርግጋጽ ስካን ግበር',
};

const dictionaries: Partial<Record<LanguageCode, Partial<Record<LandingKey, string>>>> = { en, am, om, ti };

/** `t()` for landing keys; `{year}` style placeholders are filled from `vars`. */
export function useLandingT() {
  const { lang } = useI18n();
  return (key: LandingKey, vars?: Record<string, string | number>) => {
    let s = dictionaries[lang]?.[key] ?? en[key];
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}
