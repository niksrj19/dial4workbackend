import { timingSafeEqual } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { isIP } from 'net';

/**
 * The web app runs on Vercel and calls this API server-to-server, so the connection comes from
 * Vercel, not from the visitor. When a request proves it is our web app (shared secret in
 * X-Internal-Secret), its X-Client-IP header becomes req.ip — so rate limits, OTP abuse checks
 * and session records are per visitor. Without the secret the header is ignored (anyone can
 * send it), and req.ip stays the real connection address from the proxy.
 */
export function trustedClientIp(secret: string) {
  const expected = Buffer.from(secret);
  return (req: Request, _res: Response, next: NextFunction) => {
    const given = req.headers['x-internal-secret'];
    const clientIp = req.headers['x-client-ip'];
    if (secret && typeof given === 'string' && typeof clientIp === 'string') {
      const g = Buffer.from(given);
      const ip = clientIp.trim();
      if (g.length === expected.length && timingSafeEqual(g, expected) && isIP(ip)) {
        Object.defineProperty(req, 'ip', { value: ip, configurable: true, enumerable: true });
      }
    }
    delete req.headers['x-internal-secret']; // never logged or passed further
    next();
  };
}
