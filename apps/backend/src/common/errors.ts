import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Stable, machine-readable error codes. The frontend maps `code` (+ `params`) to a message in the
 * user's language; `message` stays English for logs, the audit trail and as a fallback.
 */
export const EXAM_ERROR_CODES = [
  'EXAM_SEPARATION_OF_DUTIES',
  'EXAM_CANDIDATE_INELIGIBLE',
  'EXAM_PASS_ALREADY_LOCKED',
  'EXAM_PASS_BELOW_MINIMUM',
  'EXAM_NOTES_REQUIRED',
  'EXAM_NO_QUESTIONS_AVAILABLE',
  'EXAM_SESSION_NOT_FOUND',
  'EXAM_SESSION_NOT_ACTIVE',
  'EXAM_SESSION_EXPIRED',
  'EXAM_DRIVER_NOT_FOUND',
  'EXAM_CATEGORY_NOT_FOUND',
] as const;

export type ExamErrorCode = (typeof EXAM_ERROR_CODES)[number];

/** Licence card printing, reprint override, handover and blank card stock. */
export const CARD_ERROR_CODES = [
  'CARD_NOT_APPROVED',
  'CARD_ALREADY_PRINTED',
  'CARD_LICENCE_NOT_ACTIVE',
  'CARD_MISSING_FIELDS',
  'CARD_SERIAL_IN_USE',
  'CARD_SERIAL_NOT_IN_STOCK',
  'CARD_SEPARATION_OF_DUTIES',
  'CARD_REPRINT_NOT_PRINTED',
  'CARD_REPRINT_ALREADY_COLLECTED',
  'CARD_VERSION_STALE',
  'CARD_IDENTITY_NOT_CONFIRMED',
  'CARD_RENDER_FAILED',
  'CARD_STOCK_OVERLAP',
] as const;

export type CardErrorCode = (typeof CARD_ERROR_CODES)[number];
export type ErrorCode = ExamErrorCode | CardErrorCode;
export type ErrorParams = Record<string, string | number | boolean | null | undefined | string[]>;

export interface AppErrorBody {
  statusCode: number;
  message: string;
  code: ErrorCode;
  params?: ErrorParams;
}

/**
 * An HttpException whose JSON body carries a stable `code`. Nest's default exception handler sends
 * an object response as-is, so the body is { statusCode, message, code, params? }.
 */
export class AppException extends HttpException {
  readonly code: ErrorCode;
  readonly params?: ErrorParams;

  constructor(status: HttpStatus, code: ErrorCode, message: string, params?: ErrorParams) {
    const body: AppErrorBody = { statusCode: status, message, code, ...(params ? { params } : {}) };
    super(body, status);
    this.code = code;
    this.params = params;
  }

  static badRequest(code: ErrorCode, message: string, params?: ErrorParams) {
    return new AppException(HttpStatus.BAD_REQUEST, code, message, params);
  }
  static forbidden(code: ErrorCode, message: string, params?: ErrorParams) {
    return new AppException(HttpStatus.FORBIDDEN, code, message, params);
  }
  static notFound(code: ErrorCode, message: string, params?: ErrorParams) {
    return new AppException(HttpStatus.NOT_FOUND, code, message, params);
  }
  static unprocessable(code: ErrorCode, message: string, params?: ErrorParams) {
    return new AppException(HttpStatus.UNPROCESSABLE_ENTITY, code, message, params);
  }
  static unavailable(code: ErrorCode, message: string, params?: ErrorParams) {
    return new AppException(HttpStatus.SERVICE_UNAVAILABLE, code, message, params);
  }
  static conflict(code: ErrorCode, message: string, params?: ErrorParams) {
    return new AppException(HttpStatus.CONFLICT, code, message, params);
  }
}
