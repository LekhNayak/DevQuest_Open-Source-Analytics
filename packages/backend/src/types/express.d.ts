export interface JwtPayload {
  userId: string;
  githubUsername: string | null;
  profileComplete: boolean;
  branch: string | null;
  year: string | null;
}

declare global {
  namespace Express {
    interface User extends JwtPayload {}
  }
}
