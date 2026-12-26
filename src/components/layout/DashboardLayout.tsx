import { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Bell,
  CalendarCheck,
  Clock,
  Globe,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  Stethoscope,
  UserCog,
  Users,
  BriefcaseMedical,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { getRoleLabel } from '../../utils/status';
import { cn } from '../../utils/cn';
import { Modal } from '../ui';

const ADMIN_NAV_ITEMS = [
  { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/admin/setup', label: 'Setup Wizard', icon: Sparkles, end: false },
  { to: '/admin/appointments', label: 'Appointments', icon: CalendarCheck, end: false },
  { to: '/admin/doctors', label: 'Doctors', icon: Stethoscope, end: false },
  { to: '/admin/services', label: 'Services', icon: BriefcaseMedical, end: false },
  { to: '/admin/schedule', label: 'Schedule', icon: Clock, end: false },
  { to: '/admin/staff', label: 'Staff', icon: UserCog, end: false },
  { to: '/admin/patients', label: 'Patients', icon: Users, end: false },
  { to: '/admin/website', label: 'Website', icon: Globe, end: false },
  { to: '/admin/gallery', label: 'Gallery', icon: ImageIcon, end: false },
  { to: '/admin/notifications', label: 'Notifications', icon: Bell, end: false },
  { to: '/admin/settings', label: 'Settings', icon: Settings, end: false },
] as const;

export function DashboardLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);

  const handleConfirmLogout = async () => {
    await logout();
    setLogoutModalOpen(false);
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex bg-[#FAFAF9] text-slate-900">
      {/* Desktop Collapsible Sidebar */}
      <aside
        aria-label="Admin navigation"
        className={cn(
          'hidden lg:flex flex-col bg-white border-r border-[#E2E8F0] shrink-0 transition-[width] duration-200',
          collapsed ? 'w-[72px]' : 'w-64'
        )}
      >
        <div className="h-16 px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
          {!collapsed && (
            <Link
              to="/admin"
              className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap truncate"
            >
              ClinicFlow
            </Link>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors shrink-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 h-10 px-3 rounded-lg text-sm font-medium whitespace-nowrap transition-colors',
                  collapsed && 'justify-center px-0',
                  isActive
                    ? 'bg-teal-50 text-[#0F766E]'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span>{label}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => setLogoutModalOpen(true)}
            title={collapsed ? 'Sign Out' : undefined}
            className={cn(
              'w-full flex items-center gap-3 h-10 px-3 rounded-lg text-sm font-medium text-slate-600 hover:bg-rose-50 hover:text-rose-700 transition-colors',
              collapsed && 'justify-center px-0'
            )}
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[85vw] bg-white border-r border-[#E2E8F0] flex flex-col h-full">
            <div className="h-16 px-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <Link
                to="/admin"
                onClick={() => setMobileOpen(false)}
                className="text-base font-bold tracking-tight text-slate-900"
              >
                ClinicFlow
              </Link>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close sidebar"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="Admin mobile navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
              {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-3 h-11 px-3 rounded-lg text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-teal-50 text-[#0F766E]'
                        : 'text-slate-700 hover:bg-slate-50'
                    )
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </NavLink>
              ))}
            </nav>
            <div className="p-3 border-t border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  setLogoutModalOpen(true);
                }}
                className="w-full flex items-center gap-3 h-11 px-3 rounded-lg text-sm font-medium text-slate-700 hover:bg-rose-50 hover:text-rose-700 transition-colors"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-[#E2E8F0] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open sidebar"
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] text-slate-700 hover:bg-slate-50 shrink-0"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <span className="text-sm font-medium text-slate-600 truncate">
              Admin Dashboard
            </span>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <Link
              to="/"
              className="hidden sm:inline-block text-sm font-medium text-slate-600 hover:text-[#0F766E] whitespace-nowrap transition-colors"
            >
              View Clinic Site
            </Link>
            {user && (
              <div className="text-right hidden sm:block leading-tight">
                <p className="text-sm font-medium text-slate-900">{user.name}</p>
                <p className="text-xs text-slate-500">{getRoleLabel(user.role)}</p>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          <Outlet />
        </main>
      </div>

      <Modal
        open={logoutModalOpen}
        title="Sign out of ClinicFlow?"
        description="You will be returned to the sign-in screen."
        confirmLabel="Sign Out"
        confirmVariant="danger"
        onConfirm={handleConfirmLogout}
        onClose={() => setLogoutModalOpen(false)}
      />
    </div>
  );
}
