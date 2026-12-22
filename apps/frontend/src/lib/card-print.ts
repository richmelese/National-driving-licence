import { ApiError } from './api';

/**
 * Wording for the licence card printing process (print queue, print panel, reprint override,
 * card stock). English is the master; Amharic is given only where existing approved wording exists.
 */
type Txt = { en: string; am?: string };
const pick = (t: Txt, lang: string) => (lang === 'am' && t.am ? t.am : t.en);

/** What the readiness check can report as missing, with readable labels. */
export const MISSING_LABEL: Record<string, Txt> = {
  photo: { en: 'Card photo' },
  signature: { en: 'Holder signature' },
  fullNameAm: { en: 'Full name in Amharic', am: 'ሙሉ ስም በአማርኛ' },
  dateOfBirth: { en: 'Date of birth', am: 'የትውልድ ቀን' },
  sex: { en: 'Sex' },
  ndin: { en: 'National Driver ID (NDIN)' },
  activeCategory: { en: 'At least one active category' },
  licenceActive: { en: 'An active licence (not suspended or revoked)' },
};
export const missingLabel = (f: string, lang = 'en') => (MISSING_LABEL[f] ? pick(MISSING_LABEL[f]!, lang) : f);
/** Missing items the licensing officer fixes on the driver page (photo, signature, personal details). */
export const DRIVER_FIXABLE = ['photo', 'signature', 'fullNameAm', 'dateOfBirth', 'sex', 'ndin'];

export const REPRINT_REASONS = ['PRINT_DEFECT', 'PRINTER_JAM', 'CARD_STOCK_DEFECT', 'DAMAGED_BEFORE_HANDOVER', 'DATA_CORRECTION', 'VERSION_CHANGED'] as const;
export type ReprintReason = (typeof REPRINT_REASONS)[number];
export const REPRINT_REASON_LABEL: Record<ReprintReason, Txt> = {
  PRINT_DEFECT: { en: 'Print defect (faded, smudged or misaligned)', am: 'የህትመት ጉድለት' },
  PRINTER_JAM: { en: 'Printer jam — card spoiled in the printer' },
  CARD_STOCK_DEFECT: { en: 'Defective blank card stock' },
  DAMAGED_BEFORE_HANDOVER: { en: 'Card damaged before handover' },
  DATA_CORRECTION: { en: 'Data correction (details on the card were wrong)', am: 'የመረጃ እርማት' },
  VERSION_CHANGED: { en: 'Licence changed after printing (new card version)' },
};
/** Reasons that need a written note (3–500 characters). */
export const NOTE_REQUIRED: ReprintReason[] = ['DATA_CORRECTION', 'DAMAGED_BEFORE_HANDOVER'];

export const COLLECTOR_ID_METHODS = [
  { value: 'FAYDA', label: 'Fayda national ID' },
  { value: 'PASSPORT', label: 'Passport' },
  { value: 'OTHER', label: 'Other government ID (note it below)' },
] as const;

const CARD_ERRORS: Record<string, Txt> = {
  CARD_NOT_APPROVED: { en: 'This application is not approved for printing yet. A licensing approver (L2) must approve it first.' },
  CARD_ALREADY_PRINTED: {
    en: 'This card has already been printed. A card can be printed only once — a reprint needs a supervisor authorisation.',
    am: 'ይህ ካርድ ቀደም ሲል ታትሟል። ካርድ የሚታተመው አንድ ጊዜ ብቻ ነው፤ ድጋሚ ለማተም የበላይ ኃላፊ ፈቃድ ያስፈልጋል።',
  },
  CARD_LICENCE_NOT_ACTIVE: { en: 'The licence is not active (suspended, revoked or expired). Only an active licence can be printed.', am: 'የንቁ ፈቃድ ካርድ ብቻ ማተም ይቻላል።' },
  CARD_MISSING_FIELDS: { en: 'The card cannot be printed until these details are complete: {fields}.', am: 'ከማተምዎ በፊት እነዚህን መረጃዎች ያሟሉ፦ {fields}' },
  CARD_SERIAL_IN_USE: { en: 'Card stock serial {serial} has already been used for another card. Check the serial printed on the blank card.' },
  CARD_SERIAL_NOT_IN_STOCK: { en: 'Card stock serial {serial} is not in a registered card-stock batch for this office. Check the serial, or ask a supervisor to register the batch.' },
  CARD_SEPARATION_OF_DUTIES: { en: 'You took part in this application (opened or approved it), so you cannot print its card. Another card printing operator must print it.' },
  CARD_REPRINT_NOT_PRINTED: { en: 'This card has not been printed yet, so a reprint authorisation is not needed.', am: 'ይህ ካርድ እስካሁን አልታተመም፤ ስለዚህ የድጋሚ ህትመት ፈቃድ አያስፈልግም።' },
  CARD_REPRINT_ALREADY_COLLECTED: { en: 'The holder has already collected this card. Open a replacement application instead of a reprint.' },
  CARD_VERSION_STALE: { en: 'The licence changed after this card was printed (the printed card is out of date). Authorise a reprint (reason "Licence changed after printing") before handing it over.' },
  CARD_IDENTITY_NOT_CONFIRMED: { en: "Confirm that you checked the collector's identity document before handing over the card." },
  CARD_RENDER_FAILED: { en: 'The card PDF could not be generated. Nothing was used up — try again, and report it if it keeps failing.' },
  TIMEOUT: { en: 'The server took too long to respond. Try again.' },
};

const fill = (s: string, params?: Record<string, unknown>, lang = 'en') =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = params?.[k];
    if (k === 'fields' && Array.isArray(v)) return v.map((f) => missingLabel(String(f), lang)).join(', ');
    return v === undefined || v === null ? '—' : String(v);
  });

/** A friendly message for a card-printing error, or the server's own message. */
export function cardErrorMessage(e: unknown, lang = 'en'): string {
  if (e instanceof ApiError) {
    if (e.code && CARD_ERRORS[e.code]) return fill(pick(CARD_ERRORS[e.code]!, lang), e.params, lang);
    if (e.status === 404) return 'This function is not available on the server yet.';
    return e.details.join('\n');
  }
  return e instanceof Error ? e.message : String(e);
}

/** Interface wording reused from the approved card-printing texts. */
export const CARD_UI = {
  title: { en: 'Physical card (CR80)', am: 'አካላዊ ካርድ (CR80)' },
  generating: { en: 'Generating PDF…', am: 'PDF በማዘጋጀት ላይ…' },
  limitReached: { en: 'limit reached', am: 'ገደቡ ደርሷል' },
  confirmTitle: { en: 'Print this card?', am: 'ይህን ካርድ ማተም ይፈልጋሉ?' },
  reason: { en: 'Reason', am: 'ምክንያት' },
  reasonPlaceholder: { en: 'Select a reason', am: 'ምክንያት ይምረጡ' },
  note: { en: 'Note', am: 'ማስታወሻ' },
  authoriseReprint: { en: 'Authorise reprint', am: 'ድጋሚ ማተምን ፍቀድ' },
} satisfies Record<string, Txt>;
export const ui = (k: keyof typeof CARD_UI, lang = 'en') => pick(CARD_UI[k], lang);

/** Opens a PDF blob in the tab opened during the click, or downloads it if the tab was blocked. */
export function showPdf(blob: Blob, tab: Window | null, filename: string) {
  const url = URL.createObjectURL(blob);
  if (tab && !tab.closed) {
    tab.location.href = url;
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
