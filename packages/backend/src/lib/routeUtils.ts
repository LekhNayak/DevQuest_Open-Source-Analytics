import type { Request, RequestHandler, Response } from 'express';
import { validationResult } from 'express-validator';
import { fail } from './http';
import { log } from './logger';

/** Error that maps straight onto an HTTP response (thrown by services, rendered by routes). */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Sends a 400 with the first validation message and returns false when the request is invalid. */
export function validate(req: Request, res: Response): boolean {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  fail(res, 400, String(errors.array()[0]?.msg ?? 'Invalid request'), 'invalid_request');
  return false;
}

/** Renders an error as the JSON envelope: HttpError keeps its status, anything else is a logged 500. */
export function sendError(res: Response, scope: string, err: unknown): void {
  if (res.headersSent) return;
  if (err instanceof HttpError) {
    fail(res, err.status, err.message, err.code);
    return;
  }
  log.error(scope, err instanceof Error ? (err.stack ?? err.message) : String(err));
  fail(res, 500, 'Internal server error');
}

/** Wraps an async handler: rejected promises become envelope errors instead of unhandled rejections. */
export function handle(scope: string, fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res) => {
    fn(req, res).catch((err) => sendError(res, scope, err));
  };
}

/** Parses page/limit query params (already validated as positive ints); limit is clamped to maxLimit. */
export function parsePaging(
  query: Request['query'],
  defaults: { limit: number; maxLimit: number },
): { page: number; limit: number } {
  const page  = Math.max(1, parseInt(String(query.page ?? '1'), 10) || 1);
  const limit = Math.min(
    defaults.maxLimit,
    Math.max(1, parseInt(String(query.limit ?? defaults.limit), 10) || defaults.limit),
  );
  return { page, limit };
}

export function queryString(query: Request['query'], key: string): string | undefined {
  const v = query[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}
