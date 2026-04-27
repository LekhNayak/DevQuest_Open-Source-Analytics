export interface DbUser {
  id: string;
  github_id: string;
  github_username: string;
  github_avatar_url: string | null;
  full_name: string | null;
  uid: string | null;
  branch: string | null;
  year: string | null;
  profile_complete: boolean;
  created_at: Date;
  updated_at: Date;
}
