/** Friendly text for the `?github=error&reason=<code>` codes the backend OAuth callback redirects with. */
const REASONS: Record<string, string> = {
  access_denied: 'You declined the GitHub authorization. Nothing was changed.',
  invalid_state: 'Login expired or cookies blocked — try again.',
  github_already_linked: 'That GitHub account is already linked to another DevQuest account.',
  github_login_conflict:
    'That GitHub account conflicts with an existing DevQuest account. Sign in with your original method instead.',
  oauth_not_configured: "GitHub login isn't configured on this server.",
};

const GENERIC = 'GitHub sign-in failed. Please try again.';

export function githubErrorMessage(reason: string | null | undefined): string {
  if (!reason) return GENERIC;
  return REASONS[reason] ?? GENERIC;
}
