import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { join } from 'path';
import { Observable, tap } from 'rxjs';

/**
 * Test-only: with RECORD_API_EXAMPLES=<dir>, saves the first successful request/response seen for
 * each endpoint, for the API documentation. Never used outside tests.
 */
@Injectable()
export class ExampleRecorder implements NestInterceptor {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const handler = ctx.getHandler();
    const cls = ctx.getClass();
    const key = `${cls.name}.${handler.name}`;
    const file = join(this.dir, `${key}.json`);
    const req = ctx.switchToHttp().getRequest();
    return next.handle().pipe(
      tap((body) => {
        if (existsSync(file)) return;
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)];
        const status = Reflect.getMetadata(HTTP_CODE_METADATA, handler) ?? (method === 'POST' ? 201 : 200);
        const prefix = Reflect.getMetadata(PATH_METADATA, cls);
        const path = Reflect.getMetadata(PATH_METADATA, handler);
        writeFileSync(
          file,
          JSON.stringify({ key, method, route: [prefix, path].filter((p) => p && p !== '/').join('/'), url: req.originalUrl, status, request: req.body ?? null, response: body ?? null }, null, 1),
        );
      }),
    );
  }
}
