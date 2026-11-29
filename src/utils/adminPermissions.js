/**
 * Admin sub-role helpers.
 * profiles.role === 'admin' with profiles.admin_role of 'super_admin' | 'viewer'.
 * The level is set by the database (the first admin is the only Super Admin, everyone else
 * is a viewer), never by the user, so anything unknown is treated as read-only.
 */

export const getAdminSubRole = (profile) => {
  if (!profile || profile.role !== 'admin') return null;
  return profile.admin_role === 'super_admin' ? 'super_admin' : 'viewer';
};

export const isAdminViewer = (profile) => getAdminSubRole(profile) === 'viewer';

export const canAdminWrite = (profile) => getAdminSubRole(profile) === 'super_admin';

export const ADMIN_SUB_ROLES = [
  { value: 'super_admin', label: 'Super Admin' },
  { value: 'viewer', label: 'Viewer' },
];
