import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthProvider';
import { Loading } from './Loading';

const DASHBOARD_BY_ROLE = {
  admin: '/admin-dashboard',
  ophthalmologist: '/ophthalmologist-dashboard',
  patient: '/patient-dashboard',
};

export function PrivateRoute({ children, requireVerification = true, requiredRole }) {
  const { user: currentUser, role, loading } = useAuth();
  const location = useLocation();

  const isVerified = !!currentUser?.email_confirmed_at;

  if (loading) {
    return <Loading />;
  }

  if (!currentUser) {
    if (requiredRole === 'admin' || location.pathname.startsWith('/admin')) {
      return <Navigate to="/admin-signin" state={{ from: location }} replace />;
    }
    if (requiredRole === 'ophthalmologist' || location.pathname.startsWith('/ophthalmologist')) {
      return <Navigate to="/ophthalmologist-signin" state={{ from: location }} replace />;
    }
    return <Navigate to="/patient-signin" state={{ from: location }} replace />;
  }

  if (requireVerification && !isVerified) {
    const verificationRole = role === 'admin' || role === 'ophthalmologist' ? role : 'patient';
    return <Navigate to="/verify-email" state={{ email: currentUser.email, role: verificationRole }} replace />;
  }

  if (requiredRole) {
    const userRole = String(role || '').toLowerCase();
    const requiredRoles = Array.isArray(requiredRole) ? requiredRole : [requiredRole];
    const hasRequiredRole = requiredRoles.some((r) => r.toLowerCase() === userRole);

    if (!hasRequiredRole) {
      const home = DASHBOARD_BY_ROLE[userRole];
      return <Navigate to={home || '/unauthorized'} replace />;
    }
  }

  return children;
}
