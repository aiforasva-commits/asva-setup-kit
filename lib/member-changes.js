// lib/member-changes.js
// What a confirmed member's pending edit would change, in plain words, so the
// update email and the confirmation page can show it before anything is
// applied (GitHub issue #59). Anyone who knows a member's address can submit
// new details for them; showing the change means the member can see it isn't
// theirs before clicking.

export const MEMBER_FIELDS = [
  'first_name', 'last_name', 'pledge_level', 'contact_pref',
  'address_line1', 'address_line2', 'city', 'postcode', 'constituency',
];

const LABELS = {
  first_name:    'First name',
  last_name:     'Last name',
  pledge_level:  'Pledge',
  contact_pref:  'Emails from us',
  address_line1: 'Address line 1',
  address_line2: 'Address line 2',
  city:          'Town or city',
  postcode:      'Postcode',
  constituency:  'Constituency',
};

const VALUES = {
  pledge_level: {
    L1: 'Vote for AI safety, guided by ASVA',
    L2: 'Meaningfully consider ASVA’s recommendations',
  },
  contact_pref: {
    urgent_and_updates: 'ASVA updates and AI safety news (shared with partner groups)',
    urgent_only:        'Occasional ASVA updates',
    election_only:      'Only before an election',
  },
};

function show(field, v) {
  if (v == null || String(v).trim() === '') return '(none)';
  return (VALUES[field] && VALUES[field][v]) || String(v);
}

// [{ field, label, from, to }] for each field the edit changes; [] if none.
export function describeChanges(current, proposed) {
  const out = [];
  if (!proposed || typeof proposed !== 'object') return out;
  for (const field of MEMBER_FIELDS) {
    if (!(field in proposed)) continue;
    const a = current ? current[field] ?? null : null;
    const b = proposed[field] ?? null;
    if ((a ?? '') === (b ?? '')) continue;
    out.push({ field, label: LABELS[field], from: show(field, a), to: show(field, b) });
  }
  return out;
}
