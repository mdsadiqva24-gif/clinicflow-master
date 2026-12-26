import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { PublicLayout } from '../components/layout/PublicLayout';
import { ProtectedRoute } from './ProtectedRoute';
import { HomePage } from '../pages/public/HomePage';
import {
  AboutPage,
  ContactPage,
  DoctorsPage,
  GalleryPage,
  ServicesPage,
} from '../pages/public/PublicPages';
import { BookAppointmentPage } from '../pages/public/BookAppointmentPage';

// Route-level code splitting for Auth & Portal layouts/pages
const LoginPage = lazy(() =>
  import('../pages/auth/LoginPage').then((m) => ({ default: m.LoginPage }))
);
const RegisterPage = lazy(() =>
  import('../pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('../pages/auth/ForgotPasswordPage').then((m) => ({
    default: m.ForgotPasswordPage,
  }))
);
const NotFoundPage = lazy(() =>
  import('../pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
);

// Patient Portal (lazy-loaded)
const PatientLayout = lazy(() =>
  import('../components/layout/PatientLayout').then((m) => ({
    default: m.PatientLayout,
  }))
);
const PatientOverviewPage = lazy(() =>
  import('../pages/patient/PatientPages').then((m) => ({
    default: m.PatientOverviewPage,
  }))
);
const PatientAppointmentsPage = lazy(() =>
  import('../pages/patient/PatientPages').then((m) => ({
    default: m.PatientAppointmentsPage,
  }))
);
const PatientBookPage = lazy(() =>
  import('../pages/patient/PatientPages').then((m) => ({
    default: m.PatientBookPage,
  }))
);
const PatientProfilePage = lazy(() =>
  import('../pages/patient/PatientPages').then((m) => ({
    default: m.PatientProfilePage,
  }))
);

// Owner / Doctor Admin Portal (lazy-loaded per module)
const DashboardLayout = lazy(() =>
  import('../components/layout/DashboardLayout').then((m) => ({
    default: m.DashboardLayout,
  }))
);
const AdminOverviewPage = lazy(() =>
  import('../pages/admin/AdminPages').then((m) => ({
    default: m.AdminOverviewPage,
  }))
);
const SetupWizardPage = lazy(() =>
  import('../components/admin/SetupWizardPage').then((m) => ({
    default: m.SetupWizardPage,
  }))
);
const AdminAppointmentsPage = lazy(() =>
  import('../components/admin/AdminAppointmentsPage').then((m) => ({
    default: m.AdminAppointmentsPage,
  }))
);
const AdminDoctorsPage = lazy(() =>
  import('../components/admin/AdminCatalogPages').then((m) => ({
    default: m.AdminDoctorsPage,
  }))
);
const AdminServicesPage = lazy(() =>
  import('../components/admin/AdminCatalogPages').then((m) => ({
    default: m.AdminServicesPage,
  }))
);
const AdminPatientsPage = lazy(() =>
  import('../components/admin/AdminCatalogPages').then((m) => ({
    default: m.AdminPatientsPage,
  }))
);
const AdminStaffPage = lazy(() =>
  import('../components/admin/AdminCatalogPages').then((m) => ({
    default: m.AdminStaffPage,
  }))
);
const AdminSchedulePage = lazy(() =>
  import('../components/admin/AdminSchedulePage').then((m) => ({
    default: m.AdminSchedulePage,
  }))
);
const AdminWebsitePage = lazy(() =>
  import('../components/admin/AdminWebsitePage').then((m) => ({
    default: m.AdminWebsitePage,
  }))
);
const AdminGalleryPage = lazy(() =>
  import('../pages/admin/AdminPages').then((m) => ({
    default: m.AdminGalleryPage,
  }))
);
const AdminNotificationsPage = lazy(() =>
  import('../components/admin/AdminNotificationsPage').then((m) => ({
    default: m.AdminNotificationsPage,
  }))
);
const AdminSettingsPage = lazy(() =>
  import('../components/admin/AdminSettingsPage').then((m) => ({
    default: m.AdminSettingsPage,
  }))
);

// Nurse / Helper Staff Portal (lazy-loaded)
const StaffLayout = lazy(() =>
  import('../components/layout/StaffLayout').then((m) => ({
    default: m.StaffLayout,
  }))
);
const StaffQueuePage = lazy(() =>
  import('../pages/staff/StaffPages').then((m) => ({
    default: m.StaffQueuePage,
  }))
);
const StaffWalkInPage = lazy(() =>
  import('../pages/staff/StaffPages').then((m) => ({
    default: m.StaffWalkInPage,
  }))
);
const StaffPatientsPage = lazy(() =>
  import('../pages/staff/StaffPages').then((m) => ({
    default: m.StaffPatientsPage,
  }))
);

function RouteLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-[45vh] flex items-center justify-center px-4 py-12"
    >
      <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm">
        <span
          className="h-4 w-4 rounded-full border-2 border-[#0F766E] border-t-transparent animate-spin"
          aria-hidden="true"
        />
        <span className="text-sm font-medium text-slate-700">Loading...</span>
      </div>
    </div>
  );
}

export function AppRoutes() {
  return (
    <BrowserRouter>
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          {/* Public Clinic Website & Fast Mobile Booking Flow */}
          <Route element={<PublicLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/doctors" element={<DoctorsPage />} />
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/gallery" element={<GalleryPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/book" element={<BookAppointmentPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          </Route>

          {/* Patient Portal (protected: patient) */}
          <Route element={<ProtectedRoute allowedRoles={['patient']} />}>
            <Route path="/patient" element={<PatientLayout />}>
              <Route index element={<PatientOverviewPage />} />
              <Route path="appointments" element={<PatientAppointmentsPage />} />
              <Route path="book" element={<PatientBookPage />} />
              <Route path="profile" element={<PatientProfilePage />} />
            </Route>
          </Route>

          {/* Owner / Doctor Admin Dashboard (protected: owner | doctor) */}
          <Route element={<ProtectedRoute allowedRoles={['owner', 'doctor']} />}>
            <Route path="/admin" element={<DashboardLayout />}>
              <Route index element={<AdminOverviewPage />} />
              <Route path="setup" element={<SetupWizardPage />} />
              <Route path="appointments" element={<AdminAppointmentsPage />} />
              <Route path="doctors" element={<AdminDoctorsPage />} />
              <Route path="services" element={<AdminServicesPage />} />
              <Route path="schedule" element={<AdminSchedulePage />} />
              <Route path="staff" element={<AdminStaffPage />} />
              <Route path="patients" element={<AdminPatientsPage />} />
              <Route path="website" element={<AdminWebsitePage />} />
              <Route path="gallery" element={<AdminGalleryPage />} />
              <Route path="notifications" element={<AdminNotificationsPage />} />
              <Route path="settings" element={<AdminSettingsPage />} />
            </Route>
          </Route>

          {/* Nurse / Helper Staff Dashboard (protected: nurse | helper) */}
          <Route element={<ProtectedRoute allowedRoles={['nurse', 'helper']} />}>
            <Route path="/staff" element={<StaffLayout />}>
              <Route index element={<StaffQueuePage />} />
              <Route path="walk-in" element={<StaffWalkInPage />} />
              <Route path="patients" element={<StaffPatientsPage />} />
            </Route>
          </Route>

          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
