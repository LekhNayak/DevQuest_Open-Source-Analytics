import { useRef, useState, useEffect, FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Trophy, LayoutDashboard, LogOut, User, Menu, X } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuthStore } from '../../stores/authStore';
import { useGithubConnect } from '../../hooks/useGithubConnect';
import { Avatar } from '../ui';
import { GithubMark } from '../GithubConnectCard';

export default function Navbar() {
  const { user, isAuthenticated, logout } = useAuthStore();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const { connect: connectGithub, connecting: connectingGithub } = useGithubConnect();
  const [query, setQuery] = useState(searchParams.get('q') ?? '');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setQuery(searchParams.get('q') ?? ''); }, [searchParams]);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setDropdownOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => { setMobileMenuOpen(false); }, [searchParams]);

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    setMobileMenuOpen(false);
    if (query.trim()) navigate(`/?q=${encodeURIComponent(query.trim())}`);
    else navigate('/');
  }

  // Profile pages are keyed by GitHub username; users who haven't connected (or never had one) have none.
  const githubUsername = user?.github_username ?? null;
  const displayName = user?.full_name ?? githubUsername ?? user?.email ?? 'Account';
  // The login/onboarding pages already push GitHub connection prominently.
  const showConnectPill =
    isAuthenticated && !!user && !user.github.connected && pathname !== '/onboarding' && pathname !== '/login';

  function handleLogout() {
    logout();
    setDropdownOpen(false);
    setMobileMenuOpen(false);
    navigate('/login');
  }

  return (
    <div className="sticky top-0 z-30">
      <header className="bg-white border-b-2 border-black">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 flex h-14 items-center gap-4">
          {/* Logo */}
          <Link to="/" className="flex items-center gap-2 flex-shrink-0 mr-2">
            <div className="h-8 w-8 rounded-[12px] border-2 border-black bg-brand neo-shadow-sm flex items-center justify-center">
              <svg viewBox="0 0 20 20" className="h-4 w-4 fill-black">
                <path d="M10 2L3 7v6l7 5 7-5V7L10 2z" />
              </svg>
            </div>
            <span className="font-black text-black text-lg font-display hidden sm:block">DevQuest</span>
          </Link>

          {/* Search */}
          <form onSubmit={handleSearch} className="flex-1 max-w-md">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search repositories…"
                className="w-full bg-surface border-2 border-black rounded-[12px] pl-10 pr-3 py-1.5 text-sm font-body font-bold placeholder:font-normal placeholder:text-gray-400 focus:outline-none focus:ring-4 focus:ring-brand transition-all"
              />
            </div>
          </form>

          {/* Desktop nav */}
          <nav className="hidden md:flex items-center gap-1 ml-auto">
            <Link to="/leaderboard" className="flex items-center gap-1.5 px-3 py-1.5 rounded-[12px] text-sm font-bold text-black hover:bg-surface transition-colors">
              <Trophy className="h-4 w-4" /> Leaderboard
            </Link>
            {isAuthenticated && (
              <Link to="/dashboard" className="flex items-center gap-1.5 px-3 py-1.5 rounded-[12px] text-sm font-bold text-black hover:bg-surface transition-colors">
                <LayoutDashboard className="h-4 w-4" /> Dashboard
              </Link>
            )}
            {showConnectPill && (
              <button
                type="button"
                onClick={connectGithub}
                disabled={connectingGithub}
                className="flex items-center gap-1.5 px-3 py-1 rounded-full border-2 border-black bg-brand text-xs font-black text-black neo-shadow-sm hover:bg-brand-dark transition-colors disabled:opacity-50"
              >
                <GithubMark className="h-3.5 w-3.5" /> Connect GitHub
              </button>
            )}
            {isAuthenticated && user ? (
              <div ref={dropdownRef} className="relative">
                <button
                  onClick={() => setDropdownOpen((o) => !o)}
                  className="flex items-center gap-1.5 pl-2 pr-2 py-1 rounded-[12px] border-2 border-black hover:bg-surface transition-colors"
                >
                  <Avatar src={user.github_avatar_url} username={githubUsername ?? user.email ?? 'User'} size="sm" />
                </button>
                <AnimatePresence>
                  {dropdownOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: -8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.15 }}
                      className="absolute right-0 top-full mt-2 w-52 bg-white border-2 border-black rounded-[12px] neo-shadow overflow-hidden z-50"
                    >
                      <div className="px-3 py-2 border-b-2 border-black bg-surface">
                        <p className="text-xs font-black text-black font-display truncate">{displayName}</p>
                        <p className="text-xs text-gray-500 truncate">{githubUsername ? `@${githubUsername}` : user.email}</p>
                      </div>
                      {githubUsername && (
                        <Link to={`/profile/${githubUsername}`} onClick={() => setDropdownOpen(false)} className="flex items-center gap-2 px-3 py-2 text-sm font-bold hover:bg-surface transition-colors">
                          <User className="h-4 w-4" /> Profile
                        </Link>
                      )}
                      <Link to="/dashboard" onClick={() => setDropdownOpen(false)} className="flex items-center gap-2 px-3 py-2 text-sm font-bold hover:bg-surface transition-colors">
                        <LayoutDashboard className="h-4 w-4" /> Dashboard
                      </Link>
                      <div className="border-t-2 border-black" />
                      <button onClick={handleLogout} className="flex items-center gap-2 w-full px-3 py-2 text-sm font-bold text-black hover:bg-gray-100 transition-colors">
                        <LogOut className="h-4 w-4" /> Sign out
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <Link to="/login" className="ml-1 px-4 py-1.5 text-sm font-black bg-brand text-black rounded-[12px] border-2 border-black neo-shadow hover:bg-brand-dark transition-colors">
                Sign in
              </Link>
            )}
          </nav>

          {/* Mobile hamburger */}
          <button
            className="md:hidden ml-auto flex items-center justify-center h-9 w-9 rounded-[12px] border-2 border-black neo-shadow-sm bg-surface hover:bg-gray-100 transition-colors"
            onClick={() => setMobileMenuOpen((o) => !o)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </header>

      {/* Mobile menu */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="md:hidden bg-white border-b-2 border-black px-4 py-3 space-y-1 overflow-hidden"
          >
            {isAuthenticated && user && (
              <div className="flex items-center gap-3 px-3 py-2 mb-2 border-b-2 border-black pb-3">
                <Avatar src={user.github_avatar_url} username={githubUsername ?? user.email ?? 'User'} size="sm" />
                <div>
                  <p className="text-sm font-black text-black font-display">{displayName}</p>
                  <p className="text-xs text-gray-500">{githubUsername ? `@${githubUsername}` : user.email}</p>
                </div>
              </div>
            )}
            <Link to="/leaderboard" onClick={() => setMobileMenuOpen(false)} className="flex items-center gap-2 px-3 py-2.5 rounded-[12px] text-sm font-bold hover:bg-surface transition-colors">
              <Trophy className="h-4 w-4" /> Leaderboard
            </Link>
            {isAuthenticated && (
              <Link to="/dashboard" onClick={() => setMobileMenuOpen(false)} className="flex items-center gap-2 px-3 py-2.5 rounded-[12px] text-sm font-bold hover:bg-surface transition-colors">
                <LayoutDashboard className="h-4 w-4" /> Dashboard
              </Link>
            )}
            {githubUsername && (
              <Link to={`/profile/${githubUsername}`} onClick={() => setMobileMenuOpen(false)} className="flex items-center gap-2 px-3 py-2.5 rounded-[12px] text-sm font-bold hover:bg-surface transition-colors">
                <User className="h-4 w-4" /> Profile
              </Link>
            )}
            {showConnectPill && (
              <button
                type="button"
                onClick={connectGithub}
                disabled={connectingGithub}
                className="flex items-center gap-2 w-full px-3 py-2.5 rounded-[12px] text-sm font-black bg-brand border-2 border-black hover:bg-brand-dark transition-colors disabled:opacity-50"
              >
                <GithubMark className="h-4 w-4" /> Connect GitHub
              </button>
            )}
            {isAuthenticated ? (
              <button onClick={handleLogout} className="flex items-center gap-2 w-full px-3 py-2.5 rounded-[12px] text-sm font-bold text-black hover:bg-gray-100 transition-colors">
                <LogOut className="h-4 w-4" /> Sign out
              </button>
            ) : (
              <Link to="/login" onClick={() => setMobileMenuOpen(false)} className="flex items-center gap-2 px-3 py-2.5 rounded-[12px] text-sm font-bold hover:bg-surface transition-colors">
                Sign in
              </Link>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
