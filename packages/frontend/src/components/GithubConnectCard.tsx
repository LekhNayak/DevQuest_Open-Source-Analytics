import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../stores/authStore';
import { disconnectGithub, refreshMe } from '../api/auth';
import { getApiErrorMessage } from '../api/client';
import { useGithubConnect } from '../hooks/useGithubConnect';
import { toast } from '../lib/toast';
import { formatRelative } from '../utils/format';
import { githubErrorMessage } from '../utils/githubErrors';
import { Avatar, Button, Modal } from './ui';

export function GithubMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.03 1.76 2.69 1.25 3.35.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z"
      />
    </svg>
  );
}

// Dedupes the `?github=` handling if the card is mounted more than once on a page (or StrictMode re-runs the effect).
let lastHandledSearch: string | null = null;

const POLL_EVERY_MS = 6_000;
const POLL_MAX_TICKS = 20;

function syncLabel(state: string, lastSyncedAt: string | null): string {
  switch (state) {
    case 'syncing':
      return 'Syncing your contributions…';
    case 'ok':
      return lastSyncedAt ? `Synced ${agoText(lastSyncedAt)}` : 'Synced';
    case 'error':
      return 'Last sync failed — retrying automatically';
    default:
      return 'Waiting for first sync…';
  }
}

function agoText(iso: string): string {
  return Date.now() - new Date(iso).getTime() < 60_000 ? 'just now' : formatRelative(iso);
}

interface GithubConnectCardProps {
  /** Slim single-row variant, for banners. */
  compact?: boolean;
}

export default function GithubConnectCard({ compact = false }: GithubConnectCardProps) {
  const user = useAuthStore((s) => s.user);
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const { connect: handleConnect, connecting } = useGithubConnect();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const connected = !!user?.github.connected;
  const login = user?.github.login ?? user?.github_username ?? null;
  const syncState = user?.github.syncState ?? 'not_connected';
  const lastSyncedAt = user?.github.lastSyncedAt ?? null;
  const tokenInvalid = connected && user?.github.tokenStatus === 'invalid';

  // Handle the redirect back from the GitHub connect flow: /…?github=connected | error&reason=<code>
  useEffect(() => {
    const status = searchParams.get('github');
    if (!status) {
      lastHandledSearch = null;
      return;
    }
    if (lastHandledSearch === location.search) return;
    lastHandledSearch = location.search;

    if (status === 'connected') {
      toast.success('GitHub connected — syncing your contributions');
      void refreshMe()
        .then(() => queryClient.invalidateQueries())
        .catch(() => { /* the session stays; the next /auth/me will catch up */ });
    } else if (status === 'error') {
      toast.error(githubErrorMessage(searchParams.get('reason')));
    }

    const next = new URLSearchParams(searchParams);
    next.delete('github');
    next.delete('reason');
    setSearchParams(next, { replace: true });
  }, [location.search, queryClient, searchParams, setSearchParams]);

  // After connecting, the first sync runs in the background: poll /auth/me (bounded) so the card follows it.
  const prevSyncState = useRef(syncState);
  useEffect(() => {
    const prev = prevSyncState.current;
    prevSyncState.current = syncState;
    if ((prev === 'pending' || prev === 'syncing') && syncState === 'ok') {
      void queryClient.invalidateQueries();
    }
  }, [queryClient, syncState]);

  const waiting = connected && (syncState === 'pending' || syncState === 'syncing');
  useEffect(() => {
    if (!waiting) return;
    let ticks = 0;
    const id = window.setInterval(() => {
      ticks += 1;
      if (ticks > POLL_MAX_TICKS) {
        window.clearInterval(id);
        return;
      }
      refreshMe().catch(() => { /* transient; try again next tick */ });
    }, POLL_EVERY_MS);
    return () => window.clearInterval(id);
  }, [waiting]);

  async function handleDisconnect() {
    setDisconnecting(true);
    try {
      await disconnectGithub();
      await refreshMe();
      await queryClient.invalidateQueries();
      toast.success('GitHub disconnected');
      setConfirmOpen(false);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not disconnect GitHub. Please try again.'));
    } finally {
      setDisconnecting(false);
    }
  }

  if (!user) return null;

  // ─── Not connected (or token no longer valid) ──────────────────────────────
  if (!connected || tokenInvalid) {
    const heading = tokenInvalid ? 'Reconnect GitHub' : 'Connect GitHub to compete';
    const body = tokenInvalid
      ? 'Your GitHub authorization is no longer valid, so syncing has paused. Reconnect to keep your merged PRs tracked.'
      : 'We auto-track your merged PRs. Read-only access to your public profile (scope read:user).';

    if (compact) {
      return (
        <div className="flex flex-wrap items-center gap-3 bg-white border-2 border-black rounded-xl neo-shadow-sm px-4 py-3">
          <GithubMark className="h-6 w-6 text-black flex-shrink-0" />
          <p className="flex-1 min-w-[200px] text-sm font-body text-gray-700">
            <span className="font-black text-black">{heading}.</span> {body}
          </p>
          <Button size="sm" onClick={handleConnect} loading={connecting}>
            {tokenInvalid ? 'Reconnect' : 'Connect GitHub'}
          </Button>
        </div>
      );
    }

    return (
      <div className="bg-white border-[3px] border-black rounded-xl neo-shadow p-5">
        <div className="flex items-start gap-4">
          <div className="h-11 w-11 flex-shrink-0 rounded-[12px] border-2 border-black bg-black text-white flex items-center justify-center">
            <GithubMark className="h-6 w-6" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-black text-black font-display">{heading}</h3>
            <p className="text-sm text-gray-600 font-body mt-1">{body}</p>
          </div>
        </div>
        <Button className="mt-4" onClick={handleConnect} loading={connecting}>
          <GithubMark className="h-4 w-4" />
          {tokenInvalid ? 'Reconnect GitHub' : 'Connect GitHub'}
        </Button>
      </div>
    );
  }

  // ─── Connected ─────────────────────────────────────────────────────────────
  const disconnectModal = (
    <Modal isOpen={confirmOpen} onClose={() => !disconnecting && setConfirmOpen(false)} title="Disconnect GitHub?">
      <p className="text-sm mb-5">
        We will stop tracking new merged PRs and revoke DevQuest&apos;s access on GitHub. Your existing
        contribution history stays on file, but you will not compete on the leaderboards until you
        reconnect.
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="white" size="sm" onClick={() => setConfirmOpen(false)} disabled={disconnecting}>
          Cancel
        </Button>
        <Button size="sm" onClick={handleDisconnect} loading={disconnecting}>
          Disconnect
        </Button>
      </div>
    </Modal>
  );

  const identity = (
    <div className="flex items-center gap-3 min-w-0">
      <Avatar src={user.github_avatar_url} username={login ?? 'GitHub'} size="lg" />
      <div className="min-w-0">
        {login ? (
          <Link to={`/profile/${login}`} className="text-sm font-black text-black font-display hover:underline truncate block">
            @{login}
          </Link>
        ) : (
          <p className="text-sm font-black text-black font-display">GitHub connected</p>
        )}
        <p className="text-xs text-gray-500 font-body">{syncLabel(syncState, lastSyncedAt)}</p>
      </div>
    </div>
  );

  const disconnectButton = (
    <button
      type="button"
      onClick={() => setConfirmOpen(true)}
      className="text-xs font-bold text-gray-500 underline hover:text-black transition-colors"
    >
      Disconnect
    </button>
  );

  if (compact) {
    return (
      <>
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border-2 border-black rounded-xl neo-shadow-sm px-4 py-3">
          {identity}
          {disconnectButton}
        </div>
        {disconnectModal}
      </>
    );
  }

  return (
    <>
      <div className="bg-white border-[3px] border-black rounded-xl neo-shadow p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {identity}
          {disconnectButton}
        </div>
      </div>
      {disconnectModal}
    </>
  );
}
