export interface DbUser {
  id: string;
  github_id: string | null;
  github_username: string | null;
  github_avatar_url: string | null;
  email: string | null;
  password_hash?: string | null;
  full_name: string | null;
  uid: string | null;
  branch: string | null;
  year: string | null;
  profile_complete: boolean;
  created_at: Date;
  updated_at: Date;
}
