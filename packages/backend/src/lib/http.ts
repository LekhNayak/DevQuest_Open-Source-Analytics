import type { NextFunction, Request, Response } from 'express';

export interface ApiSuccess<T> {
  success: true;
  data: T;
  error: null;
}

export interface ApiFailure {
  success: false;
  data: null;
  error: string;
  code?: string;
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;

/** Send a success envelope: `{ success: true, data, error: null }`. */
export function ok<T>(res: Response, data: T, status = 200): Response {
  const body: ApiSuccess<T> = { success: true, data, error: null };
  return res.status(status).json(body);
}

/** Send a failure envelope: `{ success: false, data: null, error, code? }`. */
export function fail(res: Response, status: number, error: string, code?: string): Response {
  const body: ApiFailure = code
    ? { success: false, data: null, error, code }
    : { success: false, data: null, error };
  return res.status(status).json(body);
}

type AsyncRouteHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

/** Wraps an async Express handler so rejected promises are forwarded to `next(err)`. */
export function asyncHandler(fn: AsyncRouteHandler) {
  return (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };
}
