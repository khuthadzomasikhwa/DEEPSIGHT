import { supabase } from '../supabase/client';

/** Missing/null is_active is treated as active (existing rows before the column existed). */
export function isActiveBeneficiary(row) {
  return row?.is_active !== false;
}

export function beneficiaryDisplayName(row, fallback = 'Beneficiary') {
  if (!row) return fallback;
  const first = row.full_name ?? row.fullName ?? '';
  const last = row.surname ?? '';
  return `${first || ''} ${last || ''}`.trim() || fallback;
}

export async function deactivateBeneficiary(id, ownerId) {
  let query = supabase
    .from('beneficiaries')
    .update({
      is_active: false,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);
  if (ownerId) query = query.eq('uid', ownerId);
  return query.select('id').maybeSingle();
}
