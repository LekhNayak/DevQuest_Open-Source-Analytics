import { useRef, useState, useEffect, FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Trophy, LayoutDashboard, ChevronDown, LogOut, User } from 'lucide-react';
import { useAuthStore } from '../../stores/authStore';
import { Avatar } from '../ui';

export default function Navbar() {
  const { user, isAuthenticated, logout } = useAuthStore();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [query, setQuery] = useState(searchParams.get('q') ?? '');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Keep search bar in sync when URL changes (e.g. user navigates away and back)
  useEffect(() => {
    setQuery(searchParams.get('q') ?? '');
  }, [searchParams]);

  // Close dropdown on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  function handleSearch(e: FormEvent) {
    e.preventDefault();
    if (query.trim()) {
      navigate(`/?q=${encodeURIComponent(query.trim())}`);
    } else {
      navigate('/');
    }
  }

  function handleLogout() {
    logout();
    setDropdownOpen(false);
    navigate('/login');
  }

  return (
    <header className="sticky top-0 z-30 bg-gh-canvas border-b border-gh-border">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 flex h-14 items-center gap-4">
        {/* Logo */}
        <Link to="/" className="flex items-center gap-2 flex-shrink-0 mr-2">
          <div className="h-7 w-7 rounded-md bg-gh-blue flex items-center justify-center">
            <svg viewBox="0 0 20 20" className="h-4 w-4 fill-white">
              <path d="M10 2L3 7v6l7 5 7-5V7L10 2z" />
            </svg>
          </div>
          <span className="font-bold text-gh-text hidden sm:block">DevQuest</span>
        </Link>

        {/* Search bar */}
        <form onSubmit={handleSearch} className="flex-1 max-w-md">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gh-muted pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search repositories…"
              className="w-full bg-gh-bg border border-gh-border rounded-md pl-9 pr-3 py-1.5 text-sm text-gh-text placeholder:text-gh-muted focus:outline-none focus:border-gh-blue focus:ring-1 focus:ring-gh-blue transition-colors"
            />
          </div>
        </form>

        {/* Right links */}
        <nav className="flex items-center gap-1 ml-auto">
          <Link
            to="/leaderboard"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm text-gh-muted hover:text-gh-text hover:bg-gh-overlay transition-colors"
          >
            <Trophy className="h-4 w-4" />
            <span className="hidden md:block">Leaderboard</span>
          </Link>

          {isAuthenticated && (
            <Link
              to="/dashboard"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm text-gh-muted hover:text-gh-text hover:bg-gh-overlay transition-colors"
            >
              <LayoutDashboard className="h-4 w-4" />
              <span className="hidden md:block">Dashboard</span>
            </Link>
          )}

          {isAuthenticated && user ? (
            <div ref={dropdownRef} className="relative">
              <button
                onClick={() => setDropdownOpen((o) => !o)}
                className="flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-md hover:bg-gh-overlay transition-colors"
              >
                <Avatar src={user.github_avatar_url} username={user.github_username} size="sm" />
                <ChevronDown className="h-3.5 w-3.5 text-gh-muted" />
              </button>

              {dropdownOpen && (
                <div className="absolute right-0 top-full mt-2 w-48 bg-gh-canvas border border-gh-border rounded-md shadow-xl overflow-hidden z-50">
                  <div className="px-3 py-2 border-b border-gh-border">
                    <p className="text-xs font-semibold text-gh-text">
                      {user.full_name ?? user.github_username}
                    </p>
                    <p className="text-xs text-gh-muted">@{user.github_username}</p>
                  </div>
                  <Link
                    to={`/profile/${user.github_username}`}
                    onClick={() => setDropdownOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 text-sm text-gh-muted hover:text-gh-text hover:bg-gh-overlay transition-colors"
                  >
                    <User className="h-4 w-4" />
                    Your profile
                  </Link>
                  <Link
                    to="/dashboard"
                    onClick={() => setDropdownOpen(false)}
                    className="flex items-center gap-2 px-3 py-2 text-sm text-gh-muted hover:text-gh-text hover:bg-gh-overlay transition-colors"
                  >
                    <LayoutDashboard className="h-4 w-4" />
                    Dashboard
                  </Link>
                  <div className="border-t border-gh-border" />
                  <button
                    onClick={handleLogout}
                    className="flex items-center gap-2 w-full px-3 py-2 text-sm text-gh-muted hover:text-gh-red hover:bg-gh-overlay transition-colors"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link
              to="/login"
              className="ml-1 px-3 py-1.5 text-sm font-medium bg-gh-blue text-white rounded-md hover:bg-[#388bfd] transition-colors"
            >
              Sign in
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
