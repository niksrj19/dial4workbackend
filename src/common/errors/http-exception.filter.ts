import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { AppError } from './app-error';
import { ERROR_MESSAGES, ErrorCode } from './error-codes';

type Lang = 'en' | 'hi';

/** Picks Hindi when the client asks for it (Accept-Language or X-Lang header). */
export function pickLang(req: Request): Lang {
  const explicit = (req.headers['x-lang'] as string | undefined)?.toLowerCase();
  if (explicit === 'hi' || explicit === 'en') return explicit;
  return (req.headers['accept-language'] ?? '').toLowerCase().startsWith('hi') ? 'hi' : 'en';
}

const STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  429: 'RATE_LIMITED',
};

/** One consistent error shape for every failure: { statusCode, code, message, details? } */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const lang = pickLang(req);

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code: ErrorCode = 'INTERNAL';
    let details: unknown;

    if (exception instanceof AppError) {
      status = exception.status;
      code = exception.code;
      details = exception.details;
    } else if (exception instanceof ThrottlerException) {
      status = HttpStatus.TOO_MANY_REQUESTS;
      code = 'RATE_LIMITED';
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code = STATUS_TO_CODE[status] ?? 'INTERNAL';
      const body = exception.getResponse();
      // class-validator messages, useful for the app developer
      if (status === 400 && typeof body === 'object' && body && 'message' in body) {
        details = { fields: (body as { message: unknown }).message };
      }
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }

    res.status(status).json({
      statusCode: status,
      code,
      message: ERROR_MESSAGES[code][lang],
      ...(details ? { details } : {}),
    });
  }
}
