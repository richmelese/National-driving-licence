import { ReprintReason } from '@prisma/client';

export const REPRINT_REASON_LABEL: Record<ReprintReason, string> = {
  PRINT_DEFECT: 'print defect',
  PRINTER_JAM: 'printer jam',
  CARD_STOCK_DEFECT: 'card stock defect',
  DAMAGED_BEFORE_HANDOVER: 'damaged before handover',
  DATA_CORRECTION: 'data correction',
  VERSION_CHANGED: 'card version changed',
};

export const reprintNote = (r: { oldSerial: string; oldCardVersion: number; reasonCode: ReprintReason; note?: string | null }) =>
  `Card ${r.oldSerial} v${r.oldCardVersion} spoiled — ${REPRINT_REASON_LABEL[r.reasonCode]}${r.note ? `: ${r.note}` : ''}`;

