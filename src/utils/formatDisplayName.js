/**
 * Title-case a display name, but keep initials fully uppercase
 * (e.g. "Mr. KI Gurji" / "Mr. Ki Gurji" → "Mr. KI Gurji").
 *
 * Patient display names are built as: Title + Initials + LastName.
 */
export function formatDisplayName(name) {
  if (!name) return '';
  const text = String(name).trim();
  if (!text || /^(null|undefined)$/i.test(text)) return '';

  const titleWords = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'sir', 'mx']);
  const parts = text.split(/\s+/).filter((p) => p && !/^(null|undefined)$/i.test(p));
  if (parts.length === 0) return '';

  const firstBare = parts[0].replace(/\./g, '').toLowerCase();
  const hasTitle = titleWords.has(firstBare);

  const formatTitle = (word) => {
    const bare = word.replace(/\./g, '').toLowerCase();
    const titled = bare.charAt(0).toUpperCase() + bare.slice(1);
    return word.includes('.') ? `${titled}.` : titled;
  };

  const isInitialsToken = (word, index) => {
    if (!/^[A-Za-z.]+$/.test(word)) return false;
    const bare = word.replace(/\./g, '');
    if (bare.length < 1 || bare.length > 4) return false;
    if (titleWords.has(bare.toLowerCase())) return false;
    // Dotted initials: K.I. / K.I
    if (word.includes('.')) return true;
    // Position after title in "Title Initials LastName"
    if (hasTitle && index === 1) return true;
    // Admin / staff with no courtesy title: "KI Gurji"
    if (!hasTitle && index === 0) return true;
    return false;
  };

  return parts
    .map((word, index) => {
      const bare = word.replace(/\./g, '').toLowerCase();
      if (titleWords.has(bare)) return formatTitle(word);
      if (isInitialsToken(word, index)) return word.replace(/[a-zA-Z]/g, (c) => c.toUpperCase());
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

/** Build patient display name the same way as the profile page: Title + Initials + Last name. */
export function buildPatientDisplayName(patient, fallback = '') {
  if (!patient) return formatDisplayName(fallback) || fallback || '';
  const title = String(patient.title || '').trim();
  const initials = String(patient.initials || '').trim();
  const lastName = String(patient.last_name || '').trim();
  const composed = [title, initials, lastName].filter(Boolean).join(' ');
  if (composed) return formatDisplayName(composed);
  if (patient.display_name) return formatDisplayName(patient.display_name);
  return formatDisplayName(fallback) || fallback || '';
}

export const PERSON_TITLE_OPTIONS = ['Mr.', 'Mrs.', 'Ms.', 'Dr.', 'Prof.', 'Miss', 'Mx.'];

/** Surname only. If last name was saved as "Khuthadzo Lewis", strip the first names. */
export function adminSurnameFromMeta(meta = {}) {
  const first = String(meta.firstNames || meta.first_name || '').trim();
  let last = String(meta.lastName || meta.last_name || '').trim();
  if (first && last.toLowerCase().startsWith(first.toLowerCase())) {
    last = last.slice(first.length).trim();
  }
  return last;
}

/** Title (optional) + initials + surname. Does not invent a title. */
export function buildOfficialDisplayName({ title = '', initials = '', lastName = '' } = {}, fallback = '') {
  const titleFmt = formatDisplayName(String(title || '').trim());
  const initFmt = String(initials || '').trim().replace(/[a-zA-Z]/g, (c) => c.toUpperCase());
  const lastFmt = formatDisplayName(String(lastName || '').trim()) || String(lastName || '').trim();
  const composed = [titleFmt, initFmt, lastFmt].filter(Boolean).join(' ');
  if (initFmt || lastFmt) return composed;
  return formatDisplayName(fallback) || fallback || '';
}

function metaOf(user) {
  return user?.user_metadata || {};
}

/**
 * Welcome-back name for every role.
 * Patient: title + initials + surname (Mr KI Gurji)
 * Ophthalmologist: Dr. + initials + surname (Dr is their professional title)
 * Admin: title + initials + surname (title is chosen at signup, or once on the dashboard)
 */
export function buildWelcomeName({ role, user, profile, person } = {}) {
  const meta = metaOf(user);
  const initials = String(person?.initials || meta.initials || '').trim();
  const rawLastName = String(person?.last_name || meta.lastName || meta.last_name || '').trim();
  const lastName = role === 'admin'
    ? (adminSurnameFromMeta({ ...meta, lastName: rawLastName, last_name: rawLastName }) || rawLastName)
    : rawLastName;
  const title = String(person?.title || meta.title || '').trim();
  const display = String(profile?.display_name || meta.displayName || '').trim();

  if (role === 'patient') {
    return buildPatientDisplayName(
      {
        title,
        initials,
        last_name: lastName,
        display_name: display,
      },
      display
    );
  }

  if (role === 'ophthalmologist') {
    if (initials) {
      return buildOfficialDisplayName({ title: 'Dr.', initials, lastName }, display);
    }
    return formatDisplayName(display) || buildOfficialDisplayName({ title: 'Dr.', initials, lastName }, '');
  }

  if (initials || lastName) {
    return buildOfficialDisplayName({ title, initials, lastName }, display);
  }
  return formatDisplayName(display) || '';
}

export function welcomeBackMessage(name) {
  const n = String(name || '').trim();
  return n ? `Welcome back, ${n}!` : 'Welcome back!';
}
