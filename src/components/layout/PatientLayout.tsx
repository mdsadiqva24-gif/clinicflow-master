import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { cn } from '../../utils/cn';
import { Button, Modal } from '../ui';

const PATIENT_NAV_ITEMS = [
  { to: '/patient', label: 'Overview', end: true },
  { to: '/patient/appointments', label: 'Appointments', end: false },
  { to: '/patient/book', label: 'Book', end: false },
  { to: '/patient/profile', label: 'Profile', end: false },
] as const;

export function PatientLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);

  const handleConfirmLogout = async () => {
    await logout();
    setLogoutModalOpen(false);
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAF9] text-slate-900">
      <header className="sticky top-0 z-30 bg-white border-b border-[#E2E8F0]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 min-w-0">
            <Link
              to="/patient"
              className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              ClinicFlow
            </Link>
            <nav
              aria-label="Patient navigation"
              className="hidden sm:flex items-center gap-1"
            >
              {PATIENT_NAV_ITEMS.map(({ to, label, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      'px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors',
                      isActive
                        ? 'bg-teal-50 text-[#0F766E]'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    )
                  }
                >
                  {label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {user && (
              <span className="hidden md:inline-block text-xs text-slate-500 whitespace-nowrap">
                {user.name}
              </span>
            )}
            <Button
              size="sm"
              variant="outline"
              leftIcon={<LogOut className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setLogoutModalOpen(true)}
            >
              Sign Out
            </Button>
          </div>
        </div>
        <nav
          aria-label="Patient mobile navigation"
          className="sm:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-1 overflow-x-auto"
        >
          {PATIENT_NAV_ITEMS.map(({ to, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  'px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors',
                  isActive
                    ? 'bg-teal-50 text-[#0F766E]'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                )
              }
            >
              {label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8">
        <Outlet />
      </main>

      <Modal
        open={logoutModalOpen}
        title="Sign out?"
        description="You will be returned to the sign-in screen."
        confirmLabel="Sign Out"
        confirmVariant="danger"
        onConfirm={handleConfirmLogout}
        onClose={() => setLogoutModalOpen(false)}
      />
    </div>
  );
}
