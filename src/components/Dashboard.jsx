import { useAuth } from '../contexts/AuthProvider';
import { Navigate } from 'react-router-dom';

export function Dashboard() {
  const { user: currentUser, role } = useAuth();

  if (!currentUser) return <Navigate to="/welcome" />;

  switch(role) {
    case 'admin':
      return <Navigate to="/admin-dashboard" />;
    case 'ophthalmologist':
      return <Navigate to="/ophthalmologist-dashboard" />;
    case 'patient':
      return <Navigate to="/patient-dashboard" />;
    default:
      return <Navigate to="/patient-dashboard" />;
  }
}
