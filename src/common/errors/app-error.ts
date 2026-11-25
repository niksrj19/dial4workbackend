import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from './error-codes';

/**
 * Throw this for any expected business failure:
 *   throw new AppError('REVEAL_LIMIT', HttpStatus.TOO_MANY_REQUESTS)
 * The global filter turns it into { code, message } in the caller's language.
 */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly status: HttpStatus = HttpStatus.BAD_REQUEST,
    public readonly details?: Record<string, unknown>,
  ) {
    super(code);
  }

  static notFound(details?: Record<string, unknown>) {
    return new AppError('NOT_FOUND', HttpStatus.NOT_FOUND, details);
  }
  static forbidden(details?: Record<string, unknown>) {
    return new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, details);
  }
}
