import { supabase } from '../supabase/client';

export const EYE_SCAN_BUCKET = 'eye-scans';
const SIGNED_URL_SECONDS = 60 * 60;

function pathFromPublicUrl(url) {
  const marker = `/object/public/${EYE_SCAN_BUCKET}/`;
  const idx = String(url || '').indexOf(marker);
  return idx >= 0 ? decodeURIComponent(url.slice(idx + marker.length)) : '';
}

export function getScanStoragePath(scan) {
  return scan?.image_path || pathFromPublicUrl(scan?.image_url) || '';
}

/** Temporary link for a scan image (the bucket is private). */
export async function getScanImageUrl(scan) {
  const path = getScanStoragePath(scan);
  if (!path) return '';
  const { data, error } = await supabase.storage
    .from(EYE_SCAN_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) return '';
  return data.signedUrl;
}

/** Map of scan id -> temporary image link, for lists of scans. */
export async function getScanImageUrls(scans) {
  const entries = await Promise.all(
    (scans || []).map(async (scan) => [scan.id, await getScanImageUrl(scan)])
  );
  return Object.fromEntries(entries);
}
