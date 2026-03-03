/**
 * Request traceability: generate request_id on entry, store in AsyncLocalStorage.
 * Pass X-Request-Id header if present; otherwise generate. Available in all logs.
 */
import { NextFunction, Request, Response } from 'express';
import {
  generateRequestId,
  runWithRequestIdAsync,
} from '../../utils/request-context';

const HEADER = 'x-request-id';

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = typeof req.headers[HEADER] === 'string' ? req.headers[HEADER] : undefined;
  const requestId = (incoming && incoming.trim()) || generateRequestId();

  runWithRequestIdAsync(requestId, async (): Promise<void> => {
    req.request_id = requestId;
    res.setHeader(HEADER, requestId);
    next();
  });
}
