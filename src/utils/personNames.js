/** Safe display names that never produce "null null", "  " or "Dr. Dr. X". */

const clean = (...parts) =>
  parts
    .map((p) => String(p ?? '').trim())
    .filter((p) => p && p.toLowerCase() !== 'null' && p.toLowerCase() !== 'undefined')
    .join(' ')
    .trim();

export function personName(row, fallback = '') {
  if (!row) return fallback;
  return (
    clean(row.full_name) ||
    clean(row.first_name, row.last_name) ||
    clean(row.display_name) ||
    clean(row.email) ||
    fallback
  );
}

/** Doctor name without a leading "Dr." (add the title once when rendering). */
export function ophthalmologistName(doc, fallback = 'Ophthalmologist') {
  const name = personName(doc, '');
  return name.replace(/^dr\.?\s+/i, '') || fallback;
}

/** "Dr. Jane Smith" */
export function doctorTitle(doc, fallback = 'your ophthalmologist') {
  const name = ophthalmologistName(doc, '');
  return name ? `Dr. ${name}` : fallback;
}
