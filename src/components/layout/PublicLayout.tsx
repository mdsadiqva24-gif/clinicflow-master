import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { usePublicClinic } from '../../hooks/usePublicClinic';
import { sanitizeImageUrl } from '../../utils/safeUrl';
import { Button } from '../ui';
import { cn } from '../../utils/cn';

const NAV_LINKS = [
  { to: '/about', label: 'About' },
  { to: '/doctors', label: 'Doctors' },
  { to: '/services', label: 'Services' },
  { to: '/gallery', label: 'Gallery' },
  { to: '/contact', label: 'Contact' },
] as const;

export function PublicLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const navigate = useNavigate();
  const { profile } = usePublicClinic();

  const brandName = profile?.name || 'ClinicFlow';
  const safeLogoUrl = !logoFailed ? sanitizeImageUrl(profile?.logoUrl) : null;

  const closeMenu = () => setMobileMenuOpen(false);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAF9] text-slate-900">
      <header className="sticky top-0 z-40 bg-[#FFFFFF]/95 backdrop-blur-sm border-b border-[#E2E8F0]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark (with optional clinic logo) */}
          <Link
            to="/"
            onClick={closeMenu}
            className="inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0F766E] rounded-sm"
          >
            {safeLogoUrl && (
              <img
                src={safeLogoUrl}
                alt=""
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="h-7 w-7 rounded-md object-contain shrink-0"
              />
            )}
            <span>{brandName}</span>
          </Link>

          {/* Zone 2: Primary Navigation Links */}
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            {NAV_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  cn(
                    'whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors duration-150',
                    isActive
                      ? 'text-[#0F766E] border-[#0F766E]'
                      : 'border-transparent hover:text-slate-900 hover:border-slate-300'
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          {/* Zone 3: Single Primary Action + Mobile Drawer Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden md:block">
              <Button size="sm" onClick={() => navigate('/book')}>
                Book Appointment
              </Button>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-primary-nav"
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] bg-white text-slate-700 hover:bg-slate-50 transition-colors"
            >
              {mobileMenuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <nav
            id="mobile-primary-nav"
            aria-label="Mobile navigation"
            className="md:hidden border-t border-[#E2E8F0] bg-white px-4 py-4 space-y-1"
          >
            {NAV_LINKS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={closeMenu}
                className={({ isActive }) =>
                  cn(
                    'flex items-center h-11 px-3 rounded-lg text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-teal-50 text-[#0F766E]'
                      : 'text-slate-700 hover:bg-slate-50'
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
            <div className="pt-3 mt-3 border-t border-slate-100 space-y-2">
              <Button
                fullWidth
                onClick={() => {
                  closeMenu();
                  navigate('/book');
                }}
              >
                Book Appointment
              </Button>
              <Button
                fullWidth
                variant="outline"
                onClick={() => {
                  closeMenu();
                  navigate('/login');
                }}
              >
                Sign In
              </Button>
            </div>
          </nav>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="bg-white border-t border-[#E2E8F0] mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
            <div className="md:col-span-2 space-y-3">
              <Link
                to="/"
                className="text-base font-bold tracking-tight text-slate-900 inline-block"
              >
                {brandName}
              </Link>
              <p className="text-sm text-slate-600 max-w-sm leading-relaxed">
                {profile?.tagline ||
                  'Appointment booking and front-desk coordination built for independent clinics across India. Clinic details, doctors, and timings appear once configured by the clinic owner.'}
              </p>
            </div>

            <div>
              <h2 className="text-sm font-semibold text-slate-900 mb-3">Clinic</h2>
              <ul className="space-y-2 text-sm text-slate-600">
                {NAV_LINKS.map((item) => (
                  <li key={item.to}>
                    <Link
                      to={item.to}
                      className="hover:text-[#0F766E] transition-colors"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
                <li>
                  <Link
                    to="/book"
                    className="hover:text-[#0F766E] transition-colors"
                  >
                    Book Appointment
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-sm font-semibold text-slate-900 mb-3">Portals</h2>
              <ul className="space-y-2 text-sm text-slate-600">
                <li>
                  <Link
                    to="/login"
                    className="hover:text-[#0F766E] transition-colors"
                  >
                    Sign In
                  </Link>
                </li>
                <li>
                  <Link
                    to="/register"
                    className="hover:text-[#0F766E] transition-colors"
                  >
                    Patient Registration
                  </Link>
                </li>
                <li>
                  <Link
                    to="/patient"
                    className="hover:text-[#0F766E] transition-colors"
                  >
                    Patient Portal
                  </Link>
                </li>
                <li>
                  <Link
                    to="/staff"
                    className="hover:text-[#0F766E] transition-colors"
                  >
                    Staff Desk
                  </Link>
                </li>
                <li>
                  <Link
                    to="/admin"
                    className="hover:text-[#0F766E] transition-colors"
                  >
                    Admin Dashboard
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 pt-6 border-t border-slate-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-slate-500">
            <p>&copy; {new Date().getFullYear()} {brandName}. All rights reserved.</p>
            <p>
              {profile ? 'Powered by ClinicFlow' : 'Single-clinic appointment booking suite'}
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
