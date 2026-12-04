import { useCallback, useState } from 'react';
import { startGithubConnect } from '../api/auth';
import { getApiErrorCode, getApiErrorMessage } from '../api/client';
import { toast } from '../lib/toast';
import { githubErrorMessage } from '../utils/githubErrors';

/**
 * Starts the "connect GitHub" flow for the signed-in user: asks the backend for the GitHub authorize URL
 * and navigates the browser there. `connecting` stays true once the redirect begins.
 */
export function useGithubConnect(): { connect: () => Promise<void>; connecting: boolean } {
  const [connecting, setConnecting] = useState(false);

  const connect = useCallback(async () => {
    setConnecting(true);
    try {
      const { url } = await startGithubConnect();
      window.location.href = url;
    } catch (err) {
      if (getApiErrorCode(err) === 'oauth_not_configured') {
        toast.error(githubErrorMessage('oauth_not_configured'));
      } else {
        toast.error(getApiErrorMessage(err, 'Could not start the GitHub connection. Please try again.'));
      }
      setConnecting(false);
    }
  }, []);

  return { connect, connecting };
}
