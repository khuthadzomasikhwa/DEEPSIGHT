import React from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { Navigate } from 'react-router-dom';

export function AdminProtectedRoute({ children }) {
  const { user: currentUser, profile, loading } = useAuth();

  // Show loading while auth is loading
  if (loading) {
    return (
      <div className="d-flex justify-content-center align-items-center" style={{ minHeight: '50vh' }}>
        <div className="spinner-border" role="status">
          <span className="visually-hidden">Loading...</span>
        </div>
      </div>
    );
  }

  // Redirect to admin sign in if not authenticated
  if (!currentUser) {
    return <Navigate to="/admin-signin" replace />;
  }

  // Check if user has an approved admin role
  if (profile?.role !== 'admin' || String(profile?.approval_status || 'approved') !== 'approved') {
    return <Navigate to="/unauthorized" replace />;
  }

  // Render admin content
  return children;
}
