/**
 * CHANGE: security headers for /api/admin/* — CSP, X-Content-Type-Options, X-Frame-Options.
 */

import { Request, Response, NextFunction } from 'express';

export function adminSecurityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'");
  next();
}
