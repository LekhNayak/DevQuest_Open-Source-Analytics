import jwt from 'jsonwebtoken';
import { JwtPayload } from '../types/express';

export function signJwt(payload: JwtPayload): string {
  return jwt.sign(payload, process.env.JWT_SECRET!, { expiresIn: '7d' });
}

export function buildPayload(user: {
  id: string;
  github_username: string | null;
  profile_complete: boolean;
  branch: string | null;
  year: string | null;
}): JwtPayload {
  return {
    userId: user.id,
    githubUsername: user.github_username,
    profileComplete: user.profile_complete,
    branch: user.branch,
    year: user.year,
  };
}
