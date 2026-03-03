/**
 * Request traceability: AsyncLocalStorage for request_id.
 * Pass request_id through middleware, DB, external APIs, and logs.
 */
import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';

export interface RequestContext {
  request_id: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function getRequestId(): string | undefined {
  return storage.getStore()?.request_id;
}

export function runWithRequestId<T>(requestId: string, fn: () => T): T {
  return storage.run({ request_id: requestId }, fn);
}

export function runWithRequestIdAsync<T>(requestId: string, fn: () => Promise<T>): Promise<T> {
  return storage.run({ request_id: requestId }, fn);
}

export function generateRequestId(): string {
  return randomUUID().slice(0, 12);
}
