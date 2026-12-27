import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutGrid,
  LogOut,
  Search,
  Settings,
  Cable,
  History,
  Calculator,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { initialsFromName } from '../utils/format';

const PRIMARY_NAV = [
  { to: '/', label: 'Overview' },
  { to: '/claims', label: 'Claims' },
  { to: '/documents', label: 'Documents' },
  { to: '/policies', label: 'Policies' },
  { to: '/fraud', label: 'Risk Centre' },
  { to: '/evaluations', label: 'Evaluations' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const isActive = (to: string) => {
    if (to === '/') return location.pathname === '/';
    return location.pathname.startsWith(to);
  };

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchTerm.trim()) {
      navigate(`/claims?q=${encodeURIComponent(searchTerm.trim())}`);
      setSearchOpen(false);
      setSearchTerm('');
    }
  };

  return (
    <div className="min-h-screen bg-[#e2eded] text-[#122625]">
      <header className="sticky top-0 z-30 border-b border-[#d4e1e0]/80 bg-[#e2eded]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-6 px-6 py-3.5">
          {/* Brand zone: clean single-line mark */}
          <Link
            to="/"
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-[#122625] hover:opacity-85 transition-opacity"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#133a34] text-white">
              <LayoutGrid className="h-4 w-4" />
            </span>
            <span className="text-[17px] font-bold tracking-tight">Starr Health</span>
          </Link>

          {/* Center floating white navigation rail */}
          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-1 rounded-full border border-[#d4e1e0] bg-white p-1"
          >
            {PRIMARY_NAV.map((item) => {
              const active = isActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`whitespace-nowrap shrink-0 rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors ${
                    active
                      ? 'bg-[#133a34] text-white'
                      : 'text-[#4b6160] hover:bg-[#edf3f3] hover:text-[#122625]'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {/* Right utility icons (every control wired to a real route or action) */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search claims"
              title="Search claims"
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[#d4e1e0] bg-white text-[#4b6160] hover:text-[#122625] transition-colors cursor-pointer"
            >
              <Search className="h-4 w-4" />
            </button>
            <Link
              to="/workbench"
              aria-label="Adjudication Workbench"
              title="Adjudication Workbench"
              className={`flex h-9 w-9 items-center justify-center rounded-full border border-[#d4e1e0] transition-colors ${
                isActive('/workbench') ? 'bg-[#133a34] text-white' : 'bg-white text-[#4b6160] hover:text-[#122625]'
              }`}
            >
              <Calculator className="h-4 w-4" />
            </Link>
            <Link
              to="/integration"
              aria-label="Core System Integration"
              title="Core System Integration (SOAP)"
              className={`flex h-9 w-9 items-center justify-center rounded-full border border-[#d4e1e0] transition-colors ${
                isActive('/integration') ? 'bg-[#133a34] text-white' : 'bg-white text-[#4b6160] hover:text-[#122625]'
              }`}
            >
              <Cable className="h-4 w-4" />
            </Link>
            <Link
              to="/audit"
              aria-label="Audit Trail"
              title="Audit Trail"
              className={`flex h-9 w-9 items-center justify-center rounded-full border border-[#d4e1e0] transition-colors ${
                isActive('/audit') ? 'bg-[#133a34] text-white' : 'bg-white text-[#4b6160] hover:text-[#122625]'
              }`}
            >
              <History className="h-4 w-4" />
            </Link>
            <Link
              to="/settings"
              aria-label="System Settings"
              title="System Settings"
              className={`flex h-9 w-9 items-center justify-center rounded-full border border-[#d4e1e0] transition-colors ${
                isActive('/settings') ? 'bg-[#133a34] text-white' : 'bg-white text-[#4b6160] hover:text-[#122625]'
              }`}
            >
              <Settings className="h-4 w-4" />
            </Link>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label="Account menu"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#133a34] text-xs font-semibold text-white cursor-pointer"
              >
                {initialsFromName(user?.full_name)}
              </button>
              {menuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-xl border border-[#d4e1e0] bg-white p-3 shadow-sm">
                  <p className="text-sm font-semibold text-[#122625] truncate">{user?.full_name}</p>
                  <p className="text-xs text-[#6d8281] truncate">{user?.email}</p>
                  <p className="mt-1 text-xs text-[#4b6160] capitalize">Role: {user?.role}</p>
                  <div className="mt-3 border-t border-[#e7efef] pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        logout();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-[#a12c24] hover:bg-[#fceceb] cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobile / tablet compact nav strip */}
        <nav className="flex lg:hidden items-center gap-1 overflow-x-auto px-6 pb-3">
          {PRIMARY_NAV.map((item) => {
            const active = isActive(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`whitespace-nowrap shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium ${
                  active ? 'bg-[#133a34] text-white' : 'bg-white text-[#4b6160]'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-[1440px] px-6 py-6">{children}</main>

      {searchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-[#0c2622]/30 pt-24 px-4">
          <div className="w-full max-w-lg rounded-2xl border border-[#d4e1e0] bg-white p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#122625]">Search Claims Queue</h2>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="rounded-lg p-1 text-[#6d8281] hover:bg-[#edf3f3] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleGlobalSearch} className="flex gap-2">
              <input
                type="text"
                autoFocus
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Claim ID, policy number, patient name, or diagnosis..."
                className="flex-1 rounded-lg border border-[#d4e1e0] bg-[#f5f8f8] px-3.5 py-2 text-sm text-[#122625] focus:bg-white"
              />
              <button
                type="submit"
                className="whitespace-nowrap rounded-lg bg-[#133a34] px-4 py-2 text-sm font-medium text-white hover:bg-[#0c2622] cursor-pointer"
              >
                Search
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
