import { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { JwtPayload } from '../types/express';

function extractToken(authHeader: string | undefined): string | null {
  if (!authHeader?.startsWith('Bearer ')) return null;
  return authHeader.slice(7);
}

/**
 * Verifies a session JWT. Rejects anything that is not a session token: OAuth state tokens
 * (which carry a `purpose` claim) are signed with the same secret and must never authenticate a request.
 */
function verifySession(token: string): JwtPayload {
  const decoded = jwt.verify(token, process.env.JWT_SECRET!) as Partial<JwtPayload> & { purpose?: unknown };
  if (typeof decoded.userId !== 'string' || decoded.purpose !== undefined) {
    throw new Error('Not a session token');
  }
  return decoded as JwtPayload;
}

export const authenticateJWT: RequestHandler = (req, res, next) => {
  const token = extractToken(req.headers.authorization);

  if (!token) {
    res.status(401).json({ success: false, error: 'No token provided' });
    return;
  }

  try {
    req.user = verifySession(token);
    next();
  } catch {
    res.status(401).json({ success: false, error: 'Invalid or expired token' });
  }
};

export const optionalAuth: RequestHandler = (req, _res, next) => {
  const token = extractToken(req.headers.authorization);

  if (token) {
    try {
      req.user = verifySession(token);
    } catch {
      // token invalid — proceed as unauthenticated
    }
  }

  next();
};
