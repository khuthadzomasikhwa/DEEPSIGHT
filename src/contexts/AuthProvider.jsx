import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { supabase, getSession } from '../supabase/client';
import { getAppUrl } from '../utils/authRedirect';
import { useToast } from '../components/common/ToastContainer';
import {
  DEACTIVATED_MESSAGE,
  PENDING_APPROVAL_MESSAGE,
  REJECTED_MESSAGE,
  getFriendlyErrorMessage,
} from '../utils/friendlyMessages';

// Create the Auth Context
const AuthContext = createContext();

const IDLE_LIMIT_MS = 15 * 60 * 1000;
const IDLE_CHECK_MS = 30 * 1000;
const ACTIVITY_WRITE_MS = 15 * 1000;
const LAST_ACTIVITY_KEY = 'deepsight_last_activity';
const IDLE_MESSAGE = 'You were signed out after 15 minutes of inactivity. Please sign in again.';
const ACTIVITY_EVENTS = ['mousedown', 'keydown', 'scroll', 'touchstart', 'mousemove'];
// Email links open these pages with a fresh session that must not be expired.
const EMAIL_LINK_PAGES = ['/reset-password', '/verify-email'];

const markActivity = () => {
  try {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
  } catch (_) {
    // storage unavailable (private mode) — idle timeout simply won't persist
  }
};

const clearActivity = () => {
  try {
    localStorage.removeItem(LAST_ACTIVITY_KEY);
  } catch (_) {
    // ignore
  }
};

const isOnEmailLinkPage = () => EMAIL_LINK_PAGES.includes(window.location.pathname);

const isIdleExpired = () => {
  if (isOnEmailLinkPage()) return false;
  let last = 0;
  try {
    last = Number(localStorage.getItem(LAST_ACTIVITY_KEY)) || 0;
  } catch (_) {
    return false;
  }
  return !last || Date.now() - last > IDLE_LIMIT_MS;
};

const isAccountDeactivated = (profileData) => {
  const status = String(profileData?.status || '').toLowerCase().trim();
  return status === 'deactivated' || status === 'inactive' || status === 'disabled' || status === 'suspended';
};

const getApprovalStatus = (profileData) =>
  String(profileData?.approval_status || 'pending').toLowerCase().trim();

const isAccountBlocked = (profileData) =>
  !profileData || profileData.status !== 'active' || isAccountDeactivated(profileData) || getApprovalStatus(profileData) !== 'approved';

const throwFriendly = (err, fallback) => {
  const friendly = new Error(getFriendlyErrorMessage(err, fallback));
  if (err?.code) friendly.code = err.code;
  throw friendly;
};

// Custom hook to use auth
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};

// Auth Provider Component
export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState(null);
  const { addToast } = useToast();
  const expiringRef = useRef(false);

  // Fetch user profile from database (returns data + error separately)
  const fetchProfileResult = async (userId) => {
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();

      if (error && error.code === 'PGRST116') return { data: null, error: null };
      if (error) return { data: null, error };
      if (!data) return { data: null, error: null };

      if (data.role === 'admin') {
        const adminRole = data.admin_role === 'super_admin' ? 'super_admin' : 'viewer';
        return { data: { ...data, admin_role: adminRole, adminRole }, error: null };
      }

      return { data, error: null };
    } catch (error) {
      console.error('Error fetching profile:', error);
      return { data: null, error };
    }
  };

  const fetchProfile = async (userId) => {
    const { data } = await fetchProfileResult(userId);
    return data;
  };

  const clearLocalAuth = () => {
    setUser(null);
    setProfile(null);
    setSession(null);
  };

  const expireIdleSession = async () => {
    if (expiringRef.current) return;
    expiringRef.current = true;
    clearActivity();
    try {
      await supabase.auth.signOut();
    } catch (_) {
      // local session is cleared below either way
    }
    clearLocalAuth();
    addToast(IDLE_MESSAGE, 'info');
    expiringRef.current = false;
  };

  const enforceActiveAccount = async (profileData) => {
    if (!isAccountBlocked(profileData)) return profileData;
    await supabase.auth.signOut();
    clearLocalAuth();
    const approval = getApprovalStatus(profileData);
    let err;
    if (isAccountDeactivated(profileData)) {
      err = new Error(DEACTIVATED_MESSAGE);
      err.code = 'ACCOUNT_DEACTIVATED';
    } else if (approval === 'rejected') {
      err = new Error(REJECTED_MESSAGE);
      err.code = 'ACCOUNT_REJECTED';
    } else {
      err = new Error(PENDING_APPROVAL_MESSAGE);
      err.code = 'ACCOUNT_PENDING';
    }
    throw err;
  };

  // Sign in user
  const signin = async (email, password, expectedRole) => {
    try {
      markActivity();
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        if (/email not confirmed|confirm your email/i.test(error.message || '')) {
          const err = new Error(
            'Please verify your email before signing in. Enter the code we sent to your inbox.'
          );
          err.code = 'EMAIL_NOT_CONFIRMED';
          err.email = email;
          err.role = expectedRole || 'patient';
          throw err;
        }
        if (/banned/i.test(error.message || '')) {
          const err = new Error(DEACTIVATED_MESSAGE);
          err.code = 'ACCOUNT_DEACTIVATED';
          throw err;
        }
        throwFriendly(error, 'Incorrect email or password. If you do not have an account yet, please sign up.');
      }

      const userData = data.user;
      if (!userData) throwFriendly(null, 'Sign-in failed. Please try again.');

      const { data: existingProfile, error: profileError } = await fetchProfileResult(userData.id);

      // Profile unreadable (often RLS / deactivated) — never show raw DB errors
      if (profileError) {
        await supabase.auth.signOut();
        clearLocalAuth();
        throwFriendly(profileError, DEACTIVATED_MESSAGE);
      }

      const profileData = existingProfile;

      // Profiles must be created by trusted database triggers.
      if (!profileData) {
        await supabase.auth.signOut();
        clearLocalAuth();
        throwFriendly(null, 'Your account setup is incomplete. Please contact the administrator.');
      }

      await enforceActiveAccount(profileData);

      if (!userData.email_confirmed_at) {
        // Keep session so VerifyEmail can resend; do not grant app access yet
        setUser(userData);
        setSession(data.session);
        setProfile(profileData);
        const err = new Error('Please verify your email before signing in. Enter the code we sent to your inbox.');
        err.code = 'EMAIL_NOT_CONFIRMED';
        err.email = userData.email;
        err.role = profileData?.role || expectedRole || 'patient';
        throw err;
      }

      if (expectedRole && profileData?.role !== expectedRole) {
        await supabase.auth.signOut();
        clearLocalAuth();
        // Same wording as a failed login so we do not reveal that the account exists on another role page
        throwFriendly(null, 'Incorrect email or password. If you do not have an account yet, please sign up.');
      }



      setUser(userData);
      setSession(data.session);
      setProfile(profileData);

      return { user: userData, profile: profileData, session: data.session };
    } catch (err) {
      if (err?.code === 'ACCOUNT_DEACTIVATED' || err?.message === DEACTIVATED_MESSAGE) throw err;
      if (err?.code === 'ACCOUNT_PENDING' || err?.code === 'ACCOUNT_REJECTED') throw err;
      if (err?.code === 'EMAIL_NOT_CONFIRMED') throw err;
      if (err?.message && !/row-level security|violates|pgrst|jwt|permission denied/i.test(err.message)) {
        throw err;
      }
      throwFriendly(err, 'Unable to sign in right now. Please try again.');
    }
  };

  // Sign up user
  const signup = async (email, password, role, userData) => {
    try {
      // Trusted database triggers create account records; access requires verification and approval.
      markActivity();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: getAppUrl('/verify-email'),
          data: {
            role: role,
            ...userData,
          },
        },
      });

      if (error) throwFriendly(error, 'Unable to create account. Please try again.');

      const newUser = data.user;
      if (!newUser || (Array.isArray(newUser.identities) && newUser.identities.length === 0)) {
        throwFriendly(
          new Error('This email is already registered. Please sign in instead.'),
          'This email is already registered. Please sign in instead.'
        );
      }

      // Staff accounts must be approved before they can use the app.
      if (data.session && role !== 'patient') {
        await supabase.auth.signOut();
        clearLocalAuth();
        return { user: newUser, profile: null, pendingApproval: true };
      }

      const profileData = data.session ? await fetchProfile(newUser.id) : null;
      setUser(newUser);
      setProfile(profileData);

      return { user: newUser, profile: profileData, pendingApproval: role !== 'patient' };
    } catch (err) {
      try {
        await supabase.auth.signOut();
      } catch (_) {
        // ignore
      }
      clearLocalAuth();
      if (err?.code === 'ACCOUNT_DEACTIVATED' || err?.message === DEACTIVATED_MESSAGE) throw err;
      throwFriendly(err, 'Unable to create account. Please try again.');
    }
  };

  // Sign out
  const signout = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    clearActivity();
    clearLocalAuth();
  };

  const resetPassword = async (email) => {
    const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: getAppUrl('/reset-password'),
    });
    if (error) throw error;
    return data;
  };

  const updateProfile = async (updates) => {
    const { data, error } = await supabase
      .from('profiles')
      .update(updates)
      .eq('id', user.id)
      .select()
      .single();

    if (error) throw error;
    setProfile(data);
    return data;
  };

  // Re-fetch the current user's profile row and refresh the cached copy.
  // Used after a component updates patients/ophthalmologists/profiles
  // directly, so the rest of the app sees the latest data.
  const refreshUserData = async () => {
    if (!user) return null;
    const freshProfile = await fetchProfile(user.id);
    if (isAccountBlocked(freshProfile)) {
      await supabase.auth.signOut();
      clearLocalAuth();
      return null;
    }
    setProfile(freshProfile);
    return freshProfile;
  };

  const syncAuthEmailToAppTables = async (userData) => {
    if (!userData?.id || !userData.email) return;
    const email = userData.email;
    const stamp = new Date().toISOString();
    try {
      await Promise.all([
        supabase.from('profiles').update({ email, updated_at: stamp }).eq('id', userData.id),
        supabase.from('patients').update({ email, updated_at: stamp }).eq('id', userData.id),
        supabase.from('ophthalmologists').update({ email, updated_at: stamp }).eq('id', userData.id),
      ]);
    } catch (_) {
      // Auth email is the source of truth; table sync is best-effort.
    }
  };

  const isAuthenticated = Boolean(user?.email_confirmed_at && session && profile && !isAccountBlocked(profile));
  const role = profile?.role || null;

  useEffect(() => {
    const initializeAuth = async () => {
      setLoading(true);
      try {
        const sessionData = await getSession();
        if (sessionData && isIdleExpired()) {
          await expireIdleSession();
        } else if (sessionData) {
          if (isOnEmailLinkPage()) markActivity();
          const userData = sessionData.user;
          if (userData) {
            const profileData = await fetchProfile(userData.id);
            if (isAccountBlocked(profileData)) {
              await supabase.auth.signOut();
              clearLocalAuth();
            } else {
              setSession(sessionData);
              setUser(userData);
              setProfile(profileData);
            }
          }
        }
      } catch (error) {
        console.error('Error initializing auth:', error);
      } finally {
        setLoading(false);
      }
    };
    initializeAuth();

    const handleAuthChange = async (event, nextSession) => {
      if (nextSession?.user && isIdleExpired()) {
        await expireIdleSession();
        setLoading(false);
        return;
      }
      if (nextSession?.user) {
        if (event === 'USER_UPDATED') {
          await syncAuthEmailToAppTables(nextSession.user);
        }
        const profileData = await fetchProfile(nextSession.user.id);
        if (isAccountBlocked(profileData)) {
          await supabase.auth.signOut();
          clearLocalAuth();
          setLoading(false);
          return;
        }
        setSession(nextSession);
        setUser(nextSession.user);
        setProfile(profileData);
      } else {
        clearLocalAuth();
      }
      setLoading(false);
    };

    // Supabase calls made inside the listener itself can deadlock the auth client,
    // so the work runs on the next tick.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setTimeout(() => {
        handleAuthChange(event, nextSession);
      }, 0);
    });
    return () => subscription.unsubscribe();
    // Runs once on mount; the helpers only use state setters and the supabase client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!user) return undefined;
    markActivity();

    let lastWrite = Date.now();
    const onActivity = () => {
      const now = Date.now();
      if (now - lastWrite < ACTIVITY_WRITE_MS) return;
      lastWrite = now;
      markActivity();
    };
    ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, onActivity, { passive: true }));

    const timer = setInterval(() => {
      if (isIdleExpired()) expireIdleSession();
    }, IDLE_CHECK_MS);

    return () => {
      ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, onActivity));
      clearInterval(timer);
    };
    // expireIdleSession only uses refs, setters and the supabase client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const value = {
    user, profile, session, loading, role, isAuthenticated,
    signin, signup, signout, resetPassword, updateProfile, fetchProfile,
    // Aliases: most components in this app expect these names.
    currentUser: user,
    logout: signout,
    refreshUserData,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export default AuthProvider;