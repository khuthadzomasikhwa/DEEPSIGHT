import React, { useEffect } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { PrivateRoute } from "./components/auth/PrivateRoute";
import { AdminProtectedRoute } from "./components/auth/AdminProtectedRoute";

// Auth
import OphthalmologistSignUp from "./components/auth/OphthalmologistSignUp";
import AdminSignUp from "./components/auth/AdminSignUp";
import PatientSignUp from "./components/auth/PatientSignUp";

import { PatientSignIn } from "./components/auth/PatientSignIn";
import { OphthalmologistSignIn } from "./components/auth/OphthalmologistSignIn";
import { AdminSignIn } from "./components/auth/AdminSignIn";
import { PatientAuth } from "./components/auth/PatientAuth";
import { OphthalmologistAuth } from "./components/auth/OphthalmologistAuth";
import { AdminAuth } from "./components/auth/AdminAuth";
import { PasswordReset } from "./components/auth/PasswordReset";
import { ResetPasswordConfirm } from "./components/auth/ResetPasswordConfirm";
import { VerifyEmail } from "./components/auth/VerifyEmail";
import RoleSelection from "./components/auth/RoleSelection";
import Unauthorized from "./components/auth/Unauthorized";

// Dashboards
import { Dashboard } from "./components/Dashboard";
import { AdminDashboard } from "./components/Admin/AdminDashboard";
import { OphthalmologistDashboard } from "./components/Ophthalmologist/OphthalmologistDashboard";
import PatientDashboard from "./components/patient/PatientDashboard";

// Admin Components
import AdminAppointmentManagement from "./components/Admin/AppointmentManagement";
import Enquiries from "./components/Admin/Enquiries";
import Feedback from "./components/Admin/Feedback";
import RecordsAndAnalytics from "./components/Admin/RecordsAndAnalytics";
import AnnouncementsManagement from "./components/Admin/AnnouncementsManagement";
import { ManageUsers } from './components/Admin/ManageUsers';

// Ophthalmologist Components
import AppointmentScheduling from "./components/Ophthalmologist/AppointmentScheduling";
import Profile from "./components/Ophthalmologist/Profile";
import UploadEyeScan from "./components/Ophthalmologist/UploadEyeScan";
import AIAnalysis from "./components/Ophthalmologist/AIAnalysis";
import ProvideDiagnosis from "./components/Ophthalmologist/ProvideDiagnosis";
import AnalyticsReports from "./components/Ophthalmologist/AnalyticsReports";
import OphthalmologistChat from "./components/Ophthalmologist/OphthalmologistChat";

// Patient Components
import BookAppointment from "./components/patient/BookAppointment";
import PatientProfile from "./components/patient/PatientProfile";
import AppointmentInfo from "./components/patient/AppointmentInfo";
import PatientChat from "./components/patient/PatientChat";
import ChatBot from "./components/patient/ChatBot";
import PatientFeedback from "./components/patient/PatientFeedback";
import Announcements from "./components/Announcements";
import MyEyeScans from "./components/patient/MyEyeScans";
import MyReports from "./components/patient/MyReports";

// Public / Misc
import Welcome from "./components/Welcome";
import AboutPage from "./components/AboutPage";
import ContactPage from "./components/ContactPage";
import FileSidebar from "./components/FileSidebar";
import AccessibilityControl from "./components/common/AccessibilityControl";

import "./App.css";
import "./accessibility.css";

function DocumentTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const titles = {
      '/welcome': 'Welcome',
      '/select-role': 'Select your role',
      '/patient-signin': 'Patient sign in',
      '/patient-signup': 'Patient sign up',
      '/ophthalmologist-signin': 'Ophthalmologist sign in',
      '/ophthalmologist-signup': 'Ophthalmologist sign up',
      '/admin-signin': 'Administrator sign in',
      '/admin-signup': 'Administrator sign up',
      '/reset': 'Reset password',
      '/reset-password': 'Choose a new password',
      '/verify-email': 'Verify email',
      '/about': 'About',
      '/contact': 'Contact',
      '/patient-dashboard': 'Patient dashboard',
      '/patient/profile': 'My profile',
      '/book-appointment': 'Book appointment',
      '/patient/appointments': 'My appointments',
      '/patient/scans': 'My eye scans',
      '/patient/reports': 'My reports',
      '/patient/chat': 'Chat',
      '/patient/chatbot': 'AI assistant',
      '/patient/announcements': 'Announcements',
      '/patient/feedback': 'Feedback',
      '/ophthalmologist-dashboard': 'Ophthalmologist dashboard',
      '/ophthalmologist/appointments': 'Appointment scheduling',
      '/ophthalmologist/patients': 'Patient records',
      '/ophthalmologist/chat': 'Patient messages',
      '/ophthalmologist/upload-scan': 'Upload eye scan',
      '/ophthalmologist/ai-analysis': 'AI analysis',
      '/ophthalmologist/diagnose': 'Provide diagnosis',
      '/ophthalmologist/analytics': 'Analytics',
      '/admin-dashboard': 'Administrator dashboard',
      '/admin/appointments': 'All appointments',
      '/admin/enquiries': 'Enquiries',
      '/admin/feedback': 'Feedback',
      '/admin/reports': 'Analytics',
      '/admin/announcements': 'Announcements',
      '/admin/manage-users': 'Manage users',
    };
    const label = titles[pathname];
    document.title = label ? `DeepSight — ${label}` : 'DeepSight';
  }, [pathname]);
  return null;
}

function App() {
  return (
    <div className="app">
      <DocumentTitle />
      <a href="#main-content" className="ds-skip-link">
        Skip to main content
      </a>
      <FileSidebar />
      <AccessibilityControl />

      <main id="main-content" tabIndex={-1}>
      <Routes>
            {/* Public Routes */}
            <Route path="/welcome" element={<Welcome />} />
            <Route path="/select-role" element={<RoleSelection />} />
            <Route path="/patient-signup" element={<PatientSignUp />} />
            <Route path="/ophthalmologist-signup" element={<OphthalmologistSignUp />} />
            <Route path="/admin-signup" element={<AdminSignUp />} />
            
            <Route path="/patient-auth" element={<PatientAuth />} />
            <Route path="/ophthalmologist-auth" element={<OphthalmologistAuth />} />
            <Route path="/admin-auth" element={<AdminAuth />} />
            <Route path="/patient-signin" element={<PatientSignIn />} />
            <Route path="/ophthalmologist-signin" element={<OphthalmologistSignIn />} />
            <Route path="/admin-signin" element={<AdminSignIn />} />
            <Route path="/reset" element={<PasswordReset />} />
            <Route path="/reset-password" element={<ResetPasswordConfirm />} />
            <Route path="/verify-email" element={<VerifyEmail />} />
            <Route path="/unauthorized" element={<Unauthorized />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/contact" element={<ContactPage />} />

            {/* Private Routes */}
            <Route
              path="/dashboard"
              element={
                <PrivateRoute>
                  <Dashboard />
                </PrivateRoute>
              }
            />

            {/* Admin routes */}
            <Route
              path="/admin-dashboard"
              element={
                <PrivateRoute requiredRole="admin">
                  <AdminProtectedRoute>
                    <AdminDashboard />
                  </AdminProtectedRoute>
                </PrivateRoute>
              }
            />
            <Route
              path="/admin/appointments"
              element={
                <PrivateRoute requiredRole="admin">
                  <AdminProtectedRoute>
                    <AdminAppointmentManagement />
                  </AdminProtectedRoute>
                </PrivateRoute>
              }
            />
            <Route
              path="/admin/enquiries"
              element={
                <PrivateRoute requiredRole="admin">
                  <AdminProtectedRoute>
                    <Enquiries />
                  </AdminProtectedRoute>
                </PrivateRoute>
              }
            />
            <Route
              path="/admin/feedback"
              element={
                <PrivateRoute requiredRole="admin">
                  <AdminProtectedRoute>
                    <Feedback />
                  </AdminProtectedRoute>
                </PrivateRoute>
              }
            />
            <Route
              path="/admin/reports"
              element={
                <PrivateRoute requiredRole="admin">
                  <AdminProtectedRoute>
                    <RecordsAndAnalytics />
                  </AdminProtectedRoute>
                </PrivateRoute>
              }
            />
            <Route
              path="/admin/announcements"
              element={
                <PrivateRoute requiredRole="admin">
                  <AdminProtectedRoute>
                    <AnnouncementsManagement />
                  </AdminProtectedRoute>
                </PrivateRoute>
              }
            />
            <Route
              path="/admin/manage-users"
              element={
                <PrivateRoute requiredRole="admin">
                  <AdminProtectedRoute>
                    <ManageUsers />
                  </AdminProtectedRoute>
                </PrivateRoute>
              }
            />

            {/* Ophthalmologist routes */}
            <Route
              path="/ophthalmologist-dashboard"
              element={
                <PrivateRoute requiredRole="ophthalmologist">
                  <OphthalmologistDashboard />
                </PrivateRoute>
              }
            />
            <Route
              path="/ophthalmologist/appointments"
              element={
                <PrivateRoute requiredRole="ophthalmologist">
                  <AppointmentScheduling />
                </PrivateRoute>
              }
            />
            <Route
              path="/ophthalmologist/patients"
              element={
                <PrivateRoute requiredRole="ophthalmologist">
                  <Profile />
                </PrivateRoute>
              }
            />
            <Route
              path="/ophthalmologist/upload-scan"
              element={
                <PrivateRoute requiredRole="ophthalmologist">
                  <UploadEyeScan />
                </PrivateRoute>
              }
            />
            <Route
              path="/ophthalmologist/ai-analysis"
              element={
                <PrivateRoute requiredRole="ophthalmologist">
                  <AIAnalysis />
                </PrivateRoute>
              }
            />
            <Route
              path="/ophthalmologist/diagnose"
              element={
                <PrivateRoute requiredRole="ophthalmologist">
                  <ProvideDiagnosis />
                </PrivateRoute>
              }
            />
            <Route
              path="/ophthalmologist/analytics"
              element={
                <PrivateRoute requiredRole="ophthalmologist">
                  <AnalyticsReports />
                </PrivateRoute>
              }
            />
            <Route
              path="/ophthalmologist/chat"
              element={
                <PrivateRoute requiredRole="ophthalmologist">
                  <OphthalmologistChat />
                </PrivateRoute>
              }
            />

            {/* Patient routes */}
            <Route
              path="/patient-dashboard"
              element={
                <PrivateRoute requiredRole="patient">
                  <PatientDashboard />
                </PrivateRoute>
              }
            />
            <Route
              path="/patient/appointments"
              element={
                <PrivateRoute requiredRole="patient">
                  <AppointmentInfo />
                </PrivateRoute>
              }
            />
            <Route
              path="/book-appointment"
              element={
                <PrivateRoute requiredRole="patient">
                  <BookAppointment />
                </PrivateRoute>
              }
            />
            <Route
              path="/appointment-info"
              element={
                <PrivateRoute requiredRole="patient">
                  <AppointmentInfo />
                </PrivateRoute>
              }
            />
            
            <Route
              path="/patient/profile"
              element={
                <PrivateRoute requiredRole="patient">
                  <PatientProfile />
                </PrivateRoute>
              }
            />
            
            <Route
              path="/patient/chat"
              element={
                <PrivateRoute requiredRole="patient">
                  <PatientChat />
                </PrivateRoute>
              }
            />
            <Route
              path="/patient/chatbot"
              element={
                <PrivateRoute requiredRole="patient">
                  <ChatBot />
                </PrivateRoute>
              }
            />
            <Route
              path="/patient/feedback"
              element={
                <PrivateRoute requiredRole="patient">
                  <PatientFeedback />
                </PrivateRoute>
              }
            />
            <Route
              path="/patient/announcements"
              element={
                <PrivateRoute requiredRole="patient">
                  <Announcements />
                </PrivateRoute>
              }
            />
            
            <Route
              path="/patient/scans"
              element={
                <PrivateRoute requiredRole="patient">
                  <MyEyeScans />
                </PrivateRoute>
              }
            />
            <Route
              path="/patient/reports"
              element={
                <PrivateRoute requiredRole="patient">
                  <MyReports />
                </PrivateRoute>
              }
            />

            {/* Keep old paths for backward compatibility (redirect to new paths) */}
            <Route path="/patient" element={<Navigate to="/patient-dashboard" replace />} />
            <Route path="/ophthalmologist" element={<Navigate to="/ophthalmologist-dashboard" replace />} />
            <Route path="/admin" element={<Navigate to="/admin-dashboard" replace />} />

            {/* Default & Fallback Routes */}
            <Route path="/" element={<Navigate to="/welcome" replace />} />
            <Route path="*" element={<Navigate to="/welcome" replace />} />
      </Routes>
      </main>
    </div>
  );
}

export default App;
