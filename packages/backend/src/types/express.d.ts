export interface JwtPayload {
  userId: string;
  githubUsername: string;
  profileComplete: boolean;
  branch: string | null;
  year: string | null;
}

declare global {
  namespace Express {
    interface User extends JwtPayload {}
  }
}
