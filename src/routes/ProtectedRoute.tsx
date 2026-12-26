import { Navigate, Outlet, useLocation } from 'react-router-dom';
import type { UserRole } from '../types';
import { useAuth } from '../context/AuthContext';
import { canAccessRoles, getDefaultRouteForRole } from '../utils/status';
import { Skeleton } from '../components/ui';

export interface ProtectedRouteProps {
  allowedRoles: readonly UserRole[];
}

export function ProtectedRoute({ allowedRoles }: ProtectedRouteProps) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAFAF9] p-6 sm:p-10 max-w-5xl mx-auto space-y-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-44 w-full" rounded="lg" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!canAccessRoles(user.role, allowedRoles)) {
    return <Navigate to={getDefaultRouteForRole(user.role)} replace />;
  }

  return <Outlet />;
}
