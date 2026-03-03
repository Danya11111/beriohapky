import { NextFunction, Request, Response } from 'express';
import { config } from '../../config';
import { handleError, UnauthorizedError } from '../../utils/errors';
import { ValidationError } from '../../utils/errors';
import { logger } from '../../utils/logger';
import { getRequestId } from '../../utils/request-context';

export function errorHandler(err: Error, req: Request, res: Response, _next: NextFunction): void {
  const normalizedError = handleError(err);
  const requestId = getRequestId();

  logger.error('API Error', {
    request_id: requestId,
    message: normalizedError.message,
    statusCode: normalizedError.statusCode,
    path: req.path,
    method: req.method,
    stack: err.stack,
    ...(err instanceof ValidationError && err.details && { validationDetails: err.details }),
  });

  const body: { success: false; error: { message: string; code?: string; stack?: string; details?: unknown } } = {
    success: false,
    error: {
      message: normalizedError.message,
      ...(normalizedError.code && { code: normalizedError.code }),
      ...(config.nodeEnv === 'development' && { stack: err.stack }),
      ...(err instanceof ValidationError && err.details && { details: err.details }),
    },
  };
  res.status(normalizedError.statusCode).json(body);
}
