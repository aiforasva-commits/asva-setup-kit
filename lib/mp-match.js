// lib/mp-match.js
// Loose "is this the same person?" check between two spellings of an MP's name,
// used to spot a confirmed rating (mp_ratings) that belongs to a seat's PREVIOUS
// MP — e.g. after a by-election, where the sheet now marks the new MP but the
// old MP's rating row is still keyed to the constituency.
//
// Deliberately lenient, because the sheet, Supabase and Parliament spell the
// same person differently ("Tan Dhesi" / "Tanmanjeet Singh Dhesi", "Emma Lewell"
// / "Emma Lewell-Buck", "Sir Keir Starmer"): two names match when they share any
// word beyond a first name. A shared first name alone ("Emma") is not enough.

const HONORIFIC = /^(the |rt hon |sir |dame |dr |mr |mrs |ms |miss |prof |professor |lord |lady )+/;
const POSTNOMINAL = /( mp| kc| qc| cbe| obe| mbe)+$/;

function words(name) {
  const s = (name || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')   // strip accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')                        // hyphens, dots, apostrophes → space
    .trim()
    .replace(HONORIFIC, '')
    .replace(POSTNOMINAL, '')
    .trim();
  return s ? s.split(' ') : [];
}

export function sameMp(a, b) {
  const wa = words(a), wb = words(b);
  if (!wa.length || !wb.length) return true;            // nothing to compare — don't drop anything
  if (wa.join(' ') === wb.join(' ')) return true;
  const surnamesB = new Set(wb.slice(1));
  return wa.slice(1).some(w => surnamesB.has(w));
}
